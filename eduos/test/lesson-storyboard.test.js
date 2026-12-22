import test from "node:test";
import assert from "node:assert/strict";
import { validateStoryboard, storyboardCopy } from "../public/app/lesson-storyboard.js";

const scene = { title: " First ", cue: "Teacher-only cue", narration: "Explain the pattern.", caption: "Pattern", seconds: "3" };
test("scene validation bounds size, text and whole seconds without mutating input", () => {
  assert.deepEqual(validateStoryboard([]), []);
  for (const seconds of ["3", "60"]) assert.equal(validateStoryboard([{ ...scene, seconds }])[0].seconds, seconds);
  for (const seconds of ["", "2", "61", "3.5", "03", "NaN", "3e0"]) assert.equal(validateStoryboard([{ ...scene, seconds }]), null);
  for (const invalid of [{ title: " " }, { narration: "" }, { caption: "x".repeat(241) }, { cue: null }])
    assert.equal(validateStoryboard([{ ...scene, ...invalid }]), null);
  assert.equal(validateStoryboard(Array(9).fill(scene)), null);
  assert.equal(validateStoryboard([scene])[0].title, "First");
  assert.equal(scene.title, " First ");
});
test("transcript preserves order, exposes no visual cue in student download", () => {
  const scenes = [scene, { ...scene, title: "Second", caption: "<script>literal</script>" }];
  const teacher = storyboardCopy(scenes, true), student = storyboardCopy(scenes, false);
  assert.match(teacher, /Scene 1 · First[\s\S]*Teacher-only cue[\s\S]*Scene 2 · Second/);
  assert.match(student, /Scene 1 · First[\s\S]*Scene 2 · Second[\s\S]*<script>literal<\/script>/);
  assert.doesNotMatch(student, /Teacher-only cue|Visual cue/);
  assert.equal(storyboardCopy([{ ...scene, seconds: "0" }], false), "");
});
