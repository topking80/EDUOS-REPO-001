// Developer-only comparator for paired latency observations. It never executes
// candidates, runs a test suite, or grants permission to retain or publish code.
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const FIELDS = ["benchmarkSha256", "fixtureSha256", "environmentSha256"];

function validRun(run) {
  return run && COMMIT.test(run.commit ?? "") &&
    typeof run.commit === "string" &&
    typeof run.scenario === "string" && /^[a-z0-9-]{1,80}$/.test(run.scenario) &&
    FIELDS.every(field => typeof run[field] === "string" && HASH.test(run[field])) &&
    Array.isArray(run.milliseconds) && run.milliseconds.length >= 7 &&
    run.milliseconds.length <= 30 &&
    run.milliseconds.every(n => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 1e9);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function scoreExperiment(evidence) {
  const { baseline, candidate } = evidence ?? {};
  if (!validRun(baseline) || !validRun(candidate) || baseline.commit === candidate.commit ||
      baseline.scenario !== candidate.scenario ||
      FIELDS.some(field => baseline[field] !== candidate[field]) ||
      baseline.milliseconds.length !== candidate.milliseconds.length) {
    throw new Error("Expected distinct commits and 7–30 matched pairs with the same benchmark, fixture, environment and scenario.");
  }
  const pairs = baseline.milliseconds.length;
  const baseMedian = median(baseline.milliseconds);
  const newMedian = median(candidate.milliseconds);
  const baseWorst = Math.max(...baseline.milliseconds);
  const newWorst = Math.max(...candidate.milliseconds);
  const fasterPairs = candidate.milliseconds.filter((ms, i) => ms < baseline.milliseconds[i]).length;
  const reasons = [];
  if (newMedian > baseMedian * 0.95) reasons.push("median improvement under 5%");
  if (newWorst > baseWorst * 1.10) reasons.push("worst sample regressed over 10%");
  if (fasterPairs < Math.ceil(pairs * 0.7)) reasons.push("fewer than 70% of pairs improved");
  return { scenario: baseline.scenario, baselineCommit: baseline.commit, candidateCommit: candidate.commit,
    pairs, baselineMedianMs: baseMedian, candidateMedianMs: newMedian,
    improvementPercent: (1 - newMedian / baseMedian) * 100,
    baselineWorstMs: baseWorst, candidateWorstMs: newWorst, fasterPairs,
    outcome: reasons.length ? "reject" : "promising-for-review", reasons,
    manualReviewRequired: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Supply one evidence JSON file.");
    const file = statSync(process.argv[2]);
    if (!file.isFile() || file.size > 64 * 1024)
      throw new Error("Supply a regular evidence JSON file, at most 64 KiB.");
    const result = scoreExperiment(JSON.parse(readFileSync(process.argv[2], "utf8")));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.outcome === "reject" ? 1 : 0;
  } catch (error) {
    console.error("Invalid performance evidence:", error.message);
    process.exitCode = 2;
  }
}
