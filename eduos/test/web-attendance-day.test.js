// APP-05: "Attendance today" asks the server for the school's day, never the device's.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("VIEWS.attendance = async () => {");
const source = app.slice(from, app.indexOf("\n};\n", from) + 4);

it("APP-05: the first page asks for today and later pages for the date the server chose", async () => {
  const asked = [];
  const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat(Infinity).filter(Boolean) });
  const context = {
    VIEWS: {}, h, state: { me: { role: "principal" } }, stat: () => null, empty: () => null, chip: () => null, icon: () => null, go: () => {}, toast: () => {},
    api: { get: async url => {
      asked.push(url);
      return { data: { date: "2027-03-08", counts: {}, exceptions: [{ student_id: `s${asked.length}`, status: "absent", display_name: "Bob B" }], page: { nextOffset: asked.length === 1 ? 1 : null } } };
    } }
  };
  runInNewContext(source, context);
  await context.VIEWS.attendance();
  assert.deepEqual(asked, ["/api/attendance/day?date=today", "/api/attendance/day?date=2027-03-08&offset=1"]);
});
