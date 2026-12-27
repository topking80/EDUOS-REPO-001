import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const input = readFileSync(new URL("../scripts/mascot-preview-fixture.json", import.meta.url));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function run(name, bytes, ...args) {
  const script = fileURLToPath(new URL("../scripts/" + name, import.meta.url));
  return spawnSync(process.execPath, [script, ...args], { input: bytes, timeout: 10000 });
}
const credit = (bytes, ...args) => run("mascot-review-notes.js", bytes, "--frame-credit", ...args);

test("MSW-06 draft credits bind the original scene and exact emitted SVG bytes separately", () => {
  const first = credit(input, "3");
  assert.equal(first.status, 0, first.stderr.toString());
  assert.deepEqual(first.stdout, credit(input, "3").stdout);
  const frame = run("verify-mascot-preview.js", input, "--frame", "3");
  assert.equal(frame.status, 0);
  const receipt = JSON.parse(first.stdout);
  assert.deepEqual(receipt, {
    status: "draft-awaiting-human-review",
    attribution: "EduOS Mascot Wars fictional scene (#1041) and geometric preview (#1113)",
    sourceSha256: hash(input), beat: 3, svgSha256: hash(frame.stdout), svgBytes: frame.stdout.length,
    rightsVerified: false, mediaSafetyVerified: false, publicationAuthorized: false
  });
  assert.notEqual(receipt.svgSha256, hash(Buffer.concat([frame.stdout, Buffer.from(" ")])));
  const next = JSON.parse(credit(input, "4").stdout);
  assert.equal(next.sourceSha256, receipt.sourceSha256);
  assert.notEqual(next.svgSha256, receipt.svgSha256);
});

test("MSW-06 never transfers the credit to a different valid scene or accepts overrides", () => {
  const changed = JSON.parse(input);
  changed.beats[1].prop = "none";
  const other = Buffer.from(JSON.stringify(changed));
  assert.equal(run("verify-mascot-preview.js", other).status, 0);
  for (const result of [credit(other, "3"), credit(Buffer.concat([input, Buffer.from(" ")]), "3"),
    credit(input), credit(input, "0"), credit(input, "7"), credit(input, "03"),
    credit(input, "3", "--approve"), credit(Buffer.from("private"), "1")]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout.length, 0);
    assert.doesNotMatch(result.stderr.toString(), /private|sha256/i);
  }
});
