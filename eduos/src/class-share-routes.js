// CS-01 and LSV-00 (db/189, docs/CLASS-SHARE.md): Class Share sessions. A teacher
// opens a session for one of their classes; enrolled learners' devices join
// with a pinned TLS fingerprint and get an opaque, session-scoped id for
// discovery; every offer is logged as metadata. Moving the bytes is CS-02
// (teacher handouts, device to device) and CS-03 (learner to learner,
// through the school node, scanned). Nothing here stores a file.
//
//   GET/PUT /api/class-share/settings                    superintendent (LSV-00)
//   GET     /api/class-share/my-sessions                 open sessions I can join
//   GET     /api/class-share/course-session?courseId=    the open session for a course I run, or null
//   POST    /api/class-share/sessions                    teacher of the course: open
//   GET     /api/class-share/sessions/:id                session, roster, my pins
//   POST    /api/class-share/sessions/:id/join           register my device {fingerprint}
//   POST    /api/class-share/sessions/:id/end            teacher / leader
//   POST    /api/class-share/sessions/:id/members/:userId/pause|resume
//   GET     /api/class-share/sessions/:id/transfers      log (all for the teacher, mine for a learner)
//   POST    /api/class-share/sessions/:id/transfers      log an offer {fileName, kind, sizeBytes, sha256, recipientUserId?}
//   POST    /api/class-share/transfers/:id/decision      recipient {accept: true|false}; teacher {remove: true}
//   CS-02, handouts through the server (db/190):
//   POST    /api/class-share/sessions/:id/handouts?fileName=[&recipientUserId=]   the teacher uploads the file itself
//   CS-03, learner to learner through the node (db/191):
//   POST    /api/class-share/sessions/:id/shares?fileName=&recipientUserId=   a learner's file for one classmate
//   POST    /api/class-share/transfers/:id/report        the recipient reports a classmate's file {reason}
//   POST    /api/class-share/transfers/:id/link          a one-time link for one file (a minute, once, for me)
//   GET     /api/class-share/files/:token                the file, once; no session needed, the link is the key
import crypto from "node:crypto";
import express from "express";
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { pool } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { detectKind } from "./class-share-files.js";
import { enqueueNotifications } from "./notify.js";
import { historyMedia } from "./history-media-routes.js";

export const KINDS = Object.freeze(["document", "image", "pdf", "audio", "video"]);
const MB = 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;
// Refused by name before anything moves; CS-02 and CS-03 check magic bytes too.
const BLOCKED_EXT = /\.(exe|msi|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|jar|apk|aab|ipa|app|dmg|pkg|deb|rpm|sh|bash|zsh|command|run|bin|elf|dll|so|dylib|sys|lnk|reg|iso|img|zip|7z|rar|tar|gz|tgz|bz2|xz|zst|cab|appx|msix|appimage|xpi|crx)$/i;

/** A file name a person can read and nothing can execute: no paths, no control characters. */
export function cleanFileName(name) {
  if (typeof name !== "string") return null;
  const base = name.split(/[\\/]/).pop().normalize("NFC").replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, "").trim();
  if (!base || base.length > 120 || base === "." || base === ".." || BLOCKED_EXT.test(base)) return null;
  return base;
}

const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const LINK_SECONDS = 60;

