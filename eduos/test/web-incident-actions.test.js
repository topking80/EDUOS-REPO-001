// Audit 12 Dec (WEBA-33 to WEBA-36, WEBB-9): lockdown roll call, the lead's incident actions and crisis alerts.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync("public/app/app.js", "utf8");
const fn = name => { const at = app.indexOf(name); assert.ok(at > 0, name); return app.slice(at, app.indexOf("\n}\n", at)); };

it("roll call keeps focus on the pressed status button", () => {
  assert.match(fn("async function rollCallCard"), /draw\(\); card\.querySelector\(`\[data-sid="\$\{l\.studentId\}"\] \[data-v="\$\{v\}"\]`\)\?\.focus\(\)/);
});

it("adding a learner who is with you shows the matches to pick from, and an unsent one can be taken off", () => {
  const card = fn("async function rollCallCard");
  assert.doesNotMatch(card, /found\[0\]/);
  assert.match(card, /matches = found; draw\(\)/);
  assert.match(card, /"Take off"/);
  assert.match(card, /added\.has\(x\.studentId\)/);
});

it("the lead's incident actions say when they fail, and the reunification point fits the server's 200 characters", () => {
  for (const msg of ["Couldn't log it.", "Couldn't add the note.", "Reunification didn't start", "Couldn't save the debrief."]) assert.ok(app.includes(msg), msg);
  assert.match(app, /label: "Reunification point", confirm: "Start reunification", maxlength: 200 \}/);
});

it("an empty latitude or longitude is never saved as 0", () => {
  const at = app.indexOf('"/api/safety/weather/points"');
  const block = app.slice(at - 400, at);
  assert.match(block, /if \(!la \|\| !lo \|\|/);
});

it("the counselor queue and the crisis alert's I'm on it say when they fail (audit WEBB-9)", () => {
  assert.ok(app.includes("Another counselor already took this one."));
  assert.doesNotMatch(app, /onclick: async \(\) => \{ await api\.post\(`\/api\/wellbeing\/alerts\//);
  assert.doesNotMatch(app, /onclick: async \(\) => \{ await api\.post\(`\/api\/wellbeing\/checkins\//);
});
