// APP-15: shift times read on the school's clock wherever the device is.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("const shiftList = (rows, kind) =>");
const source = app.slice(from, app.indexOf('empty("No shifts to display.");', from) + 'empty("No shifts to display.");'.length);
const fmtTime = runInNewContext(`${app.match(/^const fmtTime = .*$/m)[0]}\nfmtTime;`);

function text(shift) {
  const h = (tag, attrs = {}, ...kids) => ({ kids: kids.flat(Infinity).filter(Boolean) });
  const context = { h, fmtTime, fmtDay: () => "", chip: () => null, empty: () => null, lead: true, shiftActions: () => null };
  runInNewContext(`${source}\nthis.list = shiftList;`, context);
  const all = node => node && typeof node === "object" ? node.kids.flatMap(all) : [node];
  return all(context.list([shift], "mine")).join(" | ");
}

it("APP-15: the school's wall clock is shown when the server sends it", () => {
  const shift = { roleNeeded: "teacher", shiftWindow: "full_day", startsAt: "2027-01-12T17:30:00Z", endsAt: "2027-01-13T01:30:00Z",
    startsLocal: "2027-01-12T07:30", endsLocal: "2027-01-12T15:30" };
  assert.ok(text(shift).includes(`${fmtTime("2027-01-12T07:30")}–${fmtTime("2027-01-12T15:30")}`));
  const { startsLocal, endsLocal, ...older } = shift;
  assert.ok(text(older).includes(`${fmtTime(older.startsAt)}–${fmtTime(older.endsAt)}`), "an older server still shows times");
});

it("APP-15: a school time inside the device's spring-forward gap is shown as written", () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    assert.match(fmtTime("2027-03-14T02:30"), /2:30/); // that hour doesn't exist on the device
    assert.match(fmtTime("2027-03-14T02:30:00"), /2:30/);
    assert.match(fmtTime("2027-03-14T12:00:00Z"), /8:00/); // a real instant still follows the device
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
