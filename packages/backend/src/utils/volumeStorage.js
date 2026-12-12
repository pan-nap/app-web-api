import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '../../');

// 体数据缓存：与表面缓存、影像存储同样按 NODE_ENV 隔离，避免测试污染生产缓存。
export const volumeRoot =
  process.env.PACS_VOLUME_DIR ||
  path.join(backendRoot, 'uploads', process.env.NODE_ENV === 'test' ? 'pacs_volume_test' : 'pacs_volume');

// 缓存键只含质量档：预设与窗宽窗位都在前端 GPU 侧完成，切预设不应触发重建。
export function volumeRelPath(studyUid, seriesUid, quality) {
  return `${studyUid}/${seriesUid}/volume-${quality}.pacsv`;
}

export function volumeMetaRelPath(studyUid, seriesUid, quality) {
  return `${studyUid}/${seriesUid}/volume-${quality}.json`;
}

// 防止路径越界：解析后的绝对路径必须仍位于 volumeRoot 内。
function resolveInside(relPath) {
  const abs = path.resolve(volumeRoot, relPath);
  const root = path.resolve(volumeRoot);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error('非法的体数据缓存路径');
  }
  return abs;
}

export async function readVolume(relPath) {
  try {
    return await fs.readFile(resolveInside(relPath));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function writeVolume(relPath, buffer) {
  const abs = resolveInside(relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  // 先写临时文件再改名，避免并发请求读到写了一半的体数据包。
  const temp = `${abs}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temp, buffer);
  await fs.rename(temp, abs);
  return relPath;
}

export async function removeVolume(relPath) {
  await fs.rm(resolveInside(relPath), { force: true });
}
