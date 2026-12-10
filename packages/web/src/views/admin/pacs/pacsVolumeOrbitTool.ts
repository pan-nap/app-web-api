import { BaseTool } from "@cornerstonejs/tools";
import { getEnabledElement } from "@cornerstonejs/core";

const DEFAULT_RADIANS_PER_PIXEL = 0.0045;
// 俯仰上限，避免相机越过极点导致 viewUp 与视线共线、视图矩阵退化
const MAX_ELEVATION = (85 * Math.PI) / 180;
// 拖拽期间的采样间隔倍数：用更低精度换流畅度，松手后恢复精确渲染（倍率 1 = 不降采样）。
// 这是桌面端默认值；移动端在 mobile3d 页通过 setToolConfiguration 覆盖成更激进的倍率。
export const DEFAULT_INTERACTIVE_SAMPLE_FACTOR = 8;
// 每格滚轮把相机到焦点的距离乘以该系数：向上滚（direction=-1）取倒数即拉近放大
const ZOOM_FACTOR_PER_NOTCH = 0.85;
// 相机距离相对体积包围球半径的允许范围：过近会钻进体积内部，过远则退化成一个小点
const MIN_DISTANCE_RATIO = 0.55;
const MAX_DISTANCE_RATIO = 9;
// 平行投影下用 parallelScale 缩放，初始取景约为半径 * 1.15
const MIN_SCALE_RATIO = 0.12;
const MAX_SCALE_RATIO = 4;

interface OrbitCamera {
  position?: number[];
  focalPoint?: number[];
  viewUp?: number[];
  parallelScale?: number;
  parallelProjection?: boolean;
}

interface VolumeImageData {
  dimensions?: number[];
  spacing?: number[];
}

interface OrbitViewport {
  getCamera?: () => OrbitCamera;
  setCamera?: (camera: Record<string, unknown>) => void;
  setProperties?: (properties: Record<string, unknown>) => void;
  render?: () => void;
  getImageData?: () => VolumeImageData | undefined;
}

/**
 * 解析实例级的交互期采样倍率：非法值（NaN / 小于 1）回落到桌面端默认值，
 * 允许显式传 1 关闭交互期降采样，以支持两端各自调优。
 */
export function resolveInteractiveSampleFactor(configuration?: { interactiveSampleFactor?: unknown }): number {
  const configured = Number(configuration?.interactiveSampleFactor);
  if (!Number.isFinite(configured) || configured < 1) return DEFAULT_INTERACTIVE_SAMPLE_FACTOR;
  return configured;
}

// 体积包围球半径，用于把缩放距离钳制在合理区间
function getVolumeRadius(viewport: OrbitViewport): number {
  const imageData = viewport.getImageData?.();
  const dimensions = imageData?.dimensions ?? [];
  const spacing = imageData?.spacing ?? [];
  const radius = Math.hypot(
    ((dimensions[0] || 0) * (spacing[0] || 1)) / 2,
    ((dimensions[1] || 0) * (spacing[1] || 1)) / 2,
    ((dimensions[2] || 0) * (spacing[2] || 1)) / 2
  );
  return Number.isFinite(radius) && radius > 0 ? radius : 0;
}

/**
 * 球面轨道旋转：水平拖动改变方位角（绕世界 Z 轴），垂直拖动改变俯仰角。
 * Cornerstone 内置 VolumeRotateTool 只读取 deltaPoints.canvas[0]，垂直拖动被完全忽略，
 * 因此只能左右环绕；这里改用方位角 + 俯仰角实现三维任意角度观察。
 */
class VolumeOrbitTool extends BaseTool {
  static toolName = "PacsVolumeOrbit";
  private releaseSampleDistance: (() => void) | null = null;
  // 滚轮缩放的目标值：同一帧内相机可能还没回写，直接累乘避免多格滚轮只生效一次
  private wheelDistance: number | null = null;
  private wheelParallelScale: number | null = null;
  // 高频 pointermove 同帧多次触发会重复重采样，先累积位移再在 rAF 内合并应用
  private pendingDeltaX = 0;
  private pendingDeltaY = 0;
  private pendingElement: HTMLDivElement | null = null;
  private frame = 0;

