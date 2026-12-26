// Standalone live events (plays, concerts, assemblies) and paywalled livestreams (db/154).
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";
import { EVENT_KINDS, STREAM_ACCESS_MODES, STREAM_PROVIDER_CHOICES, canPublishEvents, eventSchoolAllowed, hashStreamSecret, signStreamToken, verifyStreamToken, evaluateStreamAccess } from "./event-streaming.js";
import { sealSecrets, SecretsKeyMissing } from "./commerce/secrets.js";
import { playbackFor } from "./stream-playback.js";

const DISTRICT = role => ["superintendent", "it_admin"].includes(role);
const LEAD = role => ["superintendent", "principal"].includes(role);
const EVENT_CREATOR = role => LEAD(role) || ["vice_principal", "teacher"].includes(role);
const STREAM_PROVIDERS = ["mux", "cloudflare_stream", "vimeo", "youtube_unlisted"];
export const signingSecret = () => config.commerceSecretsKey || config.oidcClientSecret;
// db/340: the district hasn't allowed public streams, or the event's title names one of the school's students.
const PUBLIC_STREAM_REFUSALS = ["public_streams_not_allowed", "public_stream_title_names_student"];
const isDate = v => typeof v === "string" && Number.isFinite(Date.parse(v));

const wrap = fn => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, c => fn(c, req));
    res.setHeader("Cache-Control", "no-store");
    res.json({ data });
  } catch (e) { sendError(res, next, e); }
};

function safeStream(s) {
  if (!s) return null;
  return {
    id: s.id, eventId: s.event_id, schoolId: s.school_id, status: s.status, audience: s.audience,
    accessMode: s.access_mode, liveEnabled: Boolean(s.live_enabled), streamSeasonId: s.stream_season_id || null,
    mediaConsentRequired: Boolean(s.media_consent_required), unconsentedMinorsMasked: Boolean(s.unconsented_minors_masked),
    startsAt: s.starts_at, endsAt: s.ends_at, recordingAllowed: Boolean(s.recording_allowed), playbackId: s.provider_event_ref || null,
    provider: s.provider || null, hasStreamSecret: Boolean(s.has_stream_secret)
  };
}

export async function countUnconsentedParticipants(c, districtId, event) {
  // Every participant counts, whoever asks (a definer, db/181).
  const row = await one(c, "SELECT eduos_media_unconsented_count($1, $2, $3) AS n", [event.school_id, event.id, event.activity_id || null]);
  return row?.n ?? 0;
}

export async function userHasStreamPass(c, districtId, userId, stream) {
  const row = await one(c, `SELECT 1
      FROM event_ticket_orders o
      JOIN event_tickets t ON t.order_id=o.id AND t.district_id=o.district_id
      JOIN event_ticket_types tt ON tt.id=o.ticket_type_id AND tt.district_id=o.district_id
     WHERE o.district_id=$1 AND o.buyer_user_id=$2
       AND o.status IN ('complimentary', 'paid') AND o.refund_pending=false
       AND t.status IN ('issued', 'checked_in')
       AND (
         (o.event_id=$3 AND (
           ($4='paid_pass' AND tt.pass_kind IN ('stream_pass','season_stream_pass'))
           OR ($4='free' AND tt.pass_kind IN ('admission','stream_pass','season_stream_pass'))
         ))
         OR ($5::uuid IS NOT NULL AND tt.pass_kind='season_stream_pass' AND tt.stream_season_id=$5)
       )
     LIMIT 1`,
    [districtId, userId, stream.event_id, stream.access_mode, stream.stream_season_id || null]);
  return Boolean(row);
}

const canWatch = a => ["superintendent", "it_admin", "principal", "vice_principal", "teacher", "parent", "pupil"].includes(a.role);
const publishedAt = rec => rec.published_at ? new Date(rec.published_at).toISOString() : null;

