import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectVisualAsset } from "../scripts/inspect-visual-asset.js";
import { verifyLessonAssetManifest } from "../scripts/verify-lesson-asset-manifest.js";

// Original geometry, not a downloaded model or a pupil likeness.
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4H8AAAAASUVORK5CYII=", "base64");
// A locally generated, plain 4×3 JFIF artwork fixture.
const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAADAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDDooor6g+dP//Z", "base64");
const positions = Buffer.alloc(36);
[0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, i) => positions.writeFloatLE(value, 4 * i));
const document = () => ({
  asset: { version: "2.0" }, buffers: [{ byteLength: 36 }],
  bufferViews: [{ buffer: 0, byteLength: 36 }],
  accessors: [{ bufferView: 0, componentType: 5126, type: "VEC3", count: 3, min: [0, 0, 0], max: [1, 1, 0] }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
});
function pack(doc, binary = positions) {
  const raw = Buffer.from(JSON.stringify(doc)), json = Buffer.alloc(Math.ceil(raw.length / 4) * 4, 0x20);
  raw.copy(json);
  const bin = Buffer.alloc(Math.ceil(binary.length / 4) * 4); binary.copy(bin);
  const out = Buffer.alloc(28 + json.length + bin.length);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(json.length, 12); out.writeUInt32LE(0x4e4f534a, 16); json.copy(out, 20);
  out.writeUInt32LE(bin.length, 20 + json.length); out.writeUInt32LE(0x004e4942, 24 + json.length);
  bin.copy(out, 28 + json.length);
  return out;
}
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function stage(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "visual-preflight-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const item = (id, path, bytes, rights = "original") => {
    writeFileSync(join(root, path), bytes);
    return { id, path, sha256: sha(bytes), rights,
      sourceUrl: rights === "original" ? null : "https://example.test/reviewed-model",
      attribution: "Synthetic fixture; no real vendor asset", reviewReference: "Synthetic review record" };
  };
  return { root, item };
}

test("static original GLB and reviewed raster still pass the optional intake, not publishing", t => {
  const { root, item } = stage(t);
  const model = item("triangle", "triangle.glb", pack(document()), "CC0-1.0");
  const still = item("triangle-still", "triangle.png", pixel);
  const result = verifyLessonAssetManifest(root, { version: 1, assets: [model, still] }, { visual: true });
  assert.deepEqual(result.checked.map(x => x.visual), [
    { kind: "static-glb", triangles: 1, texturePixels: 0 },
    { kind: "still", width: 1, height: 1 },
  ]);
  assert.equal(result.rightsVerified, false);
  assert.equal(result.mediaSafetyVerified, false);
  assert.equal(result.publicationAuthorized, false);
});

test("GLB requires a matching reviewed still; standalone original still is allowed", t => {
  const { root, item } = stage(t);
  const model = item("triangle", "triangle.glb", pack(document()));
  const still = item("other-still", "triangle.png", pixel);
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [model, still] }, { visual: true }), /reviewed still/);
  assert.equal(verifyLessonAssetManifest(root, { version: 1, assets: [still] }, { visual: true }).checked[0].visual.kind, "still");
});

test("refuse URI, extension, arbitrary extras, malformed container and version", () => {
  for (const change of [
    d => d.buffers[0].uri = "https://example.test/file.bin",
    d => d.images = [{ uri: "data:image/png;base64,abc" }],
    d => d.materials = [{ extensions: { UNKNOWN: {} } }],
    d => d.extensionsUsed = ["KHR_texture_basisu"],
    d => d.nodes[0].extras = { note: "external content" },
    d => d.asset.version = "1.0",
  ]) { const d = document(); change(d); assert.throws(() => inspectVisualAsset("x.glb", pack(d))); }
  const truncated = pack(document()).subarray(0, -1);
  assert.throws(() => inspectVisualAsset("x.glb", truncated), /GLB/);
  const malformed = pack(document()); malformed.writeUInt32LE(0, 16);
  assert.throws(() => inspectVisualAsset("x.glb", malformed), /JSON chunk/);
  const brokenJson = pack(document()); brokenJson[20] = 0xff;
  assert.throws(() => inspectVisualAsset("x.glb", brokenJson), /Invalid GLB JSON/);
});

