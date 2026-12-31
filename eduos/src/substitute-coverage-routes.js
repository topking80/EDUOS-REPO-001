// APP-15 / OPS-02 coverage pool, shift lifecycle, and generic handoffs.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { idempotencyKey, claimReplay } from "./offline-replay.js";
import { withTenantTransaction } from "./db.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";

const ROLES = ["teacher", "aide", "nurse", "bus_driver", "office_staff"];
const LEADS = ["superintendent", "it_admin", "principal", "vice_principal"];
const STAFF = [...LEADS, "teacher", "driver", "sro", "librarian", "counselor", "nurse", "maintenance", "lunch_staff", "coach", "school_secretary"];
const validBody = (body, keys) => body && typeof body === "object" && !Array.isArray(body)
  && Object.getPrototypeOf(body) === Object.prototype && Object.keys(body).every(key => keys.includes(key));
// db/248: what to remove from a handoff note, by the kind the database finds.
const NOTE_HINTS = {
  student_name: "Remove the student's name.",
  health: "Remove the health details.",
  iep: "Remove the IEP or 504 details.",
  discipline: "Remove the discipline details."
};
const isSchoolLead = actor => ["principal", "vice_principal"].includes(actor?.role);

const resultPoolMember = member => ({
  id: member.id,
  userId: member.user_id,
  coverageRoles: member.coverage_roles,
  schoolIds: member.school_ids,
  status: member.status,
  clearanceVerified: member.clearance_verified
});

const resultShift = shift => ({
  id: shift.id,
  schoolId: shift.school_id,
  absentUserId: shift.absent_user_id,
  requestedBy: shift.requested_by,
  shiftDate: shift.shift_date,
  shiftWindow: shift.shift_window,
  startsAt: shift.starts_at,
  endsAt: shift.ends_at,
  roleNeeded: shift.role_needed,
  ...(shift.location_label ? { locationLabel: shift.location_label } : {}),
  status: shift.status,
  ...(shift.substitute_user_id ? { substituteUserId: shift.substitute_user_id } : {}),
  ...(shift.submitted_at ? { submittedAt: shift.submitted_at } : {}),
  ...(shift.handoff_notes ? { handoffNotes: shift.handoff_notes } : {}),
  ...(shift.starts_local ? { startsLocal: shift.starts_local, endsLocal: shift.ends_local } : {})
});
// The school's own wall-clock times for display; a device may be in another zone.
const LOCAL_TIMES = ["starts", "ends"].map(x =>
  `CASE WHEN sc.id IS NOT NULL THEN to_char(s.${x}_at AT TIME ZONE eduos_zone_or_utc(sc.timezone), 'YYYY-MM-DD"T"HH24:MI') END AS ${x}_local`).join(", ");
const SCHOOL_ZONE = "LEFT JOIN schools sc ON sc.id = s.school_id AND sc.district_id = s.district_id";
const resultOpenShift = shift => {
  const result = resultShift(shift);
  delete result.absentUserId;
  delete result.requestedBy;
  delete result.status;
  return result;
};

const wrap = fn => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, client => fn(client, req));
    res.setHeader("Cache-Control", "no-store");
    res.json({ data });
  } catch (error) {
    if (error?.code === "23P01") return res.status(409).json({ error: "substitute_double_booked" });
    if (error?.code === "23505") return res.status(409).json({ error: "pool_member_exists" });
    sendError(res, next, error);
  }
};

