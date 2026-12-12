// 体渲染器（three.js）：把后端 PACSVOL1 数据包装成 Data3DTexture + 盒子光线投射。
//
// 坐标链路：
//   meta.origin / axisX-Y-Z 描述「纹理坐标 (0..1)³ → 显示坐标」的仿射变换，
//   盒子几何平移到 [0,1]³ 后，mesh.matrix 直接承载该变换，片元里用逆矩阵 world→tex。
//   三个轴向量与后端 toGltfPositions 的 LPS→显示映射同源，页面相机代码无需区分。
//
// 性能取舍（移动端）：
//   pixelRatio 固定 1、关闭 MSAA、按需渲染（OrbitControls 阻尼/参数变化才出帧）。
//   交互期同时降两维：采样数 ×0.38 + 内部绘制分辨率 ×0.6（像素数 ×0.36），单帧成本约为静止时的 1/7；
//   canvas 的 CSS 尺寸由页面固定为 100%，所以绘制缓冲变小后由浏览器放大，不改布局也不改相机取景。
//   松手后**不立即升清**：惯性还在跑，先把质量按阶梯排队（中档 → 全档），画面停下才逐帧补足。

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { VOLUME_PRESET_OPTIONS, computeDisplayBox, type VolumePackage, type VolumePreset } from "@/stores/pacsVolume";
import { fitCameraDistance, type Size3 } from "@/stores/pacsSurface";
import { LUT_SIZE, buildVolumeLut, normalizeDomain, presetMipThreshold, windowScalarRange, type VolumeDomain, type VolumeWindow } from "./volumeLut";
import { VOLUME_FRAGMENT_SHADER, VOLUME_VERTEX_SHADER } from "./volumeShader";

const FOV = 45;
// 与 GLB 页一致：+Z 为患者腹侧，相机沿 +Z 观察即正对前腹
const VIEW_DIRECTION = new THREE.Vector3(0, 0, 1);
/** 静止时每条射线的目标采样数；体素间距已被后端归一到 ~2-3mm，160 步足以覆盖 */
const BASE_STEPS = 160;
/** 拖动（含惯性收敛）期间的采样倍率 */
const INTERACTIVE_STEP_SCALE = 0.38;
/** 拖动期间的内部绘制分辨率倍率：体渲染成本与像素数线性相关，降一档等于直接省一档 */
const INTERACTIVE_RENDER_SCALE = 0.6;
/** 弱 GPU 自适应下限：连续掉帧时继续下调内部渲染分辨率 */
const MIN_RENDER_SCALE = 0.45;
/** 单帧超过这个毫秒数即视为掉帧（≈35fps） */
const SLOW_FRAME_MS = 28;
/**
 * 松手后的升清阶梯。松手时阻尼还在收敛，若直接跳回全分辨率 + 160 步，
 * 会把最贵的一帧塞进动画末尾，观感是「停住时顿一下」；拆成两级则逐帧变清晰。
 */
const QUALITY_RAMP: ReadonlyArray<{ stepScale: number; renderScale: number }> = [
  { stepScale: 0.68, renderScale: 0.85 },
  { stepScale: 1, renderScale: 1 }
];

export interface VolumeRendererHooks {
  onContextLost?: (message: string) => void;
  onContextRestored?: () => void;
}

function vector3(values: number[]): THREE.Vector3 {
  return new THREE.Vector3(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0);
}

export class VolumeRenderer {
  private readonly host: HTMLElement;
  private readonly hooks: VolumeRendererHooks;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private mesh: THREE.Mesh | null = null;
  private volumeTexture: THREE.Data3DTexture | null = null;
  private lutTexture: THREE.DataTexture | null = null;

  private boxCenter = new THREE.Vector3();
  private boxSize: THREE.Vector3 = new THREE.Vector3(1, 1, 1);
  private domain: VolumeDomain = normalizeDomain(undefined);
  private preset: VolumePreset = "bone";
  private window: VolumeWindow | null = null;

  private raf = 0;
  private needsRender = true;
  private disposed = false;
  private userTouched = false;