async function evaluateEventStreamGate(c, a, eventId, recorded, nowMs) {
  const event = await one(c, `SELECT id,school_id,activity_id,status FROM school_events
      WHERE id=$1 AND district_id=$2 AND ($3::uuid IS NULL OR school_id=$3)`,
    [eventId, a.districtId, DISTRICT(a.role) ? null : a.schoolId]);
  if (!event || (!(event.status === "published" || (recorded && event.status === "completed")) && !LEAD(a.role))) throw new HttpError(404, "event_not_found");
  const stream = await one(c, `SELECT * FROM event_streams WHERE event_id=$1 AND district_id=$2 ORDER BY created_at DESC LIMIT 1`,
    [event.id, a.districtId]);
  if (!stream) throw new HttpError(404, "stream_not_found");
  return streamGate(c, a, event, stream, recorded, nowMs);
}

export async function streamGate(c, actor, event, stream, recorded, nowMs = Date.now()) {
  let recording = null;
  if (recorded) {
    recording = await one(c, "SELECT * FROM eduos_stream_recording_available($1)", [event.id]);
    const until = recording?.available_until;
    const available = until == null || new Date(until).getTime() - nowMs >= 1000;
    if (!recording || recording.stream_id !== stream.id || !available) {
      return { stream, gate: { allowed: false, status: 404, reason: "recording_not_found" } };
    }
    stream = { ...stream, live_enabled: true, provider_event_ref: recording.playback_id, unconsented_minors_masked: recording.unconsented_minors_masked };
  }
  if (stream.audience === "district" && !DISTRICT(actor.role)) throw new HttpError(403, "district_stream_audience_required");
  const hasPass = await userHasStreamPass(c, actor.districtId, actor.userId, stream);
  const unconsentedCount = await countUnconsentedParticipants(c, actor.districtId, event);
  return { stream, recording, gate: evaluateStreamAccess({ stream, hasPass, isLead: LEAD(actor.role), unconsentedCount }) };
}

export function issueStreamAccess(actor, stream, recording, gate) {
  try {
    return signStreamToken({
      streamId: stream.id, eventId: stream.event_id, districtId: actor.districtId, userId: actor.userId,
      viewerId: actor.viewerId, accessMode: stream.access_mode, masked: gate.unconsentedExcludedOrBlurred,
      tokenType: recording ? "recording" : "live",
      ...(recording && { recordingId: recording.recording_id, recordingPublishedAt: publishedAt(recording) })
    }, signingSecret(), 900, { maxExpiresAt: recording?.available_until });
  } catch (e) {
    if (e.message === "stream_token_window_expired") throw new HttpError(404, "recording_not_found");
    throw e;
  }
}

export function streamClaims(token, expected, expectedType, nowMs) {
  const check = verifyStreamToken(token, signingSecret(), expected, { nowMs });
  if (!check.ok) throw new HttpError(403, check.reason);
  const { tokenType } = check.claims;
  if (!["live", "recording"].includes(tokenType) || (expectedType !== undefined && expectedType !== tokenType)) {
    throw new HttpError(403, "stream_token_scope_mismatch");
  }
  return check.claims;
}

export function verifiedStream(claims, { stream, recording, gate }) {
  if (!gate.allowed) throw new HttpError(gate.status, gate.reason);
  if (stream.id !== claims.streamId || (recording &&
      (recording.recording_id !== claims.recordingId || publishedAt(recording) !== claims.recordingPublishedAt))) {
    throw new HttpError(403, "stream_token_scope_mismatch");
  }
  return { valid: true, streamId: stream.id, eventId: claims.eventId, tokenType: claims.tokenType,
    ...(recording && { recordingId: recording.recording_id }), accessMode: stream.access_mode, masked: gate.unconsentedExcludedOrBlurred };
}

export async function verifyEventStreamAccess(c, actor, eventId, token, { expectedType, nowMs } = {}) {
  if (!canWatch(actor)) throw new HttpError(403, "stream_access_forbidden");
  const claims = streamClaims(token, { eventId, districtId: actor.districtId, userId: actor.userId }, expectedType, nowMs);
  return verifiedStream(claims, await evaluateEventStreamGate(c, actor, eventId, claims.tokenType === "recording", nowMs));
}

