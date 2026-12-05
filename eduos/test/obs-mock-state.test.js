import test from "node:test";
import assert from "node:assert/strict";
import { OBS_MOCK_STATES, transitionObsMockState, evaluateObsMockPolicy } from "./fixtures/obs-mock-state.js";

const step = (state, event, expected) => {
  const result = transitionObsMockState(state, event);
  assert.equal(result.accepted, true, `${state} + ${event}`);
  assert.equal(result.state, expected);
  return result.state;
};

test("OBS mock state model contains only the documented lifecycle states", () => {
  assert.deepEqual(OBS_MOCK_STATES, [
    "unpaired", "paired_disconnected", "connected_idle", "authorization_pending",
    "authorized_ready", "start_pending", "recording_confirmed", "stop_pending",
    "revoking", "stopped_confirmed", "blocked", "state_unknown"
  ]);
});

test("pairing and authorization are explicit and sequential", () => {
  let state = "unpaired";
  state = step(state, "PAIR", "paired_disconnected");
  state = step(state, "CONNECT", "connected_idle");
  state = step(state, "AUTHORIZE", "authorization_pending");
  state = step(state, "GRANT", "authorized_ready");
});

test("a start request never claims recording until OBS confirmation", () => {
  let state = "authorized_ready";
  state = step(state, "START_REQUEST", "start_pending");
  assert.notEqual(state, "recording_confirmed");
  state = step(state, "OBS_RECORDING_CONFIRMED", "recording_confirmed");
});

test("stop is not confirmed until OBS reports stopped", () => {
  let state = "recording_confirmed";
  state = step(state, "STOP_REQUEST", "stop_pending");
  assert.notEqual(state, "stopped_confirmed");
  state = step(state, "OBS_STOPPED_CONFIRMED", "stopped_confirmed");
});

test("expiry or revocation while recording requires a stop confirmation", () => {
  let state = "recording_confirmed";
  state = step(state, "REVOKE", "revoking");
  assert.notEqual(state, "stopped_confirmed");
  state = step(state, "OBS_STOPPED_CONFIRMED", "stopped_confirmed");
});

test("disconnect or timeout never fabricates a stopped state", () => {
  assert.equal(step("recording_confirmed", "DISCONNECT", "state_unknown"), "state_unknown");
  assert.equal(step("stop_pending", "TIMEOUT", "state_unknown"), "state_unknown");
});

test("invalid or late events cannot resurrect an expired session", () => {
  const expired = transitionObsMockState("blocked", "OBS_RECORDING_CONFIRMED");
  assert.deepEqual(expired, { state: "blocked", accepted: false });
  const lateGrant = transitionObsMockState("blocked", "GRANT");
  assert.deepEqual(lateGrant, { state: "blocked", accepted: false });
});

test("the mock has no capture, streaming, upload, playback, or arbitrary RPC event", () => {
  const forbidden = [
    "CAPTURE_AUDIO", "CAPTURE_VIDEO", "START_STREAM", "UPLOAD_FILE",
    "PLAY_MEDIA", "TRANSCRIBE", "ARBITRARY_RPC", "AUTO_RECORD"
  ];
  for (const event of forbidden) {
    const result = transitionObsMockState("authorized_ready", event);
    assert.equal(result.accepted, false, event);
    assert.equal(result.state, "authorized_ready", event);
  }
});

test("unknown states and malformed events are rejected", () => {
  assert.throws(() => transitionObsMockState("recording", "STOP_REQUEST"), /unknown_obs_mock_state/);
  assert.throws(() => transitionObsMockState("unpaired", null), /invalid_obs_mock_event/);
});

const approvedPolicy = () => ({
  districtPolicyApproved: true,
  purposeApproved: true,
  legalPrivacyReviewComplete: true,
  consentSatisfied: true,
  policyCurrent: true,
  policyRevoked: false,
  purposeCode: "district_defined_purpose"
});

test("OBS mock policy gate requires separate district, purpose, legal, consent, and current-policy approvals", () => {
  assert.deepEqual(evaluateObsMockPolicy(approvedPolicy()), {
    allowed: true,
    reason: "all_synthetic_policy_gates_satisfied"
  });
  for (const [field, reason] of [
    ["districtPolicyApproved", "district_policy_not_approved"],
    ["purposeApproved", "recording_purpose_not_approved"],
    ["legalPrivacyReviewComplete", "legal_privacy_review_incomplete"],
    ["consentSatisfied", "required_consent_not_satisfied"],
    ["policyCurrent", "district_policy_stale_or_expired"]
  ]) {
    assert.deepEqual(evaluateObsMockPolicy({ ...approvedPolicy(), [field]: false }), { allowed: false, reason });
    assert.deepEqual(evaluateObsMockPolicy({ ...approvedPolicy(), [field]: undefined }), { allowed: false, reason });
  }
});

test("expired, stale, or revoked district policy fails closed", () => {
  assert.deepEqual(
    evaluateObsMockPolicy({ ...approvedPolicy(), policyCurrent: false }),
    { allowed: false, reason: "district_policy_stale_or_expired" }
  );
  assert.deepEqual(
    evaluateObsMockPolicy({ ...approvedPolicy(), policyCurrent: undefined }),
    { allowed: false, reason: "district_policy_stale_or_expired" }
  );
  assert.deepEqual(
    evaluateObsMockPolicy({ ...approvedPolicy(), policyRevoked: true }),
    { allowed: false, reason: "district_policy_revoked" }
  );
  assert.deepEqual(
    evaluateObsMockPolicy({ ...approvedPolicy(), policyRevoked: undefined }),
    { allowed: false, reason: "district_policy_revoked" }
  );
});

test("teacher assignment or generic media-release flags cannot substitute for policy approval", () => {
  const result = evaluateObsMockPolicy({
    teacherAssigned: true,
    genericMediaRelease: true,
    purposeCode: "classroom_recording"
  });
  assert.deepEqual(result, { allowed: false, reason: "district_policy_not_approved" });
});

test("OBS mock policy gate rejects missing purpose and malformed input", () => {
  const missingPurpose = approvedPolicy();
  delete missingPurpose.purposeCode;
  assert.deepEqual(evaluateObsMockPolicy(missingPurpose), { allowed: false, reason: "purpose_code_missing" });
  assert.throws(() => evaluateObsMockPolicy(null), /invalid_obs_mock_policy_input/);
});
