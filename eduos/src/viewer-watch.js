// WATCH-01 slice 4 (db/351): a viewer watches a public stream. The district's
// own gate decides (src/event-streaming.js: kill switch, then media consent,
// then the pass), run in the event's district and school as the viewer's
// buyer row (db/350), so a refunded or missing pass is refused the same way
// as for a parent. Only a stream that is public now can be reached at all.
// The 15-minute token names the viewer; checking it again re-reads the
// stream and the pass, so a refund or the kill switch ends access at once.
import rateLimit from "express-rate-limit";
import { pool, withTenantTransaction } from "./db.js";
import { requireCsrf } from "./auth.js";
import { evaluateStreamAccess, signStreamToken, verifyStreamToken } from "./event-streaming.js";
import { countUnconsentedParticipants, signingSecret, userHasStreamPass } from "./event-streaming-routes.js";
import { buyerActor, buyerUser } from "./viewer-passes.js";
import { playbackFor } from "./stream-playback.js";
import { HttpError, audit, one, sendError, validId } from "./role-app-util.js";

/** The event's district and school while its stream (or its recorded show, db/361) is public, else 404. */
async function placeOfEvent(viewerId, eventId, recorded = false) {
  if (!validId(eventId)) throw new HttpError(400, "invalid_event_id");
  const place = (await pool.query(`SELECT * FROM ${recorded ? "eduos_viewer_recording_place" : "eduos_viewer_event_place"}($1,$2)`, [viewerId, eventId])).rows[0];
  if (!place) throw new HttpError(404, recorded ? "recording_not_found" : "stream_not_found");
  return place;
}

/** The gate for this viewer, in the event's own district and school. A recorded show passes the same gate, as if live. */
async function gateFor(c, actor, eventId, recorded = false) {
  const event = await one(c, `SELECT id,school_id,activity_id FROM school_events WHERE id=$1 AND district_id=$2 AND status IN ('published'${recorded ? ",'completed'" : ""})`, [eventId, actor.districtId]);
  let stream = event && await one(c, "SELECT * FROM event_streams WHERE event_id=$1 AND district_id=$2 ORDER BY created_at DESC, id DESC LIMIT 1", [event.id, actor.districtId]);
  if (!stream || stream.audience !== "public") return { stream, gate: { allowed: false, status: 404, reason: "stream_not_found" } };
  if (recorded) {
    const rec = await one(c, "SELECT * FROM eduos_stream_recording_available($1)", [event.id]);
    if (!rec || rec.stream_id !== stream.id) return { stream, gate: { allowed: false, status: 404, reason: "recording_not_found" } };
    stream = { ...stream, live_enabled: true, provider_event_ref: rec.playback_id, unconsented_minors_masked: rec.unconsented_minors_masked };
  }
  const hasPass = await userHasStreamPass(c, actor.districtId, actor.userId, stream);
  const unconsentedCount = await countUnconsentedParticipants(c, actor.districtId, event);
  return { stream, gate: evaluateStreamAccess({ stream, hasPass, isLead: false, unconsentedCount }) };
}

const access = recorded => async req => {
  const v = req.actor, place = await placeOfEvent(v.viewerId, req.params.id, recorded);
  const actor = buyerActor(v, await buyerUser(v.viewerId), place), areq = { actor, requestId: req.requestId };
  const out = await withTenantTransaction(actor, async c => {
    const { stream, gate } = await gateFor(c, actor, req.params.id, recorded);
    // The denial is returned, not thrown, so its audit row commits.
    if (!gate.allowed) {
      if (stream) await audit(c, areq, "stream_access_denied", "event_stream", stream.id, `reason=${gate.reason};viewer=1`, "failure");
      return { denied: gate };
    }
    const issued = signStreamToken({ streamId: stream.id, eventId: req.params.id, districtId: actor.districtId, userId: actor.userId,
      viewerId: v.viewerId, accessMode: stream.access_mode, masked: gate.unconsentedExcludedOrBlurred }, signingSecret());
    await audit(c, areq, "stream_access", "event_stream", stream.id, `granted=1;viewer=1;masked=${gate.unconsentedExcludedOrBlurred ? 1 : 0}`);
    const { playback, reason: playbackReason } = await playbackFor(c, stream, issued.expiresAt);
    return { playbackEnabled: true, playback, playbackReason, eventId: req.params.id, accessMode: stream.access_mode, token: issued.token, expiresAt: issued.expiresAt,
      mediaPolicy: { unconsentedExcludedOrBlurred: gate.unconsentedExcludedOrBlurred } };
  });
  if (out.denied) throw new HttpError(out.denied.status, out.denied.reason);
  return out;
};

/** Each public show's stars and recent sales (db/365), by event. */
export async function showStats() {
  const r = await pool.query("SELECT * FROM eduos_viewer_show_stats()");
  return new Map(r.rows.map(x => [x.event_id, x]));
}
export const ratingOf = st => ({ average: st?.rating_avg == null ? null : Number(st.rating_avg), count: st?.rating_count || 0 });

