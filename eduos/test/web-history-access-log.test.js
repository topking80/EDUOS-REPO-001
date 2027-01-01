// APP-02: a guardian whose child holds their own record rights reads only their
// own visits (db/118), so an empty "Who looked" list must not say nobody looked.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const card = app.match(/^function accessLogCard\([\s\S]*?\n}$/m)[0];
const text = (...args) => {
  const h = (tag, attrs, ...kids) => kids.flat(Infinity).join(" ");
  return runInNewContext(`${card}; accessLogCard(...args)`, { h, empty: t => t, ACCESS_TEXT: {}, Date, args });
};

it("says nobody looked only when the reader can see everyone's visits", () => {
  assert.match(text([]), /No one has opened this history yet\./);
  assert.doesNotMatch(text([], true), /No one has opened/);
  assert.match(text([], true), /You see only your own visits now\./);
});
