import test from "node:test";
import assert from "node:assert/strict";
import { prepareAgentDayCloseout } from "../src/agent-day-closeout.js";

const id = n => "11111111-1111-4111-8111-" + String(n).padStart(12, "0");
const context = { districtId: id(1), schoolId: id(2), actorId: id(3), role: "teacher",
  agent: "christie", day: "2026-12-22", generation: 4 };
const action = (n, status, evidenceId = null, ctx = context) =>
  ({ context: { ...ctx }, actionId: id(n), status, evidenceId });
const snapshot = actions => ({ context: { ...context }, dispatch: "stopped", completeLedger: true, actions });
const run = (actions, expected = context) => prepareAgentDayCloseout(snapshot(actions), expected);

test("summarizes verified, pending, failed, uncertain and cancelled work without declaring it done", () => {
  const ledger = snapshot([
    action(10, "verified_complete", id(100)), action(11, "awaiting_approval"),
    action(12, "not_started"), action(13, "in_flight"), action(14, "failed", id(101)),
    action(15, "unknown"), action(16, "cancelled"),
  ]);
  const before = structuredClone(ledger);
  const out = prepareAgentDayCloseout(ledger, context);
  assert.deepEqual(out, { state: "review_ready", agent: "christie", day: "2026-12-22",
    counts: { verified_complete: 1, awaiting_approval: 1, not_started: 1, in_flight: 1, failed: 1, unknown: 1, cancelled: 1 },
    followUps: [
      { actionId: id(11), next: "request_fresh_approval" },
      { actionId: id(12), next: "review_next_workday" },
      { actionId: id(13), next: "reconcile_before_retry" },
      { actionId: id(14), next: "review_next_workday" },
      { actionId: id(15), next: "reconcile_before_retry" },
    ],
  });
  assert.deepEqual(ledger, before);
  for (const secret of [context.districtId, context.schoolId, context.actorId, id(100), id(101)]) {
    assert.ok(!JSON.stringify(out).includes(secret));
  }
});

test("active or paused dispatch cannot be closed out", () => {
  for (const dispatch of ["active", "paused", "unknown", null]) {
    assert.deepEqual(prepareAgentDayCloseout({ ...snapshot([]), dispatch }, context),
      { state: "hold", reason: "dispatch_not_stopped" });
  }
});

test("a genuinely empty ledger is distinct from a missing, truncated or oversized ledger", () => {
  assert.equal(run([]).state, "review_ready");
  assert.deepEqual(run([]).followUps, []);
  for (const completeLedger of [false, undefined, null, 1]) {
    assert.equal(prepareAgentDayCloseout({ ...snapshot([]), completeLedger }, context).reason, "incomplete_ledger");
  }
  assert.equal(run(null).reason, "incomplete_ledger");
  assert.equal(run(Array.from({ length: 201 }, (_, i) => action(i + 10, "not_started"))).reason, "incomplete_ledger");
});

for (const [field, changed] of Object.entries({ districtId: id(9), schoolId: null, actorId: id(9),
  role: "principal", agent: "aurora", day: "2026-12-23", generation: 5 })) {
  test("rejects stale or foreign " + field + " at envelope and individual-action boundary", () => {
    const other = { ...context, [field]: changed };
    assert.equal(prepareAgentDayCloseout(snapshot([]), other).reason, "stale_or_wrong_scope");
    assert.equal(run([action(10, "not_started", null, other)]).reason, "invalid_or_duplicate_action");
  });
}

test("rejects malformed local calendar dates and invalid generation", () => {
  assert.equal(run([], { ...context, day: "2026-02-30" }).reason, "invalid_expected_scope");
  assert.equal(run([], { ...context, generation: 0 }).reason, "invalid_expected_scope");
  assert.equal(run([], { ...context, day: "2024-02-29" }).reason, "stale_or_wrong_scope");
});

test("duplicate and unknown actions fail closed instead of double-counting", () => {
  assert.equal(run([action(10, "not_started"), action(10, "verified_complete", id(100))]).reason, "invalid_or_duplicate_action");
  assert.equal(run([action(10, "done")]).reason, "invalid_or_duplicate_action");
  assert.equal(run([null]).reason, "invalid_or_duplicate_action");
});

test("a claim of completion or failure without a verifier reference is refused", () => {
  for (const status of ["verified_complete", "failed"]) {
    for (const evidence of [null, "model says done", "00000000-0000-0000-0000-000000000000"]) {
      assert.equal(run([action(10, status, evidence)]).reason, "invalid_evidence_reference");
    }
  }
  assert.equal(run([action(10, "unknown", id(100))]).reason, "invalid_evidence_reference");
});

test("rejects raw prompts, record text, arbitrary extra commands, and self-approval", () => {
  for (const extra of [{ prompt: "Private request" }, { studentName: "Synthetic name" }, { command: "do it" }, { approved: true }]) {
    assert.equal(run([{ ...action(10, "not_started"), ...extra }]).reason, "invalid_or_duplicate_action");
    assert.equal(prepareAgentDayCloseout({ ...snapshot([]), ...extra }, context).reason, "stale_or_wrong_scope");
  }
});

test("district context is not interchangeable with school context", () => {
  const district = { ...context, schoolId: null, role: "superintendent" };
  const ledger = { ...snapshot([]), context: district, actions: [action(10, "not_started", null, district)] };
  assert.equal(prepareAgentDayCloseout(ledger, district).state, "review_ready");
  assert.equal(prepareAgentDayCloseout(ledger, context).state, "hold");
});
