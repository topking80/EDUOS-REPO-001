// Home-screen hero cards show a decorative picture. Every heroIcon("name") must point at a real PNG.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const js = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const names = [...js.matchAll(/heroIcon\("([\w-]+)"\)/g)].map(m => m[1]);

test("each hero icon is a PNG that exists", () => {
  assert.ok(names.length >= 6);
  for (const n of new Set(names)) {
    const buf = fs.readFileSync(new URL(`../public/app/icons/role/${n}.png`, import.meta.url));
    assert.equal(buf.subarray(1, 4).toString(), "PNG", n);
  }
});

test("hero icons are decorative: empty alt, hidden from assistive tech", () => {
  assert.match(js, /class: "hero-icon"[\s\S]*?alt: ""[\s\S]*?"aria-hidden": "true"/);
});