export function registerEventStreamingRoutes(app) {
  // Standalone live events (plays, concerts, assemblies, ceremonies, club showcases, etc.).
  app.post("/api/events", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!canPublishEvents(a.role)) return res.status(403).json({ error: "event_creator_role_required" });
    const kind = b.eventKind || (b.activityId ? "sport" : "play");
    if (!EVENT_KINDS.includes(kind) || (b.activityId && !validId(b.activityId))
      || !cleanText(b.title, 180, 2) || !Number.isFinite(Date.parse(b.startsAt)) || !Number.isFinite(Date.parse(b.endsAt))
      || Date.parse(b.endsAt) <= Date.parse(b.startsAt) || !cleanText(b.venue || "", 300, 0)) {
      return res.status(400).json({ error: "invalid_event" });
    }
    try {
      const data = await withTenantTransaction(a, async c => {
        const schoolId = DISTRICT(a.role) && validId(b.schoolId) ? b.schoolId : a.schoolId;
        if (!schoolId) throw new HttpError(400, "school_context_required");
        let activityId = null;
        if (b.activityId) {
          const act = await one(c, "SELECT id, school_id FROM school_activities WHERE id=$1 AND district_id=$2", [b.activityId, a.districtId]);
          if (!act || act.school_id !== schoolId) throw new HttpError(404, "activity_not_found");
          activityId = act.id;
        }
        if (!eventSchoolAllowed(a, schoolId)) throw new HttpError(403, "event_school_scope_denied");
        const status = b.publish === true ? "published" : "draft";
        const r = await one(c, `INSERT INTO school_events(district_id,school_id,activity_id,event_kind,title,description,starts_at,ends_at,venue,status,created_by)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [a.districtId, schoolId, activityId, kind, b.title.trim(), String(b.description || "").slice(0, 4000),
           new Date(b.startsAt).toISOString(), new Date(b.endsAt).toISOString(), (b.venue || "").trim(), status, a.userId]);
        await audit(c, req, "create", "school_event", r.id, `kind=${kind};status=${r.status}`);
        return r;
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.patch("/api/events/:id", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!canPublishEvents(a.role)) return res.status(403).json({ error: "event_publisher_required" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_event_id" });
    if (b.eventKind !== undefined && !EVENT_KINDS.includes(b.eventKind)) return res.status(400).json({ error: "invalid_event_kind" });
    if (b.status !== undefined && !["draft", "published", "cancelled"].includes(b.status)) return res.status(400).json({ error: "invalid_event_status" });
    if ((b.startsAt !== undefined && !isDate(b.startsAt)) || (b.endsAt !== undefined && !isDate(b.endsAt))) return res.status(400).json({ error: "invalid_event_dates" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const cur = await one(c, "SELECT * FROM school_events WHERE id=$1 AND district_id=$2 AND ($3::uuid IS NULL OR school_id=$3) FOR UPDATE",
          [req.params.id, a.districtId, DISTRICT(a.role) ? null : a.schoolId]);
        if (!cur) throw new HttpError(404, "event_not_found");
        if (!eventSchoolAllowed(a, cur.school_id)) throw new HttpError(403, "event_school_scope_denied");
        const title = b.title === undefined ? cur.title : cleanText(b.title, 180, 2) ? b.title.trim() : null;
        if (!title) throw new HttpError(400, "invalid_event_title");
        const startsAt = b.startsAt !== undefined ? new Date(b.startsAt).toISOString() : cur.starts_at;
        const endsAt = b.endsAt !== undefined ? new Date(b.endsAt).toISOString() : cur.ends_at;
        if (Date.parse(endsAt) <= Date.parse(startsAt)) throw new HttpError(400, "invalid_event_dates");
        const r = await one(c, `UPDATE school_events SET event_kind=$2,title=$3,description=$4,venue=$5,
          starts_at=coalesce($6,starts_at),ends_at=coalesce($7,ends_at),status=$8 WHERE id=$1 RETURNING *`,
          [cur.id, b.eventKind ?? cur.event_kind, title, b.description !== undefined ? String(b.description ?? "").slice(0, 4000) : cur.description,
           b.venue !== undefined ? String(b.venue ?? "").trim().slice(0, 300) : cur.venue,
           b.startsAt === undefined ? null : startsAt, b.endsAt === undefined ? null : endsAt, b.status ?? cur.status]);
        await audit(c, req, "update", "school_event", r.id, `kind=${r.event_kind};status=${r.status}`);
        return r;
      });
      res.json({ data });
    } catch (e) {
      if (["official_contest_schedule_locked", "athletic_contest_schedule_locked", ...PUBLIC_STREAM_REFUSALS].includes(e.constraint)) {
        return res.status(409).json({ error: e.constraint });
      }
      sendError(res, next, e);
    }
  });

  // Stream seasons for season passes.
  app.get("/api/stream-seasons", requireSession, wrap(async (c, req) => {
    const a = req.actor;
    if (!["superintendent", "it_admin", "principal", "vice_principal", "teacher", "parent", "pupil"].includes(a.role)) {
      throw new HttpError(403, "stream_seasons_forbidden");
    }
    return rows(c, `SELECT s.id,s.school_id,sc.name AS school_name,s.title,s.school_year,s.starts_at,s.ends_at,s.status
        FROM school_stream_seasons s JOIN schools sc ON sc.id=s.school_id AND sc.district_id=s.district_id
       WHERE s.district_id=$1 AND ($2::uuid IS NULL OR s.school_id=$2)
       ORDER BY s.starts_at DESC LIMIT 100`,
      [a.districtId, DISTRICT(a.role) ? null : a.schoolId]);
  }));

  app.post("/api/stream-seasons", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!LEAD(a.role)) return res.status(403).json({ error: "school_lead_required" });
    if (!cleanText(b.title, 140, 2) || typeof b.schoolYear !== "string" || !/^\d{4}-\d{4}$/.test(b.schoolYear)
      || !Number.isFinite(Date.parse(b.startsAt)) || !Number.isFinite(Date.parse(b.endsAt)) || Date.parse(b.endsAt) <= Date.parse(b.startsAt)) {
      return res.status(400).json({ error: "invalid_stream_season" });
    }
    try {
      const data = await withTenantTransaction(a, async c => {
        const schoolId = DISTRICT(a.role) && validId(b.schoolId) ? b.schoolId : a.schoolId;
        if (!schoolId) throw new HttpError(400, "school_context_required");
        const r = await one(c, `INSERT INTO school_stream_seasons(district_id,school_id,title,school_year,starts_at,ends_at,created_by)
            VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,school_id,title,school_year,starts_at,ends_at,status`,
          [a.districtId, schoolId, b.title.trim(), b.schoolYear, new Date(b.startsAt).toISOString(), new Date(b.endsAt).toISOString(), a.userId]);
        await audit(c, req, "create", "school_stream_season", r.id, `year=${r.school_year}`);
        return r;
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // Configure or update an event stream (paywall, season pass, default-off kill switch, consent masking, write-only secret).
  app.put("/api/events/:id/stream", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!LEAD(a.role)) return res.status(403).json({ error: "school_lead_required" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_event_id" });
    const audience = b.audience || "school";
    const accessMode = b.accessMode || "free";
    // WATCH-01: "public" also opens the stream to viewer accounts, once the district allows it (db/340).
    if (!["school", "district", "ticket_holders", "public"].includes(audience) || !STREAM_ACCESS_MODES.includes(accessMode)) {
      return res.status(400).json({ error: "invalid_stream_config" });
    }
    if (b.provider !== undefined && b.provider !== null && !STREAM_PROVIDERS.includes(b.provider)) {
      return res.status(400).json({ error: "invalid_stream_provider" });
    }
    if (b.streamSeasonId !== undefined && b.streamSeasonId !== null && !validId(b.streamSeasonId)) {
      return res.status(400).json({ error: "invalid_stream_season_id" });
    }
    // WATCH-01 slice 6: the streaming service's playback ID for this event (not a secret: it plays only with a signed token).
    // undefined keeps it, null or "" clears it.
    if (b.playbackId !== undefined && b.playbackId !== null && b.playbackId !== "" && !/^[A-Za-z0-9]{1,128}$/.test(b.playbackId)) {
      return res.status(400).json({ error: "invalid_stream_playback_id" });
    }
    const playbackId = b.playbackId === undefined ? undefined : (b.playbackId || null);
    // An empty time keeps the event's own.
    if ((b.startsAt && !isDate(b.startsAt)) || (b.endsAt && !isDate(b.endsAt))) return res.status(400).json({ error: "invalid_stream_schedule" });
    let secretHash = undefined;
    if (b.streamSecret !== undefined && b.streamSecret !== null && b.streamSecret !== "") {
      secretHash = hashStreamSecret(b.streamSecret);
      if (!secretHash) return res.status(400).json({ error: "invalid_stream_secret" });
    }
    try {
      const data = await withTenantTransaction(a, async c => {
        const event = await one(c, "SELECT * FROM school_events WHERE id=$1 AND district_id=$2 AND ($3::uuid IS NULL OR school_id=$3) FOR UPDATE",
          [req.params.id, a.districtId, DISTRICT(a.role) ? null : a.schoolId]);
        if (!event) throw new HttpError(404, "event_not_found");
        if (b.streamSeasonId) {
          const season = await one(c, "SELECT id FROM school_stream_seasons WHERE id=$1 AND district_id=$2 AND school_id=$3",
            [b.streamSeasonId, a.districtId, event.school_id]);
          if (!season) throw new HttpError(404, "stream_season_not_found");
        }
        const startsAt = b.startsAt ? new Date(b.startsAt).toISOString() : event.starts_at;
        const endsAt = b.endsAt ? new Date(b.endsAt).toISOString() : event.ends_at;
        if (Date.parse(endsAt) <= Date.parse(startsAt)) throw new HttpError(400, "invalid_stream_schedule");
        const cur = await one(c, "SELECT * FROM event_streams WHERE event_id=$1 AND district_id=$2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
          [event.id, a.districtId]);
        const liveEnabled = b.liveEnabled === true;
        const mediaConsentRequired = b.mediaConsentRequired !== false;
        const unconsentedMasked = b.unconsentedMinorsMasked === true;
        const status = liveEnabled ? "live" : (b.status && ["planned", "provider_pending", "ended", "cancelled"].includes(b.status) ? b.status : "planned");
        let r;
        if (cur) {
          r = await one(c, `UPDATE event_streams SET status=$2,audience=$3,access_mode=$4,live_enabled=$5,stream_season_id=$6,
              media_consent_required=$7,unconsented_minors_masked=$8,starts_at=$9,ends_at=$10,provider=$11,
              stream_secret_hash=coalesce($12, stream_secret_hash),approved_by=$13,provider_event_ref=$14
            WHERE id=$1 RETURNING id,event_id,school_id,status,audience,access_mode,live_enabled,stream_season_id,
              media_consent_required,unconsented_minors_masked,starts_at,ends_at,recording_allowed,provider,provider_event_ref,(stream_secret_hash IS NOT NULL) AS has_stream_secret`,
            [cur.id, status, audience, accessMode, liveEnabled, b.streamSeasonId || null,
             mediaConsentRequired, unconsentedMasked, startsAt, endsAt, b.provider ?? cur.provider, secretHash ?? null, a.userId,
             playbackId === undefined ? cur.provider_event_ref : playbackId]);
        } else {
          r = await one(c, `INSERT INTO event_streams(district_id,school_id,event_id,status,audience,access_mode,live_enabled,stream_season_id,
              media_consent_required,unconsented_minors_masked,starts_at,ends_at,recording_allowed,provider,stream_secret_hash,approved_by,created_by,provider_event_ref)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,false,$13,$14,$15,$15,$16)
            RETURNING id,event_id,school_id,status,audience,access_mode,live_enabled,stream_season_id,
              media_consent_required,unconsented_minors_masked,starts_at,ends_at,recording_allowed,provider,provider_event_ref,(stream_secret_hash IS NOT NULL) AS has_stream_secret`,
            [a.districtId, event.school_id, event.id, status, audience, accessMode, liveEnabled, b.streamSeasonId || null,
             mediaConsentRequired, unconsentedMasked, startsAt, endsAt, b.provider || null, secretHash || null, a.userId, playbackId || null]);
        }
        await audit(c, req, "configure", "event_stream", r.id, `audience=${r.audience};access=${r.access_mode};live=${r.live_enabled};masked=${r.unconsented_minors_masked}`);
        return safeStream(r);
      });
      res.json({ data });
    } catch (e) {
      if (PUBLIC_STREAM_REFUSALS.includes(e.constraint)) return res.status(409).json({ error: e.constraint });
      sendError(res, next, e);
    }
  });

  // WATCH-01 slice 7 (db/360): the crew's blur flag. A principal or the superintendent flags students to
  // blur or keep off camera; the event's crew (its principals, creator, coaches and advisors) reads the
  // list, with the students whose media consent isn't approved. EduOS never looks at faces: the crew does it by hand.
  const blurRefusal = e => e?.code === "42501" ? new HttpError(403, "stream_crew_required") : e?.code === "P0002" ? new HttpError(404, "event_not_found") : e;
  app.get("/api/events/:id/stream/blur-list", requireSession, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_event_id" });
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const list = await rows(c, "SELECT * FROM eduos_stream_blur_list($1)", [req.params.id]);
        await audit(c, req, "read", "event_stream_blur_list", req.params.id, `count=${list.length}`);
        return list.map(r => ({ studentId: r.student_id, name: r.display_name, grade: r.grade_level, schoolFlag: r.school_flag, consentMissing: r.consent_missing }));
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, blurRefusal(e)); }
  });
  app.put("/api/events/:id/stream/blur", requireSession, requireCsrf, async (req, res, next) => {
    const b = req.body || {};
    if (!validId(req.params.id) || !validId(b.studentId) || typeof b.blur !== "boolean" || Object.keys(b).some(k => !["studentId", "blur"].includes(k))) {
      return res.status(400).json({ error: "invalid_blur_flag" });
    }
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const r = (await one(c, "SELECT eduos_stream_blur_set($1,$2,$3) AS r", [req.params.id, b.studentId, b.blur])).r;
        if (r === "event_not_found") throw new HttpError(404, "event_not_found");
        if (r === "not_allowed") throw new HttpError(403, "school_lead_required");
        if (r === "student_not_at_school") throw new HttpError(400, "student_not_at_school");
        await audit(c, req, b.blur ? "flag" : "unflag", "event_stream_blur", req.params.id, `student=${b.studentId}`);
        return { studentId: b.studentId, blur: b.blur };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, blurRefusal(e)); }
  });

  // Server-side paywall, kill switch, and media consent gate issuing a short-lived playback token.
  // The recorded show (db/361) goes through the same gate, as if live, with the recording's playback ID.
  const streamAccess = recorded => async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_event_id" });
    if (!canWatch(a)) {
      return res.status(403).json({ error: "stream_access_forbidden" });
    }
    try {
      const data = await withTenantTransaction(a, async c => {
        const { stream, recording, gate } = await evaluateEventStreamGate(c, a, req.params.id, recorded);
        // Return the denial so the transaction commits its audit row (a throw would roll it back).
        if (!gate.allowed) {
          await audit(c, req, "stream_access_denied", "event_stream", stream.id, `reason=${gate.reason}`, "failure");
          return { denied: gate };
        }
        const issued = issueStreamAccess(a, stream, recording, gate);
        await audit(c, req, "stream_access", "event_stream", stream.id, `granted=1;masked=${gate.unconsentedExcludedOrBlurred ? 1 : 0}`);
        const { playback, reason: playbackReason } = await playbackFor(c, stream, issued.expiresAt);
        return {
          playbackEnabled: true,
          playback,
          playbackReason,
          streamId: stream.id,
          eventId: req.params.id,
          accessMode: stream.access_mode,
          token: issued.token,
          expiresAt: issued.expiresAt,
          mediaPolicy: {
            consentRequired: Boolean(stream.media_consent_required),
            unconsentedExcludedOrBlurred: gate.unconsentedExcludedOrBlurred,
            unconsentedCount: gate.unconsentedCount
          }
        };
      });
      if (data.denied) return res.status(data.denied.status).json({ error: data.denied.reason });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  };
  app.post("/api/events/:id/stream/access", requireSession, requireCsrf, streamAccess(false));
  app.post("/api/events/:id/recording/access", requireSession, requireCsrf, streamAccess(true));

  // WATCH-01 slice 7 (db/361): the recorded show. The school's principal or the superintendent offers it once
  // the event is over and media consent is handled, and can withdraw it; the video stays with the service.
  const RECORDING_REFUSALS = { event_not_found: 404, stream_not_found: 404, recording_not_found: 404, not_allowed: 403,
    event_not_over: 409, media_consent_masking_required: 409 };
  const recordingOut = r => ({ playbackId: r.playback_id, availableUntil: r.available_until, unconsentedMinorsMasked: r.unconsented_minors_masked,
    publishedAt: r.published_at, withdrawnAt: r.withdrawn_at });
  app.get("/api/events/:id/stream/recording", requireSession, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_event_id" });
    try {
      const data = await withTenantTransaction(req.actor, async c => (await rows(c, "SELECT * FROM eduos_stream_recording_history($1)", [req.params.id])).map(recordingOut));
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e?.code === "42501" ? new HttpError(403, "school_lead_required") : e?.code === "P0002" ? new HttpError(404, "event_not_found") : e); }
  });
  app.put("/api/events/:id/stream/recording", requireSession, requireCsrf, async (req, res, next) => {
    const b = req.body || {};
    const until = b.availableUntil == null ? null : new Date(b.availableUntil);
    if (!validId(req.params.id) || typeof b.playbackId !== "string" || !/^[A-Za-z0-9]{1,128}$/.test(b.playbackId)
        || (until && (Number.isNaN(until.getTime()) || until.getTime() <= Date.now()))
        || (b.unconsentedMinorsMasked !== undefined && typeof b.unconsentedMinorsMasked !== "boolean")
        || Object.keys(b).some(k => !["playbackId", "availableUntil", "unconsentedMinorsMasked"].includes(k))) {
      return res.status(400).json({ error: "invalid_recording" });
    }
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const masked = b.unconsentedMinorsMasked === true;
        const r = (await one(c, "SELECT eduos_stream_recording_publish($1,$2,$3,$4) AS r", [req.params.id, b.playbackId, until && until.toISOString(), masked])).r;
        if (r !== "ok") throw new HttpError(RECORDING_REFUSALS[r] || 400, r === "not_allowed" ? "school_lead_required" : r);
        await audit(c, req, "publish", "event_stream_recording", req.params.id, `until=${until ? until.toISOString() : "school"};masked=${masked}`);
        return { playbackId: b.playbackId, availableUntil: until && until.toISOString(), unconsentedMinorsMasked: masked };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
  app.post("/api/events/:id/stream/recording/withdraw", requireSession, requireCsrf, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_event_id" });
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const r = (await one(c, "SELECT eduos_stream_recording_withdraw($1) AS r", [req.params.id])).r;
        if (r !== "ok") throw new HttpError(RECORDING_REFUSALS[r] || 400, r === "not_allowed" ? "school_lead_required" : r);
        await audit(c, req, "withdraw", "event_stream_recording", req.params.id, "");
        return { withdrawn: true };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // WATCH-01 slice 8 (db/365): a family member who holds a pass for a show gives it 1 to 5 stars, and can change them.
  app.get("/api/events/:id/rating", requireSession, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_event_id" });
    try {
      const data = await withTenantTransaction(req.actor, async c => ({ stars: (await one(c, "SELECT eduos_show_my_rating($1) AS s", [req.params.id])).s }));
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
  app.put("/api/events/:id/rating", requireSession, requireCsrf, async (req, res, next) => {
    const b = req.body || {};
    if (!validId(req.params.id) || !Number.isInteger(b.stars) || b.stars < 1 || b.stars > 5 || Object.keys(b).some(k => k !== "stars")) {
      return res.status(400).json({ error: "invalid_rating" });
    }
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const r = (await one(c, "SELECT eduos_show_rate($1,$2) AS r", [req.params.id, b.stars])).r;
        if (r === "not_allowed") throw new HttpError(403, "rating_role_required");
        if (r === "stream_pass_required") throw new HttpError(403, "stream_pass_required");
        if (r !== "ok") throw new HttpError(404, "event_not_found");
        await audit(c, req, "rate", "event_show", req.params.id, `stars=${b.stars}`);
        return { stars: b.stars };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // District livestream provider. Credentials are write-only here; Mux's signing key signs playback addresses (src/stream-playback.js), with no call to the service.
  const streamProviderOut = r => ({ provider: r?.provider || "none", hasCredentials: Boolean(r?.has_credentials), updatedAt: r?.updated_at || null,
    publicStreamsAllowed: Boolean(r?.public_streams_allowed) });
  app.get("/api/stream-provider", requireSession, wrap(async (c, req) => {
    const r = await one(c, `SELECT provider, has_credentials, updated_at, public_streams_allowed
        FROM district_stream_settings WHERE district_id=$1`, [req.actor.districtId]);
    return streamProviderOut(r);
  }));
  // WATCH-01 (db/340): may this district's schools stream to viewers outside the district? Off until the district says yes.
  app.put("/api/stream-provider/public-streams", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, allowed = req.body?.allowed;
    if (!DISTRICT(a.role)) return res.status(403).json({ error: "district_admin_required" });
    if (typeof allowed !== "boolean") return res.status(400).json({ error: "invalid_public_streams_setting" });
    try {
      const data = await withTenantTransaction(a, async c => {
        // UPDATE first, then INSERT: ON CONFLICT would also need the row visible (AGENTS.md).
        let r = await one(c, `UPDATE district_stream_settings SET public_streams_allowed=$2, updated_by=$3, updated_at=now() WHERE district_id=$1
            RETURNING provider, has_credentials, updated_at, public_streams_allowed`, [a.districtId, allowed, a.userId]);
        r ||= await one(c, `INSERT INTO district_stream_settings(district_id, public_streams_allowed, updated_by) VALUES($1,$2,$3)
            RETURNING provider, has_credentials, updated_at, public_streams_allowed`, [a.districtId, allowed, a.userId]);
        await audit(c, req, "settings", "district_stream_settings", null, `public_streams=${allowed ? "on" : "off"}`);
        return streamProviderOut(r);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
  app.put("/api/stream-provider", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!DISTRICT(a.role)) return res.status(403).json({ error: "district_admin_required" });
    const provider = b.provider ?? "none";
    if (!STREAM_PROVIDER_CHOICES.includes(provider)) return res.status(400).json({ error: "invalid_stream_provider" });
    const clear = b.clearCredentials === true || provider === "none";
    let replaceSecrets = clear, sealed = null;
    if (!clear && b.credentials && typeof b.credentials === "object" && !Array.isArray(b.credentials)) {
      const entries = Object.entries(b.credentials).filter(([, v]) => typeof v === "string" && v.trim());
      if (entries.length > 8 || entries.some(([k, v]) => !/^[A-Za-z0-9_]{1,40}$/.test(k) || v.length > 4000)) {
        return res.status(400).json({ error: "invalid_stream_credentials" });
      }
      if (entries.length) {
        if (!config.commerceSecretsKey) return res.status(503).json({ error: "commerce_secrets_key_missing" });
        try { sealed = sealSecrets(config.commerceSecretsKey, a.districtId, "stream", Object.fromEntries(entries)); }
        catch (e) {
          if (e instanceof SecretsKeyMissing) return res.status(503).json({ error: "commerce_secrets_key_missing" });
          throw e;
        }
        replaceSecrets = true;
      }
    }
    try {
      const data = await withTenantTransaction(a, async c => {
        const r = await one(c, `INSERT INTO district_stream_settings(district_id,provider,secrets_enc,updated_by,updated_at)
            VALUES($1,$2,$3,$4,now())
            ON CONFLICT (district_id) DO UPDATE SET provider=EXCLUDED.provider,${replaceSecrets ? " secrets_enc=$3," : ""}
              updated_by=EXCLUDED.updated_by, updated_at=now()
            RETURNING provider, has_credentials, updated_at, public_streams_allowed`,
          [a.districtId, provider, sealed, a.userId]);
        await audit(c, req, "settings", "district_stream_settings", null, `provider=${r.provider};credentials=${r.has_credentials ? "set" : "cleared"}`);
        return streamProviderOut(r);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/events/:id/stream/verify", requireSession, wrap(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_event_id");
    return verifyEventStreamAccess(c, req.actor, req.params.id, req.query.token, { expectedType: req.query.type });
  }));
}