test("embedded PNG textures are bounded and no URI is fetched", () => {
  const d = document(), bin = Buffer.concat([positions, pixel]);
  d.buffers[0].byteLength = bin.length;
  d.bufferViews.push({ buffer: 0, byteOffset: positions.length, byteLength: pixel.length });
  d.images = [{ bufferView: 1, mimeType: "image/png" }];
  assert.equal(inspectVisualAsset("x.glb", pack(d, bin)).texturePixels, 1);
  d.images[0].mimeType = "image/jpeg";
  assert.throws(() => inspectVisualAsset("x.glb", pack(d, bin)), /JPEG/);
  d.images[0].mimeType = "image/png";
  d.bufferViews[1].byteLength += 4;
  assert.throws(() => inspectVisualAsset("x.glb", pack(d, bin)), /buffer view/);
});

test("static scene rejects cycles, duplicate instances, invalid accessor bounds and animation", () => {
  for (const edit of [
    d => d.nodes[0].children = [0],
    d => d.scenes[0].nodes = [0, 0],
    d => d.accessors[0].count = 4,
    d => d.animations = [{}],
    d => d.skins = [{}],
    d => d.meshes[0].primitives[0].mode = 1,
  ]) { const d = document(); edit(d); assert.throws(() => inspectVisualAsset("x.glb", pack(d))); }
  const large = document(), bin = Buffer.alloc(150 * 3 * 12);
  large.buffers[0].byteLength = bin.length;
  large.bufferViews[0].byteLength = bin.length;
  large.accessors[0].count = 450;
  large.nodes = Array.from({ length: 34 }, () => ({ mesh: 0 }));
  large.scenes[0].nodes = large.nodes.map((_, i) => i);
  assert.throws(() => inspectVisualAsset("x.glb", pack(large, bin)), /instanced triangle budget/);
});

test("clean JPEG artwork and embedded JPEG texture pass the static preflight", () => {
  assert.deepEqual(inspectVisualAsset("art.jpg", jpeg), { kind: "still", width: 4, height: 3 });
  const d = document(), bin = Buffer.concat([positions, jpeg]);
  d.buffers[0].byteLength = bin.length;
  d.bufferViews.push({ buffer: 0, byteOffset: positions.length, byteLength: jpeg.length });
  d.images = [{ bufferView: 1, mimeType: "image/jpeg" }];
  assert.equal(inspectVisualAsset("art.glb", pack(d, bin)).texturePixels, 12);
  const metadata = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 4, 1, 2]), jpeg.subarray(2)]);
  assert.throws(() => inspectVisualAsset("art.jpg", metadata), /metadata/);
});

test("still preflight refuses spoofed formats, dimensions over budget, incomplete PNG and unsupported media", () => {
  assert.throws(() => inspectVisualAsset("x.png", Buffer.from("not an image")), /PNG/);
  const oversized = Buffer.from(pixel); oversized.writeUInt32BE(4097, 16);
  assert.throws(() => inspectVisualAsset("x.png", oversized), /dimensions/);
  assert.throws(() => inspectVisualAsset("x.png", pixel.subarray(0, -1)), /PNG/);
  assert.throws(() => inspectVisualAsset("x.jpg", pixel), /JPEG/);
  assert.throws(() => inspectVisualAsset("x.webp", pixel), /accepts only/);
  assert.throws(() => inspectVisualAsset("x.glb", Buffer.alloc(5 * 1024 * 1024 + 1)), /5 MiB/);
});

test("visual mode retains rights and checksum gates; default hash-only command remains compatible", t => {
  const { root, item } = stage(t);
  const still = item("art", "art.png", pixel);
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [{ ...still, rights: "CC-BY-NC-4.0" }] }, { visual: true }), /metadata/);
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [{ ...still, sha256: "0".repeat(64) }] }, { visual: true }), /checksum/);
  const notDecoded = item("legacy", "legacy.png", Buffer.from("legacy opaque media"));
  assert.equal(verifyLessonAssetManifest(root, { version: 1, assets: [notDecoded] }).checked.length, 1);
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [notDecoded] }, { visual: true }), /PNG/);
});

test("CLI visual mode fails closed with no stdout, no paths, and retains publication flags", t => {
  const { root, item } = stage(t);
  const manifest = join(root, "manifest.json");
  const cli = fileURLToPath(new URL("../scripts/verify-lesson-asset-manifest.js", import.meta.url));
  const valid = item("art", "art.png", pixel);
  writeFileSync(manifest, JSON.stringify({ version: 1, assets: [valid] }));
  let r = spawnSync(process.execPath, [cli, "--visual", root, manifest], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).publicationAuthorized, false);
  const invalid = item("bad-model", "private-name.glb", pack(document()));
  writeFileSync(manifest, JSON.stringify({ version: 1, assets: [invalid] }));
  r = spawnSync(process.execPath, [cli, "--visual", root, manifest], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /reviewed still/);
  assert.doesNotMatch(r.stderr, /private-name|visual-preflight-/);
});