/** Public recorded shows, listing fields only (db/361), with their stars (db/365). */
async function recordingList(stats) {
  const r = await pool.query("SELECT * FROM eduos_viewer_recording_catalog($1)", [100]);
  return r.rows.map(e => ({ eventId: e.event_id, title: e.title, kind: e.event_kind, school: e.school_name, startsAt: e.starts_at,
    availableUntil: e.available_until, access: e.access_mode, passes: e.passes, rating: ratingOf(stats.get(e.event_id)) }));
}
const recordings = async () => recordingList(await showStats());

/** The New list (recordings, newest published first) and the Popular list (most passes sold in 30 days, no counts shown). */
async function shows() {
  const stats = await showStats();
  const live = (await pool.query("SELECT * FROM eduos_viewer_event_catalog($1)", [100])).rows.map(e => ({ eventId: e.event_id, title: e.title,
    kind: e.event_kind, school: e.school_name, startsAt: e.starts_at, endsAt: e.ends_at, live: e.stream_status === "live", access: e.access_mode,
    passes: e.passes, recorded: false, rating: ratingOf(stats.get(e.event_id)) }));
  const recorded = (await recordingList(stats)).map(e => ({ ...e, recorded: true }));
  const published = id => stats.get(id)?.recording_published_at || 0;
  const sold = e => stats.get(e.eventId)?.sold_recent || 0;
  return {
    new: [...recorded].sort((a, b) => new Date(published(b.eventId)) - new Date(published(a.eventId))).slice(0, 10),
    popular: [...live, ...recorded].filter(e => sold(e) > 0).sort((a, b) => sold(b) - sold(a) || new Date(b.startsAt) - new Date(a.startsAt)).slice(0, 10)
  };
}

/** A viewer's stars for a show they hold a pass for, live or recorded (db/365). */
async function placeOfShow(viewerId, eventId) {
  if (!validId(eventId)) throw new HttpError(400, "invalid_event_id");
  for (const fn of ["eduos_viewer_event_place", "eduos_viewer_recording_place"]) {
    const place = (await pool.query(`SELECT * FROM ${fn}($1,$2)`, [viewerId, eventId])).rows[0];
    if (place) return place;
  }
  throw new HttpError(404, "event_not_found");
}
async function myRating(req) {
  const v = req.actor, actor = buyerActor(v, await buyerUser(v.viewerId), await placeOfShow(v.viewerId, req.params.id));
  return withTenantTransaction(actor, async c => ({ stars: (await one(c, "SELECT eduos_show_my_rating($1) AS s", [req.params.id])).s }));
}
async function rate(req) {
  const b = req.body || {};
  if (!Number.isInteger(b.stars) || b.stars < 1 || b.stars > 5 || Object.keys(b).some(k => k !== "stars")) throw new HttpError(400, "invalid_rating");
  const v = req.actor, actor = buyerActor(v, await buyerUser(v.viewerId), await placeOfShow(v.viewerId, req.params.id));
  return withTenantTransaction(actor, async c => {
    const r = (await one(c, "SELECT eduos_show_rate($1,$2) AS r", [req.params.id, b.stars])).r;
    if (r !== "ok") throw new HttpError(r === "stream_pass_required" ? 403 : 404, r === "stream_pass_required" ? r : "event_not_found");
    await audit(c, { actor, requestId: req.requestId }, "rate", "event_show", req.params.id, `stars=${b.stars};viewer=1`);
    return { stars: b.stars };
  });
}

async function verify(req) {
  const v = req.actor, check = verifyStreamToken(req.query.token, signingSecret(), { eventId: req.params.id, viewerId: v.viewerId });
  if (!check.ok) throw new HttpError(403, check.reason);
  const place = await placeOfEvent(v.viewerId, req.params.id);
  const actor = buyerActor(v, await buyerUser(v.viewerId), place);
  if (check.claims.districtId !== actor.districtId || check.claims.userId !== actor.userId) throw new HttpError(403, "stream_token_scope_mismatch");
  return withTenantTransaction(actor, async c => {
    const { stream, gate } = await gateFor(c, actor, req.params.id);
    if (!gate.allowed) throw new HttpError(gate.status, gate.reason);
    if (stream.id !== check.claims.streamId) throw new HttpError(403, "stream_token_scope_mismatch");
    return { valid: true, eventId: req.params.id, accessMode: stream.access_mode, masked: Boolean(check.claims.masked) };
  });
}

const answer = fn => async (req, res, next) => {
  try { const data = await fn(req); res.setHeader("Cache-Control", "no-store"); res.json({ data }); }
  catch (e) { sendError(res, next, e); }
};

export function registerViewerWatchRoutes(app, { requireSession }) {
  // Per viewer, after the session is known (AGENTS.md).
  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `viewer-watch:${req.actor.viewerId}` });
  app.post("/api/viewer/events/:id/access", requireSession, requireCsrf, limiter, answer(access(false)));
  app.post("/api/viewer/events/:id/recording/access", requireSession, requireCsrf, limiter, answer(access(true)));
  app.get("/api/viewer/recordings", requireSession, limiter, answer(recordings));
  app.get("/api/viewer/shows", requireSession, limiter, answer(shows));
  app.get("/api/viewer/events/:id/rating", requireSession, limiter, answer(myRating));
  app.put("/api/viewer/events/:id/rating", requireSession, requireCsrf, limiter, answer(rate));
  app.get("/api/viewer/events/:id/stream/verify", requireSession, limiter, answer(verify));
}
