// Developer-only dry run for reviewed instructional media. Does not copy,
// publish, fetch URLs, or certify rights or the safety of a media payload.
import { createHash } from "node:crypto";
import { lstatSync, openSync, readSync, closeSync, fstatSync, realpathSync, constants } from "node:fs";
import { resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectVisualAsset, VisualRefused } from "./inspect-visual-asset.js";

const LIMIT = 20 * 1024 * 1024;
const TOTAL = 128 * 1024 * 1024;
const sha256 = /^[a-f0-9]{64}$/;
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const segment = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const formats = new Set([".png", ".jpg", ".jpeg", ".webp", ".mp4", ".wav", ".glb", ".pdf"]);
const motionFiles = new Set(["motion-manifest.json", "captions.vtt", "transcript.txt"]);
const rights = new Set(["original", "public-domain", "CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0"]);
class Refused extends Error {}
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const text = value => typeof value === "string" && value.trim() === value && value.length > 0 &&
  value.length <= 500 && !/[\u0000-\u001f\u007f]/u.test(value);

function source(value) {
  if (!text(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}
function boundedFile(path, limit) {
  const found = lstatSync(path);
  if (!found.isFile() || found.isSymbolicLink() || found.nlink !== 1 || found.size < 1 || found.size > limit)
    throw new Refused("Expected a regular nonempty file without hard links within the size limit");
  if (realpathSync(path) !== path) throw new Refused("Use canonical local paths, without symbolic links");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.dev !== found.dev || before.ino !== found.ino ||
        before.size !== found.size || before.nlink !== 1 ||
        before.mtimeMs !== found.mtimeMs || before.ctimeMs !== found.ctimeMs)
      throw new Refused("File changed before read");
    const data = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < data.length) {
      const count = readSync(fd, data, offset, data.length - offset, null);
      if (!count) throw new Refused("File shortened during read");
      offset += count;
    }
    const extra = readSync(fd, Buffer.alloc(1), 0, 1, null);
    const after = fstatSync(fd);
    if (extra || after.size !== before.size || after.nlink !== 1 ||
        after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs)
      throw new Refused("File changed during read");
    return data;
  } finally { closeSync(fd); }
}
function assetPath(root, name) {
  if (typeof name !== "string" || name.length > 240 ||
      !name.split("/").every(part => segment.test(part)) ||
      (!formats.has(extname(name).toLowerCase()) && !motionFiles.has(name))) throw new Refused("Unsupported relative media path");
  const parts = name.split("/");
  let result = root;
  for (const [i, part] of parts.entries()) {
    result = resolve(result, part);
    const entry = lstatSync(result);
    if (entry.isSymbolicLink() || (i < parts.length - 1 && !entry.isDirectory()))
      throw new Refused("Symbolic links and non-directory parents are not allowed");
  }
  return result;
}

export function verifyLessonAssetManifest(rootPath, manifest, { visual = false } = {}) {
  const root = resolve(rootPath);
  const base = lstatSync(root);
  if (!base.isDirectory() || base.isSymbolicLink() || realpathSync(root) !== root)
    throw new Refused("Use a canonical local staging directory without symbolic links");
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) ||
      manifest.version !== 1 || !Array.isArray(manifest.assets) ||
      manifest.assets.length < 1 || manifest.assets.length > 100 ||
      Object.keys(manifest).some(key => !["version", "assets"].includes(key)))
    throw new Refused("Expected version 1 manifest with 1–100 assets");
  const ids = new Set(), paths = new Set(), checked = [];
  let totalBytes = 0;
  for (const item of manifest.assets) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        Object.keys(item).some(key => !["id", "path", "sha256", "rights", "sourceUrl", "attribution", "reviewReference"].includes(key)) ||
        typeof item.id !== "string" || !idPattern.test(item.id) ||
        typeof item.path !== "string" || typeof item.sha256 !== "string" || !sha256.test(item.sha256) ||
        !rights.has(item.rights) || !text(item.attribution) || !text(item.reviewReference) ||
        (item.rights === "original" ? item.sourceUrl !== null : !source(item.sourceUrl)))
      throw new Refused("Invalid asset metadata or incomplete rights-review evidence");
    const pathKey = item.path.toLowerCase();
    if (ids.has(item.id) || paths.has(pathKey)) throw new Refused("Duplicate asset ID or path");
    ids.add(item.id); paths.add(pathKey);
    const bytes = boundedFile(assetPath(root, item.path), Math.min(LIMIT, TOTAL - totalBytes));
    if (hash(bytes) !== item.sha256) throw new Refused("Asset checksum does not match reviewed manifest");
    totalBytes += bytes.length;
    const entry = { id: item.id, sha256: item.sha256, bytes: bytes.length };
    if (visual) entry.visual = inspectVisualAsset(item.path, bytes);
    checked.push(entry);
  }
  if (visual) for (const entry of checked) {
    if (entry.visual.kind === "static-glb" && !checked.some(still => still.id === entry.id + "-still" && still.visual.kind === "still"))
      throw new Refused("Each static GLB needs a reviewed still with the model ID plus -still");
  }
  return { version: 1, checked, totalBytes, rightsVerified: false, mediaSafetyVerified: false,
    publicationAuthorized: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const visual = args[0] === "--visual";
    if (visual) args.shift();
    if (args.length !== 2) throw new Refused("Usage: node verify-lesson-asset-manifest.js [--visual] staging-directory manifest.json");
    const manifest = JSON.parse(boundedFile(resolve(args[1]), 128 * 1024).toString("utf8"));
    console.log(JSON.stringify(verifyLessonAssetManifest(args[0], manifest, { visual })));
  } catch (error) {
    // Do not log local filenames, paths, manifest values or other private content.
    console.error("Lesson asset manifest refused:", error instanceof SyntaxError ? "Invalid JSON" :
      error instanceof Refused || error instanceof VisualRefused ? error.message : "Local input could not be read safely");
    process.exitCode = 1;
  }
}
