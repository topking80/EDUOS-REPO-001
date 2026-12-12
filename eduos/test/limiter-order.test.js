// SEC: a per-account rate limiter must run after requireSession.
// express-rate-limit computes its key when it runs. Before requireSession,
// req.actor isn't set, so a key built from req.actor.userId comes out as
// "undefined" for every caller: one account's flood would block everyone on
// that route (found by CS-04). Limiters with an IP fallback may run earlier.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith(".js") ? [path.join(dir, d.name)] : []);

it("every limiter keyed only on the signed-in account runs after requireSession", () => {
  const wrong = [];
  let checked = 0;
  for (const f of walk("src")) {
    const s = fs.readFileSync(f, "utf8");
    const accountOnly = [...s.matchAll(/const (\w+) = rateLimit\(\{([^;]*?)\}\);/gs)]
      .filter(m => /keyGenerator:[^\n]*req\.actor/.test(m[2]) && !/keyGenerator:[^\n]*ip/i.test(m[2])).map(m => m[1]);
    if (!accountOnly.length) continue;
    for (const m of s.matchAll(/app\.(get|post|put|patch|delete)\(\s*("[^"]*"|`[^`]*`|\[[^\]]*\]|[A-Za-z_][\w.]*)\s*,([^\n]*)/g)) {
      const names = m[3].split(",").map(a => (a.trim().match(/^[\w.]+/) || [a.trim()])[0]);
      const lim = names.findIndex(n => accountOnly.includes(n));
      if (lim < 0) continue;
      checked++;
      const session = names.indexOf("requireSession");
      if (session < 0 || session > lim) wrong.push(`${f}: ${m[1].toUpperCase()} ${m[2]} (${names[lim]} before requireSession)`);
    }
  }
  assert.ok(checked > 100, `checked ${checked} routes`);
  assert.deepEqual(wrong, []);
});

it("an inline rateLimit keyed on the signed-in account also runs after requireSession", () => {
  const wrong = [];
  for (const f of walk("src")) {
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/app\.(get|post|put|patch|delete)\(/g)) {
      const head = s.slice(m.index, m.index + 700).split(/\basync\b|\bwrap\(/)[0];
      const lim = head.indexOf("rateLimit(");
      if (lim < 0 || !/keyGenerator:[^\n]*req\.actor/.test(head) || /keyGenerator:[^\n]*ip/i.test(head)) continue;
      const session = head.indexOf("requireSession");
      if (session < 0 || session > lim) wrong.push(`${f}: ${m[1].toUpperCase()} ${head.slice(m[0].length, m[0].length + 40).trim()} (inline rateLimit before requireSession)`);
    }
  }
  assert.deepEqual(wrong, []);
});
