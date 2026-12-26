export const ROLE_PERMISSIONS = Object.freeze({
  superintendent: {
    enrollment: ["manage"], // 37.6.0: every school's enrollment board
    access_requests: ["read", "create", "review"],
    students: ["read"], schools: ["read", "create", "update"],
    assignments: ["read", "create", "update", "approve", "grade"],
    attendance: ["read", "create", "update", "export"],
    cases: ["read", "create", "update", "approve", "export"],
    audit: ["read", "export"],
    wellbeing: ["settings"], // 37.6.0: district switch, notice, retention (no check-in access)
    flow_events: ["read"], webhooks: ["read", "manage"],
    apps: ["read", "manage", "report", "decide", "launch"], district: ["read", "manage"],
    branding: ["read", "manage"],
    transport: ["read", "manage"], christie: ["review", "author", "approve"], comms: ["read", "announcements", "announce", "message", "moderate"],
    safety: ["read", "initiate", "lead"], pickup: ["read", "verify", "manage"],
    learning: ["read", "teach", "grade", "approve", "credential"], edal: ["verify", "checkpoint", "proof"],
    // 32.7.0: only a superintendent authorizes a DECN failover.
    eden: ["read", "manage", "authorize", "node"],
    activities: ["read", "manage", "join"], ticketing: ["configure"], streaming: ["schedule"],
    cos: ["read", "manage"], // COS-01: the follow-up tracker and overview, with the chief of staff
    commerce: ["settings", "report", "refund", "purchase", "providers"] // 37.7.0 commerce: rates, revenue, refunds, marketplace buying; 37.7.1 payment providers
  },
  // 32.2.0: district IT administrator. Runs schools, accounts (not other
  // district roles), SIS imports, integrations, webhooks and the app catalog.
  // Holds no student-record permission: students, assignments, attendance and
  // cases routes all return 403.
  it_admin: {
    access_requests: ["read"],
    schools: ["read", "create", "update"],
    audit: ["read"],
    flow_events: ["read"], webhooks: ["read", "manage"],
    apps: ["read", "manage", "report", "decide", "launch"], district: ["read", "manage"],
    branding: ["read", "manage"],
    edal: ["verify", "checkpoint"],
    eden: ["read", "manage", "node"], activities: ["read"],
    commerce: ["providers"] // 37.7.1: connects the district's payment processors (no revenue or refunds)
  },
  // COS-01 (db/186): the district Chief of Staff. Coordination only: the
  // district at a glance (counts, never student records), follow-ups with
  // owners and due dates, and what waits for a decision. No school, no
  // student, staff-record or family permission; the superintendent decides.
  chief_of_staff: { schools: ["read"], branding: ["read"], cos: ["read", "manage"] },
  principal: {
    enrollment: ["manage"], // 37.6.0: own school's enrollment board
    access_requests: ["read", "create"],
    students: ["read"], schools: ["read"],
    assignments: ["read", "create", "update", "grade"],
    attendance: ["read", "create", "update", "export"],
    cases: ["read", "create", "update", "approve", "export"],
    audit: ["read"],
    flow_events: ["read", "create"],
    apps: ["read", "request", "report", "share", "launch"],
    branding: ["read", "manage"], // own school only (enforced again by RLS)
    transport: ["read", "manage"], christie: ["review", "author", "approve"], comms: ["read", "announcements", "announce", "message", "moderate"],
    safety: ["read", "initiate", "lead"], pickup: ["read", "verify", "manage"],
    learning: ["read", "teach", "grade", "approve", "credential"], edal: ["verify", "checkpoint", "proof"],
    eden: ["node"],
    activities: ["read", "manage", "join"], ticketing: ["configure"], streaming: ["schedule"],
    commerce: ["report", "refund"] // 37.7.0: own school's revenue and refunds
  },
  teacher: {
    access_requests: ["read", "create"],
    students: ["read"], schools: ["read"],
    assignments: ["read", "create", "update", "grade"],
    attendance: ["read", "create", "update"],
    cases: ["read", "create", "update"],
    flow_events: ["read", "create"],
    apps: ["read", "launch", "request"], branding: ["read"],
    transport: ["read"], christie: ["review", "author"], comms: ["read", "announcements", "announce", "message"],
    safety: ["read", "initiate", "rollcall"], pickup: ["read", "verify"],
    learning: ["read", "teach", "grade"], edal: ["proof"],
    activities: ["read", "manage", "join"]
  },
  parent: {
    enrollment: ["apply"], // 37.6.0: apply for a seat and follow their own applications
    access_requests: ["read", "create"],
    students: ["read"], assignments: ["read"],
    wallet: ["hold"], // 37.6.0: export and share their own child's credentials (Wallet)
    attendance: ["read", "acknowledge"], cases: ["read"],
    flow_events: ["read"], apps: ["launch"], branding: ["read"],
    transport: ["read"], comms: ["read", "announcements", "message"],
    wellbeing: ["consent"], // 37.6.0: read the notice, opt a child in or out
    safety: ["read"], pickup: ["read", "request"],
    learning: ["read"], edal: ["proof"], activities: ["read"],
    commerce: ["pay"] // 37.7.0: guardians pay for tickets; pupils never pay
  },
  pupil: {
    wellbeing: ["checkin"], // 37.6.0: opt-in check-ins (district switch + guardian opt-in)
    access_requests: ["read", "create"],
    students: ["read"], assignments: ["read", "submit"],
    wallet: ["hold"], // 37.6.0: export and share their own credentials (Wallet)
    attendance: ["read"], cases: [],
    flow_events: ["read"], apps: ["launch"], branding: ["read"],
    christie: ["tutor"], comms: ["read", "announcements"], transport: ["read"], safety: ["read"],
    learning: ["read", "learn"], edal: ["proof"], activities: ["read", "join"]
  },
  // 32.4.0: school bus driver. Sees only the riders of routes assigned to them
  // (name, grade and stop) and records board/alight check-ins. No student
  // records, grades, attendance or cases. Student GPS and off-duty/background
  // driver tracking are forbidden; the only location is the bus's position during the driver's own active run (TRN-GPS).
  driver: {
    schools: ["read"], branding: ["read"], flow_events: ["read"],
    transport: ["read", "checkin"], comms: ["read", "announcements", "message"], safety: ["read"]
  },
  // 35.3.0: School Resource Officer. Read-only incident visibility and
  // explicit SRO status updates; no student-record, attendance, discipline
  // or case permissions. Pick-up, bus boarding, reunification and a
  // name/grade/number learner lookup come only from being named on the
  // school's dismissal crew by its principal (db/227), never from the role.
  sro: {
    schools: ["read"], branding: ["read"], safety: ["read", "sro_update"], comms: ["announcements"]
  },
  // 36.0.0: dedicated school librarian; library-only access.
  librarian: { schools: ["read"], branding: ["read"], comms: ["announcements"], safety: ["read"], library: ["read", "circulate", "manage"] },
  // comms:announcements on the roles from sro to school_secretary reads the school's announcements to staff (db/406);
  // conversations stay with families, teachers, leaders and drivers (comms:read and comms:message).
  // 36.4.0 specialized school operations roles.
  // The registry lists only what the routes actually let a role do (2026-11-16
  // audit). Vice principals had cases, pickup, safety:initiate and
  // attendance:update here, and counselors cases, but no route served them:
  // case lists and writes, the pick-up desk and starting an alert are for
  // principals and teachers (and the superintendent), and the counselor works
  // the "counseling" operations queue. Granting any of these later means
  // changing the route and its row policies too, with tests.
  // A vice principal's session acts with the principal's permissions (src/auth.js
  // authorityRole, db/121), except assigning roles. This entry is what the role
  // alone would allow, kept for reference and for sessions created before it.
  vice_principal: { schools:["read"], students:["read"], attendance:["read","create"], safety:["read","initiate","lead"], transport:["read"], branding:["read"] },
  counselor: { schools:["read"], comms:["announcements"], wellbeing:["queue"], safety:["read"] }, // 37.6.0: own school's check-ins and crisis alerts
  nurse: { schools:["read"], comms:["announcements"], safety:["read"], health_office:["read","create","update"] },
  maintenance: { schools:["read"], comms:["announcements"], safety:["read"], facilities:["read","create","update"] },
  lunch_staff: { schools:["read"], comms:["announcements"], safety:["read"], meal_service:["read","create","update"] },
  // COACH-01: a coach profile at a school where the person coaches or advises
  // a team but doesn't teach. It reaches only the teams they're assigned to
  // (activity_staff, db/060 + db/105); it is created and disabled by those
  // assignments, never managed by hand.
  // SAFE-01: every adult at a school sees a live alert there and reports their
  // room (safety:read); starting and leading alerts stay with teachers and administrators.
  coach: { schools:["read"], comms:["announcements"], branding:["read"], safety:["read"] },
  // TC-13 (db/140): the school office. The role alone grants no finance access;
  // the superintendent designates a secretary as a donation finance reviewer.
  school_secretary: { schools:["read"], comms:["announcements"], branding:["read"], safety:["read"] },
  // OPS-11 slice 5a (db/259): closed by default, like the chief of staff; nothing is opened until slice 5b.
  volunteer: {},
  // ATH-14 part C (db/340): an athletic trainer or medical examiner at one school.
  // Closed by default like the volunteer; the traveling-team action cards open on purpose.
  athletic_trainer: {}
});

