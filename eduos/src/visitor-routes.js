// VISIT-01 slices 1 to 6 (db/415 to db/420): the front-office visitor desk, the no-entry list, the emergency roster, badges, warnings, ID images
// and the self sign-in tablet,
// district schools only.
//
//   GET  /api/visitors/me                   anyone: do I work the desk, name who does, keep the no-entry list, decide on a match?
//   GET  /api/visitors                      desk: on site now, and who left today
//   POST /api/visitors                      desk: sign a visitor in (refused in a lockdown or its drill)
//   POST /api/visitors/:id/sign-out         desk
//   GET  /api/visitors/hosts?q=             desk: staff at this school by name
//   GET  /api/visitors/staff                principal / vice principal: who works the desk, who could
//   POST /api/visitors/staff                principal / vice principal: { userId, duty? } (the desk, the safety contact, the emergency roster or ID images)
//   POST /api/visitors/staff/:id/remove     principal / vice principal
//   GET  /api/visitors/checks               decider: possible matches waiting, and today's decisions
//   POST /api/visitors/:id/decision         decider: { admit }
//   GET  /api/visitors/warnings             decider: visits with an expired volunteer certification or a custody warning
//   GET  /api/visitors/state-lists          superintendent: every state list there is; decider: the ones in use, and how fresh they are
//   PUT  /api/visitors/state-lists          superintendent: { state, enabled }
//   PUT  /api/visitors/settings             principal / vice principal: { badge }
//   POST /api/visitors/:id/id-image         desk: the image file; scanned, re-encoded, stored privately
//   GET  /api/visitors/:id/id-image         the people the principal chose: the image itself; every view is audited
//   GET  /api/visitors/id-images            the same people: visits that have one
//   POST /api/visitors/:id/id-check         desk: a tablet visit's { idType, hostUserId? }, once
//   GET/POST /api/visitors/tablets          principal / vice principal: the sign-in tablets; POST answers a one-time code
//   POST /api/visitors/tablets/:id/remove   principal / vice principal
//   POST /api/visitor-tablet/pair           the tablet, no session: { code } -> an HttpOnly key cookie
//   GET  /api/visitor-tablet                the tablet: its school's name, and whether visits are paused
//   POST /api/visitor-tablet/visits         the tablet: the visitor's own entry; answers only signed_in or waiting
//   GET  /api/visitors/no-entry             keeper (principal, vice principal, school officer)
//   POST /api/visitors/no-entry             keeper: { personName, otherNames? }
//   POST /api/visitors/no-entry/:id/remove  keeper
//   GET  /api/safety/incidents/:id/visitors                 roster reader; superintendent; school leaders after it ends
//   POST /api/safety/incidents/:id/visitors/:visitId/mark   roster reader, while it is live: { status }
//
// The database decides who works the desk, keeps the list and decides on a match, and it compares the names itself.
// The desk learns only that a visitor waits for the office. Audit rows carry ids, never a visitor's or an entry's name.
import crypto from "node:crypto";
import express from "express";
import { parse, serialize } from "./cookies.js";
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { config } from "./config.js";
import { pool, withTenantTransaction } from "./db.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";
import { historyMedia } from "./history-media-routes.js";
import { OFFENDER_SOURCES } from "./offender-list-files.js";
import { processHistoryImage, HISTORY_IMAGE_TYPES } from "./history-image.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";

registerNotificationKind("visitor");
const TYPES = ["parent_guardian", "contractor", "volunteer", "guest_speaker", "delivery", "other"];
const REASONS = ["meeting", "drop_off", "delivery", "repair", "volunteering", "classroom_visit", "event", "other"];
const PLACES = ["front_office", "health_office", "counseling", "cafeteria", "library", "gym", "classroom", "facilities", "other"];
const ID_TYPES = ["drivers_license", "state_id", "passport", "military_id", "work_id", "other", "none"];
const DUTIES = ["desk", "safety_contact", "roster", "id_viewer"];
const BADGES = ["none", "printed", "sticker"];
const MARKS = ["accounted", "not_found", "left_before"];
const VISIT_KEYS = ["requestId", "visitorName", "visitorType", "reason", "hostUserId", "destination", "idType"];