  constructor(
    toolProps: Record<string, unknown> = {},
    defaultToolProps: Record<string, unknown> = {
      supportedInteractionTypes: ["Mouse", "Touch"],
      configuration: {
        radiansPerPixel: DEFAULT_RADIANS_PER_PIXEL,
        interactiveSampleFactor: DEFAULT_INTERACTIVE_SAMPLE_FACTOR
      }
    }
  ) {
    super(toolProps as any, defaultToolProps as any);
  }

  mouseDragCallback(evt: unknown): void {
    this.queueOrbit(evt);
  }

  touchDragCallback(evt: unknown): void {
    this.queueOrbit(evt);
  }

  /**
   * 滚轮缩放。3D 体积视口用的是平行投影，画面大小由 parallelScale 决定（越小越大）；
   * 若相机为透视投影，则改为沿视线拉近/推远焦距。
   * 内置 ZoomTool 在 volume viewport 上走的分支只平移 position 与 focalPoint，实际不会缩放，因此自行实现。
   */
  mouseWheelCallback(evt: unknown): void {
    const detail = (evt as { detail?: { element?: HTMLDivElement; wheel?: { direction?: number } } }).detail;
    const element = detail?.element;
    // direction 约定：向上滚为 -1，向下滚为 +1
    const direction = detail?.wheel?.direction ?? 0;
    if (!element || direction === 0) return;
    const viewport = getEnabledElement(element)?.viewport as unknown as OrbitViewport | null;
    if (!viewport?.getCamera || !viewport.setCamera) return;
    const camera = viewport.getCamera();
    const zoomFactor = Math.pow(ZOOM_FACTOR_PER_NOTCH, -direction);
    if (camera.parallelProjection === true && typeof camera.parallelScale === "number") {
      const baseScale = this.wheelParallelScale ?? camera.parallelScale;
      const radius = getVolumeRadius(viewport);
      const minScale = radius > 0 ? radius * MIN_SCALE_RATIO : baseScale * 0.1;
      const maxScale = radius > 0 ? radius * MAX_SCALE_RATIO : baseScale * 4;
      const nextScale = Math.min(maxScale, Math.max(minScale, baseScale * zoomFactor));
      this.wheelParallelScale = nextScale;
      if (Math.abs(nextScale - camera.parallelScale) < 1e-4) return;
      viewport.setCamera({ parallelScale: nextScale });
      viewport.render?.();
      return;
    }
    const focalX = camera.focalPoint?.[0] ?? 0;
    const focalY = camera.focalPoint?.[1] ?? 0;
    const focalZ = camera.focalPoint?.[2] ?? 0;
    const offsetX = (camera.position?.[0] ?? focalX) - focalX;
    const offsetY = (camera.position?.[1] ?? focalY) - focalY;
    const offsetZ = (camera.position?.[2] ?? focalZ) - focalZ;
    const distance = Math.hypot(offsetX, offsetY, offsetZ);
    if (!Number.isFinite(distance) || distance <= 0) return;
    const radius = getVolumeRadius(viewport);
    const minDistance = radius > 0 ? radius * MIN_DISTANCE_RATIO : distance * 0.2;
    const maxDistance = radius > 0 ? radius * MAX_DISTANCE_RATIO : distance * 5;
    const targetDistance = Math.min(maxDistance, Math.max(minDistance, (this.wheelDistance ?? distance) * zoomFactor));
    this.wheelDistance = targetDistance;
    if (Math.abs(targetDistance - distance) < 1e-3) return;
    const ratio = targetDistance / distance;
    const nextCamera: Record<string, unknown> = {
      position: [focalX + offsetX * ratio, focalY + offsetY * ratio, focalZ + offsetZ * ratio],
      focalPoint: [focalX, focalY, focalZ]
    };
    if (camera.viewUp) nextCamera.viewUp = camera.viewUp;
    viewport.setCamera(nextCamera);
    viewport.render?.();
  }

  onSetToolPassive(): void {
    this.reset();
  }

  onSetToolDisabled(): void {
    this.reset();
  }

  private reset(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.pendingDeltaX = 0;
    this.pendingDeltaY = 0;
    this.pendingElement = null;
    this.wheelDistance = null;
    this.wheelParallelScale = null;
    this.releaseSampleDistance?.();
  }

