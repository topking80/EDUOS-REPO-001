import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lessonDraft } from "../src/lesson-handoff.js";
import { editableRtf, lessonText } from "../public/app/lesson-export.js";

const lesson = JSON.parse(readFileSync(
  new URL("../scripts/lesson-media/mascot-critique.teacher.json", import.meta.url), "utf8"));

test("MSW-13 teacher draft retains the stop check and descriptive feedback", () => {
  const draft = lessonDraft({ confirm: true, lesson });
  assert.deepEqual(draft.omitted, []);
  for (const text of [draft.body, lessonText(lesson, true), editableRtf(lessonText(lesson, true))]) {
    for (const cue of ["Rule 00 stop check", "Independent reviewer checklist",
      "Private formative rubric", "Calibration example"]) assert.ok(text.includes(cue), cue);
  }
});

test("MSW-13 student handouts contain only learner-facing lesson fields", () => {
  const expected = [
    lesson.title, "Visual arts · Grade 7 · 20 min",
    "Learning objective\n" + lesson.objective,
    "Student directions\n" + lesson.student,
    "Exit ticket\n" + lesson.exit,
  ].join("\n\n") + "\n";
  const text = lessonText(lesson, false);
  assert.equal(text, expected);
  for (const copy of [text, editableRtf(text)]) {
    assert.match(copy, /read aloud/);
    assert.match(copy, /each friend returns to rest/);
    assert.doesNotMatch(copy, /rubric|calibration|reviewer checklist|teacher plan|ten frames/i);
  }
});
