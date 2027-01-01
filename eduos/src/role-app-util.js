// 32.4.0 shared helpers for the role-app APIs (transport, Christie, Comms Hub).
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const validId = v => typeof v === "string" && UUID_RE.test(v);
export const cleanText = (v, max, min = 1) => typeof v === "string" && v.trim().length >= min && v.trim().length <= max;

/** The trimmed string when it has 1..max characters, else null. */
export const trimmedText = (v, max) => typeof v === "string" && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : null;
/** True for a plain JSON object whose keys are all in `keys` (strict parsing: the caller answers 400 otherwise). */
export const keysOnly = (body, keys) => body && typeof body === "object" && !Array.isArray(body)
  && Object.getPrototypeOf(body) === Object.prototype && Object.keys(body).every(k => keys.includes(k));

/** Append-only audit row inside the caller's tenant transaction. */
export function audit(client, req, action, resourceType, resourceId = null, detail = null, outcome = "success") {
  return client.query(
    `INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,outcome,detail,request_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [req.actor.districtId, req.actor.userId, req.actor.membershipRole || req.actor.role, action, resourceType, resourceId, outcome,
     detail === null ? null : String(detail).slice(0, 1000), req.requestId]);
}

export const rows = async (client, sql, params = []) => (await client.query(sql, params)).rows;
export const one = async (client, sql, params = []) => (await client.query(sql, params)).rows[0] || null;

/** Thrown inside a transaction to roll back and answer with an HTTP error. */
export class HttpError extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
export function sendError(res, next, e) {
  if (e instanceof HttpError) return res.status(e.status).json({ error: e.code, ...e.extra });
  // RLS WITH CHECK violations surface as 42501; report them as forbidden.
  if (e?.code === "42501") return res.status(403).json({ error: "forbidden" });
  return next(e);
}
export const roleIn = (...roles) => (req, res, next) =>
  roles.includes(req.actor?.role) ? next() : res.status(403).json({ error: "role_not_allowed", allowed: roles });

/**
 * Today's date (YYYY-MM-DD) in a tenant's time zone, not the server or UTC date.
 * An invalid or missing zone safely falls back to UTC.
 */
export function dayIn(timeZone, at = new Date()) {
  if (typeof timeZone !== "string" || !timeZone.trim()) return at.toISOString().slice(0, 10);
  try {
    // Do not rely on locale-specific punctuation or field ordering: some ICU
    // builds format en-CA as MM/DD/YYYY, which breaks YYYY-MM-DD comparisons.
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(at);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch { return at.toISOString().slice(0, 10); }
}

// The date and times as the school's clock reads them, for clients with no time-zone data (the phone app).
export function schoolClock(startsAt, endsAt, timeZone) {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" });
  const parts = at => Object.fromEntries(format.formatToParts(new Date(at)).map(p => [p.type, p.value]));
  const from = parts(startsAt), to = parts(endsAt);
  return { day: `${from.year}-${from.month}-${from.day}`, starts: `${from.hour}:${from.minute}`,
    ends: `${to.hour}:${to.minute}`, zone: from.timeZoneName };
}
