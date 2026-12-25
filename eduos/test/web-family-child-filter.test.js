import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const declaration = app.split("\n").find(line => line.startsWith("const forChild = "));
assert.ok(declaration, "read the production child filter");
const state = {};
const forChild = runInNewContext(`${declaration}\nforChild`, { state });
const a = { id: "synthetic-a" }, b = { id: "synthetic-b" };

test("family child filter never substitutes another child when the selected child is missing", () => {
  state.childId = a.id;
  assert.equal(forChild([b]).length, 0, "sibling-only response is not the selected child's data");
  assert.equal(forChild([]).length, 0);
  assert.deepEqual([...forChild([b, a])], [a]);
  state.childId = "revoked";
  assert.equal(forChild([a, b]).length, 0);
});

test("family child filter preserves all rows for Everyone and supports a loan's student_id", () => {
  const loans = [{ id: "loan-b1", student_id: b.id }, { id: "loan-b2", student_id: b.id }];
  state.childId = null;
  assert.deepEqual([...forChild([a, b])], [a, b]);
  assert.deepEqual([...forChild(loans, "student_id")], loans);
  state.childId = undefined; // initial state before the family bar is used
  assert.deepEqual([...forChild([a, b])], [a, b]);
  state.childId = a.id;
  assert.equal(forChild(loans, "student_id").length, 0);
  const mine = { id: "loan-a", student_id: a.id };
  assert.deepEqual([...forChild([mine, ...loans], "student_id")], [mine]);
  state.childId = b.id;
  assert.deepEqual([...forChild([mine, ...loans], "student_id")], loans);
});
