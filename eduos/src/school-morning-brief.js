// COS-01: deterministic reading of already authorized office overview counts.
// This is not an authorization gate, autonomous decision or emergency alert.
const count = value => Number.isSafeInteger(value) && value >= 0;
const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
const uuid = value => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const waitingKinds = ["access_request", "app_request", "enrollment_review", "coverage_request", "coverage_shift"];
const metrics = ["activeSafetyIncidents", "coverageNeeded", "openServiceWork"];
const row = (kind, value, unavailable, attention) => {
  if (!count(value)) unavailable.push(kind);
  else if (value > 0) attention.push({ kind, count: value });
};
function waiting(source, unavailable, attention) {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    unavailable.push("waiting");
    return;
  }
  for (const kind of waitingKinds) {
    if (Object.hasOwn(source, kind)) row(kind, source[kind]?.count, unavailable, attention);
  }
  if (Object.keys(source).some(key => !waitingKinds.includes(key))) unavailable.push("other_waiting");
}
const unavailableBrief = () => ({ status: "unavailable", generatedAt: null, schools: [], district: null });
export function prepareSchoolMorningBrief(overview) {
  if (!overview || typeof overview.generatedAt !== "string" || !Number.isFinite(Date.parse(overview.generatedAt)) ||
      !Array.isArray(overview.schools) || !overview.district || !overview.followups) return unavailableBrief();
  const seen = new Set();
  const schools = [];
  for (const school of overview.schools) {
    if (!school || !uuid(school.schoolId) || seen.has(school.schoolId) || !date(school.day)) return unavailableBrief();
    seen.add(school.schoolId);
    const attention = [], unavailable = [];
    for (const key of metrics) row(key, school[key], unavailable, attention);
    waiting(school.waiting, unavailable, attention);
    // Never infer suppressed attendance from other values or combine it with
    // another school. No learner names, records or support-plan counts.
    const marked = school.attendance?.marked;
    if (!count(marked) || marked < 5) unavailable.push("attendanceMarked");
    schools.push({ schoolId: school.schoolId, day: school.day,
      attendanceMarked: count(marked) && marked >= 5 ? marked : null, attention, unavailable });
  }
  const attention = [], unavailable = [];
  waiting(overview.district.waiting, unavailable, attention);
  row("overdueFollowups", overview.followups.overdue, unavailable, attention);
  const partial = unavailable.length > 0 || schools.some(s => s.unavailable.length > 0);
  return { status: partial ? "partial" : "available", generatedAt: overview.generatedAt, schools,
    district: { attention, unavailable } };
}
