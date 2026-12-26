import { HttpError, keysOnly } from "./role-app-util.js";
import { activityText } from "../public/app/lesson-activities.js";
import { lessonBody, lessonOmissions } from "../public/app/lesson-export.js";
import { validatePractice } from "../public/app/lesson-practice.js";
import { validateStoryboard } from "../public/app/lesson-storyboard.js";

const limits = { title: 160, subject: 100, grade: 2, minutes: 3, standard: 120, objective: 1600,
  plan: 8000, student: 8000, exit: 4000, key: 8000, activity: 24, activityChoice: 24 };
const sourceLimits = { title: 160, url: 600, org: 160, rights: 500, note: 180 };
const bounded = (value, max) => typeof value === "string" && value.length <= max && !value.includes("\0");
const fits = (obj, lengths) => Object.entries(lengths).every(([key, max]) => bounded(obj[key], max));

function link(value) {
  if (!bounded(value, 600) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
}

function source(s) {
  return keysOnly(s, [...Object.keys(sourceLimits), "policy"]) && fits(s, sourceLimits)
    && s.title.trim() && link(s.url) && (s.policy === undefined || link(s.policy));
}

export function lessonDraft(input) {
  const d = input?.lesson, p = d?.practice;
  if (!keysOnly(input, ["confirm", "kind", "lesson"]) || input.confirm !== true
      || !keysOnly(d, [...Object.keys(limits), "practice", "storyboard", "sources"]) || !fits(d, limits)
      || !d.title.trim() || !d.student.trim() || !/^(?:K|[1-9]|1[0-2])?$/.test(d.grade)
      || (d.minutes && !/^(?:[5-9]|[1-9]\d|1[0-7]\d|180)$/.test(d.minutes))
      || ((d.activity || d.activityChoice) && !activityText(d.activity, d.activityChoice))
      || (p !== null && (!keysOnly(p, ["kind", "prompt", "items", "key", "explanation"])
        || typeof p.kind !== "string" || !Array.isArray(p.key) || !p.key.every(k => typeof k === "string")
        || !validatePractice(p)))
      || !Array.isArray(d.storyboard) || !d.storyboard.every(s =>
        keysOnly(s, ["title", "cue", "narration", "caption", "seconds"]) && ["number", "string"].includes(typeof s.seconds))
      || !validateStoryboard(d.storyboard)
      || !Array.isArray(d.sources) || d.sources.length > 40 || !d.sources.every(source)) {
    throw new HttpError(400, "invalid_lesson");
  }
  const body = lessonBody(d, true).trim();
  if (body.length > 50000 || body.includes("\0")) throw new HttpError(400, "invalid_lesson");
  return { title: d.title.trim(), summary: d.objective.trim() || undefined, body, kind: input.kind,
    omitted: lessonOmissions(d) };
}
