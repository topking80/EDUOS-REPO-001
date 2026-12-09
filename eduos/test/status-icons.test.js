// Status chips show a decorative icon beside their text. Every mapped icon file must
// exist as a real PNG, and every mapped status must be a tone the stylesheet knows.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const js = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../public/app/app.css", import.meta.url), "utf8");
const map = Object.fromEntries([...js.match(/const STATUS_ICON = \{([^}]*)\}/)[1].matchAll(/(\w+):\s*"([\w-]+)"/g)].map(m => [m[1], m[2]]));

test("each status icon is a PNG that exists", () => {
  assert.ok(Object.keys(map).length >= 10);
  for (const file of new Set(Object.values(map))) {
    const buf = fs.readFileSync(new URL(`../public/app/icons/status/${file}.png`, import.meta.url));
    assert.equal(buf.subarray(1, 4).toString(), "PNG", file);
  }
});

test("each icon status has a chip tone in app.css", () => {
  for (const status of Object.keys(map)) assert.match(css, new RegExp(`\\.chip\\.${status}\\b`), status);
});

test("chip icons are decorative: empty alt, hidden from assistive tech", () => {
  assert.match(js, /class: "chip-icon"[\s\S]*?alt: ""[\s\S]*?"aria-hidden": "true"/);
});