export function registerClassShareRoutes(app, providers = historyMedia()) {
  // Per-account limits: each limiter runs after requireSession, so req.actor is
  // known (before it, every account would share one counter; found by CS-04).
  const limiter = rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `cs:${req.actor?.userId}` });
  const run = (fn, code = 200) => async (req, res, next) => {
    try {
      if (req.actor?.tenantKind && req.actor.tenantKind !== "district") throw new HttpError(403, "district_context_required");
      for (const k of ["id", "userId"]) if (req.params[k] !== undefined && !validId(req.params[k])) throw new HttpError(400, "invalid_id");
      const data = await withTenantTransaction(req.actor, c => fn(c, req));
      res.setHeader("Cache-Control", "no-store");
      res.status(code).json({ data });
    } catch (e) {
      if (e.code === "42501") return sendError(res, next, new HttpError(403, "not_allowed"));
      if (e.code === "23505") return sendError(res, next, new HttpError(409, e.constraint === "class_share_one_device" ? "device_already_in_session" : "already_open"));
      sendError(res, next, e);
    }
  };
  const settings = async c => {
    const r = await one(c, "SELECT * FROM class_share_settings");
    return { enabled: Boolean(r?.enabled), peerSharingAllowed: Boolean(r?.peer_sharing_allowed), retentionDays: r?.retention_days ?? 7,
      maxFileMb: r?.max_file_mb ?? 25, maxSessionMb: r?.max_session_mb ?? 200, allowedKinds: r?.allowed_kinds ?? [...KINDS] };
  };
  // A session the caller may see, with whether it is still open.
  const sessionFor = async (c, id) => {
    const s = await one(c, `SELECT s.*, (s.status='open' AND s.expires_at > now()) AS live, eduos_class_share_manager(s.id) AS manager, k.title AS course_title
        FROM class_share_sessions s JOIN courses k ON k.id=s.course_id WHERE s.id=$1`, [id]);
    if (!s) throw new HttpError(404, "session_not_found");
    return s;
  };
  const sessionView = s => ({ id: s.id, courseId: s.course_id, course: s.course_title, status: s.live ? "open" : "ended",
    peerSharing: s.peer_sharing, autoAccept: s.auto_accept, openedAt: s.opened_at, expiresAt: s.expires_at, endedAt: s.ended_at, endReason: s.end_reason });
  // An expired session is ended where it's found, so the one-open-session rule holds.
  const closeExpired = (c, courseId) => c.query(`UPDATE class_share_sessions SET status='ended', ended_at=expires_at, end_reason='expired'
      WHERE status='open' AND expires_at <= now() AND ($1::uuid IS NULL OR course_id=$1)`, [courseId]);

  // ---------- LSV-00: the district's decisions ----------
  app.get("/api/class-share/settings", requireSession, run(async (c, req) => {
    if (req.actor.role !== "superintendent") throw new HttpError(403, "superintendent_only");
    return settings(c);
  }));
  app.put("/api/class-share/settings", requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (req.actor.role !== "superintendent") throw new HttpError(403, "superintendent_only");
    const b = req.body || {}, cur = await settings(c);
    const int = (v, lo, hi) => v === undefined || (Number.isInteger(v) && v >= lo && v <= hi);
    if ((b.enabled !== undefined && typeof b.enabled !== "boolean") || (b.peerSharingAllowed !== undefined && typeof b.peerSharingAllowed !== "boolean")
        || !int(b.retentionDays, 1, 30) || !int(b.maxFileMb, 1, 500) || !int(b.maxSessionMb, 1, 5000)
        || (b.allowedKinds !== undefined && (!Array.isArray(b.allowedKinds) || !b.allowedKinds.length || b.allowedKinds.some(k => !KINDS.includes(k)))))
      throw new HttpError(400, "invalid_class_share_settings");
    const n = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([k]) => k in cur)) };
    if (n.maxFileMb > n.maxSessionMb) throw new HttpError(400, "file_limit_above_session_limit");
    await c.query(`INSERT INTO class_share_settings(district_id, enabled, peer_sharing_allowed, retention_days, max_file_mb, max_session_mb, allowed_kinds, updated_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (district_id) DO UPDATE SET enabled=$2, peer_sharing_allowed=$3, retention_days=$4,
        max_file_mb=$5, max_session_mb=$6, allowed_kinds=$7, updated_by=$8, updated_at=now()`,
      [req.actor.districtId, n.enabled, n.peerSharingAllowed, n.retentionDays, n.maxFileMb, n.maxSessionMb, [...new Set(n.allowedKinds)], req.actor.userId]);
    // Turning student-to-student off applies to sessions already open.
    if (!n.peerSharingAllowed) await c.query("UPDATE class_share_sessions SET peer_sharing=false WHERE status='open' AND peer_sharing");
    await audit(c, req, "update", "class_share_settings", req.actor.districtId,
      `enabled=${n.enabled};peer=${n.peerSharingAllowed};retention=${n.retentionDays};file=${n.maxFileMb};session=${n.maxSessionMb};kinds=${n.allowedKinds.join(",")}`);
    return n;
  }));

  // ---------- sessions ----------
  app.post("/api/class-share/sessions", requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (!["teacher", "principal"].includes(req.actor.role)) throw new HttpError(403, "teachers_only");
    const b = req.body || {}, st = await settings(c);
    if (!st.enabled) throw new HttpError(409, "class_share_off_in_district");
    if (!validId(b.courseId)) throw new HttpError(400, "invalid_course");
    const minutes = b.minutes === undefined ? 55 : b.minutes;
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) throw new HttpError(400, "minutes_5_to_240");
    if (b.peerSharing !== undefined && typeof b.peerSharing !== "boolean") throw new HttpError(400, "invalid_peer_sharing");
    if (b.peerSharing && !st.peerSharingAllowed) throw new HttpError(409, "peer_sharing_off_in_district");
    if (b.autoAccept !== undefined && typeof b.autoAccept !== "boolean") throw new HttpError(400, "invalid_auto_accept");
    const k = await one(c, "SELECT id, school_id, title, eduos_can_manage_course(id) AS can FROM courses WHERE id=$1", [b.courseId]);
    if (!k?.can) throw new HttpError(404, "course_not_found");
    await closeExpired(c, k.id);
    const s = await one(c, `INSERT INTO class_share_sessions(district_id, school_id, course_id, teacher_user_id, peer_sharing, auto_accept, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(mins => $7)) RETURNING id`,
      [req.actor.districtId, k.school_id, k.id, req.actor.userId, Boolean(b.peerSharing), b.autoAccept ?? true, minutes]);
    await c.query("INSERT INTO class_share_members(session_id, district_id, user_id, member_role, opaque_id) VALUES ($1,$2,$3,'teacher',$4)",
      [s.id, req.actor.districtId, req.actor.userId, crypto.randomBytes(16).toString("hex")]);
    await audit(c, req, "open", "class_share_session", s.id, `course=${k.id};minutes=${minutes};peer=${Boolean(b.peerSharing)}`);
    return sessionView(await sessionFor(c, s.id));
  }, 201));

  // The open session for a course the caller runs, or null.
  app.get("/api/class-share/course-session", requireSession, run(async (c, req) => {
    if (!validId(req.query.courseId)) throw new HttpError(400, "invalid_course");
    const k = await one(c, "SELECT eduos_can_manage_course($1) AS can", [req.query.courseId]);
    if (!k?.can) throw new HttpError(404, "course_not_found");
    await closeExpired(c, req.query.courseId);
    const s = await one(c, "SELECT id FROM class_share_sessions WHERE course_id=$1 AND status='open'", [req.query.courseId]);
    return s ? sessionView(await sessionFor(c, s.id)) : null;
  }));

  // Open sessions for the learner's own classes, to join.
  app.get("/api/class-share/my-sessions", requireSession, run(async (c, req) => {
    if (req.actor.role !== "pupil") throw new HttpError(403, "learners_only");
    return (await rows(c, "SELECT * FROM eduos_class_share_my_sessions() ORDER BY expires_at"))
      .map(s => ({ id: s.id, courseId: s.course_id, course: s.course_title, expiresAt: s.expires_at, peerSharing: s.peer_sharing, joined: s.joined }));
  }));

  app.post("/api/class-share/sessions/:id/join", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const fp = req.body?.fingerprint;
    if (typeof fp !== "string" || !HEX64.test(fp)) throw new HttpError(400, "fingerprint_sha256_hex_required");
    // A learner sees an open session only through their enrollment, before joining.
    let s;
    if (req.actor.role === "pupil") {
      const learner = await one(c, "SELECT eduos_class_share_joinable($1) AS student_id", [req.params.id]);
      if (!learner?.student_id) throw new HttpError(404, "session_not_found");
      // Not INSERT … ON CONFLICT: that also applies the roster's read policy to a row the learner can't see yet.
      const again = await c.query("UPDATE class_share_members SET fingerprint=$3 WHERE session_id=$1 AND user_id=$2", [req.params.id, req.actor.userId, fp]);
      if (!again.rowCount) await c.query(`INSERT INTO class_share_members(session_id, district_id, user_id, member_role, student_id, opaque_id, fingerprint)
          VALUES ($1,$2,$3,'student',$4,$5,$6)`, [req.params.id, req.actor.districtId, req.actor.userId, learner.student_id, crypto.randomBytes(16).toString("hex"), fp]);
      s = await sessionFor(c, req.params.id);
    } else {
      s = await sessionFor(c, req.params.id);
      if (!s.live) throw new HttpError(409, "session_ended");
      const r = await c.query("UPDATE class_share_members SET fingerprint=$3 WHERE session_id=$1 AND user_id=$2", [s.id, req.actor.userId, fp]);
      if (!r.rowCount) throw new HttpError(403, "not_in_this_session");
    }
    await audit(c, req, "join", "class_share_session", s.id, `role=${req.actor.role}`);
    return viewFor(c, req, s);
  }));

  // What a member's device needs: the session, the roster (names for people in
  // the session only), each member's opaque id and pinned fingerprint, and mine.
  const viewFor = async (c, req, s) => {
    const members = await rows(c, `SELECT m.user_id, m.member_role, m.opaque_id, m.fingerprint, m.send_paused, u.display_name
        FROM class_share_members m JOIN users u ON u.id=m.user_id WHERE m.session_id=$1 ORDER BY (m.member_role='teacher') DESC, u.display_name`, [s.id]);
    const me = members.find(m => m.user_id === req.actor.userId);
    const used = (await one(c, "SELECT coalesce(sum(size_bytes),0)::bigint AS b FROM class_share_transfers WHERE session_id=$1 AND status<>'removed'", [s.id])).b;
    const st = await settings(c);
    return { session: sessionView(s), manager: s.manager,
      limits: { maxFileMb: st.maxFileMb, maxSessionMb: st.maxSessionMb, allowedKinds: st.allowedKinds, retentionDays: st.retentionDays, usedBytes: Number(used) },
      me: me ? { opaqueId: me.opaque_id, role: me.member_role, sendPaused: me.send_paused, deviceRegistered: Boolean(me.fingerprint) } : null,
      members: members.map(m => ({ userId: m.user_id, name: m.display_name, role: m.member_role, opaqueId: m.opaque_id,
        fingerprint: m.fingerprint, sendPaused: m.send_paused })) };
  };
  app.get("/api/class-share/sessions/:id", requireSession, run(async (c, req) => viewFor(c, req, await sessionFor(c, req.params.id))));

  app.post("/api/class-share/sessions/:id/end", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const s = await sessionFor(c, req.params.id);
    if (!s.manager) throw new HttpError(403, "teacher_or_leader_only");
    const reason = s.teacher_user_id === req.actor.userId ? "teacher" : "leader";
    const r = await c.query("UPDATE class_share_sessions SET status='ended', ended_at=now(), ended_by=$2, end_reason=$3 WHERE id=$1 AND status='open'", [s.id, req.actor.userId, reason]);
    if (!r.rowCount) throw new HttpError(409, "session_ended");
    // Files still waiting at the node go too.
    await c.query("UPDATE class_share_transfers SET status='removed', decided_at=now(), decided_by=$2 WHERE session_id=$1 AND status='offered'", [s.id, req.actor.userId]);
    await audit(c, req, "end", "class_share_session", s.id, `reason=${reason}`);
    return sessionView(await sessionFor(c, s.id));
  }));

  const pause = paused => run(async (c, req) => {
    const s = await sessionFor(c, req.params.id);
    if (!s.manager) throw new HttpError(403, "teacher_or_leader_only");
    const r = await c.query("UPDATE class_share_members SET send_paused=$3 WHERE session_id=$1 AND user_id=$2 AND member_role='student'", [s.id, req.params.userId, paused]);
    if (!r.rowCount) throw new HttpError(404, "learner_not_in_session");
    await audit(c, req, paused ? "pause" : "resume", "class_share_member", s.id, `member=${req.params.userId}`);
    return { userId: req.params.userId, sendPaused: paused };
  });
  app.post("/api/class-share/sessions/:id/members/:userId/pause", requireSession, limiter, requireCsrf, pause(true));
  app.post("/api/class-share/sessions/:id/members/:userId/resume", requireSession, limiter, requireCsrf, pause(false));

  // ---------- the transfer log ----------
  const transferView = t => ({ id: t.id, sender: t.sender_name, senderUserId: t.sender_user_id, recipient: t.recipient_name, recipientUserId: t.recipient_user_id,
    fileName: t.file_name, kind: t.kind, sizeBytes: Number(t.size_bytes), sha256: t.sha256, route: t.route, status: t.status, createdAt: t.created_at, decidedAt: t.decided_at,
    stored: Boolean(t.object_key && !t.purged_at), // CS-02: a file the server still holds
    report: t.report_reason ? { reason: t.report_reason, at: t.report_at } : null }); // CS-03: visible to the reporter and the teacher only
  const TRANSFERS = `SELECT t.*, su.display_name AS sender_name, ru.display_name AS recipient_name, rp.reason AS report_reason, rp.created_at AS report_at
      FROM class_share_transfers t JOIN users su ON su.id=t.sender_user_id LEFT JOIN users ru ON ru.id=t.recipient_user_id
      LEFT JOIN class_share_reports rp ON rp.transfer_id=t.id`;
  app.get("/api/class-share/sessions/:id/transfers", requireSession, run(async (c, req) => {
    const s = await sessionFor(c, req.params.id);
    // Row security returns the whole log to the teacher and the learner's own to a learner.
    return (await rows(c, `${TRANSFERS} WHERE t.session_id=$1 ORDER BY t.created_at DESC LIMIT 500`, [s.id])).map(transferView);
  }));

  app.post("/api/class-share/sessions/:id/transfers", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const s = await sessionFor(c, req.params.id), b = req.body || {}, st = await settings(c);
    if (!s.live) throw new HttpError(409, "session_ended");
    const me = await one(c, "SELECT member_role, fingerprint, send_paused FROM class_share_members WHERE session_id=$1 AND user_id=$2", [s.id, req.actor.userId]);
    if (!me) throw new HttpError(403, "not_in_this_session");
    if (!me.fingerprint) throw new HttpError(409, "register_your_device_first");
    const name = cleanFileName(b.fileName);
    if (!name) throw new HttpError(400, "file_type_not_allowed");
    if (!KINDS.includes(b.kind) || !st.allowedKinds.includes(b.kind)) throw new HttpError(400, "file_type_not_allowed");
    if (!Number.isInteger(b.sizeBytes) || b.sizeBytes < 1) throw new HttpError(400, "invalid_size");
    if (b.sizeBytes > st.maxFileMb * MB) throw new HttpError(413, "file_too_large", { maxFileMb: st.maxFileMb });
    if (typeof b.sha256 !== "string" || !HEX64.test(b.sha256)) throw new HttpError(400, "sha256_required");
    let recipient = null, route;
    if (me.member_role === "teacher") {
      // Handouts go device to device; to the whole class, or one learner.
      route = "direct";
      if (b.recipientUserId !== undefined && b.recipientUserId !== null) {
        if (!validId(b.recipientUserId) || !(await one(c, "SELECT 1 FROM class_share_members WHERE session_id=$1 AND user_id=$2 AND member_role='student'", [s.id, b.recipientUserId])))
          throw new HttpError(400, "recipient_not_in_session");
        recipient = b.recipientUserId;
      }
    } else {
      // CS-03: a learner's file goes up to the node itself (POST …/shares) so it can be
      // checked and scanned; an offer with no file is refused.
      throw new HttpError(409, "upload_the_file");
    }
    const used = Number((await one(c, "SELECT coalesce(sum(size_bytes),0)::bigint AS b FROM class_share_transfers WHERE session_id=$1 AND status<>'removed'", [s.id])).b);
    if (used + b.sizeBytes > st.maxSessionMb * MB) throw new HttpError(413, "session_limit_reached", { maxSessionMb: st.maxSessionMb });
    const auto = me.member_role === "teacher" && s.auto_accept;
    const t = await one(c, `INSERT INTO class_share_transfers(session_id, district_id, sender_user_id, recipient_user_id, file_name, kind, size_bytes, sha256, route, status, decided_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, CASE WHEN $10='accepted' THEN now() END) RETURNING id`,
      [s.id, req.actor.districtId, req.actor.userId, recipient, name, b.kind, b.sizeBytes, b.sha256, route, auto ? "accepted" : "offered"]);
    await audit(c, req, "offer", "class_share_transfer", t.id, `session=${s.id};kind=${b.kind};bytes=${b.sizeBytes};route=${route}`);
    return transferView(await one(c, `${TRANSFERS} WHERE t.id=$1`, [t.id]));
  }, 201));

  app.post("/api/class-share/transfers/:id/decision", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const t = await one(c, "SELECT t.*, eduos_class_share_manager(t.session_id) AS manager FROM class_share_transfers t WHERE t.id=$1 FOR UPDATE", [req.params.id]);
    if (!t) throw new HttpError(404, "transfer_not_found");
    const b = req.body || {};
    let status;
    if (b.remove === true) {
      if (!t.manager) throw new HttpError(403, "teacher_or_leader_only");
      // CS-03: a file still held (waiting, accepted or reported) can be removed; the stored copy goes now.
      if (!["offered", "accepted", "reported"].includes(t.status)) throw new HttpError(409, "already_decided");
      await c.query("UPDATE class_share_transfers SET status='removed', decided_at=now(), decided_by=$2 WHERE id=$1", [t.id, req.actor.userId]);
      if (t.object_key && providers.storage) {
        try { await providers.storage.remove(t.object_key); await c.query("SELECT eduos_class_share_mark_purged($1)", [t.id]); }
        catch (e) { console.error("class share: remove failed; the sweep will retry", { transfer: t.id, message: e.message }); }
      }
      await audit(c, req, "removed", "class_share_transfer", t.id, `session=${t.session_id}`);
      return transferView(await one(c, `${TRANSFERS} WHERE t.id=$1`, [t.id]));
    } else {
      if (typeof b.accept !== "boolean") throw new HttpError(400, "accept_true_or_false");
      if (t.recipient_user_id !== req.actor.userId) throw new HttpError(403, "not_your_transfer");
      status = b.accept ? "accepted" : "declined";
    }
    if (t.status !== "offered") throw new HttpError(409, "already_decided");
    await c.query("UPDATE class_share_transfers SET status=$2, decided_at=now(), decided_by=$3 WHERE id=$1", [t.id, status, req.actor.userId]);
    await audit(c, req, status, "class_share_transfer", t.id, `session=${t.session_id}`);
    return transferView(await one(c, `${TRANSFERS} WHERE t.id=$1`, [t.id]));
  }));

  // ---------- CS-02: handouts through the server ----------
  // The size limit is known only after the session is read, so the body is
  // read last, by a parser sized to the district's limit.
  const uploadLimiter = rateLimit({ windowMs: 60_000, limit: config.classShareUploadsPerMinute, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `csu:${req.actor?.userId}` });
  const handoutGate = async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const max = await withTenantTransaction(req.actor, async c => (await settings(c)).maxFileMb);
      const declared = Number(req.get("content-length") || 0);
      if (!declared) throw new HttpError(411, "content_length_required");
      if (declared > max * MB) throw new HttpError(413, "file_too_large", { maxFileMb: max });
      express.raw({ type: () => true, limit: max * MB })(req, res, next);
    } catch (e) { sendError(res, next, e); }
  };
  // One upload path for both: the teacher's handout (CS-02) and a learner's
  // file for one classmate (CS-03). Either way the file comes up to the node,
  // its bytes decide its type, ClamAV must pass it, and its SHA-256 is kept.
  const upload = mode => run(async (c, req) => {
    const { storage, scanner } = providers;
    if (!storage) throw new HttpError(503, "file_storage_not_configured");
    if (!scanner) throw new HttpError(503, "scanning_not_configured");
    const s = await sessionFor(c, req.params.id), st = await settings(c);
    if (!s.live) throw new HttpError(409, "session_ended");
    const me = await one(c, "SELECT member_role, fingerprint, send_paused FROM class_share_members WHERE session_id=$1 AND user_id=$2", [s.id, req.actor.userId]);
    if (mode === "handout" && me?.member_role !== "teacher") throw new HttpError(403, "teachers_hand_out");
    if (mode === "share") {
      if (me?.member_role !== "student") throw new HttpError(403, "not_in_this_session");
      if (!me.fingerprint) throw new HttpError(409, "register_your_device_first");
      if (!s.peer_sharing) throw new HttpError(403, "student_sharing_off");
      if (me.send_paused) throw new HttpError(403, "your_sending_is_paused");
    }
    // express.raw gives a Buffer; anything else (an array, an object) is refused here.
    const raw = req.body;
    if (Array.isArray(raw) || !Buffer.isBuffer(raw) || raw.length === 0) throw new HttpError(400, "file_required");
    const body = raw;
    // Query values can arrive as arrays (?fileName=a&fileName=b): only a single string is accepted.
    const rawName = typeof req.query.fileName === "string" ? req.query.fileName : "";
    const rawTo = req.query.recipientUserId;
    if (rawTo !== undefined && typeof rawTo !== "string") throw new HttpError(400, "recipient_not_in_session");
    if (mode === "share" && (typeof rawTo !== "string" || rawTo === req.actor.userId)) throw new HttpError(400, "recipient_not_in_session");
    const name = cleanFileName(rawName);
    const found = name && detectKind(body, name);
    if (!found || !st.allowedKinds.includes(found.kind)) throw new HttpError(400, "file_type_not_allowed");
    let recipient = null;
    if (typeof rawTo === "string") {
      if (!validId(rawTo) || !(await one(c, "SELECT 1 FROM class_share_members WHERE session_id=$1 AND user_id=$2 AND member_role='student'", [s.id, rawTo])))
        throw new HttpError(400, "recipient_not_in_session");
      recipient = rawTo;
    }
    const used = Number((await one(c, "SELECT coalesce(sum(size_bytes),0)::bigint AS b FROM class_share_transfers WHERE session_id=$1 AND status<>'removed'", [s.id])).b);
    if (used + body.length > st.maxSessionMb * MB) throw new HttpError(413, "session_limit_reached", { maxSessionMb: st.maxSessionMb });
    const scan = await scanner.scan(body);
    if (scan.verdict !== "clean") {
      // Its own transaction: the refusal below rolls this one back (CS-04 found the audit was lost).
      await withTenantTransaction(req.actor, c2 => audit(c2, req, "blocked", "class_share_transfer", null, `session=${s.id};verdict=${scan.verdict}`, "failure"));
      throw new HttpError(scan.verdict === "infected" ? 422 : 503, scan.verdict === "infected" ? "file_failed_virus_scan" : "scanning_unavailable");
    }
    const sum = sha256(body);
    // A handout to the whole class needs no acceptance; one to a learner follows
    // the session's setting. A classmate's file always waits for the recipient.
    const status = mode === "share" ? "offered" : recipient && !s.auto_accept ? "offered" : "accepted";
    // The key is written with the row: a learner can't update their own transfer afterwards (row security).
    const id = crypto.randomUUID(), key = `class-share/${req.actor.districtId}/${s.id}/${id}`;
    const t = await one(c, `INSERT INTO class_share_transfers(id, session_id, district_id, sender_user_id, recipient_user_id, file_name, kind, size_bytes, sha256, route, status, decided_at, mime_type, scanned_at, object_key)
        VALUES ($11,$1,$2,$3,$4,$5,$6,$7,$8,'node',$9, CASE WHEN $9='accepted' THEN now() END, $10, now(), $12) RETURNING id`,
      [s.id, req.actor.districtId, req.actor.userId, recipient, name, found.kind, body.length, sum, status, found.mime, id, key]);
    // Stored inside the transaction: if storing fails, the row goes too.
    await storage.put(key, body, found.mime);
    await audit(c, req, mode === "share" ? "share" : "hand_out", "class_share_transfer", t.id, `session=${s.id};kind=${found.kind};bytes=${body.length}`);
    return transferView(await one(c, `${TRANSFERS} WHERE t.id=$1`, [t.id]));
  }, 201);
  app.post("/api/class-share/sessions/:id/handouts", requireSession, uploadLimiter, requireCsrf, handoutGate, upload("handout"));
  app.post("/api/class-share/sessions/:id/shares", requireSession, uploadLimiter, requireCsrf, handoutGate, upload("share"));

  // CS-03: the recipient reports a classmate's file. It can't be downloaded
  // by them any more; the teacher is told and can review, remove or pause.
  app.post("/api/class-share/transfers/:id/report", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const reason = typeof req.body?.reason === "string" ? req.body.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
    if (reason.length < 3 || reason.length > 500) throw new HttpError(400, "reason_3_to_500_characters");
    const t = await one(c, `SELECT t.*, m.member_role AS sender_role, s.course_id, s.teacher_user_id, k.school_id
        FROM class_share_transfers t JOIN class_share_sessions s ON s.id=t.session_id JOIN courses k ON k.id=s.course_id
        LEFT JOIN class_share_members m ON m.session_id=t.session_id AND m.user_id=t.sender_user_id WHERE t.id=$1 FOR UPDATE OF t`, [req.params.id]);
    if (!t || t.recipient_user_id !== req.actor.userId) throw new HttpError(404, "transfer_not_found");
    if (t.sender_role !== "student") throw new HttpError(409, "report_classmates_files_only");
    if (!["offered", "accepted"].includes(t.status)) throw new HttpError(409, "already_decided");
    await c.query("INSERT INTO class_share_reports(district_id, session_id, transfer_id, reporter_user_id, reason) VALUES ($1,$2,$3,$4,$5)",
      [t.district_id, t.session_id, t.id, req.actor.userId, reason]);
    await c.query("UPDATE class_share_transfers SET status='reported', decided_at=now(), decided_by=$2 WHERE id=$1", [t.id, req.actor.userId]);
    // The teacher hears about it at once; the reason stays in EduOS.
    await enqueueNotifications(c, { districtId: t.district_id, schoolId: t.school_id, recipients: [t.teacher_user_id], kind: "moderation",
      title: "A Class Share file was reported", body: `A learner reported "${t.file_name}". Open the course's Class Share to review it.`, refType: "class_share_transfer", refId: t.id });
    await audit(c, req, "report", "class_share_transfer", t.id, `session=${t.session_id}`);
    return transferView(await one(c, `${TRANSFERS} WHERE t.id=$1`, [t.id]));
  }));

  // One file, once, within a minute, for the person who asked: the link is the key.
  app.post("/api/class-share/transfers/:id/link", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const t = await one(c, `SELECT t.*, (s.status='open' AND s.expires_at > now()) AS live, eduos_class_share_manager(t.session_id) AS manager
        FROM class_share_transfers t JOIN class_share_sessions s ON s.id=t.session_id WHERE t.id=$1`, [req.params.id]);
    if (!t) throw new HttpError(404, "transfer_not_found");
    if (!t.object_key || t.purged_at) throw new HttpError(410, "file_no_longer_kept");
    // A reported file is held for review: only the session's teacher or a school leader can open it.
    const review = t.status === "reported" && t.manager;
    if (t.status !== "accepted" && !review) throw new HttpError(409, t.status === "offered" ? "accept_it_first" : "file_not_available");
    const token = crypto.randomBytes(32).toString("base64url");
    await c.query("INSERT INTO class_share_links(token_hash, transfer_id, district_id, user_id, expires_at, review) VALUES ($1,$2,$3,$4, now() + make_interval(secs => $5), $6)",
      [sha256(token), t.id, req.actor.districtId, req.actor.userId, LINK_SECONDS, review]);
    await audit(c, req, review ? "review" : "link", "class_share_transfer", t.id, null);
    return { url: `/api/class-share/files/${token}`, expiresInSeconds: LINK_SECONDS, fileName: t.file_name, kind: t.kind, mimeType: t.mime_type, sizeBytes: Number(t.size_bytes), sha256: t.sha256 };
  }));

  const fileLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false });
  app.get("/api/class-share/files/:token", fileLimiter, async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!TOKEN_RE.test(req.params.token)) return res.status(404).json({ error: "link_not_valid" });
    try {
      const { storage } = providers;
      if (!storage) return res.status(503).json({ error: "file_storage_not_configured" });
      const f = (await pool.query("SELECT * FROM eduos_class_share_redeem($1)", [sha256(req.params.token)])).rows[0];
      if (!f) return res.status(404).json({ error: "link_not_valid" });
      // The stored file must still be the one that was scanned and logged;
      // one that grew fails the size cap and gets the same answer.
      let gone = false;
      const body = await storage.get(f.object_key, Number(f.size_bytes)).catch(e => {
        if (/too large/.test(e.message)) return null;
        // CS-04: a stored copy that vanished answers like a purged one, not with a server error.
        if (/ 404$/.test(e.message)) { gone = true; return null; }
        throw e;
      });
      if (gone) {
        console.error("class share: stored file is missing", { transfer: f.transfer_id });
        return res.status(410).json({ error: "file_no_longer_kept" });
      }
      if (!body || body.length !== Number(f.size_bytes) || sha256(body) !== f.sha256) {
        console.error("class share: stored file failed its integrity check", { transfer: f.transfer_id });
        return res.status(502).json({ error: "file_failed_integrity_check" });
      }
      res.setHeader("Content-Type", f.mime_type || "application/octet-stream");
      res.setHeader("Content-Length", String(body.length));
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
      res.setHeader("X-Content-SHA256", f.sha256);
      res.setHeader("Content-Disposition", `attachment; filename="${f.file_name.replace(/[^\w .()-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
      res.end(body);
    } catch (e) { next(e); }
  });
}

// CS-02 retention: stored Class Share files are deleted after the district's
// retention days (1–30, default 7). The log keeps the metadata, marked purged.
export async function runClassShareRetention({ db = pool, storage = historyMedia().storage, limit = 200 } = {}) {
  const out = { purged: 0, errors: 0 };
  if (!storage) return { ...out, storageReady: false };
  for (const o of (await db.query("SELECT * FROM eduos_class_share_due_purge($1)", [limit])).rows) {
    try {
      await storage.remove(o.object_key);
      await db.query("SELECT eduos_class_share_mark_purged($1)", [o.transfer_id]);
      out.purged++;
    } catch (e) {
      out.errors++;
      console.error("class share retention: delete failed", { transfer: o.transfer_id, message: e.message });
    }
  }
  return { ...out, storageReady: true };
}
let sweeping = false;
export function startClassShareSweep(storage = historyMedia().storage, everySeconds = 3600) {
  if (!storage) return null;
  const timer = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    runClassShareRetention({ storage }).catch(e => console.error("class share retention failed", { message: e.message })).finally(() => { sweeping = false; });
  }, everySeconds * 1000);
  timer.unref?.();
  return timer;
}
