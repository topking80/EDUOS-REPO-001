import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, linkSync, realpathSync, rmSync, readFileSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyLessonAssetManifest } from "../scripts/verify-lesson-asset-manifest.js";

const bytes = Buffer.from("synthetic media bytes; format and rights are not certified");
const sha256 = createHash("sha256").update(bytes).digest("hex");

function fixture(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "lesson-asset-manifest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "stage");
  mkdirSync(join(root, "media"), { recursive: true });
  writeFileSync(join(root, "media", "lesson.png"), bytes);
  const item = { id: "lesson", path: "media/lesson.png", sha256,
    rights: "original", sourceUrl: null, attribution: "Synthetic fixture",
    reviewReference: "Example review only" };
  return { dir, root, item, manifest: { version: 1, assets: [item] } };
}

test("reviewed bytes are checked without copying or authorizing publication", t => {
  const { root, manifest } = fixture(t);
  const result = verifyLessonAssetManifest(root, manifest);
  assert.deepEqual(result.checked, [{ id: "lesson", sha256, bytes: bytes.length }]);
  assert.equal(result.totalBytes, bytes.length);
  assert.equal(result.rightsVerified, false);
  assert.equal(result.mediaSafetyVerified, false);
  assert.equal(result.publicationAuthorized, false);
  assert.deepEqual(readFileSync(join(root, "media", "lesson.png")), bytes);
});

test("reject missing provenance, restricted rights, unexpected fields and unsafe source URLs", t => {
  const { root, item } = fixture(t);
  for (const edit of [
    { reviewReference: "" }, { attribution: "" }, { rights: "CC-BY-NC-4.0" },
    { rights: "CC-BY-4.0", sourceUrl: null }, { rights: "CC0-1.0", sourceUrl: "http://example.org" },
    { rights: "CC0-1.0", sourceUrl: "https://user:secret@example.org" },
    { rights: "CC0-1.0", sourceUrl: "https://example.org\n" },
    { rights: "original", sourceUrl: "https://example.org" }, { verified: true },
  ]) {
    assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [{ ...item, ...edit }] }),
      /metadata|evidence/);
  }
  const allowed = { ...item, rights: "CC-BY-4.0", sourceUrl: "https://example.org/original" };
  assert.equal(verifyLessonAssetManifest(root, { version: 1, assets: [allowed] }).rightsVerified, false);
});

test("reject mismatched hashes, duplicate paths/IDs and traversal or executable extensions", t => {
  const { root, item, manifest } = fixture(t);
  for (const path of ["../other.png", "/tmp/test.png", "media/../lesson.png", "media\\lesson.png",
    "media//lesson.png", "media/.hidden.png", "media/lesson.html", "media/lesson.js",
    "lesson.json", "media/captions.vtt", "notes.txt"]) {
    assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [{ ...item, path }] }),
      /relative media path/);
  }
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [item, { ...item, id: "other" }] }), /Duplicate/);
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [item, { ...item, path: "other.png" }] }), /Duplicate/);
  writeFileSync(join(root, "media", "lesson.png"), "changed");
  assert.throws(() => verifyLessonAssetManifest(root, manifest), /checksum/);
});

test("reject symlinks at both file and directory boundaries", t => {
  const { dir, root, item } = fixture(t);
  const outside = join(dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "outside.png"), bytes);
  symlinkSync(outside, join(root, "external"), "dir");
  symlinkSync(join(outside, "outside.png"), join(root, "media", "alias.png"));
  for (const path of ["external/outside.png", "media/alias.png"]) {
    assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [{ ...item, path }] }),
      /links/);
  }
});

test("reject an empty or oversized payload before reading it", t => {
  const { root, manifest } = fixture(t);
  const file = join(root, "media", "lesson.png");
  truncateSync(file, 0);
  assert.throws(() => verifyLessonAssetManifest(root, manifest), /size limit/);
  truncateSync(file, 20 * 1024 * 1024 + 1);
  assert.throws(() => verifyLessonAssetManifest(root, manifest), /size limit/);
});

test("CLI emits no verified candidate if any asset is refused", t => {
  const { dir, root, manifest } = fixture(t);
  const file = join(dir, "manifest.json");
  const cli = fileURLToPath(new URL("../scripts/verify-lesson-asset-manifest.js", import.meta.url));
  writeFileSync(file, JSON.stringify(manifest));
  const valid = spawnSync(process.execPath, [cli, root, file], { encoding: "utf8" });
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).publicationAuthorized, false);
  manifest.assets.push({ ...manifest.assets[0], id: "bad", path: "absent.png" });
  writeFileSync(file, JSON.stringify(manifest));
  const invalid = spawnSync(process.execPath, [cli, root, file], { encoding: "utf8" });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /manifest refused/);
  assert.doesNotMatch(invalid.stderr, /absent.png|lesson-asset-manifest-/);
});


test("reject hardlinked payloads", t => {
  const { dir, root, item } = fixture(t);
  const outside = join(dir, "original.png");
  writeFileSync(outside, bytes);
  linkSync(outside, join(root, "media", "linked.png"));
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets: [
    { ...item, path: "media/linked.png" },
  ] }), /hard link|regular/);
});

test("reject staging roots reached through an ancestor symlink", t => {
  const { dir, item } = fixture(t);
  const alternate = join(dir, "alias");
  symlinkSync(dir, alternate, "dir");
  assert.throws(() => verifyLessonAssetManifest(join(alternate, "stage"), { version: 1, assets: [item] }),
    /canonical|symbolic|local staging/);
});

test("aggregate byte limit is inclusive and refuses one extra byte", t => {
  const { root, item } = fixture(t);
  const MiB = 1024 * 1024;
  const assets = [];
  const zeros = Buffer.alloc(20 * MiB);
  const fullHash = createHash("sha256").update(zeros).digest("hex");
  const remainderHash = createHash("sha256").update(zeros.subarray(0, 8 * MiB)).digest("hex");
  for (let i = 0; i < 7; i++) {
    const path = "media/chunk-" + i + ".png";
    const file = join(root, path);
    writeFileSync(file, "");
    truncateSync(file, (i < 6 ? 20 : 8) * MiB);
    assets.push({ ...item, id: "chunk-" + i, path, sha256: i < 6 ? fullHash : remainderHash });
  }
  assert.equal(verifyLessonAssetManifest(root, { version: 1, assets }).totalBytes, 128 * MiB);
  truncateSync(join(root, assets[6].path), 8 * MiB + 1);
  assert.throws(() => verifyLessonAssetManifest(root, { version: 1, assets }), /size limit/);
});

test("CLI refuses oversized manifests and hard-linked manifest files without logging paths", t => {
  const { dir, root, manifest } = fixture(t);
  const file = join(dir, "manifest.json");
  const cli = fileURLToPath(new URL("../scripts/verify-lesson-asset-manifest.js", import.meta.url));
  writeFileSync(file, JSON.stringify(manifest));
  const alias = join(dir, "alias.json");
  linkSync(file, alias);
  let result = spawnSync(process.execPath, [cli, root, alias], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /hard link/);
  assert.doesNotMatch(result.stderr, /alias.json/);
  rmSync(alias);
  truncateSync(file, 128 * 1024 + 1);
  result = spawnSync(process.execPath, [cli, root, file], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /size limit/);
  assert.doesNotMatch(result.stderr, /manifest.json/);
});
