// 37.6.0 sports eligibility. PURE: no I/O.
// Inputs come from eduos_sports_eligibility_inputs(), which only the team's
// coach or the school's athletic director may call. Output is rule-level:
// which district rule is not met, never a score, rank or prediction. Nothing
// here is stored; the route computes it on each read and audits the view.
// ATH-07 slice 1: the latest physical clearance (dates only) counts too, by
// the district's physical rule: block (not eligible), warn or off.
// ATH-07 slice 4: so does an open return-to-play hold, as a flag only.
import { courseGrade, effectiveAttempt } from "./gradebook.js";

export const RULES = {
  grades: "Passing every active course",
  attendance: "Attendance in the last window",
  records: "Enough records to decide",
  physical: "Current physical"
};
export const PHYSICAL_RULES = ["block", "warn", "off"];
export const PHYSICAL_EXPIRING_DAYS = 30;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ymd = v => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
export const plainDay = day => { const [y, m, d] = day.split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Plain words only: never a condition, an exam detail or why.
export function physicalCheck(physical, today) {
  if (!physical?.expiresOn) return { state: "missing", text: "No physical on file" };
  const expiresOn = ymd(physical.expiresOn);
  if (expiresOn < today) return { state: "expired", text: "Physical expired" };
  if (expiresOn <= addDays(today, PHYSICAL_EXPIRING_DAYS)) return { state: "expiring", text: `Physical expires on ${plainDay(expiresOn)}` };
  return { state: "current" };
}

function coursePercent(course, now) {
  const items = (course.work || []).map(w => {
    let earned = null, missing = false;
    if (w.kind === "quiz") {
      const eff = effectiveAttempt((w.attempts || []).filter(a => ["scored", "returned"].includes(a.status)), w.retakePolicy || "highest");
      if (eff != null) earned = Math.round(eff * w.points * 100) / 100;
      else if (!(w.attempts || []).length && w.dueAt && new Date(w.dueAt) < now) missing = true;
    } else {
      const s = w.submission;
      if (s?.gradedAt) earned = s.pointsEarned ?? (s.score != null ? Math.round(s.score * w.points) / 100 : null);
      else if (!s && w.dueAt && new Date(w.dueAt) < now) missing = true;
    }
    return { id: w.id, category: w.category, points: w.points, earned, missing };
  });
  return courseGrade(items, course.weights || {}).percent;
}

/**
 * One learner -> {status: eligible|not_eligible|not_enough_records, reasons:[...], warnings:[...]}.
 * A missing or expired physical is a reason under "block" (not eligible even
 * without enough records) and a warning under "warn"; one expiring within 30
 * days is a warning under either; "off" ignores it. An open return-to-play hold
 * (`held`) is "Not medically cleared" under the same rule. `today` is the school's day.
 */
export function evaluateStudent(st, policy, now = new Date(), today = ymd(now)) {
  const reasons = [], warnings = [];
  const rule = PHYSICAL_RULES.includes(policy.physicalRule) ? policy.physicalRule : "block";
  if (rule !== "off") {
    const p = physicalCheck(st.physical, today);
    if (p.state === "expiring" || (rule === "warn" && p.state !== "current")) warnings.push({ rule: "physical", text: p.text });
    else if (p.state !== "current") reasons.push({ rule: "physical", text: p.text });
    // ATH-07 slice 4: an open return-to-play hold, in the same words for every reason.
    if (st.held) (rule === "warn" ? warnings : reasons).push({ rule: "physical", text: "Not medically cleared" });
  }
  const att = st.attendance || {};
  const records = Number(att.records || 0);
  const coursePcts = (st.courses || []).map(c => ({ title: c.title, percent: coursePercent(c, now) }));
  const graded = coursePcts.filter(c => c.percent != null);
  if (records < Number(policy.minRecords || 5) && !graded.length) {
    const short = { rule: "records", text: "Not enough attendance or grade records yet. Check with the school office." };
    return reasons.length ? { status: "not_eligible", reasons: [...reasons, short], warnings } : { status: "not_enough_records", reasons: [short], warnings };
  }
  const failing = graded.filter(c => c.percent < Number(policy.minCoursePercent));
  if (failing.length) reasons.push({ rule: "grades", text: `Below the district minimum in ${failing.length === 1 ? "1 course" : `${failing.length} courses`}: ${failing.map(c => c.title).join(", ")}` });
  if (records >= Number(policy.minRecords || 5)) {
    const attended = Number(att.present || 0) + Number(att.tardy || 0) + Number(att.excused || 0);
    if ((attended / records) * 100 < Number(policy.minAttendancePercent)) reasons.push({ rule: "attendance", text: `Attendance below the district minimum in the last ${policy.windowDays} days` });
  }
  return { status: reasons.length ? "not_eligible" : "eligible", reasons, warnings };
}
export function evaluateTeam(inputs, now = new Date()) {
  const policy = inputs.policy;
  return {
    policy: { minCoursePercent: Number(policy.minCoursePercent), minAttendancePercent: Number(policy.minAttendancePercent), windowDays: policy.windowDays,
      physicalRule: PHYSICAL_RULES.includes(policy.physicalRule) ? policy.physicalRule : "block" },
    students: (inputs.students || []).map(st => ({ studentId: st.studentId, name: st.name, grade: st.grade, jersey: st.jersey,
      ...evaluateStudent(st, policy, now, inputs.today ? ymd(inputs.today) : ymd(now)) }))
  };
}

export function validPhysicalCutoff(month, day) {
  if (month === undefined && day === undefined || month === null && day === null) return true;
  return Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(day)
    && day >= 1 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate();
}

export function physicalExpiry(clearedOn, { days = 365, month, day } = {}) {
  if (!month) return addDays(clearedOn, days);
  const year = Number(clearedOn.slice(0, 4));
  const cutoff = y => {
    const date = new Date(clearedOn);
    date.setUTCFullYear(y, month - 1, day);
    if (date.getUTCMonth() !== month - 1) date.setUTCDate(0);
    return ymd(date);
  };
  const first = cutoff(year);
  return first >= clearedOn ? first : cutoff(year + 1);
}
