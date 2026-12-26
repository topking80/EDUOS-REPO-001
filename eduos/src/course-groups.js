// LRN-06 (db/374): input checks for course groups and assignment versions,
// shared by src/course-group-routes.js and its unit tests.
import { validId, cleanText } from "./role-app-util.js";

export const MAX_GROUP_MEMBERS = 300;
export const validGroupName = v => cleanText(v, 60);
/** A group's whole member list: distinct learner ids, at most MAX_GROUP_MEMBERS (an empty list empties the group). */
export const validMemberIds = ids => Array.isArray(ids) && ids.length <= MAX_GROUP_MEMBERS && ids.every(validId) && new Set(ids).size === ids.length;
const validDue = v => v === null || (typeof v === "string" && !Number.isNaN(Date.parse(v)));
const validInstructions = v => v === null || (typeof v === "string" && v.length <= 10000);
/**
 * A new version needs its group; a change needs at least one field. Instructions
 * or due date null: the base assignment's. Questions are checked by checkQuizItems.
 */
export function validVersionInput(b, { creating }) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return false;
  if (creating ? !validId(b.groupId) : b.groupId !== undefined) return false;
  if (b.instructions !== undefined && !validInstructions(b.instructions)) return false;
  if (b.dueAt !== undefined && !validDue(b.dueAt)) return false;
  return creating || [b.instructions, b.dueAt, b.items].some(x => x !== undefined);
}
