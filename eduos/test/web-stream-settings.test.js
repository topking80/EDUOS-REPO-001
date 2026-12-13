import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit 12 December 2026, WEBB-28: the livestream form always started blank, so saving
// any change turned the stream off and unmasked unconsented minors.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const getRoute = readFileSync(new URL("../src/clubs-sports-routes.js", import.meta.url), "utf8");

test("the livestream form loads the event's saved settings before saving", () => {
  const load = app.slice(app.indexOf("const loadStream = async"), app.indexOf("ev3.addEventListener(\"change\", loadStream); loadStream();"));
  assert.ok(load.length > 0, "loadStream is wired to the event picker");
  assert.match(load, /api\.get\(`\/api\/events\/\$\{eventId\}\/stream`\)/);
  assert.match(load, /if \(ev3\.value !== eventId\) return;/);
  for (const [field, key] of [["stAud.value", "audience"], ["stMode.value", "accessMode"], ["stSs.value", "streamSeasonId"],
    ["stLive.checked", "liveEnabled"], ["stMask.checked", "unconsentedMinorsMasked"]]) {
    assert.match(load, new RegExp(`${field.replace(".", "\\.")} = [^;]*cur\\?\\.${key}`), field);
    assert.match(getRoute.slice(getRoute.indexOf('app.get("/api/events/:id/stream"')), new RegExp(`\\b${key}\\b`), `GET returns ${key}`);
  }
  assert.match(load, /stSave\.disabled = true;[\s\S]*stSave\.disabled = false;/);
});
