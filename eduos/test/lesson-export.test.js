import { test } from "node:test";
import assert from "node:assert/strict";
import { lessonText, sourceCollectionText, editableRtf } from "../public/app/lesson-export.js";

const draft = {
  title: "Fractions", subject: "Math", grade: "4", minutes: "45", standard: "TEACHER STANDARD",
  objective: "Compare", plan: "PRIVATE PLAN", student: "Draw two bars", exit: "Explain",
  key: "PRIVATE KEY", activity: "fractions", activityChoice: "thirds",
  sources: [{ title: "Original edition", org: "Library", rights: "Link only", note: "Page 2",
    url: "https://example.org/book", policy: "https://example.org/rights" }],
  storyboard: [{ title: "Model", cue: "PRIVATE CUE", narration: "Look", caption: "Two bars", seconds: "10" }],
  practice: { kind: "compare", prompt: "Pick the match", items: ["One", "Two", "Three"],
    key: ["1"], explanation: "PRIVATE EXPLANATION" },
};
test("both lesson copies preserve citations, activity paper fallback and captions", () => {
  for (const teacher of [true, false]) {
    const text = lessonText(draft, teacher);
    for (const expected of ["Fractions", "Draw two bars", "On paper: Draw and shade 2/3 and 4/6",
      "Caption: Two bars", "Pick the match", "Original edition", "Link only", "Page 2", "https://example.org/book"]) {
      assert.ok(text.includes(expected), expected);
      assert.ok(editableRtf(text).includes(expected), expected);
    }
  }
});
test("student text and RTF exclude teacher-only material, including practice and storyboard", () => {
  const teacher = lessonText(draft, true), student = lessonText(draft, false);
  for (const marker of ["TEACHER STANDARD", "PRIVATE PLAN", "PRIVATE KEY", "PRIVATE CUE", "PRIVATE EXPLANATION",
    "Practice answer (teacher only)", "https://example.org/rights"]) {
    assert.ok(teacher.includes(marker));
    assert.ok(!student.includes(marker));
    assert.ok(!editableRtf(student).includes(marker));
  }
});
test("collection exports citations and rights only, not lesson contents", () => {
  const text = sourceCollectionText(draft.sources);
  assert.match(text, /Links only/);
  assert.match(text, /Review each exact edition/);
  assert.match(text, /https:\/\/example.org\/rights/);
  assert.match(text, /Page 2/);
  assert.doesNotMatch(text, /PRIVATE|Draw two bars|Fractions/);
});
test("RTF renders control syntax as literal text and never embeds active RTF instructions", () => {
  const input = String.raw`{\field{\*\fldinst INCLUDEPICTURE "https://example.org/a"}}\object`;
  const rtf = editableRtf(input);
  assert.ok(rtf.includes(String.raw`\{\\field\{\\*\\fldinst INCLUDEPICTURE "https://example.org/a"\}\}\\object`));
  assert.match(rtf, /^\{\\rtf1\\ansi/);
  assert.ok(rtf.endsWith("\n}"));
});
test("RTF handles CRLF, CR, tabs, non-ASCII, emoji, and removes raw control bytes", () => {
  const rtf = editableRtf("a\r\nb\rc\td café 漢 😀\u0000\u001b");
  assert.ok(rtf.includes("a\\par\nb\\par\nc\\tab d caf\\u233? \\u28450? \\u-10179?\\u-8704?"));
  assert.doesNotMatch(rtf, /[^\x20-\x7e\n]/);
});
