import assert from "node:assert/strict";
import test from "node:test";
import { checkPractice, practiceCopy, validatePractice } from "../public/app/lesson-practice.js";

const p = (kind, key) => ({
  kind, key, prompt: "Choose your response.", items: ["One item", "Second item", "Third item"],
  explanation: "Explain after the learner checks.",
});

test("all three practice types grade exact responses and allow another try", () => {
  for (const [kind, correct, wrong, incomplete] of [
    ["evidence", ["evidence", "interpretation", "evidence"], ["interpretation", "interpretation", "evidence"], ["evidence", "", "evidence"]],
    ["sequence", ["1", "2", "0"], ["0", "2", "1"], ["0", "0", "1"]],
    ["compare", ["2"], ["0"], [""]],
  ]) {
    const exercise = p(kind, correct);
    assert.equal(checkPractice(exercise, correct), "correct");
    assert.equal(checkPractice(exercise, wrong), "retry");
    assert.equal(checkPractice(exercise, incomplete), "incomplete");
  }
});

test("invalid answer sets and ambiguous or oversized items never become an activity", () => {
  assert.equal(validatePractice(p("__proto__", ["0"])), null);
  assert.equal(validatePractice(p("sequence", ["0", "0", "2"])), null);
  assert.equal(validatePractice({...p("compare", ["0"]), items: ["x ", " X", "different"]}), null);
  assert.equal(validatePractice({...p("compare", ["0"]), items: ["x".repeat(181), "second", "third"]}), null);
  assert.equal(validatePractice({...p("compare", ["0"]), explanation: " "}), null);
});

test("the paper handout never carries the private answer or feedback", () => {
  const exercise = p("sequence", ["1", "2", "0"]);
  const student = practiceCopy(exercise, false);
  const teacher = practiceCopy(exercise, true);
  assert.match(student, /Write the letters in order/);
  assert.match(student, /A\. One item[\s\S]*C\. Third item/);
  assert.doesNotMatch(student, /teacher only|Explain after the learner checks|B → C → A/);
  assert.match(teacher, /B → C → A/);
  assert.match(teacher, /Explain after the learner checks/);
});
