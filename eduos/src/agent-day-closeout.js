// ENG-06: prepare a review-only closeout from an already stopped, scoped
// agent ledger. The caller must authenticate the context, halt dispatch and
// obtain verifier evidence; this pure model does not do any of those things.
const exact = (value, fields) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const uuid = value => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value);
const token = value => typeof value === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(value);
const day = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
const scopeKeys = ["districtId", "schoolId", "actorId", "role", "agent", "day", "generation"];
const scope = value => exact(value, scopeKeys) && uuid(value.districtId) &&
  (value.schoolId === null || uuid(value.schoolId)) && uuid(value.actorId) &&
  token(value.role) && token(value.agent) && day(value.day) &&
  Number.isSafeInteger(value.generation) && value.generation > 0;
const sameScope = (a, b) => scope(a) && scopeKeys.every(key => a[key] === b[key]);
const statuses = ["verified_complete", "awaiting_approval", "not_started", "in_flight", "failed", "unknown", "cancelled"];
const hold = reason => ({ state: "hold", reason });

export function prepareAgentDayCloseout(ledger, expected) {
  if (!scope(expected)) return hold("invalid_expected_scope");
  if (!exact(ledger, ["context", "dispatch", "completeLedger", "actions"]) ||
      !sameScope(ledger.context, expected)) return hold("stale_or_wrong_scope");
  if (ledger.dispatch !== "stopped") return hold("dispatch_not_stopped");
  if (ledger.completeLedger !== true || !Array.isArray(ledger.actions) || ledger.actions.length > 200)
    return hold("incomplete_ledger");

  const ids = new Set();
  const counts = Object.fromEntries(statuses.map(status => [status, 0]));
  const followUps = [];
  for (const item of ledger.actions) {
    if (!exact(item, ["context", "actionId", "status", "evidenceId"]) ||
        !sameScope(item.context, expected) || !uuid(item.actionId) ||
        !statuses.includes(item.status) || ids.has(item.actionId))
      return hold("invalid_or_duplicate_action");
    // Verified results need a reference supplied by the independent verifier.
    // This validates its shape, not the underlying evidence or authority.
    if (["verified_complete", "failed"].includes(item.status) ? !uuid(item.evidenceId) : item.evidenceId !== null)
      return hold("invalid_evidence_reference");
    ids.add(item.actionId);
    counts[item.status]++;
    if (item.status === "in_flight" || item.status === "unknown")
      followUps.push({ actionId: item.actionId, next: "reconcile_before_retry" });
    else if (item.status === "awaiting_approval")
      followUps.push({ actionId: item.actionId, next: "request_fresh_approval" });
    else if (item.status === "not_started" || item.status === "failed")
      followUps.push({ actionId: item.actionId, next: "review_next_workday" });
  }
  // This is not a completed day or an authorization to execute follow-ups.
  // Return no tenant/person IDs, evidence contents, prompts or record text.
  return { state: "review_ready", agent: expected.agent, day: expected.day, counts, followUps };
}
