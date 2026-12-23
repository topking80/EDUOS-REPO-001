// ATH-14 part C step B (db/348): the district sports slip. One slip per season
// carries the district's sharing statement for the medical action cards that
// travel with a team to another district; a guardian signs it for their child.
//
//   GET  /api/district/sports-slips              the district office's superintendent: every version, with answer counts
//   POST /api/district/sports-slips              superintendent {seasonName, startsOn, endsOn, statement}: a new version
//   POST /api/district/sports-slips/:id/close    superintendent
//   GET  /api/family/sports-slips                a parent or guardian: open slips for each of their children
//   POST /api/family/sports-slips/:id/sign       a parent or guardian {studentId, decision, signedName, consent, statementSha256, verificationId?}
//     (SIGN-01, db/372: a yes carries verificationId, the fresh sign-in made for this slip and child; a no never waits on one)
//
// Every check happens in the definers too; the routes check the input first.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, rows, sendError, validId } from "./role-app-util.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = v => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const clean = v => v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
const ymd = d => (d instanceof Date ? d.toISOString().slice(0, 10) : d);

export function parseSlip(b) {
  if (!keysOnly(b, ["seasonName", "startsOn", "endsOn", "statement"]) || typeof b.seasonName !== "string" || typeof b.statement !== "string"
      || !validDay(b.startsOn) || !validDay(b.endsOn) || b.endsOn < b.startsOn
      || (Date.parse(b.endsOn) - Date.parse(b.startsOn)) / 86_400_000 > 366) throw new HttpError(400, "invalid_sports_slip");
  const seasonName = clean(b.seasonName), statement = clean(b.statement);
  if (seasonName.length < 2 || seasonName.length > 80 || statement.length < 20 || statement.length > 4000) throw new HttpError(400, "invalid_sports_slip");
  return { seasonName, startsOn: b.startsOn, endsOn: b.endsOn, statement };
}

export function parseSignature(b) {
  if (!keysOnly(b, ["studentId", "decision", "signedName", "consent", "statementSha256", "verificationId"]) || !validId(b.studentId)
      || (b.decision === "granted" ? !validId(b.verificationId) : b.verificationId !== undefined)
      || !["granted", "declined"].includes(b.decision) || typeof b.signedName !== "string" || clean(b.signedName).length < 2
      || clean(b.signedName).length > 120 || b.consent !== true || !/^[a-f0-9]{64}$/.test(b.statementSha256 || "")) throw new HttpError(400, "invalid_signature");
  return { studentId: b.studentId, decision: b.decision, signedName: clean(b.signedName), statementSha256: b.statementSha256, verificationId: b.verificationId ?? null };
}

const slipOut = s => ({ id: s.id, version: s.version, seasonName: s.season_name, startsOn: ymd(s.season_starts_on), endsOn: ymd(s.season_ends_on),
  statement: s.statement, statementSha256: s.statement_sha256, status: s.status, createdAt: s.created_at, closedAt: s.closed_at,
  granted: s.granted ?? 0, declined: s.declined ?? 0 });

export function registerDistrictSportsSlipRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `slip:${req.actor.userId}` });
  const supt = a => a.role === "superintendent" && !a.schoolId;
  const run = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId || (req.actor.tenantKind && req.actor.tenantKind !== "district")) throw new HttpError(403, "district_membership_required");
      if (req.params.id !== undefined && !validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const input = parse(req.body ?? {});
      const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (e) {
      if (e.code === "42501") return sendError(res, next, new HttpError(403, "not_allowed"));
      if (e.code === "P0002") return sendError(res, next, new HttpError(404, e.message));
      if (e.code === "P0001") return sendError(res, next, new HttpError(409, e.message));
      if (e.code === "23514" && /fresh sign-in/.test(e.message)) return sendError(res, next, new HttpError(403, "signing_verification_required"));
      sendError(res, next, e);
    }
  };
  const none = b => { if (!keysOnly(b, [])) throw new HttpError(400, "invalid_body"); return null; };

  app.get("/api/district/sports-slips", requireSession, limiter, run(() => null, async (c, req) => {
    if (!supt(req.actor)) throw new HttpError(403, "district_superintendent_only");
    return (await rows(c, "SELECT * FROM eduos_sports_slips()")).map(slipOut);
  }));
  app.post("/api/district/sports-slips", requireSession, limiter, requireCsrf, run(parseSlip, async (c, req, v) => {
    if (!supt(req.actor)) throw new HttpError(403, "district_superintendent_only");
    const [s] = await rows(c, "SELECT * FROM eduos_sports_slip_write($1,$2,$3,$4)", [v.seasonName, v.startsOn, v.endsOn, v.statement]);
    await audit(c, req, "write", "district_sports_slip", s.id, `version=${s.version};season=${v.startsOn}..${v.endsOn};sha256=${s.statement_sha256}`);
    return slipOut(s);
  }, 201));
  app.post("/api/district/sports-slips/:id/close", requireSession, limiter, requireCsrf, run(none, async (c, req) => {
    if (!supt(req.actor)) throw new HttpError(403, "district_superintendent_only");
    const [r] = await rows(c, "SELECT eduos_sports_slip_close($1) AS ok", [req.params.id]);
    if (!r.ok) throw new HttpError(404, "sports_slip_not_found");
    await audit(c, req, "close", "district_sports_slip", req.params.id, null);
    return { id: req.params.id, status: "closed" };
  }));

  app.get("/api/family/sports-slips", requireSession, limiter, run(() => null, async (c, req) => {
    if (req.actor.role !== "parent") throw new HttpError(403, "families_only");
    return (await rows(c, "SELECT * FROM eduos_sports_slip_family()")).map(s => ({ id: s.slip_id, version: s.version, seasonName: s.season_name,
      startsOn: ymd(s.season_starts_on), endsOn: ymd(s.season_ends_on), statement: s.statement, statementSha256: s.statement_sha256,
      studentId: s.student_id, studentName: s.student_name, decision: s.decision, signedName: s.signed_name, signedAt: s.signed_at, signedByMe: Boolean(s.signed_by_me) }));
  }));
  app.post("/api/family/sports-slips/:id/sign", requireSession, limiter, requireCsrf, run(parseSignature, async (c, req, v) => {
    if (req.actor.role !== "parent") throw new HttpError(403, "families_only");
    // SIGN-01: for a yes the definer consumes the fresh sign-in after the slip's own checks.
    const [r] = await rows(c, "SELECT eduos_sports_slip_sign($1,$2,$3,$4,$5,$6) AS id", [req.params.id, v.studentId, v.decision, v.signedName, v.statementSha256, v.verificationId]);
    await audit(c, req, "sign", "district_sports_slip", req.params.id, `student=${v.studentId};decision=${v.decision};sha256=${v.statementSha256}`);
    return { id: r.id, decision: v.decision };
  }, 201));
}