export function registerSubstituteCoverageRoutes(app) {
  registerNotificationKind("coverage");
  const limit = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: req => `sub-cov:${req.actor?.userId}`
  });
  const isLead = req => LEADS.includes(req.actor?.role);
  const validDates = body => {
    if (!body || typeof body !== "object"
      || !/^\d{4}-\d{2}-\d{2}$/.test(body.shiftDate || "")
      || !Number.isFinite(Date.parse(`${body.shiftDate}T00:00:00Z`))
      || new Date(`${body.shiftDate}T00:00:00Z`).toISOString().slice(0, 10) !== body.shiftDate
      || !["full_day", "morning", "afternoon", "custom"].includes(body.shiftWindow)) return false;
    if (body.shiftWindow === "custom") {
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(body.startTime || "")
        && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.endTime || "")
        && body.endTime > body.startTime;
    }
    return !Object.hasOwn(body, "startTime") && !Object.hasOwn(body, "endTime");
  };

  app.get("/api/substitute-coverage/staff", requireSession, limit, wrap(async (client, req) => {
    if (!isLead(req)) throw new HttpError(403, "forbidden");
    return rows(client, `
      SELECT DISTINCT u.id AS "userId", u.display_name AS "displayName", m.role, m.school_id AS "schoolId"
      FROM users u JOIN memberships m ON m.user_id = u.id
      WHERE u.status = 'active' AND m.district_id = $1 AND m.status = 'active'
        AND m.role NOT IN ('parent', 'pupil')
        AND ($2::uuid IS NULL OR m.school_id = $2 OR m.role IN ('superintendent', 'it_admin')
          OR EXISTS (
            SELECT 1
            FROM substitute_pool_members p
            WHERE p.district_id = m.district_id
              AND p.user_id = u.id
              AND p.status = 'active'
              AND (p.school_ids IS NULL OR $2 = ANY(p.school_ids))
          ))
      ORDER BY u.display_name, m.role, m.school_id
    `, [req.actor.districtId, isSchoolLead(req.actor) ? req.actor.schoolId : null]);
  }));

  app.get("/api/substitute-coverage/pool", requireSession, limit, wrap(async (client, req) => {
    if (!isLead(req)) throw new HttpError(403, "forbidden");
    const members = await rows(client, `
      SELECT id, user_id, coverage_roles, school_ids, status, clearance_verified
      FROM substitute_pool_members
      ORDER BY created_at DESC
    `);
    return members.map(resultPoolMember);
  }));

  app.post("/api/substitute-coverage/pool", requireSession, limit, requireCsrf, wrap(async (client, req) => {
    const body = req.body;
    if (!validBody(body, ["userId", "coverageRoles", "schoolIds", "clearanceVerified"])
      || !validId(body.userId)
      || !Array.isArray(body.coverageRoles)
      || !body.coverageRoles.length
      || body.coverageRoles.some(role => !ROLES.includes(role))
      || (body.schoolIds != null && (!Array.isArray(body.schoolIds) || body.schoolIds.some(id => !validId(id))))
      || (body.clearanceVerified != null && typeof body.clearanceVerified !== "boolean")) {
      throw new HttpError(400, "invalid_pool_member");
    }
    if (!isLead(req)) throw new HttpError(403, "forbidden");
    if (isSchoolLead(req.actor)
      && (!Array.isArray(body.schoolIds) || body.schoolIds.length !== 1 || body.schoolIds[0] !== req.actor.schoolId)) {
      throw new HttpError(400, "pool_school_scope_required");
    }
    const member = await one(client, `
      SELECT 1
      FROM users u
      JOIN memberships m ON m.user_id = u.id
      WHERE u.id = $1 AND u.status = 'active'
        AND m.district_id = $2 AND m.status = 'active'
        AND m.role NOT IN ('parent', 'pupil')
        AND ($3::uuid IS NULL OR m.school_id = $3)
    `, [body.userId, req.actor.districtId, isSchoolLead(req.actor) ? req.actor.schoolId : null]);
    if (!member) throw new HttpError(400, "staff_member_required");
    const inserted = await one(client, `
      INSERT INTO substitute_pool_members (
        district_id, user_id, coverage_roles, school_ids, clearance_verified,
        clearance_verified_by, clearance_verified_at, created_by
      )
      VALUES ($1, $2, $3, $4, $5,
        CASE WHEN $5 THEN $6::uuid END,
        CASE WHEN $5 THEN now() END, $6)
      RETURNING id, user_id, coverage_roles, school_ids, status, clearance_verified
    `, [req.actor.districtId, body.userId, body.coverageRoles, body.schoolIds ?? null,
      body.clearanceVerified ?? false, req.actor.userId]);
    await audit(client, req, "create", "substitute_pool_members", inserted.id);
    return resultPoolMember(inserted);
  }));

  app.patch("/api/substitute-coverage/pool/:id", requireSession, limit, requireCsrf, wrap(async (client, req) => {
    const body = req.body;
    if (!validId(req.params.id)
      || !validBody(body, ["coverageRoles", "schoolIds", "status", "clearanceVerified"])
      || !Object.keys(body).length
      || (body.coverageRoles != null && (!Array.isArray(body.coverageRoles) || !body.coverageRoles.length || body.coverageRoles.some(role => !ROLES.includes(role))))
      || (body.schoolIds != null && (!Array.isArray(body.schoolIds) || body.schoolIds.some(id => !validId(id))))
      || (body.status != null && !["active", "inactive"].includes(body.status))
      || (body.clearanceVerified != null && typeof body.clearanceVerified !== "boolean")) {
      throw new HttpError(400, "invalid_pool_member");
    }
    if (!isLead(req)) throw new HttpError(403, "forbidden");
    if (isSchoolLead(req.actor) && Object.hasOwn(body, "schoolIds")
      && (!Array.isArray(body.schoolIds) || body.schoolIds.length !== 1 || body.schoolIds[0] !== req.actor.schoolId)) {
      throw new HttpError(400, "pool_school_scope_required");
    }
    const updated = await one(client, `
      UPDATE substitute_pool_members
      SET coverage_roles = coalesce($2, coverage_roles),
          school_ids = CASE WHEN $3 THEN $4::uuid[] ELSE school_ids END,
          status = coalesce($5, status),
          clearance_verified = coalesce($6, clearance_verified),
          clearance_verified_by = CASE WHEN $6 THEN $7 ELSE clearance_verified_by END,
          clearance_verified_at = CASE WHEN $6 THEN now() ELSE clearance_verified_at END,
          updated_at = now()
      WHERE id = $1
      RETURNING id, user_id, coverage_roles, school_ids, status, clearance_verified
    `, [req.params.id, body.coverageRoles ?? null, Object.hasOwn(body, "schoolIds"), body.schoolIds ?? null,
      body.status ?? null, body.clearanceVerified ?? null, req.actor.userId]);
    if (!updated) throw new HttpError(404, "pool_member_not_found");
    await audit(client, req, "update", "substitute_pool_members", updated.id);
    return resultPoolMember(updated);
  }));

  app.post("/api/substitute-coverage/shifts", requireSession, limit, requireCsrf, wrap(async (client, req) => {
    const body = req.body;
    const keys = ["schoolId", "absentUserId", "shiftDate", "shiftWindow", "startTime", "endTime", "roleNeeded", "locationLabel", "handoffNotes"];
    if (!validBody(body, keys)
      || !validId(body.schoolId)
      || !validId(body.absentUserId)
      || !validDates(body)
      || !ROLES.includes(body.roleNeeded)
      || (body.locationLabel != null && !cleanText(body.locationLabel, 120))
      || (body.handoffNotes != null && !cleanText(body.handoffNotes, 2000))) {
      throw new HttpError(400, "invalid_shift");
    }
    try { idempotencyKey(req); } catch (e) { throw new HttpError(e.status, e.code); }
    if (!isLead(req) && !(STAFF.includes(req.actor.role)
      && req.actor.schoolId === body.schoolId && req.actor.userId === body.absentUserId)) {
      throw new HttpError(403, "forbidden");
    }
    const window = body.shiftWindow === "custom"
      ? [body.startTime, body.endTime]
      : ({ full_day: ["07:30", "15:30"], morning: ["07:30", "11:30"], afternoon: ["11:30", "15:30"] })[body.shiftWindow];
    // Local times become instants in the school's zone. A time inside a spring-forward
    // gap does not exist there and would silently move, so it must round-trip unchanged.
    const school = await one(client, `
      SELECT x.today, x.last_shift_date, x.starts_at, x.ends_at,
        (x.starts_at AT TIME ZONE x.tz) = ($3::date + $4::time)
          AND (x.ends_at AT TIME ZONE x.tz) = ($3::date + $5::time) AS local_times_exist
      FROM (
        SELECT eduos_school_today(id)::text AS today,
          (eduos_school_today(id) + 180)::text AS last_shift_date,
          coalesce(timezone, 'UTC') AS tz,
          ($3::date + $4::time) AT TIME ZONE coalesce(timezone, 'UTC') AS starts_at,
          ($3::date + $5::time) AT TIME ZONE coalesce(timezone, 'UTC') AS ends_at
        FROM schools
        WHERE id = $1 AND district_id = $2
      ) x
    `, [body.schoolId, req.actor.districtId, body.shiftDate, window[0], window[1]]);
    if (!school) throw new HttpError(404, "school_not_found");
    if (body.shiftDate < school.today || body.shiftDate > school.last_shift_date) {
      throw new HttpError(400, "invalid_shift_date");
    }
    if (!school.local_times_exist) throw new HttpError(400, "invalid_shift");
    if (isLead(req)) {
      const staff = await one(client, `
        SELECT 1 FROM memberships
        WHERE user_id = $1 AND district_id = $2 AND school_id = $3
          AND status = 'active' AND role NOT IN ('parent', 'pupil')
      `, [body.absentUserId, req.actor.districtId, body.schoolId]);
      if (!staff) throw new HttpError(400, "staff_member_required");
    }
    const locationLabel = body.locationLabel == null ? null : body.locationLabel.trim();
    const handoffNotes = body.handoffNotes == null ? null : body.handoffNotes.trim();
    if (handoffNotes) {
      const issue = (await one(client, "SELECT eduos_coverage_note_issue($1, $2) AS issue", [body.schoolId, handoffNotes]))?.issue;
      if (issue) throw new HttpError(400, "handoff_note_not_allowed", { kind: issue, message: NOTE_HINTS[issue] });
    }
    // The same request sent again after a lost reply opens no second shift.
    if (await claimReplay(client, req, "coverage_request")) return { duplicate: true };
    const shift = await one(client, `
      INSERT INTO coverage_shifts (
        district_id, school_id, absent_user_id, requested_by, shift_date,
        shift_window, starts_at, ends_at, role_needed, location_label
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [req.actor.districtId, body.schoolId, body.absentUserId, req.actor.userId, body.shiftDate,
      body.shiftWindow, school.starts_at, school.ends_at, body.roleNeeded, locationLabel]);
    if (handoffNotes) {
      await client.query(`
        INSERT INTO coverage_shift_handoffs (shift_id, district_id, school_id, notes, created_by)
        VALUES ($1, $2, $3, $4, $5)
      `, [shift.id, req.actor.districtId, body.schoolId, handoffNotes, req.actor.userId]);
    }
    await audit(client, req, "create", "coverage_shifts", shift.id);
    return resultShift(shift);
  }));

  app.get("/api/substitute-coverage/shifts", requireSession, limit, wrap(async (client, req) => {
    const mode = req.query.mode;
    if (!["open", "mine", "all"].includes(mode)) throw new HttpError(400, "invalid_shift_mode");
    if (mode === "open") {
      const shifts = await rows(client, `
        SELECT s.*, ${LOCAL_TIMES}
        FROM coverage_shifts s ${SCHOOL_ZONE}
        WHERE s.status = 'open' AND s.ends_at > now()
          AND eduos_coverage_eligible($1::uuid, s.school_id, s.role_needed)
          AND s.absent_user_id <> $1
        ORDER BY s.starts_at
      `, [req.actor.userId]);
      return shifts.map(resultOpenShift);
    }
    const shifts = await rows(client, `
      SELECT s.*, h.notes AS handoff_notes, ${LOCAL_TIMES}
      FROM coverage_shifts s ${SCHOOL_ZONE}
      LEFT JOIN coverage_shift_handoffs h ON h.shift_id = s.id
      WHERE ($1 = 'mine' AND s.substitute_user_id = $2)
        OR ($1 = 'all' AND (s.requested_by = $2 OR s.absent_user_id = $2 OR $3))
      ORDER BY s.starts_at
    `, [mode, req.actor.userId, isLead(req)]);
    return shifts.map(resultShift);
  }));

  const mutate = (path, handler) => app.post(`/api/substitute-coverage/shifts/:id/${path}`,
    requireSession, limit, requireCsrf, wrap(handler));

  mutate("claim", async (client, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_shift");
    const shift = await one(client, `
      UPDATE coverage_shifts
      SET status = 'claimed', substitute_user_id = $2, claimed_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'open' AND ends_at > now()
        AND absent_user_id <> $2
        AND eduos_coverage_eligible($2, school_id, role_needed)
      RETURNING *
    `, [req.params.id, req.actor.userId]);
    if (!shift) throw new HttpError(409, "shift_not_open");
    const recipients = await rows(client, "SELECT eduos_coverage_leads($1) AS user_id", [shift.id]);
    await enqueueNotifications(client, {
      districtId: req.actor.districtId, schoolId: shift.school_id,
      recipients: recipients.map(row => row.user_id), kind: "coverage",
      title: "A coverage shift was claimed", body: "A coverage shift has been claimed.",
      refType: "coverage_shift", refId: shift.id
    });
    await audit(client, req, "claim", "coverage_shifts", shift.id);
    return resultShift(shift);
  });

  mutate("assign", async (client, req) => {
    const body = req.body;
    if (!validId(req.params.id) || !validBody(body, ["substituteUserId"]) || !validId(body.substituteUserId)) {
      throw new HttpError(400, "invalid_assignment");
    }
    if (!isLead(req)) throw new HttpError(403, "forbidden");
    const shift = await one(client, `
      UPDATE coverage_shifts s
      SET status = 'assigned', substitute_user_id = $2, assigned_by = $3,
          assigned_at = now(), updated_at = now()
      WHERE s.id = $1 AND s.status = 'open'
        AND s.absent_user_id <> $2 AND s.ends_at > now()
        AND eduos_coverage_eligible($2, s.school_id, s.role_needed)
      RETURNING s.*
    `, [req.params.id, body.substituteUserId, req.actor.userId]);
    if (!shift) throw new HttpError(409, "shift_not_open_or_substitute_ineligible");
    await enqueueNotifications(client, {
      districtId: req.actor.districtId, schoolId: shift.school_id, recipients: [body.substituteUserId],
      kind: "coverage", title: "A coverage shift was assigned", body: "A coverage shift is assigned to you.",
      refType: "coverage_shift", refId: shift.id
    });
    await audit(client, req, "assign", "coverage_shifts", shift.id);
    return resultShift(shift);
  });

  mutate("release", async (client, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_shift");
    const recipients = await rows(client, `
      SELECT eduos_coverage_leads($1) AS user_id
      FROM coverage_shifts
      WHERE id = $1 AND substitute_user_id = $2
    `, [req.params.id, req.actor.userId]);
    const shift = await one(client, `
      UPDATE coverage_shifts
      SET status = 'open', substitute_user_id = NULL, claimed_at = NULL,
          assigned_by = NULL, assigned_at = NULL, updated_at = now()
      WHERE id = $1 AND substitute_user_id = $2
        AND status IN ('claimed', 'assigned') AND starts_at > now()
      RETURNING *
    `, [req.params.id, req.actor.userId]);
    if (!shift) throw new HttpError(409, "shift_not_releasable");
    await enqueueNotifications(client, {
      districtId: req.actor.districtId, schoolId: shift.school_id,
      recipients: recipients.map(row => row.user_id), kind: "coverage",
      title: "A coverage shift is open", body: "A coverage shift is available again.",
      refType: "coverage_shift", refId: shift.id
    });
    await audit(client, req, "release", "coverage_shifts", shift.id);
    return resultShift(shift);
  });

  mutate("cancel", async (client, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_shift");
    const shift = await one(client, `
      UPDATE coverage_shifts
      SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, updated_at = now()
      WHERE id = $1 AND (
        (status = 'open' AND (requested_by = $2 OR absent_user_id = $2 OR $3))
        OR ($3 AND status IN ('claimed', 'assigned'))
      )
      RETURNING *
    `, [req.params.id, req.actor.userId, isLead(req)]);
    if (!shift) throw new HttpError(409, "shift_not_cancellable");
    if (shift.substitute_user_id) {
      await enqueueNotifications(client, {
        districtId: req.actor.districtId, schoolId: shift.school_id, recipients: [shift.substitute_user_id],
        kind: "coverage", title: "A coverage shift was cancelled", body: "A coverage shift was cancelled.",
        refType: "coverage_shift", refId: shift.id
      });
    }
    await audit(client, req, "cancel", "coverage_shifts", shift.id);
    return resultShift(shift);
  });

  // The substitute marks their own shift done after it ends; a lead confirms it below.
  mutate("submit", async (client, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_shift");
    const shift = await one(client, `
      UPDATE coverage_shifts
      SET status = 'submitted', submitted_at = now(), updated_at = now()
      WHERE id = $1 AND substitute_user_id = $2 AND status IN ('claimed', 'assigned') AND ends_at <= now()
      RETURNING *
    `, [req.params.id, req.actor.userId]);
    if (!shift) throw new HttpError(409, "shift_not_submittable");
    const recipients = await rows(client, "SELECT eduos_coverage_leads($1) AS user_id", [shift.id]);
    await enqueueNotifications(client, {
      districtId: req.actor.districtId, schoolId: shift.school_id,
      recipients: recipients.map(row => row.user_id), kind: "coverage",
      title: "A coverage shift is ready to confirm", body: "A coverage shift is ready to confirm.",
      refType: "coverage_shift", refId: shift.id
    });
    await audit(client, req, "submit", "coverage_shifts", shift.id);
    return resultShift(shift);
  });

  // A lead confirms a submitted shift, or completes one directly after it ends.
  mutate("complete", async (client, req) => {
    if (!validId(req.params.id) || !isLead(req)) throw new HttpError(403, "forbidden");
    const shift = await one(client, `
      UPDATE coverage_shifts
      SET status = 'completed', completed_at = now(), updated_at = now()
      WHERE id = $1 AND status IN ('claimed', 'assigned', 'submitted') AND ends_at <= now()
      RETURNING *
    `, [req.params.id]);
    if (!shift) throw new HttpError(409, "shift_not_completable");
    await audit(client, req, "complete", "coverage_shifts", shift.id);
    return resultShift(shift);
  });
}
