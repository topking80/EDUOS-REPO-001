// Record-state chips (licence, connection, physical, verification) show a picture from icons/state/.
// Every picture named in app.js must exist as a real PNG.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const js = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const maps = ["LIC_STATUS", "CONN_STATUS", "PHYS_TEXT"].flatMap(name => {
  const body = js.match(new RegExp(`const ${name} = \\{(.*)\\};`))[1];
  return [...body.matchAll(/\[\s*"\w+",\s*"[^"]*",\s*"([\w-]+)"\s*\]/g)].map(m => m[1]);
});
const direct = [...js.matchAll(/chip\("\w+", [^,)]*(?:`[^`]*`)?[^,)]*, "([\w-]+)"\)/g)].map(m => m[1]);
const names = new Set([...maps, ...direct]);

test("each record-state picture is a PNG that exists", () => {
  assert.ok(names.size >= 10, `found ${names.size}`);
  for (const n of names) {
    const buf = fs.readFileSync(new URL(`../public/app/icons/state/${n}.png`, import.meta.url));
    assert.equal(buf.subarray(1, 4).toString(), "PNG", n);
  }
});

test("every state map entry carries a picture", () => {
  for (const name of ["LIC_STATUS", "CONN_STATUS", "PHYS_TEXT"]) {
    const body = js.match(new RegExp(`const ${name} = \\{(.*)\\};`))[1];
    const entries = body.match(/\[[^\]]*\]/g);
    for (const e of entries) assert.equal(e.split('",').length, 3, `${name}: ${e}`);
  }
});
