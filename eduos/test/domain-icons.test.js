// Screen titles show a decorative picture. Every titleIcon("name") must point at a real PNG,
// and none may name a tracking icon (student or bus location tracking is a blocked capability).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const js = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const names = [...js.matchAll(/titleIcon\("([\w-]+)"\)/g)].map(m => m[1]);

test("each title icon is a PNG that exists", () => {
  assert.ok(names.length >= 3);
  for (const n of new Set(names)) {
    const buf = fs.readFileSync(new URL(`../public/app/icons/domain/${n}.png`, import.meta.url));
    assert.equal(buf.subarray(1, 4).toString(), "PNG", n);
  }
});

test("no title icon implies tracking", () => {
  for (const n of names) assert.doesNotMatch(n, /track|gps|location/, n);
});

test("title icons are decorative: empty alt, hidden from assistive tech", () => {
  assert.match(js, /class: "title-icon"[\s\S]*?alt: ""[\s\S]*?"aria-hidden": "true"/);
});
