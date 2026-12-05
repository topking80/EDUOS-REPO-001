// Synthetic OBS state model for tests only.
// This module has no network, process, filesystem, device, audio, video, or OBS APIs.
export const OBS_MOCK_STATES = Object.freeze([
  "unpaired",
  "paired_disconnected",
  "connected_idle",
  "authorization_pending",
  "authorized_ready",
  "start_pending",
  "recording_confirmed",
  "stop_pending",
  "revoking",
  "stopped_confirmed",
  "blocked",
  "state_unknown"
]);

const transitions = Object.freeze({
  unpaired: { PAIR: "paired_disconnected" },
  paired_disconnected: { CONNECT: "connected_idle", UNPAIR: "unpaired", REVOKE: "blocked" },
  connected_idle: { AUTHORIZE: "authorization_pending", DISCONNECT: "paired_disconnected", UNPAIR: "unpaired", REVOKE: "blocked" },
  authorization_pending: { GRANT: "authorized_ready", DENY: "blocked", DISCONNECT: "paired_disconnected", EXPIRE: "blocked", REVOKE: "blocked" },
  authorized_ready: { START_REQUEST: "start_pending", DISCONNECT: "paired_disconnected", EXPIRE: "blocked", REVOKE: "blocked", UNPAIR: "unpaired" },
  start_pending: { OBS_RECORDING_CONFIRMED: "recording_confirmed", OBS_STOPPED_CONFIRMED: "stopped_confirmed", TIMEOUT: "state_unknown", DISCONNECT: "state_unknown", EXPIRE: "revoking", REVOKE: "revoking" },
  recording_confirmed: { STOP_REQUEST: "stop_pending", EXPIRE: "revoking", REVOKE: "revoking", DISCONNECT: "state_unknown" },
  stop_pending: { OBS_STOPPED_CONFIRMED: "stopped_confirmed", TIMEOUT: "state_unknown", DISCONNECT: "state_unknown", EXPIRE: "revoking", REVOKE: "revoking" },
  revoking: { OBS_STOPPED_CONFIRMED: "stopped_confirmed", TIMEOUT: "state_unknown", DISCONNECT: "state_unknown" },
  stopped_confirmed: { DISCONNECT: "paired_disconnected", UNPAIR: "unpaired", AUTHORIZE: "authorization_pending", REVOKE: "blocked" },
  blocked: { UNPAIR: "unpaired", PAIR: "paired_disconnected" },
  state_unknown: { OBS_STOPPED_CONFIRMED: "stopped_confirmed", REVOKE: "revoking", UNPAIR: "unpaired" }
});

/**
 * Advance a synthetic state only when the event is valid for the current state.
 * Invalid events are rejected without changing state. In particular, a request
 * to start never claims that OBS is recording; only an explicit synthetic
 * OBS_RECORDING_CONFIRMED event can do that.
 */
export function transitionObsMockState(current, event) {
  if (!OBS_MOCK_STATES.includes(current)) throw new TypeError("unknown_obs_mock_state");
  if (typeof event !== "string") throw new TypeError("invalid_obs_mock_event");
  const next = transitions[current]?.[event];
  if (!next) return Object.freeze({ state: current, accepted: false });
  return Object.freeze({ state: next, accepted: true });
}

/**
 * Synthetic policy gate for tests only. This is not an authorization service
 * and cannot start capture. Approvals must be purpose-specific, current, and
 * unrevoked; assignment or a generic media release is insufficient.
 */
export function evaluateObsMockPolicy(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("invalid_obs_mock_policy_input");
  }
  const required = [
    ["districtPolicyApproved", "district_policy_not_approved"],
    ["purposeApproved", "recording_purpose_not_approved"],
    ["legalPrivacyReviewComplete", "legal_privacy_review_incomplete"],
    ["consentSatisfied", "required_consent_not_satisfied"],
    ["policyCurrent", "district_policy_stale_or_expired"],
    ["policyRevoked", "district_policy_revoked", value => value !== false]
  ];
  for (const [field, reason, predicate] of required) {
    const value = input[field];
    if (predicate ? predicate(value) : value !== true) {
      return Object.freeze({ allowed: false, reason });
    }
  }
  if (typeof input.purposeCode !== "string" || input.purposeCode.trim() === "") {
    return Object.freeze({ allowed: false, reason: "purpose_code_missing" });
  }
  return Object.freeze({ allowed: true, reason: "all_synthetic_policy_gates_satisfied" });
}
