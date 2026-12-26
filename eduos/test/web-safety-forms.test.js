// Audit 12 Dec (WEBA-5, WEBA-32): two emergency screens in the web app.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync("public/app/app.js", "utf8");
const fn = name => { const at = app.indexOf(name); assert.ok(at > 0, name); return app.slice(at, app.indexOf("\nasync function ", at + 10)); };

it("reunification can find any student at the school, not only the first 100", () => {
  const at = app.indexOf("const studentsAt = q =>");
  assert.ok(at > 0);
  const block = app.slice(at, at + 1600);
  assert.match(block, /&q=\$\{encodeURIComponent\(q\)\}/);
  assert.match(block, /"aria-label": "Student name or number"/);
});

it("a room-status tap keeps the room, place, counts and note already entered", () => {
  const card = fn("async function roomStatusCard");
  for (const id of ["rs-room", "rs-place", "rs-note"]) assert.ok(card.includes(`was("${id}")`), id);
  assert.match(card, /value: was\(id\) \?\? ""/); // student and adult counts
  assert.match(card, /draw\(false\)/); // a fresh form only after a successful send
  assert.match(card, /\.focus\(\)/);
});
