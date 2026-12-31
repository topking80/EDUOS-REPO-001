import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildStateRules, nextState, stateTrace, validateTransform, matchesExhibit,
  makeTimeline, sceneAtFrame, sceneProject, sampleProject } from "../public/app/creative-practice-model.js";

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

test("studio exports only the three authored beats on a single continuous clock", () => {
  const rows = [1, 2, 5].map((seconds, i) => ({ seconds, x: [120, 200, 40][i], caption: "Beat " + i }));
  const project = sceneProject(rows);
  assert.deepEqual(project, { version: 1, fps: 24, scenes: [
    { startFrame: 0, endFrame: 24, from: 40, to: 120, caption: "Beat 0" },
    { startFrame: 24, endFrame: 72, from: 120, to: 200, caption: "Beat 1" },
    { startFrame: 72, endFrame: 192, from: 200, to: 40, caption: "Beat 2" }
  ] });
  for (const [frame, x, caption] of [[0,40,0],[23,120,0],[24,120,1],[71,200,1],[72,200,2],[191,40,2]]) {
    assert.deepEqual(sampleProject(project, frame), { x, caption: "Beat " + caption });
  }
  for (const frame of [-1, 192, 1.5]) assert.equal(sampleProject(project, frame), null);
  for (const bad of [null, [], Array(3), [...rows, rows[0]]]) assert.equal(sceneProject(bad), null);
  for (const change of [{ seconds: 0 }, { seconds: 6 }, { seconds: 1.5 }, { x: 41 },
    { caption: " " }, { caption: "a".repeat(81) }, { caption: 1 }]) {
    assert.equal(sceneProject([{ ...rows[0], ...change }, ...rows.slice(1)]), null);
  }
  rows[0].caption = "Changed";
  assert.equal(project.scenes[0].caption, "Beat 0");
});