  private queueOrbit(evt: unknown): void {
    const detail = (evt as { detail?: { element?: HTMLDivElement; deltaPoints?: { canvas?: number[] } } }).detail;
    const element = detail?.element;
    const delta = detail?.deltaPoints?.canvas ?? [];
    const deltaX = delta[0] ?? 0;
    const deltaY = delta[1] ?? 0;
    if (!element || (deltaX === 0 && deltaY === 0)) return;
    this.pendingDeltaX += deltaX;
    this.pendingDeltaY += deltaY;
    this.pendingElement = element;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const target = this.pendingElement;
      const totalDeltaX = this.pendingDeltaX;
      const totalDeltaY = this.pendingDeltaY;
      this.pendingDeltaX = 0;
      this.pendingDeltaY = 0;
      if (!target || (totalDeltaX === 0 && totalDeltaY === 0)) return;
      this.applyOrbit(target, totalDeltaX, totalDeltaY);
    });
  }

  private applyOrbit(element: HTMLDivElement, deltaX: number, deltaY: number): void {
    const viewport = getEnabledElement(element)?.viewport as unknown as OrbitViewport | null;
    if (!viewport?.getCamera || !viewport.setCamera) return;
    const camera = viewport.getCamera();
    const focalX = camera.focalPoint?.[0] ?? 0;
    const focalY = camera.focalPoint?.[1] ?? 0;
    const focalZ = camera.focalPoint?.[2] ?? 0;
    const offsetX = (camera.position?.[0] ?? focalX) - focalX;
    const offsetY = (camera.position?.[1] ?? focalY) - focalY;
    const offsetZ = (camera.position?.[2] ?? focalZ) - focalZ;
    const distance = Math.hypot(offsetX, offsetY, offsetZ) || 1;
    // 拖拽旋转以相机实际距离为准，放弃滚轮累加的中间值
    this.wheelDistance = null;
    this.wheelParallelScale = null;
    const radiansPerPixel = Number(this.configuration?.radiansPerPixel) || DEFAULT_RADIANS_PER_PIXEL;
    // 抓取式旋转：画面跟随鼠标移动（拖左→画面左转，拖下→画面下翻），与用户手势直觉一致。
    const azimuth = Math.atan2(offsetY, offsetX) - deltaX * radiansPerPixel;
    const elevation = Math.asin(Math.min(1, Math.max(-1, offsetZ / distance))) + deltaY * radiansPerPixel;
    const clampedElevation = Math.min(MAX_ELEVATION, Math.max(-MAX_ELEVATION, elevation));
    const cosElevation = Math.cos(clampedElevation);
    const sinElevation = Math.sin(clampedElevation);
    const nextCamera: Record<string, unknown> = {
      position: [
        focalX + cosElevation * Math.cos(azimuth) * distance,
        focalY + cosElevation * Math.sin(azimuth) * distance,
        focalZ + sinElevation * distance
      ],
      focalPoint: [focalX, focalY, focalZ],
      // 世界 +Z 在视线切平面上的投影，保证始终垂直于视线
      viewUp: [-sinElevation * Math.cos(azimuth), -sinElevation * Math.sin(azimuth), cosElevation]
    };
    if (typeof camera.parallelScale === "number") nextCamera.parallelScale = camera.parallelScale;
    viewport.setCamera(nextCamera);
    this.downsampleDuringDrag(viewport);
    viewport.render?.();
  }

  /**
   * 拖拽期降采样换流畅度。
   * 5.19 的 3D 渲染路径在纹理重绑时用「idle 倍率」重算 mapper 采样步长，直接调用
   * mapper.setSampleDistance() 会被覆盖回默认值（这就是改倍率却没效果的原因）；
   * 只有 sampleDistanceMultiplier 会被登记为 idle 倍率，重绑后依然生效。
   */
  private downsampleDuringDrag(viewport: OrbitViewport): void {
    if (this.releaseSampleDistance) return;
    if (typeof viewport.setProperties !== "function") return;
    const factor = resolveInteractiveSampleFactor(this.configuration);
    // 倍率为 1 表示显式关闭交互期降采样
    if (factor <= 1) return;
    viewport.setProperties({ sampleDistanceMultiplier: factor });
    const release = () => {
      document.removeEventListener("mouseup", release);
      document.removeEventListener("touchend", release);
      this.releaseSampleDistance = null;
      try {
        viewport.setProperties?.({ sampleDistanceMultiplier: 1 });
        viewport.render?.();
      } catch {
        // 视口销毁后属性写入会失败，忽略
      }
    };
    this.releaseSampleDistance = release;
    document.addEventListener("mouseup", release, { once: true });
    document.addEventListener("touchend", release, { once: true });
  }
}

export default VolumeOrbitTool;