  /** 真正落在画布上的指针（双指缩放时 2 个），用于判定交互起止 */
  private readonly activePointers = new Set<number>();
  /** 当前是否处于交互低质量档（含松手后的惯性收敛期） */
  private lowQuality = false;
  /** 升清阶梯进度，-1 表示未在升清 */
  private rampIndex = -1;
  /** 当前内部绘制分辨率倍率 */
  private renderScale = 1;
  /** 交互期分辨率倍率（弱 GPU 会逐步下调并保持） */
  private interactiveScale = INTERACTIVE_RENDER_SCALE;
  private slowFrames = 0;
  private lastFrameAt = 0;
  private lastCameraPos = new THREE.Vector3();
  private lastCameraQuat = new THREE.Quaternion();

  constructor(host: HTMLElement, hooks: VolumeRendererHooks = {}) {
    this.host = host;
    this.hooks = hooks;
    this.initGL();
  }

  private initGL(): void {
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      powerPreference: "high-performance"
    });
    // 体渲染是逐像素 raymarching，超采样只会线性放大成本；移动端固定 1 倍
    renderer.setPixelRatio(1);
    renderer.setSize(1, 1, false);
    renderer.setClearColor(0x000000, 1);
    renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost);
    renderer.domElement.addEventListener("webglcontextrestored", this.handleContextRestored);
    this.host.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1000);
    this.camera = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    // 0.08 需要约 55 帧才收敛，松手后会拖出近 1 秒的「还在飘」；0.16 约 27 帧，跟手且仍然顺滑
    controls.dampingFactor = 0.16;
    // 移动端只保留旋转与双指缩放，避免平移把手势语义搞混
    controls.enablePan = false;
    controls.addEventListener("start", this.beginInteraction);
    // OrbitControls 的 end 只在自己算到指针归零时才发，手势被系统接管（pointercancel）时会丢；
    // 真正兜底靠下面挂在 window 上的指针计数，这里只做无指针时的确认
    controls.addEventListener("end", this.endInteractionIfIdle);
    controls.addEventListener("change", () => this.requestRender());
    this.controls = controls;

    // 指针计数挂 window：即使手指滑出 canvas 或浏览器发 pointercancel，也能正确结束交互
    window.addEventListener("pointerdown", this.handlePointerDown, true);
    window.addEventListener("pointerup", this.handlePointerUp, true);
    window.addEventListener("pointercancel", this.handlePointerUp, true);
  }

  private get dragging(): boolean {
    return this.activePointers.size > 0;
  }

  private handlePointerDown = (event: PointerEvent) => {
    // 只统计落在画布上的指针：点底部预设按钮也会冒泡到 window，不加以区分会白闪一下低分辨率
    if (event.target !== this.renderer?.domElement) return;
    this.activePointers.add(event.pointerId);
    this.userTouched = true;
    if (this.activePointers.size === 1) this.setInteractive(true);
  };

  private handlePointerUp = (event: PointerEvent) => {
    if (!this.activePointers.delete(event.pointerId)) return;
    if (this.activePointers.size === 0) this.setInteractive(false);
  };

  private beginInteraction = () => {
    this.userTouched = true;
    if (this.activePointers.size === 0) this.setInteractive(true);
  };

  private endInteractionIfIdle = () => {
    if (this.activePointers.size === 0) this.setInteractive(false);
  };

  get ready(): boolean {
    return !!this.mesh;
  }

  /** 装载体数据：重建 3D 纹理与盒子，并按显示包围盒自动取景 */
  setVolume(pkg: VolumePackage, preset: VolumePreset = this.preset): void {
    if (this.disposed || !this.scene) throw new Error("体渲染器已销毁");
    if (!this.renderer) throw new Error("WebGL 上下文不可用");
    const meta = pkg.meta;
    const dims = meta.dims.map((value) => Math.floor(value));
    if (dims.length !== 3 || dims.some((value) => !(value > 0))) throw new Error("体数据尺寸不合法");

    this.releaseMesh();
    this.domain = normalizeDomain({ huMin: meta.huMin, huMax: meta.huMax });
    this.preset = preset;

    const texture = new THREE.Data3DTexture(pkg.data, dims[0] as number, dims[1] as number, dims[2] as number);
    texture.format = THREE.RedFormat;
    texture.type = THREE.UnsignedByteType;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.wrapR = THREE.ClampToEdgeWrapping;
    // 单通道 8bit：行尾无 4 字节对齐填充
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    this.volumeTexture = texture;

    const { center, size } = computeDisplayBox(meta);
    this.boxCenter.set(center.x, center.y, center.z);
    this.boxSize.set(size.x, size.y, size.z);

    // tex→world：列 = 三个轴 × 边长，平移 = origin（tex(0,0,0) 角点）
    const worldFromTex = new THREE.Matrix4().makeBasis(
      vector3(meta.axisX).multiplyScalar(size.x),
      vector3(meta.axisY).multiplyScalar(size.y),
      vector3(meta.axisZ).multiplyScalar(size.z)
    );
    worldFromTex.setPosition(vector3(meta.origin));

    const material = new THREE.ShaderMaterial({
      // 不传 glslVersion：three 会自行注入 `#version 300 es` 与 pc_fragColor 声明，
      // 显式传 GLSL3 时它反而不会声明输出变量，shader 里的 gl_FragColor 将无处可写
      vertexShader: VOLUME_VERTEX_SHADER,
      fragmentShader: VOLUME_FRAGMENT_SHADER,
      uniforms: {
        uVolume: { value: texture },
        uLut: { value: this.lutTexture },
        uWorldToTexture: { value: worldFromTex.clone().invert() },
        uTextureBasis: {
          value: new THREE.Matrix3().set(
            meta.axisX[0] as number,
            meta.axisY[0] as number,
            meta.axisZ[0] as number,
            meta.axisX[1] as number,
            meta.axisY[1] as number,
            meta.axisZ[1] as number,
            meta.axisX[2] as number,
            meta.axisY[2] as number,
            meta.axisZ[2] as number
          )
        },
        uWindow: { value: new THREE.Vector2(0, 1) },
        uSteps: { value: BASE_STEPS },
        uMipThreshold: { value: 0 },
        uMode: { value: 0 }
      },
      transparent: false,
      depthTest: false,
      depthWrite: false,
      // 片元输出的是已预乘颜色，且背景恒为黑：关掉混合直接写入，
      // 省掉整屏 alpha 混合与合成器透明通道开销（移动端收益明显）
      blending: THREE.NoBlending,
      // 相机进入盒内时仍要渲染，射线求交在片元里自行处理
      side: THREE.BackSide
    });
    this.material = material;

    const geometry = new THREE.BoxGeometry(1, 1, 1);
    geometry.translate(0.5, 0.5, 0.5);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(worldFromTex);
    // 盒子本身就是视口，不做视锥剔除，避免调试相机时整块消失
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.mesh = mesh;

    this.applyLut();
    this.applyWindow();
    this.applyCamera();
    this.resetQuality();
  }

  /** 切换预设：只重建 256×4 的 LUT，不发请求也不动体纹理 */
  setPreset(preset: VolumePreset): void {
    this.preset = preset;
    this.applyLut();
    this.requestRender();
  }

  /** 窗宽窗位：只改 shader 的采样区间，零重建零请求 */
  setWindow(window: Partial<VolumeWindow> | null): void {
    this.window =
      window && Number.isFinite(window.center) && Number.isFinite(window.width)
        ? { center: Number(window.center), width: Number(window.width) }
        : null;
    this.applyWindow();
    this.requestRender();
  }

  /**
   * 交互开始/结束。结束时**不**直接回全质量：OrbitControls 的惯性还在跑，
   * 这里只把升清阶梯排队，等画面停下再逐帧补质量。
   */
  setInteractive(active: boolean): void {
    if (this.disposed) return;
    if (active) {
      // 手指再次按下时作废未完成的升清，回到低质量档
      this.rampIndex = -1;
      this.lastFrameAt = 0;
      this.slowFrames = 0;
      if (!this.lowQuality) {
        this.lowQuality = true;
        this.applyQuality(INTERACTIVE_STEP_SCALE, this.interactiveScale);
      }
      return;
    }
    if (!this.lowQuality || this.dragging) return;
    this.rampIndex = 0;
    this.requestRender();
  }

  resetCamera(): void {
    if (!this.ready) return;
    this.applyCamera();
  }

  resize(): void {
    if (!this.renderer || !this.camera) return;
    // 交互中重算尺寸也要保持降分辨率，否则旋转屏幕/展开面板会把全质量帧插进动画里
    this.applyRenderSize(this.lowQuality ? this.renderScale : 1);
    // 用户拖动过就不打断视角，只更新投影；未交互时跟随尺寸重新取景
    if (this.ready && !this.userTouched) this.applyCamera();
    else this.requestRender();
  }

  /** 请求一次重绘；同一帧内多次调用只会排一次 raf */
  requestRender(): void {
    if (this.disposed) return;
    this.needsRender = true;
    this.scheduleFrame();
  }

  /**
   * 排下一帧。必须靠 this.raf 做幂等：tick 里开头就把它置 0，
   * 随后 controls.update() 会同步触发 change → requestRender，若不复用它
   * 就会在当帧再排一个回调，导致 rAF 队列指数膨胀（阻尼 update 一帧被调多次，画面规律性顿挫）。
   */
  private scheduleFrame(): void {
    if (this.raf || this.disposed || !this.renderer) return;
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = () => {
    this.raf = 0;
    if (this.disposed || !this.renderer || !this.scene || !this.camera) return;
    const now = performance.now();
    // update() 返回 true 表示阻尼仍在收敛，需要继续出帧；它同步派发的 change 已经排好了下一帧
    const damping = this.controls?.update() ?? false;
    // 阻尼尾巴的位移已经看不出来，但 controls 仍会返回 true；自己判一次静止，
    // 否则低质量档会被“看不见的运动”拖住半秒以上
    const settled = damping && !this.dragging && this.hasSettled();
    this.lastCameraPos.copy(this.camera.position);
    this.lastCameraQuat.copy(this.camera.quaternion);
    if (this.needsRender || damping) {
      this.needsRender = false;
      this.renderer.render(this.scene, this.camera);
      if (this.dragging) this.measureFrame(now);
    }
    if (damping && !settled) {
      this.scheduleFrame();
      return;
    }
    if (this.rampIndex >= 0) this.advanceRamp();
  };

  /** 相机位移/转向已小于眨眼可见阈（差值与包围盒尺度比）则当作静止 */
  private hasSettled(): boolean {
    if (!this.camera) return true;
    const moved = this.camera.position.distanceTo(this.lastCameraPos);
    const turned = 1 - Math.abs(this.camera.quaternion.dot(this.lastCameraQuat));
    return moved < this.boxSize.length() * 1.5e-3 && turned < 2e-6;
  }

  /** 交互期按帧间隔自适应：连续掉帧就把内部渲染分辨率再降一档（最低 0.45） */
  private measureFrame(now: number): void {
    if (this.lastFrameAt > 0) {
      const delta = now - this.lastFrameAt;
      if (delta > 0 && delta < 200) {
        this.slowFrames = delta > SLOW_FRAME_MS ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
        if (this.slowFrames >= 4 && this.interactiveScale > MIN_RENDER_SCALE) {
          this.interactiveScale = Math.max(MIN_RENDER_SCALE, this.interactiveScale - 0.1);
          this.slowFrames = 0;
          this.applyRenderSize(this.interactiveScale);
        }
      }
    }
    this.lastFrameAt = now;
  }

  /** 逐帧升清一级；阶梯走完才标记回全质量 */
  private advanceRamp(): void {
    const stage = QUALITY_RAMP[this.rampIndex];
    if (!stage) {
      this.rampIndex = -1;
      this.lowQuality = false;
      return;
    }
    this.rampIndex += 1;
    this.applyQuality(stage.stepScale, stage.renderScale);
    if (this.rampIndex >= QUALITY_RAMP.length) {
      this.rampIndex = -1;
      this.lowQuality = false;
    }
  }

  /** 同时设置采样数与内部绘制分辨率（两者都直接乘在单帧成本上） */
  private applyQuality(stepScale: number, renderScale: number): void {
    if (this.material) {
      this.material.uniforms.uSteps!.value = Math.max(8, Math.round(BASE_STEPS * stepScale));
    }
    this.applyRenderSize(renderScale);
    this.requestRender();
  }

  /**
   * 只改绘制缓冲尺寸，不动 canvas 的 CSS 尺寸（页面样式固定 100%），
   * 因此缩小缓冲等于让浏览器放大画面，光线数按 scale² 下降。
   */
  private applyRenderSize(scale: number): void {
    if (!this.renderer || !this.camera) return;
    const cssWidth = Math.max(1, this.host.clientWidth);
    const cssHeight = Math.max(1, this.host.clientHeight);
    this.renderScale = scale;
    this.renderer.setSize(Math.max(1, Math.round(cssWidth * scale)), Math.max(1, Math.round(cssHeight * scale)), false);
    // 取景比例始终按 CSS 尺寸算，与绘制缓冲无关
    this.camera.aspect = cssWidth / cssHeight;
    this.camera.updateProjectionMatrix();
  }

  /** 重新装体数据时把交互质量档复位，避免上一个序列的自适应结果遗留 */
  private resetQuality(): void {
    this.activePointers.clear();
    this.lowQuality = false;
    this.rampIndex = -1;
    this.interactiveScale = INTERACTIVE_RENDER_SCALE;
    this.slowFrames = 0;
    this.lastFrameAt = 0;
    this.applyQuality(1, 1);
  }

  private applyLut(): void {
    if (!this.material) return;
    const lut = buildVolumeLut(this.preset, this.domain);
    if (!this.lutTexture) {
      const texture = new THREE.DataTexture(lut, LUT_SIZE, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.colorSpace = THREE.NoColorSpace;
      texture.needsUpdate = true;
      this.lutTexture = texture;
      this.material.uniforms.uLut!.value = texture;
    } else {
      (this.lutTexture.image.data as Uint8Array).set(lut);
      this.lutTexture.needsUpdate = true;
    }

    const option = VOLUME_PRESET_OPTIONS.find((item) => item.value === this.preset);
    this.material.uniforms.uMode!.value = option?.mip ? 1 : 0;
    this.material.uniforms.uMipThreshold!.value = presetMipThreshold(this.preset, this.domain);
  }

  private applyWindow(): void {
    if (!this.material) return;
    const range = windowScalarRange(this.domain, this.window);
    (this.material.uniforms.uWindow!.value as THREE.Vector2).set(range.lo, range.hi);
  }

  private applyCamera(): void {
    if (!this.camera || !this.controls) return;
    const size: Size3 = { x: this.boxSize.x, y: this.boxSize.y, z: this.boxSize.z };
    const distance = fitCameraDistance(size, FOV, this.camera.aspect);
    this.camera.near = Math.max(0.01, distance / 100);
    this.camera.far = distance + this.boxSize.length() * 2 + 100;
    this.camera.position.copy(this.boxCenter).addScaledVector(VIEW_DIRECTION, distance);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(this.boxCenter);
    this.controls.minDistance = distance * 0.25;
    this.controls.maxDistance = distance * 4;
    this.userTouched = false;
    this.controls.update();
    this.requestRender();
  }

  private releaseMesh(): void {
    if (this.mesh) {
      this.scene?.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    this.material?.dispose();
    this.material = null;
    this.volumeTexture?.dispose();
    this.volumeTexture = null;
  }

  private handleContextLost = (event: Event) => {
    // 必须 preventDefault，否则浏览器不会触发 restored
    event.preventDefault();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.hooks.onContextLost?.("三维渲染上下文已丢失，请重新打开该检查");
  };

  private handleContextRestored = () => {
    // three 会在 restore 时重建 GPU 资源，这里只需重排一帧
    this.requestRender();
    this.hooks.onContextRestored?.();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener("pointerdown", this.handlePointerDown, true);
    window.removeEventListener("pointerup", this.handlePointerUp, true);
    window.removeEventListener("pointercancel", this.handlePointerUp, true);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.controls?.dispose();
    this.controls = null;
    this.releaseMesh();
    this.lutTexture?.dispose();
    this.lutTexture = null;
    this.scene?.clear();
    this.scene = null;
    this.camera = null;
    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener("webglcontextlost", this.handleContextLost);
      canvas.removeEventListener("webglcontextrestored", this.handleContextRestored);
      this.renderer.dispose();
      // 移动端同时存在的 WebGL 上下文有限，显式释放避免反复进出页面拿不到上下文
      this.renderer.forceContextLoss();
      canvas.remove();
      this.renderer = null;
    }
  }
}
