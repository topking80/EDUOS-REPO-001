import { createHash } from "node:crypto";
import rateLimit from "express-rate-limit";
import { requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { validDate, validText } from "./association-membership-routes.js";
import { audit, HttpError, one, rows, sendError, validId } from "./role-app-util.js";

export const MIN_REPORT_CELL = 10;

export function parseParticipationReport(query) {
  let { from, to } = query;
  const { schoolYear, sportTitle, schoolId } = query;
  const invalid = () => new HttpError(400, "invalid_participation_report_filter");
  if (Object.keys(query).some(key => !["from", "to", "schoolYear", "sportTitle", "schoolId"].includes(key))
      || (schoolId !== undefined && !validId(schoolId))
      || (sportTitle !== undefined && (!validText(sportTitle, 160) || sportTitle.length > 160))) {
    throw invalid();
  }
  if (schoolYear !== undefined) {
    if (from !== undefined || to !== undefined || typeof schoolYear !== "string"
        || !/^\d{4}-\d{4}$/.test(schoolYear) || Number(schoolYear.slice(0, 4)) + 1 !== Number(schoolYear.slice(5))) {
      throw invalid();
    }
    from = `${schoolYear.slice(0, 4)}-07-01`;
    to = `${schoolYear.slice(5)}-06-30`;
  }
  if (!validDate(from) || !validDate(to) || from > to) throw invalid();
  return { from, to, sportTitle: sportTitle ?? null, schoolId: schoolId?.toLowerCase() ?? null };
}

export function participantCell(count, suppressTotal = false) {
  const suppressed = count < MIN_REPORT_CELL || suppressTotal;
  return { count: suppressed ? null : count, suppressed };
}

const reportQuery = `
  WITH scope AS (
    SELECT id, coalesce(z.name, 'UTC') AS timezone
    FROM schools s LEFT JOIN pg_timezone_names z ON z.name = s.timezone
    WHERE s.district_id = $1 AND ($2::uuid IS NULL OR s.id = $2)
  ), sports AS (
    SELECT a.id, a.school_id FROM school_activities a JOIN scope s ON s.id = a.school_id
    WHERE a.district_id = $1 AND a.kind = 'sport' AND ($5::text IS NULL OR a.title = $5)
  ), registrations AS (
    SELECT r.school_id, r.activity_id FROM athletic_team_registrations r JOIN sports a ON a.id = r.activity_id
    WHERE r.district_id = $1 AND r.status = 'approved' AND r.effective_from <= $4 AND r.effective_to >= $3
  ), contests AS (
    SELECT c.school_id, c.status, r.status IS NOT NULL AS verified, r.outcome,
      EXISTS (SELECT 1 FROM athletic_official_assignments a
        WHERE a.district_id = $1 AND a.school_id = c.school_id AND a.contest_id = e.id AND a.status = 'approved') AS covered
    FROM athletic_contests c JOIN school_events e ON e.id = c.event_id
    JOIN sports a ON a.id = e.activity_id JOIN scope s ON s.id = c.school_id
    LEFT JOIN athletic_contest_results r ON r.contest_id = c.id AND r.district_id = $1 AND r.status = 'verified'
    WHERE c.district_id = $1 AND (e.starts_at AT TIME ZONE s.timezone)::date BETWEEN $3 AND $4
  ), state_entries AS (
    SELECT e.school_id, e.final_placement FROM athletic_championship_entries e
    JOIN athletic_championships c ON c.id = e.championship_id JOIN scope s ON s.id = e.school_id
    WHERE e.district_id = $1 AND e.status = 'confirmed' AND c.status = 'published'
      AND c.starts_on <= $4 AND c.ends_on >= $3 AND ($5 IS NULL OR c.activity_title = $5)
  ), national_entries AS (
    SELECT e.school_id, e.final_placement FROM athletic_national_championship_entries e
    JOIN athletic_national_championships c ON c.id = e.championship_id JOIN scope s ON s.id = e.school_id
    WHERE e.district_id = $1 AND e.status = 'confirmed' AND c.status = 'published'
      AND c.starts_on <= $4 AND c.ends_on >= $3 AND ($5 IS NULL OR c.activity_title = $5)
  ), participant_counts AS (
    SELECT r.school_id, count(DISTINCT r.student_id)::int AS participants
    FROM activity_roster_entries r
    WHERE r.district_id = $1 AND r.status = 'active'
      AND EXISTS (SELECT 1 FROM registrations t WHERE t.activity_id = r.activity_id AND t.school_id = r.school_id)
    GROUP BY GROUPING SETS ((r.school_id), ())
  ), sport_participants AS (
    SELECT r.school_id, a.title AS sport_title,
      count(DISTINCT e.student_id) FILTER (WHERE e.status = 'active')::int AS participants
    FROM athletic_team_registrations r
    JOIN school_activities a ON a.id = r.activity_id
    LEFT JOIN activity_roster_entries e ON e.district_id = $1 AND e.activity_id = r.activity_id
      AND e.school_id = r.school_id
    WHERE r.district_id = $1 AND r.status = 'approved' AND r.effective_from <= $4 AND r.effective_to >= $3
      AND a.kind = 'sport' AND EXISTS (SELECT 1 FROM scope s WHERE s.id = r.school_id)
    GROUP BY r.school_id, a.title
  ), sport_suppression AS (
    SELECT sp.school_id,
      bool_or(sp.participants < $6
        OR (coalesce(p.participants, 0) - sp.participants BETWEEN 1 AND ($6 - 1))) AS suppress
    FROM sport_participants sp
    LEFT JOIN participant_counts p ON p.school_id = sp.school_id
    GROUP BY sp.school_id
  )
  SELECT s.id AS "schoolId",
    CASE WHEN grouping(s.id) = 1 THEN (SELECT participants FROM participant_counts WHERE school_id IS NULL)
      ELSE coalesce(max(p.participants), 0) END AS participants,
    ($5::text IS NULL AND coalesce(bool_or(ss.suppress), false)) AS "suppressParticipants",
    coalesce(sum(t.total), 0)::int AS "approvedTeamRegistrations",
    coalesce(sum(c.scheduled), 0)::int AS "contestsScheduled",
    coalesce(sum(c.verified), 0)::int AS "contestsVerified",
    coalesce(sum(c.forfeits), 0)::int AS forfeits,
    coalesce(sum(c.cancelled), 0)::int AS "contestsCancelled",
    coalesce(sum(c.covered), 0)::int AS "contestsWithApprovedOfficials",
    coalesce(sum(st.total), 0)::int AS "stateEntriesConfirmed",
    coalesce(sum(st.placements), 0)::int AS "statePlacements",
    coalesce(sum(n.total), 0)::int AS "nationalEntriesConfirmed",
    coalesce(sum(n.placements), 0)::int AS "nationalPlacements"
  FROM scope s
  LEFT JOIN participant_counts p ON p.school_id = s.id
  LEFT JOIN sport_suppression ss ON ss.school_id = s.id
  LEFT JOIN (SELECT school_id, count(*) AS total FROM registrations GROUP BY school_id) t ON t.school_id = s.id
  LEFT JOIN (
    SELECT school_id, count(*) FILTER (WHERE status = 'scheduled') AS scheduled,
      count(*) FILTER (WHERE verified) AS verified,
      count(*) FILTER (WHERE outcome IN ('forfeit_by_host', 'forfeit_by_opponent')) AS forfeits,
      count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
      count(*) FILTER (WHERE status = 'scheduled' AND covered) AS covered
    FROM contests GROUP BY school_id
  ) c ON c.school_id = s.id
  LEFT JOIN (SELECT school_id, count(*) AS total, count(final_placement) AS placements
    FROM state_entries GROUP BY school_id) st ON st.school_id = s.id
  LEFT JOIN (SELECT school_id, count(*) AS total, count(final_placement) AS placements
    FROM national_entries GROUP BY school_id) n ON n.school_id = s.id
  GROUP BY GROUPING SETS ((s.id), ())
  ORDER BY s.id NULLS LAST`;

export function registerAthleticParticipationReportRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  app.get("/api/athletics/participation-report", requireSession, limiter, async (req, res, next) => {
    try {
      const filter = parseParticipationReport(req.query);
      const { districtId, schoolId } = req.actor;
      const scopeId = filter.schoolId ?? schoolId;
      if (!districtId || (schoolId && scopeId !== schoolId)) {
        throw new HttpError(403, "participation_report_forbidden");
      }
      const data = await withTenantTransaction(req.actor, async c => {
        // Recheck active staff membership and school authority even for cached sessions.
        const { allowed } = await one(c, "SELECT eduos_national_championship_writer($1) AS allowed", [schoolId]);
        if (!allowed) throw new HttpError(403, "participation_report_forbidden");
        const { from, to, sportTitle } = filter;
        const counts = await rows(c, reportQuery, [districtId, scopeId, from, to, sportTitle, MIN_REPORT_CELL]);
        const { schoolId: _totalSchoolId, participants: districtParticipants, suppressParticipants: _suppressTotal, ...total } = counts.pop();
        const schools = counts.map(({ participants, suppressParticipants, ...school }) => ({
          ...school, participants: participantCell(participants, suppressParticipants),
        }));
        if (scopeId && !schools.length) throw new HttpError(403, "participation_report_forbidden");
        const sportTitleHash = sportTitle === null ? null : createHash("sha256").update(sportTitle).digest("hex");
        await audit(c, req, "request", "athletic_participation_report", scopeId ?? districtId,
          JSON.stringify({ from, to, sportTitleHash }));
        return { districtId, schools, ...(scopeId ? {} : { districtTotal: { ...total,
          participants: participantCell(districtParticipants, schools.some(s => s.participants.suppressed)) } }) };
      });
      res.json({ data });
    } catch (error) {
      sendError(res, next, error);
    }
  });
}
