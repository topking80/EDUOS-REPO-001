import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildStateRules, nextState, stateTrace, validateTransform, matchesExhibit,
  makeTimeline, sceneAtFrame } from "../public/app/creative-practice-model.js";

test("state machine follows explicit transitions and refuses out-of-order events", () => {
  const graph = buildStateRules(["Greet", "Explain", "Idle"]);
  assert.deepEqual(stateTrace(graph), ["Idle", "Greet", "Explain", "Idle"]);
  assert.equal(nextState("Idle", "Ask", graph), "Idle");
  assert.equal(nextState("Explain", "Wave", graph), "Explain");
  assert.equal(nextState("Idle", "constructor", graph), "Idle");
  assert.equal(buildStateRules(["Greet", "Explain", "unknown"]), null);
  assert.equal(buildStateRules(["Greet"]), null);
  assert.equal(buildStateRules(Array(3)), null);
});

test("independent learner graphs never share state or mutate each other", () => {
  const a = buildStateRules(["Greet", "Explain", "Idle"]);
  const b = buildStateRules(["Idle", "Greet", "Explain"]);
  assert.equal(nextState("Idle", "Wave", a), "Greet");
  assert.equal(nextState("Idle", "Wave", b), "Idle");
  b.Wave = "Explain";
  assert.equal(a.Wave, "Greet");
  assert.deepEqual(stateTrace(a), ["Idle", "Greet", "Explain", "Idle"]);
});

test("Unity concept transforms validate bounds and require all target values", () => {
  const target = [2, 1, -1], scale = [2, 1, 1];
  assert.equal(matchesExhibit(target, 90, scale), true);
  assert.equal(matchesExhibit([-2, 2, 1], 90, scale), false);
  assert.equal(matchesExhibit(target, 0, scale), false);
  assert.equal(matchesExhibit(target, 90, [1, 1, 1]), false);
  assert.equal(validateTransform([6, 0, 0], 90, scale), false);
  assert.equal(validateTransform(Array(3), 90, scale), false);
  assert.equal(validateTransform([2.5, 0, 0], 90, scale), false);
  assert.equal(validateTransform([NaN, 0, 0], 90, scale), false);
  assert.equal(validateTransform(["", 0, 0], 90, scale), false);
  assert.equal(validateTransform(target, 45, scale), false);
  assert.equal(validateTransform(target, 90, [0, 1, 1]), false);
  assert.equal(validateTransform([0, 0, 0], 0, [1, 1, 1]), true);
});

test("timeline uses end-exclusive frames with correct visual/caption boundaries", () => {
  const timeline = makeTimeline([2, 5, 3], 24);
  assert.deepEqual(timeline.map(({startFrame,endFrame}) => [startFrame,endFrame]), [[0,48],[48,168],[168,240]]);
  assert.equal(sceneAtFrame(timeline, 47).title, "Question");
  assert.equal(sceneAtFrame(timeline, 48).title, "Demonstrate");
  assert.equal(sceneAtFrame(timeline, 167).title, "Demonstrate");
  assert.equal(sceneAtFrame(timeline, 168).title, "Review");
  assert.equal(sceneAtFrame(timeline, 239).title, "Review");
  assert.equal(sceneAtFrame(timeline, 240), null);
  assert.equal(sceneAtFrame(timeline, -1), null);
  assert.equal(sceneAtFrame(timeline, 0.5), null);
  assert.equal(makeTimeline([0, 5, 3], 24), null);
  assert.equal(makeTimeline(Array(3), 24), null);
  assert.equal(makeTimeline([2, 6, 3], 24), null);
  assert.equal(makeTimeline([2, 5, 3], 60), null);
});

test("teacher page links all four separate practice labs and lab forbids network connections", () => {
  const teacher = fs.readFileSync(new URL("../src/lesson-studio.html", import.meta.url), "utf8");
  for (const id of ["timeline", "rive", "unity", "effects"])
    assert.ok(teacher.includes('href="/app/creative-practice-lab.html?lab=' + id + '" target="_blank" rel="noopener noreferrer"'));
  const lab = fs.readFileSync(new URL("../public/app/creative-practice-lab.html", import.meta.url), "utf8");
  assert.match(lab, /connect-src 'none'/);
  assert.match(lab, /form-action 'none'/);
  assert.match(lab, /No account, school data/);
});
