// ENG-06: structural validation only. This never contacts an agent or GitHub,
// opens a session history, runs a supplied command, or authorizes a merge.
import { readSync } from "node:fs";
import { pathToFileURL } from "node:url";

const hash = x => typeof x === "string" && /^[a-f0-9]{40}$/.test(x) && !/^0+$/.test(x);
const id = x => Number.isSafeInteger(x) && x > 0;
const checkName = x => typeof x === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(x);
const exact = (x, keys) => x !== null && typeof x === "object" && !Array.isArray(x) &&
  Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const unique = xs => new Set(xs).size === xs.length;
const conclusions = new Set(["success", "failure", "cancelled", "skipped", "queued",
  "in_progress", "neutral", "timed_out", "action_required", "stale", "unknown"]);
const repository = "topking80/EDUOS-REPO-001";

export function validateAgentHandoff(record, expected) {
  const errors = [];
  const hold = code => errors.push(code);
  if (!exact(expected, ["pr", "base", "head", "requiredChecks"]) ||
      !id(expected.pr) || !hash(expected.base) || !hash(expected.head) ||
      expected.base === expected.head || !Array.isArray(expected.requiredChecks) ||
      expected.requiredChecks.length < 1 || expected.requiredChecks.length > 32 ||
      !expected.requiredChecks.every(checkName) || !unique(expected.requiredChecks))
    return ["INVALID_EXPECTED_SCOPE"];

  if (!exact(record, ["schemaVersion", "repository", "pr", "base", "head", "lead", "reviewer", "verifier"]) ||
      record.schemaVersion !== 1 || record.repository !== repository)
    return ["INVALID_RECORD"];
  if (record.pr !== expected.pr || record.base !== expected.base || record.head !== expected.head)
    hold("STALE_OR_WRONG_SCOPE");

  for (const [role, agent] of [["lead", "grok"], ["reviewer", "claude"], ["verifier", "eddy"]]) {
    const entry = record[role];
    const keys = ["agent", "head", "verdict", "unresolvedCount"];
    if (role === "verifier") keys.push("checks");
    if (!exact(entry, keys) || entry.agent !== agent || entry.head !== expected.head ||
        !["pass", "hold", "unknown"].includes(entry.verdict) ||
        !Number.isSafeInteger(entry.unresolvedCount) || entry.unresolvedCount < 0) {
      hold("INVALID_" + role.toUpperCase());
      continue;
    }
    if (entry.verdict !== "pass" || entry.unresolvedCount !== 0) hold(role.toUpperCase() + "_NOT_CLEAR");
  }

  const checks = record.verifier?.checks;
  if (!Array.isArray(checks) || checks.length < 1 || checks.length > 32) {
    hold("MISSING_OR_INVALID_CHECKS");
    return errors;
  }
  const seen = new Set(), jobs = new Set(), successful = new Set();
  for (const check of checks) {
    if (!exact(check, ["name", "head", "runId", "jobId", "conclusion"]) ||
        !checkName(check.name) || check.head !== expected.head ||
        !id(check.runId) || !id(check.jobId) || !conclusions.has(check.conclusion)) {
      hold("INVALID_CHECK");
      continue;
    }
    if (seen.has(check.name) || jobs.has(check.jobId)) hold("DUPLICATE_CHECK_OR_JOB");
    seen.add(check.name);
    jobs.add(check.jobId);
    if (check.conclusion === "success") successful.add(check.name);
    else hold("CHECK_NOT_SUCCESSFUL");
  }
  if (expected.requiredChecks.some(name => !successful.has(name))) hold("REQUIRED_CHECK_MISSING_OR_NOT_SUCCESSFUL");
  return [...new Set(errors)];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Arguments are independently obtained PR number, current base, current head
  // and required job names from branch policy. The JSON record comes from stdin.
  // Never print any supplied values (including invalid JSON or extra fields).
  let errors;
  try {
    const [pr, base, head, ...requiredChecks] = process.argv.slice(2);
    const buffer = Buffer.alloc(32769);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(0, buffer, offset, buffer.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset > 32768) errors = ["RECORD_TOO_LARGE"];
    else errors = validateAgentHandoff(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset))), {
      pr: /^[1-9][0-9]*$/.test(pr || "") ? Number(pr) : NaN, base, head, requiredChecks
    });
  } catch {
    errors = ["INVALID_INPUT"];
  }
  if (errors.length) {
    console.error("HOLD: " + errors.join(", "));
    process.exitCode = 1;
  } else {
    console.log("CONSISTENT FOR HUMAN REVIEW — claims are not authenticated; independently verify GitHub evidence. No merge or deployment approval.");
  }
}