// District-level roles hold memberships without a school (school_id NULL).
export const DISTRICT_ROLES = Object.freeze(["superintendent", "it_admin"]);
export const isDistrictRole = role => DISTRICT_ROLES.includes(role);
// Roles whose membership has no school. The Chief of Staff (COS-01) sits in
// the superintendent's office without being a district administrator, so it
// is here but not in DISTRICT_ROLES (which opens account and app management).
export const NO_SCHOOL_ROLES = Object.freeze([...DISTRICT_ROLES, "chief_of_staff"]);

export function canPerform(actor, resource, action) {
  if (!actor || !actor.role || !actor.districtId || !actor.userId) return false;
  return ROLE_PERMISSIONS[actor.role]?.[resource]?.includes(action) === true;
}

// Only permissions that an API route actually enforces may be requested or
// granted. (cases:approve/export, attendance:export, assignments:approve and
// schools:create had no routes and were removed in 32.0.53.)
export const GRANTABLE_PERMISSIONS = Object.freeze({
  "schools:update": true
});

export function isGrantable(resource, action) {
  return GRANTABLE_PERMISSIONS[`${resource}:${action}`] === true;
}

export function requirePermission(resource, action) {
  return async (req, res, next) => {
    if (!req.actor) return res.status(401).json({ error: "authentication_required" });
    if (canPerform(req.actor, resource, action)) { req.permissionSource = { via: "role" }; return next(); }
    try {
      const { withTenantTransaction } = await import("./db.js");
      const result = await withTenantTransaction(req.actor, client => client.query(
        `SELECT school_id FROM permission_grants
          WHERE district_id=$1 AND user_id=$2 AND resource=$3 AND action=$4
            AND starts_at<=now() AND expires_at>now() AND revoked_at IS NULL
            AND (school_id IS NULL OR school_id=$5)
          ORDER BY school_id NULLS FIRST LIMIT 1`,
        [req.actor.districtId, req.actor.userId, resource, action, req.actor.schoolId]
      ));
      if (result.rowCount) {
        // Routes must keep grant-based writes inside the grant's school.
        req.permissionSource = { via: "grant", schoolId: result.rows[0].school_id || null };
        return next();
      }
      return res.status(403).json({ error: "forbidden", resource, action });
    } catch (error) { next(error); }
  };
}

export function requireSchoolScope(req, res, next) {
  const requested = req.params.schoolId || req.query.schoolId;
  if (!requested) return next();
  if (isDistrictRole(req.actor.role)) return next();
  if (req.actor.schoolId && req.actor.schoolId === requested) return next();
  return res.status(403).json({ error: "school_scope_denied" });
}
