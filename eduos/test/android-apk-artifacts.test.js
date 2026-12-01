import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";

// GOV-03 / ANDROID-01: PR #323 committed six debug-signed APKs (~370 MB) and
// then deleted them, leaving the blobs in branch history. Packages are now
// built by .github/workflows/android-apk.yml and kept as workflow artifacts.
const root = new URL("../../", import.meta.url);
const read = rel => fs.readFileSync(new URL(rel, root), "utf8");
const workflow = read(".github/workflows/android-apk.yml");
const gradle = read("eduos/mobile/flutter/android/app/build.gradle");
const BINARY = /\.(apk|aab|ipa|msix|appx|keystore|jks)$/i;

test("no app package or signing key is tracked in Git", t => {
  let files;
  try { files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0"); }
  catch { return t.skip("not a Git checkout"); }
  assert.ok(files.length > 100, "git ls-files returned the repository");
  assert.deepEqual(files.filter(f => BINARY.test(f) || /(^|\/)key\.properties$/.test(f)), []);
});

test(".gitignore keeps packages and signing keys out of Git", () => {
  const ignore = read(".gitignore").split("\n").map(l => l.trim());
  for (const p of ["*.apk", "*.aab", "*.ipa", "*.msix", "*.keystore", "*.jks", "key.properties"]) assert.ok(ignore.includes(p), `.gitignore lacks ${p}`);
});

test("the APK workflow is manual, read-only and never commits", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule):/m);
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  assert.doesNotMatch(workflow, /\bgit (add|commit|push)\b|contents: write|gh release/);
});

test("the APK workflow builds both stores per ABI, verifies, checksums and uploads", () => {
  assert.match(workflow, /flutter pub get --enforce-lockfile/);
  assert.match(workflow, /flutter build apk --release --split-per-abi --dart-define=EDUOS_STORE="\$store"/);
  assert.match(workflow, /stores="play amazon"/);
  for (const abi of ["arm64-v8a", "armeabi-v7a", "x86_64"]) assert.ok(workflow.includes(abi), abi);
  assert.match(workflow, /apksigner" verify --print-certs/);
  assert.match(workflow, /sha256sum -- \*\.apk > SHA256SUMS\.txt/);
  assert.match(workflow, /uses: actions\/upload-artifact@[0-9a-f]{40}/);
  assert.match(workflow, /if-no-files-found: error/);
  assert.match(workflow, /Check free disk space/);
});

test("signing secrets stay on the runner and debug signing is labelled", () => {
  for (const s of ["ANDROID_KEYSTORE_BASE64", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD"]) {
    assert.match(workflow, new RegExp(`\\$\\{\\{ secrets\\.${s} \\}\\}`));
  }
  assert.match(workflow, /keystore="\$RUNNER_TEMP\/eduos-upload\.jks"/, "the keystore is written outside the checkout");
  assert.match(workflow, /if: always\(\)\n\s+run: rm -f android\/key\.properties "\$RUNNER_TEMP\/eduos-upload\.jks"/);
  assert.match(workflow, /label=debug-signed/);
  assert.doesNotMatch(workflow, /echo "\$KEY(STORE)?_PASSWORD"|cat android\/key\.properties/, "secrets are never printed");
});

test("release builds use key.properties when complete, otherwise the debug key", () => {
  assert.match(gradle, /rootProject\.file\("key\.properties"\)/);
  assert.match(gradle, /\["storeFile", "storePassword", "keyAlias", "keyPassword"\]\.every/);
  assert.match(gradle, /signingConfig = hasReleaseKey \? signingConfigs\.release : signingConfigs\.debug/);
  assert.match(read("eduos/mobile/flutter/android/.gitignore"), /^key\.properties$/m);
});
