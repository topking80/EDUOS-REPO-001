// Conservative offline staging preflight, not a decoder or a glTF validator.
// Only the narrow static, embedded-resource subset is accepted.
import { extname } from "node:path";

const MiB = 1024 * 1024;
const MAX_PIXELS = 4 * 1024 * 1024;
const MAX_DIM = 4096;
const MAX_TRIANGLES = 5000;
export class VisualRefused extends Error {}
const refuse = reason => { throw new VisualRefused(reason); };
const need = (condition, reason = "Malformed or unsupported visual data") => {
  if (!condition) refuse(reason);
};
const int = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const list = (value, max, min = 0) => {
  need(Array.isArray(value) && value.length >= min && value.length <= max, "Visual structure exceeds the supported subset");
  return value;
};
const at = (items, index) => {
  need(int(index, 0, items.length - 1), "Visual index is out of bounds");
  return items[index];
};
function dimensions(width, height) {
  need(int(width, 1, MAX_DIM) && int(height, 1, MAX_DIM) && width * height <= MAX_PIXELS,
    "Artwork dimensions exceed the visual budget");
  return { width, height };
}

function png(bytes) {
  need(bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    "PNG signature is invalid");
  let pos = 8, size, data = false, end = false, chunks = 0;
  while (pos + 12 <= bytes.length) {
    need(++chunks <= 256, "PNG has too many chunks");
    const length = bytes.readUInt32BE(pos), type = bytes.toString("ascii", pos + 4, pos + 8);
    need(length <= bytes.length - pos - 12, "PNG chunk is truncated");
    if (!size) {
      need(type === "IHDR" && length === 13, "Expected PNG IHDR");
      size = dimensions(bytes.readUInt32BE(pos + 8), bytes.readUInt32BE(pos + 12));
      need(bytes[pos + 18] === 0 && bytes[pos + 19] === 0 && bytes[pos + 20] <= 1, "Unsupported PNG header");
    } else {
      // A small still-art subset, with no metadata, APNG, or unknown chunks.
      need(["PLTE", "tRNS", "IDAT", "IEND", "sRGB", "gAMA", "cHRM"].includes(type),
        "PNG contains unsupported chunks; re-export as a clean still");
      if (type === "IDAT") data ||= length > 0;
      if (type === "IEND") {
        need(length === 0 && data && pos + 12 === bytes.length, "PNG end is invalid");
        end = true;
        break;
      }
    }
    pos += length + 12;
  }
  need(end, "PNG has no complete end");
  return size;
}

function jpeg(bytes) {
  need(bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9, "JPEG boundary is invalid");
  let pos = 2, size, segments = 0;
  while (pos < bytes.length - 2) {
    need(++segments <= 256 && bytes[pos++] === 0xff, "JPEG marker is invalid");
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    need(pos + 2 <= bytes.length && marker !== 0xd9, "JPEG segment is truncated");
    const n = bytes.readUInt16BE(pos);
    need(n >= 2 && pos + n <= bytes.length - 2, "JPEG segment is truncated");
    if (marker === 0xc0 || marker === 0xc2) {
      need(!size && n >= 8 && bytes[pos + 2] === 8, "Unsupported JPEG frame");
      size = dimensions(bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3));
      need([1, 3].includes(bytes[pos + 7]), "Unsupported JPEG color format");
    } else if (marker === 0xda) {
      need(size && pos + n < bytes.length - 2, "JPEG has no supported image scan");
      return size; // Do not decode entropy data.
    } else {
      need([0xe0, 0xdb, 0xc4, 0xdd].includes(marker), "JPEG contains unsupported metadata or frame; re-export a clean still");
      if (marker === 0xe0) need(n >= 7 && bytes.toString("ascii", pos + 2, pos + 7) === "JFIF\0", "Unsupported JPEG application header");
    }
    pos += n;
  }
  refuse("JPEG has no supported image scan");
}
function still(bytes, mime) {
  need(bytes.length <= 2 * MiB, "Still artwork exceeds 2 MiB");
  return mime === "image/png" ? png(bytes) : jpeg(bytes);
}

