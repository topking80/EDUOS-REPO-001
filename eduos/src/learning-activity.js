// Normalize only explicitly opted-in EduOS school-work sessions.
// ActivityWatch window titles, URLs, screenshots and raw events are never accepted.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCHOOL_WORK_TYPES = new Set([
  "lesson",
  "assignment",
  "reading",
  "research",
  "assessment",
  "lesson_planning",
  "grading",
  "teacher_preparation",
]);

/**
 * Convert an ActivityWatch aggregate into a minimal EduOS school-work record.
 * Returns null unless the user explicitly enabled school-work-only mode and
 * linked the session to an EduOS learning task or teacher work item.
 *
 * This is a data-minimization gate, not an authorization check. Callers must
 * still authorize the session and work item against the active tenant.
 */
export function normalizeSchoolWorkActivity(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (input.consentGranted !== true || input.schoolWorkOnly !== true) return null;
  if (typeof input.sessionId !== "string" || !UUID.test(input.sessionId)) return null;
  if (typeof input.workItemId !== "string" || !UUID.test(input.workItemId)) return null;
  if (!SCHOOL_WORK_TYPES.has(input.workType)) return null;
  if (!Number.isSafeInteger(input.activeSeconds) || input.activeSeconds < 1 || input.activeSeconds > 43200) return null;

  // Deliberately return an allowlist, never spread or retain the source object.
  return Object.freeze({
    sessionId: input.sessionId,
    workItemId: input.workItemId,
    workType: input.workType,
    activeSeconds: input.activeSeconds,
  });
}