const VISIT = `SELECT v.id, v.visitor_name, v.visitor_type, v.reason, v.destination, v.id_type, v.signed_in_at, v.signed_out_at, v.office_check, v.decided_at, v.badge_number, v.volunteer_check, v.id_image, v.tablet_id, d.display_name AS decided_by_name,
    h.display_name AS host_name, i.display_name AS in_by, o.display_name AS out_by, v.service_date < eduos_school_today(v.school_id) AS earlier_day
  FROM school_visits v LEFT JOIN users i ON i.id = v.signed_in_by LEFT JOIN users h ON h.id = v.host_user_id LEFT JOIN users o ON o.id = v.signed_out_by LEFT JOIN users d ON d.id = v.decided_by
  WHERE v.school_id = $1`;
const visitRow = v => ({ id: v.id, visitorName: v.visitor_name, visitorType: v.visitor_type, reason: v.reason, destination: v.destination, hostName: v.host_name,
  idType: v.id_type, signedInAt: v.signed_in_at, signedInBy: v.in_by, signedOutAt: v.signed_out_at, signedOutBy: v.out_by, earlierDay: v.earlier_day,
  officeCheck: v.office_check, decidedBy: v.decided_by_name, decidedAt: v.decided_at, badgeNumber: v.badge_number, volunteerCheck: v.volunteer_check, hasIdImage: v.id_image, byTablet: Boolean(v.tablet_id) });

const ask = fn => async (c, req) => Boolean(req.actor.schoolId) && (await one(c, `SELECT ${fn}($1) AS ok`, [req.actor.schoolId])).ok;
const worksDesk = ask("eduos_visitor_desk"), namesStaff = ask("eduos_crew_manager"), keepsList = ask("eduos_no_entry_keeper"), decides = ask("eduos_visit_decider"),
  readsRoster = ask("eduos_visitor_roster_reader"), viewsIds = ask("eduos_visit_id_viewer");
const suspended = async (c, req) => (await one(c, "SELECT eduos_visits_suspended($1) AS ok", [req.actor.schoolId])).ok;

const rosterAccess = async (c, id) => (await one(c, "SELECT eduos_visitor_roster_access($1) AS a", [id])).a;
/** An incident's visitors and their counts, or null when the caller may not read them. safety-routes.js puts the counts on the board. */
export async function visitorRoster(c, incidentId) {
  const access = await rosterAccess(c, incidentId);
  if (!["mark", "read"].includes(access)) return null;
  const visitors = (await rows(c, "SELECT * FROM eduos_visitor_roster($1)", [incidentId])).map(v => ({ id: v.id, visitorName: v.visitor_name, visitorType: v.visitor_type, destination: v.destination, hostName: v.host_name,
    waiting: v.waiting, signedInAt: v.signed_in_at, signedOutAt: v.signed_out_at, earlierDay: v.earlier_day, mark: v.mark, markedBy: v.marked_by, markedAt: v.marked_at }));
  // Signed out beats any mark: the desk saw them go.
  const left = v => Boolean(v.signedOutAt) || v.mark === "left_before", n = f => visitors.filter(f).length;
  return { canMark: access === "mark", visitors, totals: { visitors: visitors.length, accounted: n(v => !left(v) && v.mark === "accounted"), notFound: n(v => !left(v) && v.mark === "not_found"), left: n(left), unmarked: n(v => !left(v) && !v.mark) } };
}
const tellHost = (c, req, id, host) => enqueueNotifications(c, { districtId: req.actor.districtId, schoolId: req.actor.schoolId, recipients: [host], kind: "visitor", title: "Your visitor has arrived",
  body: "Please meet them at the front office. Stay with them near students.", refType: "school_visit", refId: id });

const NOTICES = { waiting: ["A visitor is waiting for your decision", "Open Visitors in EduOS, or go to the front office."], warn: ["Please check on a visitor", "Open Visitors in EduOS for details."] };
const tellDeciders = (c, req, id, recipients, about) => enqueueNotifications(c, { districtId: req.actor.districtId, schoolId: req.actor.schoolId, recipients, kind: "visitor",
  title: NOTICES[about][0], body: NOTICES[about][1], refType: "school_visit", refId: id });

const wrap = (allowed, fn) => async (req, res, next) => {
  try {
    const { status = 200, data } = await withTenantTransaction(req.actor, async c => {
      if (allowed && !(await allowed(c, req))) throw new HttpError(403, "forbidden");
      return fn(c, req);
    });
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) { sendError(res, next, e); }
};

