// 体渲染着色器（GLSL3）。ShaderMaterial 不传 glslVersion 时 three 会自动前缀
// `#version 300 es` + `out highp vec4 pc_fragColor` + `#define gl_FragColor pc_fragColor`，
// 因此这里直接写 gl_FragColor，且 `texture()`/`textureSize()`/`sampler3D` 均可用。
//
// 几何约定：BoxGeometry 在局部空间被平移到 [0,1]³，因此顶点局部坐标就是纹理坐标；
// mesh.matrix 为 tex→world（origin + 三个轴向量 × 边长），片元里用它的逆做 world→tex。
// 光照与合成全在 sRGB 空间完成（LUT 存的就是 sRGB 值），移动端优先简单稳定。
//
// 窗宽窗位语义：**下界剔除、上界饱和，不做区间拉伸**。LUT 恒按体数据全域 HU 生成，
// uWindow 是归一化后的 [lo, hi]：
//   scalar < lo  → 整段剔除（否则 clamp 到 lo 会把空气染成窗内最低密度的颜色，整块体积变灰）；
//   scalar > hi  → 按 hi 处的 LUT 值饱和（金属伪影不至于过亮）。
// 这与 `applyVolumeVrtPreset` 的原则一致（3D 模式跳过 setVOI，避免把传递函数曲线重新归一化）。

/** 单条射线的最大采样数；实际步数由 uSteps 控制（交互时下调） */
export const VOLUME_MAX_STEPS = 192;

export const VOLUME_VERTEX_SHADER = /* glsl */ `
out vec3 vTexCoord;
out vec3 vWorldPos;

void main() {
  // 盒子已平移到 [0,1]³，局部坐标即纹理坐标
  vTexCoord = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const VOLUME_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
precision highp sampler3D;

uniform sampler3D uVolume;   // RedFormat / UnsignedByteType，8bit 量化 HU
uniform sampler2D uLut;      // 256×4 RGBA，按体数据全域 HU 生成
uniform mat4 uWorldToTexture;
uniform mat3 uTextureBasis;  // 显示坐标系下的三个单位轴（texel 梯度 → 世界法线）
uniform vec2 uWindow;        // LUT 采样坐标区间（0..1）：低于 lo 剔除，高于 hi 饱和
uniform float uSteps;        // 实际采样数（<= VOLUME_MAX_STEPS）
uniform float uMipThreshold; // 归一化可见阈值，低于此值视为空气
uniform int uMode;           // 0 = 前向合成，1 = 最大密度投影

in vec3 vTexCoord;
in vec3 vWorldPos;

const int MAX_STEPS = ${VOLUME_MAX_STEPS};

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float sampleScalar(vec3 coord) {
  return texture(uVolume, clamp(coord, vec3(0.0), vec3(1.0))).r;
}

// 中央差分梯度 → 世界法线：轴向量正交归一，直接用 uTextureBasis 旋转即可
vec3 gradientNormal(vec3 coord) {
  vec3 texel = 1.0 / vec3(textureSize(uVolume, 0));
  vec3 gradient = vec3(
    sampleScalar(coord + vec3(texel.x, 0.0, 0.0)) - sampleScalar(coord - vec3(texel.x, 0.0, 0.0)),
    sampleScalar(coord + vec3(0.0, texel.y, 0.0)) - sampleScalar(coord - vec3(0.0, texel.y, 0.0)),
    sampleScalar(coord + vec3(0.0, 0.0, texel.z)) - sampleScalar(coord - vec3(0.0, 0.0, texel.z))
  );
  vec3 normal = uTextureBasis * gradient;
  float length2 = dot(normal, normal);
  return length2 > 1e-8 ? normal * inversesqrt(length2) : vec3(0.0, 0.0, 1.0);
}

// 头灯着色：梯度方向可能指向体内部，先翻到朝向视线一侧，避免背光面整块发黑；
// 正面亮度可略高于 1（钳制），否则骨骼会因环境光偏暗呈灰色。
float shadeAt(vec3 coord, vec3 samplePos) {
  vec3 normal = gradientNormal(coord);
  vec3 lightDir = normalize(cameraPosition - samplePos);
  float facing = dot(normal, lightDir);
  if (facing < 0.0) facing = -facing;
  return min(1.0, 0.48 + 0.72 * facing);
}

void main() {
  vec3 rayDir = normalize(vWorldPos - cameraPosition);
  vec3 texOrigin = (uWorldToTexture * vec4(cameraPosition, 1.0)).xyz;
  vec3 texDir = (uWorldToTexture * vec4(rayDir, 0.0)).xyz;

  // 射线与 [0,1]³ 的 slab 求交；长度保留在 texDir 里，t 便是纹理空间距离
  // 平行于某个面时 texDir 分量为 0，直接取倒数会得到 inf/NaN，先推离零
  vec3 safeDir = sign(texDir + vec3(1e-9)) * max(abs(texDir), vec3(1e-6));
  vec3 invDir = 1.0 / safeDir;
  vec3 tA = (vec3(0.0) - texOrigin) * invDir;
  vec3 tB = (vec3(1.0) - texOrigin) * invDir;
  vec3 tLo = min(tA, tB);
  vec3 tHi = max(tA, tB);
  float tMin = max(max(tLo.x, tLo.y), max(tLo.z, 0.0));
  float tMax = min(min(tHi.x, tHi.y), tHi.z);
  if (tMax <= tMin) discard;

  float steps = max(8.0, uSteps);
  float dt = (tMax - tMin) / steps;
  // 抖动起点，把分层条带糊成噪声；以屏幕坐标做种子保证稳定
  float t = tMin + dt * hash12(gl_FragCoord.xy);

  if (uMode == 1) {
    // 最大密度投影：颜色取密度最大处，忽略不透明度累积
    float visible = max(uMipThreshold, uWindow.x);
    float best = -1.0;
    for (int i = 0; i < MAX_STEPS; i++) {
      if (float(i) >= steps) break;
      float scalar = sampleScalar(texOrigin + texDir * t);
      if (scalar >= visible && scalar > best) best = scalar;
      t += dt;
    }
    if (best < 0.0) discard;
    vec4 mapped = texture(uLut, vec2(min(best, uWindow.y), 0.5));
    gl_FragColor = vec4(mapped.rgb, 1.0);
    return;
  }

  // 前向 α 合成（premultiplied 累积，早停阈值 0.97）
  vec4 accum = vec4(0.0);
  float shade = 1.0;
  bool shaded = false;

  for (int i = 0; i < MAX_STEPS; i++) {
    if (float(i) >= steps) break;
    vec3 coord = texOrigin + texDir * t;
    float scalar = sampleScalar(coord);
    // 窗下限以下直接跳过：与“把 scalar clamp 到 lo”不同，不会把空气染成窗底颜色
    vec4 mapped = vec4(0.0);
    if (scalar >= uWindow.x) mapped = texture(uLut, vec2(min(scalar, uWindow.y), 0.5));
    if (mapped.a > 0.004) {
      if (!shaded) {
        // 头灯方向按视线近似：首个非透明采样点与表面点方向差异可忽略
        shade = shadeAt(coord, vWorldPos);
        shaded = true;
      }
      float alpha = mapped.a;
      accum.rgb += (1.0 - accum.a) * mapped.rgb * shade * alpha;
      accum.a += (1.0 - accum.a) * alpha;
      if (accum.a >= 0.97) break;
    }
    t += dt;
  }

  if (accum.a < 0.004) discard;
  gl_FragColor = vec4(accum.rgb, accum.a);
}
`;
