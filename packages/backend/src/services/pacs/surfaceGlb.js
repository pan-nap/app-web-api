import { Document, NodeIO } from '@gltf-transform/core';

// 把网格写成 GLB（glTF 2.0 二进制）。仅含单个 primitive，材质按预设给固定基色。
// glTF 规范要求 baseColorFactor 为线性空间，这里按 sRGB 设计稿换算，避免在渲染端被二次提亮而发白。
const srgbToLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

const toLinearColor = ([r, g, b]) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), 1];

const PRESET_COLORS = {
  skin: toLinearColor([0.86, 0.72, 0.6]),
  bone: toLinearColor([0.93, 0.9, 0.82]),
};

export async function encodeSurfaceGlb({ positions, normals, cells }, preset = 'skin') {
  const document = new Document();
  const buffer = document.createBuffer();
  const position = document.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer);
  const normal = document.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer);
  const indices = document.createAccessor().setType('SCALAR').setArray(cells).setBuffer(buffer);
  const material = document
    .createMaterial('surface')
    .setBaseColorFactor(PRESET_COLORS[preset] || PRESET_COLORS.skin)
    .setMetallicFactor(0)
    .setRoughnessFactor(0.75);
  const primitive = document
    .createPrimitive()
    .setAttribute('POSITION', position)
    .setAttribute('NORMAL', normal)
    .setIndices(indices)
    .setMaterial(material);
  const mesh = document.createMesh('ct-surface').addPrimitive(primitive);
  const node = document.createNode('ct-surface').setMesh(mesh);
  document.createScene('scene').addChild(node);

  const io = new NodeIO();
  const glb = await io.writeBinary(document);
  return Buffer.from(glb);
}
