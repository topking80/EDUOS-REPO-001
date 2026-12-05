import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const section = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test("reunification workspace uses API roles and omits empty POST fields", () => {
  const view = section("VIEWS.reunification =", "VIEWS.handoffs =");
  assert.match(view, /reunificationStaff\.includes\(role\)/);
  assert.match(view, /reunificationLeads\.includes\(role\)/);
  assert.match(app, /const handoffBody = values => Object\.fromEntries/);
  assert.match(app, /value !== null && value !== undefined && value !== ""/);
  assert.match(view, /idChecked: true/);
  assert.match(app, /invalid_verification/);
  assert.match(view, /if \(!note\.input\.value\.trim\(\)\)/);
  assert.match(view, /disabled: openRecords/);
  assert.match(view, /lead \? h\("button", \{ class: "btn danger"/);
});

test("bus handoff release is driver-only and requires verified adult and ID check", () => {
  const view = section("VIEWS.handoffs =", "const interventionBody");
  assert.match(app, /driver: \[\["route", "Route", "bus"\], \["handoffs", "Handoffs"/);
  assert.match(view, /state\.me\?\.role !== "driver"/);
  assert.match(view, /\/api\/transport\/handoffs\/\$\{handoff\.id\}\/adults/);
  assert.match(view, /!select\.value \|\| !method\.value \|\| !checked\.checked/);
  assert.match(view, /idChecked: true/);
});
