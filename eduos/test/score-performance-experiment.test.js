import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { scoreExperiment } from "../scripts/score-performance-experiment.js";

function evidence() {
  const contract = { scenario: "synthetic-badge", benchmarkSha256: "a".repeat(64),
    fixtureSha256: "b".repeat(64), environmentSha256: "c".repeat(64) };
  return { baseline: { ...contract, commit: "a".repeat(40), milliseconds: [100, 98, 101, 99, 100, 101, 102] },
    candidate: { ...contract, commit: "b".repeat(40), milliseconds: [91, 90, 91, 92, 89, 93, 91] } };
}

test("repeatable gain is promising, never approved", () => {
  const result = scoreExperiment(evidence());
  assert.equal(result.outcome, "promising-for-review");
  assert.equal(result.manualReviewRequired, true);
  assert.equal(result.baselineMedianMs, 100);
  assert.equal(result.candidateMedianMs, 91);
  assert.equal(result.fasterPairs, 7);
});

test("rejects negligible gains", () => {
  const x = evidence();
  x.candidate.milliseconds = x.baseline.milliseconds.map(ms => ms * .99);
  assert.ok(scoreExperiment(x).reasons.includes("median improvement under 5%"));
});

test("rejects a faster median hiding a severe tail regression", () => {
  const x = evidence();
  x.candidate.milliseconds[6] = 150;
  assert.ok(scoreExperiment(x).reasons.includes("worst sample regressed over 10%"));
});

test("rejects inconsistent pairs even with a faster median", () => {
  const x = evidence();
  x.candidate.milliseconds = [50, 50, 50, 50, 101, 102, 103];
  assert.ok(scoreExperiment(x).reasons.includes("fewer than 70% of pairs improved"));
});

test("rejects mismatched experiment contracts", () => {
  for (const field of ["scenario", "benchmarkSha256", "fixtureSha256", "environmentSha256", "commit"]) {
    const x = evidence();
    x.candidate[field] = field === "commit" ? x.baseline.commit : field === "scenario" ? "other" : "d".repeat(64);
    assert.throws(() => scoreExperiment(x));
  }
});

test("rejects cherry-picked or malformed measurements", () => {
  for (const samples of [[1], [1, 2, 3, 4, 5, 6, 7, 8], [1, 2, 3, 4, 5, 6, NaN],
    [1, 2, 3, 4, 5, 6, -1], [1, 2, 3, 4, 5, 6, "7"], [1, 2, 3, 4, 5, 6, Infinity]]) {
    const x = evidence();
    x.candidate.milliseconds = samples;
    assert.throws(() => scoreExperiment(x));
  }
});

test("CLI distinguishes promising, rejected and invalid evidence", t => {
  const root = mkdtempSync(join(tmpdir(), "eduos-experiment-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "evidence.json");
  const script = fileURLToPath(new URL("../scripts/score-performance-experiment.js", import.meta.url));
  const run = data => {
    writeFileSync(file, JSON.stringify(data));
    return spawnSync(process.execPath, [script, file], { encoding: "utf8" });
  };
  const x = evidence();
  const good = run(x);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).manualReviewRequired, true);
  x.candidate.milliseconds = x.baseline.milliseconds;
  assert.equal(run(x).status, 1);
  const invalid = run({});
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, "");
});