function glb(bytes) {
  need(bytes.length <= 5 * MiB, "GLB exceeds 5 MiB");
  need(bytes.length >= 28 && bytes.readUInt32LE(0) === 0x46546c67 && bytes.readUInt32LE(4) === 2 &&
    bytes.readUInt32LE(8) === bytes.length, "Expected a complete GLB v2 container");
  const jsonLength = bytes.readUInt32LE(12);
  need(jsonLength > 0 && jsonLength <= 256 * 1024 && jsonLength % 4 === 0 &&
    bytes.readUInt32LE(16) === 0x4e4f534a && jsonLength <= bytes.length - 28, "Invalid GLB JSON chunk");
  const binOffset = 20 + jsonLength;
  const binLength = bytes.readUInt32LE(binOffset);
  need(binLength > 0 && binLength % 4 === 0 && bytes.readUInt32LE(binOffset + 4) === 0x004e4942 &&
    binOffset + 8 + binLength === bytes.length, "Expected exactly one embedded GLB BIN chunk");
  let doc;
  try { doc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(20, binOffset))); }
  catch { refuse("Invalid GLB JSON"); }
  need(object(doc) && object(doc.asset) && doc.asset.version === "2.0" &&
    (doc.asset.minVersion === undefined || doc.asset.minVersion === "2.0"), "Unsupported glTF asset version");

  // Refuse every URI, extension, and arbitrary extras, not merely http URLs.
  // No extension-dependent resources, data URIs, external references, or custom payloads.
  const stack = [{ value: doc, depth: 0 }];
  let entries = 0;
  while (stack.length) {
    const { value, depth } = stack.pop();
    need(++entries <= 20000 && depth <= 32, "Visual JSON structure exceeds the budget");
    if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        need(!["uri", "extensions", "extras", "__proto__", "constructor", "prototype"].includes(key),
          "GLB must be self-contained without extensions or custom metadata");
        if (key === "extensionsUsed" || key === "extensionsRequired")
          need(Array.isArray(child) && !child.length, "GLB extensions are not supported");
        stack.push({ value: child, depth: depth + 1 });
      }
    }
  }
  for (const key of ["animations", "skins"]) need(doc[key] === undefined || (Array.isArray(doc[key]) && !doc[key].length),
    "Only static GLB objects are supported in this preflight");

  const buffers = list(doc.buffers, 1, 1);
  need(object(buffers[0]) && int(buffers[0].byteLength, 1, binLength) &&
    binLength - buffers[0].byteLength <= 3, "GLB buffer length does not match embedded data");
  const views = list(doc.bufferViews, 256, 1);
  for (const view of views) {
    need(object(view) && view.buffer === 0 && int(view.byteOffset ?? 0, 0, buffers[0].byteLength) &&
      int(view.byteLength, 1, buffers[0].byteLength - (view.byteOffset ?? 0)) &&
      (view.byteStride === undefined || (int(view.byteStride, 4, 252) && view.byteStride % 4 === 0)),
      "GLB buffer view is out of bounds");
  }
  const accessors = list(doc.accessors, 256, 1);
  const componentBytes = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]]);
  const typeCount = new Map([["SCALAR", 1], ["VEC2", 2], ["VEC3", 3], ["VEC4", 4]]);
  for (const a of accessors) {
    need(object(a) && a.sparse === undefined && componentBytes.has(a.componentType) && typeCount.has(a.type) &&
      int(a.count, 1, MAX_TRIANGLES * 3), "GLB accessor is outside static mesh limits");
    const v = at(views, a.bufferView), elementBytes = componentBytes.get(a.componentType) * typeCount.get(a.type);
    const stride = v.byteStride ?? elementBytes, offset = a.byteOffset ?? 0;
    need(int(offset, 0, v.byteLength) && stride >= elementBytes &&
      offset + (a.count - 1) * stride + elementBytes <= v.byteLength, "GLB accessor is out of bounds");
  }
  const images = list(doc.images ?? [], 8);
  let texturePixels = 0;
  for (const image of images) {
    need(object(image) && ["image/png", "image/jpeg"].includes(image.mimeType), "Only embedded PNG/JPEG textures are supported");
    const v = at(views, image.bufferView), pos = binOffset + 8 + (v.byteOffset ?? 0);
    const { width, height } = still(bytes.subarray(pos, pos + v.byteLength), image.mimeType);
    texturePixels += width * height;
    need(texturePixels <= MAX_PIXELS, "GLB texture pixels exceed the budget");
  }
  const meshes = list(doc.meshes, 32, 1);
  const meshTriangles = meshes.map(mesh => {
    need(object(mesh) && mesh.weights === undefined, "Morph weights are not supported");
    let total = 0;
    for (const primitive of list(mesh.primitives, 32, 1)) {
      need(object(primitive) && (primitive.mode ?? 4) === 4 && primitive.targets === undefined &&
        object(primitive.attributes), "Only static triangle primitives are supported");
      const position = at(accessors, primitive.attributes.POSITION);
      need(position.type === "VEC3" && position.componentType === 5126, "Expected float VEC3 positions");
      for (const index of Object.values(primitive.attributes)) need(at(accessors, index).count === position.count, "GLB vertex counts differ");
      const index = primitive.indices === undefined ? null : at(accessors, primitive.indices);
      if (index) need(index.type === "SCALAR" && [5121, 5123, 5125].includes(index.componentType), "Unsupported GLB triangle indices");
      const count = index?.count ?? position.count;
      need(count % 3 === 0, "Triangle element count is incomplete");
      total += count / 3;
      need(total <= MAX_TRIANGLES, "GLB triangle budget exceeded");
    }
    return total;
  });
  need(meshTriangles.reduce((sum, n) => sum + n, 0) <= MAX_TRIANGLES, "GLB triangle budget exceeded");
  const nodes = list(doc.nodes, 128, 1), scenes = list(doc.scenes, 1, 1);
  need(doc.scene === undefined || doc.scene === 0, "Only one static scene is supported");
  need(object(scenes[0]), "Invalid GLB scene");
  const visited = new Set();
  let triangles = 0;
  const walk = index => {
    const node = at(nodes, index);
    need(object(node) && !visited.has(index) && node.skin === undefined && node.weights === undefined,
      "GLB scene has shared/cyclic nodes or unsupported skin/morph data");
    visited.add(index);
    if (node.mesh !== undefined) triangles += at(meshTriangles, node.mesh);
    need(triangles <= MAX_TRIANGLES, "GLB instanced triangle budget exceeded");
    for (const child of list(node.children ?? [], 128)) walk(child);
  };
  for (const index of list(scenes[0].nodes, 128, 1)) walk(index);
  need(triangles > 0 && visited.size === nodes.length, "GLB has no geometry or contains unused scene nodes");
  return { kind: "static-glb", triangles, texturePixels };
}

export function inspectVisualAsset(name, bytes) {
  const ext = extname(name).toLowerCase();
  if (ext === ".glb") return glb(bytes);
  need([".png", ".jpg", ".jpeg"].includes(ext), "Visual preflight accepts only static GLB, PNG and JPEG");
  return { kind: "still", ...still(bytes, ext === ".png" ? "image/png" : "image/jpeg") };
}
