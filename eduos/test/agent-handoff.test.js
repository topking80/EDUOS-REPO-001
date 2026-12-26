import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateAgentHandoff } from "../scripts/check-agent-handoff.js";

const base = "a".repeat(40), head = "b".repeat(40), other = "c".repeat(40);
const scope = { pr: 42, base, head, requiredChecks: ["unit", "integration", "source-and-container-security"] };
function fixture() {
  const stage = agent => ({ agent, head, verdict: "pass", unresolvedCount: 0 });
  return {
    schemaVersion: 1, repository: "topking80/EDUOS-REPO-001", pr: 42, base, head,
    lead: stage("grok"), reviewer: stage("claude"),
    verifier: { ...stage("eddy"), checks: scope.requiredChecks.map((name, i) => ({
      name, head, runId: 21, jobId: i + 100, conclusion: "success"
    })) }
  };
}

test("exact-scope independent handoff is structurally consistent", () => {
  assert.deepEqual(validateAgentHandoff(fixture(), scope), []);
});
for (const [name, mutate, code] of [
  ["stale lead", x => x.lead.head = other, "INVALID_LEAD"],
  ["stale reviewer", x => x.reviewer.head = other, "INVALID_REVIEWER"],
  ["stale verifier", x => x.verifier.head = other, "INVALID_VERIFIER"],
  ["stale check", x => x.verifier.checks[0].head = other, "INVALID_CHECK"],
  ["changed PR", x => x.pr = 43, "STALE_OR_WRONG_SCOPE"],
  ["changed base", x => x.base = other, "STALE_OR_WRONG_SCOPE"],
  ["changed head", x => x.head = other, "STALE_OR_WRONG_SCOPE"],
  ["missing independent reviewer", x => delete x.reviewer, "INVALID_RECORD"],
  ["lead impersonates reviewer", x => x.reviewer.agent = "grok", "INVALID_REVIEWER"],
  ["reviewer unresolved", x => x.reviewer.unresolvedCount = 1, "REVIEWER_NOT_CLEAR"],
  ["verifier uncertain", x => x.verifier.verdict = "unknown", "VERIFIER_NOT_CLEAR"],
  ["lead hold", x => x.lead.verdict = "hold", "LEAD_NOT_CLEAR"],
  ["check omitted", x => x.verifier.checks.pop(), "REQUIRED_CHECK_MISSING_OR_NOT_SUCCESSFUL"],
  ["check duplicated", x => x.verifier.checks.push({ ...x.verifier.checks[0] }), "DUPLICATE_CHECK_OR_JOB"],
  ["job reused under new name", x => x.verifier.checks[1].jobId = x.verifier.checks[0].jobId, "DUPLICATE_CHECK_OR_JOB"],
  ["wrong repository", x => x.repository = "other/repo", "INVALID_RECORD"],
  ["unknown claim field", x => x.approvedToMerge = true, "INVALID_RECORD"],
  ["session import field", x => x.lead.session = "SECRET_FIXTURE", "INVALID_LEAD"],
  ["arbitrary command in check", x => x.verifier.checks[0].command = "SECRET_FIXTURE", "INVALID_CHECK"],
  ["invalid evidence ID", x => x.verifier.checks[0].runId = "arbitrary URL", "INVALID_CHECK"],
  ["unknown conclusion", x => x.verifier.checks[0].conclusion = "looks fine", "INVALID_CHECK"]
]) {
  test("refuses " + name, () => {
    const x = fixture();
    mutate(x);
    assert.ok(validateAgentHandoff(x, scope).includes(code));
  });
}
for (const conclusion of ["failure", "cancelled", "skipped", "queued", "in_progress", "neutral",
  "timed_out", "action_required", "stale", "unknown"]) {
  test("holds on " + conclusion, () => {
    const x = fixture();
    x.verifier.checks[0].conclusion = conclusion;
    assert.ok(validateAgentHandoff(x, scope).includes("CHECK_NOT_SUCCESSFUL"));
  });
}
test("requires an independent expected check list and scope", () => {
  for (const changed of [{ requiredChecks: [] }, { requiredChecks: ["unit", "unit"] }, { head: base }])
    assert.deepEqual(validateAgentHandoff(fixture(), { ...scope, ...changed }), ["INVALID_EXPECTED_SCOPE"]);
});
const script = fileURLToPath(new URL("../scripts/check-agent-handoff.js", import.meta.url));
const run = input => spawnSync(process.execPath, [script, "42", base, head, ...scope.requiredChecks], {
  input, encoding: "utf8"
});
test("CLI success does not grant approval", () => {
  const r = run(JSON.stringify(fixture()));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /claims are not authenticated/);
  assert.match(r.stdout, /No merge or deployment approval/);
});
test("CLI rejects malformed, oversized, or extra secret-bearing fields without echoing them", () => {
  const x = fixture();
  x.session = "SECRET_FIXTURE";
  for (const input of ["SECRET_FIXTURE", JSON.stringify(x), "SECRET_FIXTURE".repeat(3000)]) {
    const r = run(input);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /HOLD/);
    assert.doesNotMatch(r.stdout + r.stderr, /SECRET_FIXTURE/);
  }
});