const sha256 = body => crypto.createHash("sha256").update(body).digest("hex");
const imageKey = (req, id) => `visitors/${req.actor.districtId}/${id.toLowerCase()}`; // as the database writes it: the deletion queue uses its spelling
// The tablet's key lives in a cookie that page scripts and other sites can't read or send. Its writes also need a
// header a form or another site can't add, because there is no session and so no CSRF token.
const TABLET_COOKIE = "eduos_visitor_tablet", TABLET_DAYS = 365;
const tabletKey = req => { const t = parse(req.headers.cookie || "")[TABLET_COOKIE]; return /^[A-Za-z0-9_-]{43}$/.test(t || "") ? t : null; };
const fromTabletPage = req => req.get("x-eduos-visitor-tablet") === "1";
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // none that look alike
const IMAGE_REFUSED = { no_id_shown: 409, already_added: 409, visit_over: 409 };

export function registerVisitorRoutes(app, providers = historyMedia()) {
  const { storage, scanner } = providers, imagesReady = Boolean(storage && scanner);
  // After requireSession: the key is the account.
  const limit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `visitors:${req.actor.userId}` });
  const read = [requireSession, limit], write = [requireSession, limit, requireCsrf];

  app.get("/api/visitors/me", ...read, wrap(null, async (c, req) => ({ data: { worksDesk: await worksDesk(c, req), namesStaff: await namesStaff(c, req), keepsList: await keepsList(c, req), decides: await decides(c, req), readsRoster: await readsRoster(c, req), viewsIds: await viewsIds(c, req) } })));

  app.get("/api/visitors", ...read, wrap(worksDesk, async (c, req) => {
    const all = (await rows(c, `${VISIT} AND (v.signed_out_at IS NULL OR v.service_date = eduos_school_today($1)) ORDER BY v.signed_in_at DESC, v.id LIMIT 1000`, [req.actor.schoolId])).map(visitRow);
    const badge = (await one(c, "SELECT badge FROM school_visitor_settings WHERE school_id=$1", [req.actor.schoolId]))?.badge ?? "none";
    return { data: { suspended: await suspended(c, req), badge, idImages: imagesReady, onSite: all.filter(v => !v.signedOutAt && ["clear", "admitted"].includes(v.officeCheck)), left: all.filter(v => v.signedOutAt),
      waiting: all.filter(v => !v.signedOutAt && (v.officeCheck === "waiting" || (v.officeCheck === "refused" && !v.earlierDay))) } };
  }));

  app.post("/api/visitors", ...write, wrap(worksDesk, async (c, req) => {
    const a = req.actor, b = req.body || {}, host = b.hostUserId ?? null, place = b.destination ?? null;
    if (Object.keys(b).some(k => !VISIT_KEYS.includes(k)) || !validId(b.requestId) || !cleanText(b.visitorName, 120, 2) || !TYPES.includes(b.visitorType) || !REASONS.includes(b.reason)
        || !ID_TYPES.includes(b.idType) || (host !== null && !validId(host)) || (place !== null && !PLACES.includes(place)) || (host === null && place === null))
      throw new HttpError(400, "invalid_visit");
    if (await suspended(c, req)) throw new HttpError(409, "visits_suspended");
    if (host && !(await one(c, "SELECT eduos_visitor_staff_member($1,$2,true) AS ok", [a.schoolId, host])).ok) throw new HttpError(409, "host_not_found");
    const v = await one(c, `INSERT INTO school_visits(district_id,school_id,request_id,visitor_name,visitor_type,reason,host_user_id,destination,id_type,signed_in_by,service_date)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,eduos_school_today($2)) ON CONFLICT (school_id, request_id) DO NOTHING RETURNING id, office_check`,
      [a.districtId, a.schoolId, b.requestId, b.visitorName.trim(), b.visitorType, b.reason, host, place, b.idType, a.userId]);
    // The same request again (a double click) answers with the visit it already made.
    if (!v) return { data: visitRow(await one(c, `${VISIT} AND v.request_id = $2`, [a.schoolId, b.requestId])) };
    await audit(c, req, "sign_in", "school_visit", v.id, `type=${b.visitorType}`);
    if (v.office_check === "waiting") {
      await audit(c, req, "name_check_match", "school_visit", v.id, null);
      await tellDeciders(c, req, v.id, (await rows(c, "SELECT eduos_visit_deciders($1) AS id", [a.schoolId])).map(r => r.id), "waiting");
    } else {
      if (host) await tellHost(c, req, v.id, host);
      // A waiting visitor's deciders were just told; they see a warning beside the possible match.
      const warn = (await rows(c, "SELECT eduos_visit_warned($1) AS id", [v.id])).map(r => r.id);
      if (warn.length) {
        await audit(c, req, "warn", "school_visit", v.id, null);
        await tellDeciders(c, req, v.id, warn, "warn");
      }
    }
    return { status: 201, data: visitRow(await one(c, `${VISIT} AND v.id = $2`, [a.schoolId, v.id])) };
  }));

  app.post("/api/visitors/:id/sign-out", ...write, wrap(worksDesk, async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
    const done = await one(c, "UPDATE school_visits SET signed_out_by=$3 WHERE id=$1 AND school_id=$2 AND signed_out_at IS NULL AND office_check <> 'refused' RETURNING id", [req.params.id, req.actor.schoolId, req.actor.userId]);
    const v = await one(c, `${VISIT} AND v.id = $2`, [req.actor.schoolId, req.params.id]);
    if (!v) throw new HttpError(404, "visit_not_found");
    if (!done) throw new HttpError(409, "already_signed_out");
    await audit(c, req, "sign_out", "school_visit", v.id, null);
    return { data: visitRow(v) };
  }));

  app.get("/api/visitors/checks", ...read, wrap(decides, async (c, req) => {
    const list = (await rows(c, `${VISIT} AND v.office_check <> 'clear' AND ((v.office_check = 'waiting' AND v.signed_out_at IS NULL) OR v.service_date = eduos_school_today($1))
        ORDER BY (v.office_check = 'waiting') DESC, v.signed_in_at DESC, v.id LIMIT 200`, [req.actor.schoolId])).map(visitRow);
    for (const v of list) v.matches = (await rows(c, "SELECT * FROM eduos_visit_matches($1)", [v.id])).map(m => ({ personName: m.person_name, otherNames: m.other_names }));
    for (const v of list) v.stateMatches = (await rows(c, "SELECT * FROM eduos_visit_state_matches($1)", [v.id])).map(m => ({ state: OFFENDER_SOURCES[m.state_code]?.name ?? m.state_code, personName: m.person_name, birthYear: m.birth_year }));
    return { data: list };
  }));

  app.post("/api/visitors/:id/decision", ...write, wrap(decides, async (c, req) => {
    const a = req.actor, admit = req.body?.admit;
    if (!validId(req.params.id) || typeof admit !== "boolean") throw new HttpError(400, "invalid_decision");
    if (admit && await suspended(c, req)) throw new HttpError(409, "visits_suspended");
    const v = await one(c, `UPDATE school_visits SET office_check=$3, decided_by=$4 WHERE id=$1 AND school_id=$2 AND office_check='waiting' AND signed_out_at IS NULL RETURNING id, host_user_id`,
      [req.params.id, a.schoolId, admit ? "admitted" : "refused", a.userId]);
    if (!v) throw new HttpError(404, "visit_not_waiting");
    await audit(c, req, admit ? "admit" : "refuse", "school_visit", v.id, null);
    if (admit && v.host_user_id) await tellHost(c, req, v.id, v.host_user_id);
    return { data: visitRow(await one(c, `${VISIT} AND v.id = $2`, [a.schoolId, v.id])) };
  }));

  const imageBody = express.raw({ type: Object.keys(HISTORY_IMAGE_TYPES), limit: "20mb", inflate: false });
  app.post("/api/visitors/:id/id-image", ...write, async (req, res, next) => {
    const takes = async (c, sql = "SELECT eduos_visit_takes_id_image($1) AS s", more = []) => {
      const state = (await one(c, sql, [req.params.id, ...more])).s;
      if (state !== "ok") throw new HttpError(IMAGE_REFUSED[state] || 404, state || "visit_not_found");
    };
    try {
      if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
      // Who and which visit first, so nobody else's file is read or scanned.
      await withTenantTransaction(req.actor, async c => { if (!(await worksDesk(c, req))) throw new HttpError(403, "forbidden"); await takes(c); });
      if (!imagesReady) throw new HttpError(503, "media_storage_not_configured");
      const tooBig = await new Promise(done => imageBody(req, res, done));
      if (tooBig) throw new HttpError(tooBig.status === 413 ? 413 : 400, tooBig.status === 413 ? "file_too_large" : "file_required");
      const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase(), file = req.body;
      if (!HISTORY_IMAGE_TYPES[mime] || !Buffer.isBuffer(file) || !file.length) throw new HttpError(415, "unsupported_media_type");
      const clean = async buffer => {
        const { verdict } = await scanner.scan(buffer).catch(() => ({}));
        if (verdict === "clean") return;
        await withTenantTransaction(req.actor, c => audit(c, req, "blocked", "visitor_id_image", req.params.id, null, "failure"));
        throw verdict === "infected" ? new HttpError(422, "file_failed_virus_scan") : new HttpError(503, "scanning_unavailable");
      };
      await clean(file);
      const image = await processHistoryImage(file, mime).catch(e => { throw new HttpError(e.status || 422, e.status ? e.message : "not_a_valid_image"); });
      await clean(image.buffer);
      // On its own first: storage can keep a file whose answer or commit is then lost, and the visit must still delete it.
      await withTenantTransaction(req.actor, c => takes(c, "SELECT eduos_visit_id_image_sending($1) AS s"));
      await withTenantTransaction(req.actor, async c => {
        await takes(c, "SELECT eduos_add_visit_id_image($1,$2,$3,$4) AS s", [image.mimeType, image.buffer.length, sha256(image.buffer)]);
        await audit(c, req, "upload", "visitor_id_image", req.params.id, null);
        await storage.put(imageKey(req, req.params.id), image.buffer, image.mimeType).catch(() => { throw new HttpError(503, "storage_unavailable"); });
      });
      res.set("Cache-Control", "no-store").status(201).json({ data: { id: req.params.id } });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/visitors/:id/id-image", ...read, async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const f = await withTenantTransaction(req.actor, async c => {
        if (!(await viewsIds(c, req))) throw new HttpError(403, "forbidden");
        const row = await one(c, "SELECT * FROM eduos_visit_id_image($1)", [req.params.id]);
        if (!row) throw new HttpError(404, "image_not_found");
        await audit(c, req, "view", "visitor_id_image", req.params.id, null);
        return row;
      });
      const body = storage && await storage.get(imageKey(req, req.params.id), f.size_bytes).catch(() => null);
      if (!body || body.length !== f.size_bytes || sha256(body) !== f.sha256) throw new HttpError(503, "file_unavailable");
      res.set({ "Content-Type": f.mime_type, "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" }).send(body);
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/visitors/id-images", ...read, wrap(viewsIds, async c => ({ data: (await rows(c, "SELECT * FROM eduos_visit_id_images()")).map(v => ({ id: v.id, visitorName: v.visitor_name, idType: v.id_type, signedInAt: v.signed_in_at })) })));

  app.get("/api/visitors/warnings", ...read, wrap(decides, async c => ({ data: (await rows(c, "SELECT * FROM eduos_visit_warnings()")).map(v => ({ id: v.id, visitorName: v.visitor_name, visitorType: v.visitor_type,
    reason: v.reason, signedInAt: v.signed_in_at, signedOutAt: v.signed_out_at, warnings: v.kinds })) })));

  const sets = async (c, req) => req.actor.role === "superintendent" && req.actor.membershipRole === "superintendent";
  app.get("/api/visitors/state-lists", ...read, wrap(async (c, req) => await sets(c, req) || decides(c, req), async (c, req) => {
    const used = new Map((await rows(c, "SELECT * FROM eduos_offender_list_status()")).map(l => [l.state_code, l])), canChange = await sets(c, req);
    return { data: { canChange, running: config.offenderListCheckSeconds > 0, lists: Object.entries(OFFENDER_SOURCES).filter(([state]) => canChange || used.has(state)).map(([state, x]) => {
      const l = used.get(state);
      return { state, name: x.name, agency: x.agency, enabled: Boolean(l), loadedAt: l?.loaded_at ?? null, entries: l?.entries ?? 0, problem: l?.problem ?? null };
    }) } };
  }));

  app.put("/api/visitors/state-lists", ...write, wrap(sets, async (c, req) => {
    const a = req.actor, { state, enabled } = req.body || {};
    if (typeof state !== "string" || !Object.hasOwn(OFFENDER_SOURCES, state) || typeof enabled !== "boolean") throw new HttpError(400, "invalid_state_list");
    await c.query(`INSERT INTO district_offender_list_settings(district_id,state_code,enabled,set_by) VALUES ($1,$2,$3,$4)
        ON CONFLICT (district_id, state_code) DO UPDATE SET enabled=EXCLUDED.enabled, set_by=EXCLUDED.set_by, set_at=now()`, [a.districtId, state, enabled, a.userId]);
    await audit(c, req, enabled ? "enable" : "disable", "state_offender_list", a.districtId, `state=${state}`);
    return { data: { state, enabled } };
  }));

  app.put("/api/visitors/settings", ...write, wrap(namesStaff, async (c, req) => {
    const a = req.actor, badge = req.body?.badge;
    if (!BADGES.includes(badge)) throw new HttpError(400, "invalid_badge");
    if (!(await c.query("UPDATE school_visitor_settings SET badge=$2, set_by=$3, set_at=now() WHERE school_id=$1", [a.schoolId, badge, a.userId])).rowCount)
      await c.query("INSERT INTO school_visitor_settings(district_id,school_id,badge,set_by) VALUES ($1,$2,$3,$4)", [a.districtId, a.schoolId, badge, a.userId]);
    await audit(c, req, "update", "school_visitor_settings", a.schoolId, `badge=${badge}`);
    return { data: { badge } };
  }));

  app.get("/api/visitors/no-entry", ...read, wrap(keepsList, async (c, req) => ({ data: (await rows(c, `SELECT e.id, e.person_name, e.other_names, e.added_at, u.display_name FROM school_no_entry_list e JOIN users u ON u.id = e.added_by
      WHERE e.school_id = $1 AND e.removed_at IS NULL ORDER BY lower(e.person_name), e.id`, [req.actor.schoolId])).map(e => ({ id: e.id, personName: e.person_name, otherNames: e.other_names, addedBy: e.display_name, addedAt: e.added_at })) })));

  app.post("/api/visitors/no-entry", ...write, wrap(keepsList, async (c, req) => {
    const a = req.actor, b = req.body || {}, others = b.otherNames ?? [];
    if (Object.keys(b).some(k => !["personName", "otherNames"].includes(k)) || !Array.isArray(others) || others.length > 5 || ![b.personName, ...others].every(n => cleanText(n, 120, 2))
        || (await one(c, "SELECT bool_or(length(array_to_string(eduos_name_words(n), '')) < 2) AS bad FROM unnest($1::text[]) n", [[b.personName, ...others]])).bad) throw new HttpError(400, "invalid_entry");
    const e = await one(c, "INSERT INTO school_no_entry_list(district_id,school_id,person_name,other_names,added_by) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [a.districtId, a.schoolId, b.personName.trim(), others.map(n => n.trim()), a.userId]);
    await audit(c, req, "add", "school_no_entry", e.id, null);
    return { status: 201, data: { id: e.id } };
  }));

  app.post("/api/visitors/no-entry/:id/remove", ...write, wrap(keepsList, async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
    const e = await one(c, "UPDATE school_no_entry_list SET removed_by=$3 WHERE id=$1 AND school_id=$2 AND removed_at IS NULL RETURNING id", [req.params.id, req.actor.schoolId, req.actor.userId]);
    if (!e) throw new HttpError(404, "not_found");
    await audit(c, req, "remove", "school_no_entry", e.id, null);
    return { data: { id: e.id } };
  }));

  app.get("/api/visitors/hosts", ...read, wrap(worksDesk, async (c, req) => {
    if (!cleanText(req.query.q, 100, 2)) throw new HttpError(400, "query_required");
    return { data: (await rows(c, "SELECT * FROM eduos_visitor_hosts($1)", [req.query.q])).map(r => ({ userId: r.user_id, displayName: r.display_name })) };
  }));

  app.get("/api/visitors/staff", ...read, wrap(namesStaff, async (c, req) => {
    const a = req.actor;
    const staff = await rows(c, `SELECT v.id, v.user_id, v.duty, u.display_name FROM school_visitor_staff v JOIN users u ON u.id = v.user_id
        WHERE v.school_id = $1 AND v.removed_at IS NULL ORDER BY u.display_name, v.id`, [a.schoolId]);
    const eligible = await rows(c, `SELECT DISTINCT u.id, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
        WHERE m.district_id = $1 AND m.school_id = $2 AND m.status = 'active' AND m.role = ANY(eduos_visitor_staff_roles())
        ORDER BY u.display_name, u.id`, [a.districtId, a.schoolId]);
    return { data: { staff: staff.map(r => ({ id: r.id, userId: r.user_id, duty: r.duty, displayName: r.display_name })), eligible: eligible.map(r => ({ userId: r.id, displayName: r.display_name })) } };
  }));

  app.post("/api/visitors/staff", ...write, wrap(namesStaff, async (c, req) => {
    const a = req.actor, userId = req.body?.userId, duty = req.body?.duty ?? "desk";
    if (!validId(userId) || !DUTIES.includes(duty)) throw new HttpError(400, "invalid_user_id");
    if (!(await one(c, "SELECT eduos_visitor_staff_member($1,$2,false) AS ok", [a.schoolId, userId])).ok) throw new HttpError(409, "not_eligible");
    const v = await one(c, `INSERT INTO school_visitor_staff(district_id,school_id,user_id,named_by,duty) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (district_id, school_id, user_id, duty) WHERE removed_at IS NULL DO NOTHING RETURNING id`, [a.districtId, a.schoolId, userId, a.userId, duty]);
    if (!v) throw new HttpError(409, "already_named");
    await audit(c, req, "add", "school_visitor_staff", v.id, `duty=${duty}`);
    return { status: 201, data: { id: v.id, userId, duty } };
  }));

  app.post("/api/visitors/staff/:id/remove", ...write, wrap(namesStaff, async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
    const v = await one(c, "UPDATE school_visitor_staff SET removed_by=$3 WHERE id=$1 AND school_id=$2 AND removed_at IS NULL RETURNING id", [req.params.id, req.actor.schoolId, req.actor.userId]);
    if (!v) throw new HttpError(404, "not_found");
    await audit(c, req, "remove", "school_visitor_staff", v.id, null);
    return { data: { id: v.id } };
  }));

  app.get("/api/safety/incidents/:id/visitors", ...read, wrap(null, async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_incident_id");
    const roster = await visitorRoster(c, req.params.id);
    if (!roster) throw new HttpError(403, "forbidden");
    await audit(c, req, "read", "visitor_roster", req.params.id, `visitors=${roster.totals.visitors}`);
    return { data: roster };
  }));

  app.post("/api/safety/incidents/:id/visitors/:visitId/mark", ...write, wrap(null, async (c, req) => {
    const a = req.actor, { id, visitId } = req.params, status = req.body?.status;
    if (!validId(id) || !validId(visitId) || !MARKS.includes(status)) throw new HttpError(400, "invalid_mark");
    const access = await rosterAccess(c, id);
    if (!access || a.role === "superintendent") throw new HttpError(403, "forbidden");
    if (access !== "mark") throw new HttpError(409, "incident_not_live");
    if (!(await one(c, "SELECT 1 AS ok FROM eduos_visitor_roster($1) WHERE id=$2", [id, visitId]))) throw new HttpError(404, "visitor_not_on_roster");
    await c.query("INSERT INTO school_visit_marks(district_id,school_id,incident_id,visit_id,status,marked_by) VALUES ($1,$2,$3,$4,$5,$6)", [a.districtId, a.schoolId, id, visitId, status, a.userId]);
    await audit(c, req, "mark", "school_visit", visitId, `incident=${id} status=${status}`);
    return { status: 201, data: { id: visitId, status } };
  }));

  app.post("/api/visitors/:id/id-check", ...write, wrap(worksDesk, async (c, req) => {
    const a = req.actor, idType = req.body?.idType, host = req.body?.hostUserId ?? null;
    if (!validId(req.params.id) || !ID_TYPES.includes(idType) || (host !== null && !validId(host))) throw new HttpError(400, "invalid_id_check");
    if (host && !(await one(c, "SELECT eduos_visitor_staff_member($1,$2,true) AS ok", [a.schoolId, host])).ok) throw new HttpError(409, "host_not_found");
    const v = await one(c, `UPDATE school_visits SET id_type=$3, host_user_id=$4, id_checked_by=$5 WHERE id=$1 AND school_id=$2 AND id_type='unchecked' AND signed_out_at IS NULL AND office_check <> 'refused'
      RETURNING id, office_check`, [req.params.id, a.schoolId, idType, host, a.userId]);
    if (!v) throw new HttpError(404, "nothing_to_check");
    await audit(c, req, "check_id", "school_visit", v.id, null);
    if (host && v.office_check !== "waiting") await tellHost(c, req, v.id, host);
    return { data: visitRow(await one(c, `${VISIT} AND v.id = $2`, [a.schoolId, v.id])) };
  }));

  app.get("/api/visitors/tablets", ...read, wrap(namesStaff, async (c, req) => ({ data: (await rows(c, `SELECT t.id, t.paired_at, t.made_at, t.code_expires_at, u.display_name FROM school_visitor_tablets t JOIN users u ON u.id = t.made_by
      WHERE t.school_id = $1 AND t.removed_at IS NULL AND (t.paired_at IS NOT NULL OR t.code_expires_at > now()) ORDER BY t.made_at, t.id`, [req.actor.schoolId])).map(t => ({ id: t.id, madeBy: t.display_name, madeAt: t.made_at, pairedAt: t.paired_at })) })));

  app.post("/api/visitors/tablets", ...write, wrap(namesStaff, async (c, req) => {
    const a = req.actor, code = Array.from({ length: 10 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join("");
    const t = await one(c, "INSERT INTO school_visitor_tablets(district_id,school_id,code_hash,made_by) VALUES ($1,$2,$3,$4) RETURNING id, code_expires_at", [a.districtId, a.schoolId, sha256(code), a.userId]);
    await audit(c, req, "add", "school_visitor_tablet", t.id, null);
    return { status: 201, data: { id: t.id, code, expiresAt: t.code_expires_at } };
  }));

  app.post("/api/visitors/tablets/:id/remove", ...write, wrap(namesStaff, async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
    const t = await one(c, "UPDATE school_visitor_tablets SET removed_by=$3 WHERE id=$1 AND school_id=$2 AND removed_at IS NULL RETURNING id", [req.params.id, req.actor.schoolId, req.actor.userId]);
    if (!t) throw new HttpError(404, "not_found");
    await audit(c, req, "remove", "school_visitor_tablet", t.id, null);
    return { data: { id: t.id } };
  }));

  // The tablet itself: no session, so its own limiters, keyed on the network address (pairing) and the key.
  const pairLimit = rateLimit({ windowMs: 10 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const tabletLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `visitor-tablet:${sha256(tabletKey(req) || "none")}` });
  // Acts for its school with a role that has no rights of its own; the functions it calls check the key again.
  const tabletActor = t => ({ districtId: t.district_id, schoolId: t.school_id, userId: t.made_by, role: "visitor_tablet", membershipRole: "visitor_tablet" });
  const findTablet = async key => (await pool.query("SELECT * FROM eduos_visitor_tablet($1)", [sha256(key)])).rows[0];

  app.post("/api/visitor-tablet/pair", pairLimit, async (req, res, next) => {
    try {
      const code = typeof req.body?.code === "string" ? req.body.code.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
      if (!fromTabletPage(req) || code.length !== 10) return res.status(400).json({ error: "code_not_valid" });
      const key = crypto.randomBytes(32).toString("base64url");
      if (!(await pool.query("SELECT eduos_visitor_tablet_pair($1,$2) AS ok", [sha256(code), sha256(key)])).rows[0].ok) return res.status(400).json({ error: "code_not_valid" });
      res.append("Set-Cookie", serialize(TABLET_COOKIE, key, { httpOnly: true, secure: config.secureCookies, sameSite: "strict", path: "/api/visitor-tablet", maxAge: TABLET_DAYS * 86400 }));
      res.set("Cache-Control", "no-store").status(201).json({ data: { paired: true } });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/visitor-tablet", tabletLimit, async (req, res, next) => {
    try {
      const key = tabletKey(req);
      if (!key) return res.status(401).json({ error: "tablet_not_paired" });
      const t = await findTablet(key);
      if (!t) return res.status(401).json({ error: "tablet_not_paired" });
      req.actor = tabletActor(t);
      const paused = await withTenantTransaction(req.actor, c => suspended(c, req));
      res.set("Cache-Control", "no-store").json({ data: { schoolName: t.school_name, suspended: paused } });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/visitor-tablet/visits", tabletLimit, async (req, res, next) => {
    try {
      const key = tabletKey(req), b = req.body || {};
      if (!key || !fromTabletPage(req)) return res.status(401).json({ error: "tablet_not_paired" });
      if (Object.keys(b).some(k => !["requestId", "visitorName", "visitorType", "reason", "destination"].includes(k)) || !validId(b.requestId) || !cleanText(b.visitorName, 120, 2)
          || !TYPES.includes(b.visitorType) || !REASONS.includes(b.reason) || !PLACES.includes(b.destination)) return res.status(400).json({ error: "invalid_visit" });
      const t = await findTablet(key);
      if (!t) return res.status(401).json({ error: "tablet_not_paired" });
      req.actor = tabletActor(t);
      const outcome = await withTenantTransaction(req.actor, async c => {
        const r = (await one(c, "SELECT eduos_visitor_tablet_sign_in($1,$2,$3,$4,$5,$6) AS r", [sha256(key), b.requestId, b.visitorName, b.visitorType, b.reason, b.destination])).r;
        if (!r) throw new HttpError(401, "tablet_not_paired");
        if (r.outcome === "suspended") throw new HttpError(409, "visits_suspended");
        if (!r.again) await audit(c, req, "sign_in", "school_visit", r.visitId, `tablet=${t.id}`); // recorded against whoever set the tablet up, with its own role
        if (r.tell.length) await tellDeciders(c, req, r.visitId, r.tell, r.outcome === "waiting" ? "waiting" : "warn");
        return r.outcome;
      });
      res.set("Cache-Control", "no-store").status(201).json({ data: { outcome } });
    } catch (e) { sendError(res, next, e); }
  });
}
