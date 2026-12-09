import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '../../');

// 三维表面重建结果缓存：与影像存储同样按 NODE_ENV 隔离，避免测试污染生产缓存。
export const surfaceRoot =
  process.env.PACS_SURFACE_DIR ||
  path.join(backendRoot, 'uploads', process.env.NODE_ENV === 'test' ? 'pacs_surface_test' : 'pacs_surface');

// 缓存键含预设与质量档：不同参数的结果不可互相覆盖。
export function surfaceRelPath(studyUid, seriesUid, preset, quality) {
  return `${studyUid}/${seriesUid}/${preset}-${quality}.glb`;
}

export function surfaceMetaRelPath(studyUid, seriesUid, preset, quality) {
  return `${studyUid}/${seriesUid}/${preset}-${quality}.json`;
}

// 防止路径越界：解析后的绝对路径必须仍位于 surfaceRoot 内。
function resolveInside(relPath) {
  const abs = path.resolve(surfaceRoot, relPath);
  const root = path.resolve(surfaceRoot);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error('非法的表面缓存路径');
  }
  return abs;
}

export async function readSurface(relPath) {
  try {
    return await fs.readFile(resolveInside(relPath));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function writeSurface(relPath, buffer) {
  const abs = resolveInside(relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  // 先写临时文件再改名，避免并发请求读到写了一半的 GLB。
  const temp = `${abs}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temp, buffer);
  await fs.rename(temp, abs);
  return relPath;
}

export async function removeSurface(relPath) {
  await fs.rm(resolveInside(relPath), { force: true });
}
