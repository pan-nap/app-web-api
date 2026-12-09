// 3D 视口初始取景：与 Web 阅片工作站的斜视摆位保持一致。
// 单独成文件而不是直接引用工作站组件，避免移动页与工作站产生耦合。
import type { Types as csTypes } from "@cornerstonejs/core";

// 斜向观察方向：避免正对轴位导致看起来像一张平面图
export const VOLUME_3D_VIEW_DIRECTION: [number, number, number] = [0.85, -0.75, 0.6];

/**
 * 重置为斜视相机。resetCamera 得到的视距沿轴位方向，长轴体积斜视后会被裁切，
 * 因此按体积包围球重新计算平行投影的取景高度。
 */
export function applyObliqueCamera(viewport: csTypes.IVolumeViewport, dimensions: number[] | undefined, spacing: number[] | undefined): void {
  viewport.resetCamera();
  const camera = viewport.getCamera();
  const focalPoint: [number, number, number] = [camera.focalPoint?.[0] ?? 0, camera.focalPoint?.[1] ?? 0, camera.focalPoint?.[2] ?? 0];
  const origin: [number, number, number] = [
    camera.position?.[0] ?? focalPoint[0],
    camera.position?.[1] ?? focalPoint[1],
    camera.position?.[2] ?? focalPoint[2]
  ];
  const distance = Math.hypot(origin[0] - focalPoint[0], origin[1] - focalPoint[1], origin[2] - focalPoint[2]) || 400;
  const [dx, dy, dz] = VOLUME_3D_VIEW_DIRECTION;
  const length = Math.hypot(dx, dy, dz) || 1;
  const position: [number, number, number] = [
    focalPoint[0] + (dx / length) * distance,
    focalPoint[1] + (dy / length) * distance,
    focalPoint[2] + (dz / length) * distance
  ];
  // 视线方向（相机指向焦点），viewUp 必须与其正交，否则视图矩阵退化会全黑
  const nx = -dx / length;
  const ny = -dy / length;
  const nz = -dz / length;
  let ux = 0;
  let uy = 0;
  let uz = 1;
  if (Math.abs(nz) > 0.98) {
    ux = 0;
    uy = 1;
    uz = 0;
  }
  const projection = ux * nx + uy * ny + uz * nz;
  let vx = ux - projection * nx;
  let vy = uy - projection * ny;
  let vz = uz - projection * nz;
  const viewUpLength = Math.hypot(vx, vy, vz) || 1;
  vx /= viewUpLength;
  vy /= viewUpLength;
  vz /= viewUpLength;

  const dimX = dimensions?.[0] ?? 0;
  const dimY = dimensions?.[1] ?? 0;
  const dimZ = dimensions?.[2] ?? 0;
  const spX = spacing?.[0] ?? 1;
  const spY = spacing?.[1] ?? 1;
  const spZ = spacing?.[2] ?? 1;
  const radius = Math.hypot((dimX * spX) / 2, (dimY * spY) / 2, (dimZ * spZ) / 2);
  const parallelScale = radius > 0 ? radius * 1.15 : camera.parallelScale;

  viewport.setCamera({ position, focalPoint, viewUp: [vx, vy, vz], parallelScale });
  viewport.render();
}
