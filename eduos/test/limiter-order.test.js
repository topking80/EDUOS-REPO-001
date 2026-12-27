// SEC: a per-account rate limiter must run after requireSession.
// express-rate-limit computes its key when it runs. Before requireSession,
// req.actor isn't set, so a key built from req.actor.userId comes out as
// "undefined" for every caller: one account's flood would block everyone on
// that route (found by CS-04). Limiters with an IP fallback may run earlier.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// A key with an address part (ipKeyGenerator or req.ip) works before requireSession; a word like "trips" doesn't count.
const IP_KEY = /ipKeyGenerator\(|req\.ip\b/;
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith(".js") ? [path.join(dir, d.name)] : []);

it("every limiter keyed only on the signed-in account runs after requireSession", () => {
  const wrong = [];
  let checked = 0;
  for (const f of walk("src")) {
    const s = fs.readFileSync(f, "utf8");
    // Any spacing (server.js writes `const x=rateLimit(`), and factories (`const limiter = resource => rateLimit(`).
    const accountOnly = [...s.matchAll(/const (\w+)\s*=\s*(?:\([^)]*\)\s*=>\s*|\w+\s*=>\s*)?rateLimit\(\{([^;]*?)\}\)\s*;/gs)]
      .filter(m => /keyGenerator:[^\n]*req\.actor/.test(m[2]) && !IP_KEY.test(m[2])).map(m => m[1]);
    // Limiters a factory made: `const officialLimit = limiter("officials")`.
    for (const name of [...accountOnly]) for (const m of s.matchAll(new RegExp(`const (\\w+)\\s*=\\s*${name}\\(`, "g"))) accountOnly.push(m[1]);
    if (!accountOnly.length) continue;
    for (const m of s.matchAll(/app(?:\.(get|post|put|patch|delete)|\[(\w+)\])\(\s*("[^"]*"|`[^`]*`|\[[^\]]*\]|[A-Za-z_][\w.]*)\s*,([^\n]*(?:\n\s*[^\n]*)?)/g)) {
      const names = m[4].split(",").map(a => (a.trim().match(/^[\w.]+/) || [a.trim()])[0]);
      const lim = names.findIndex(n => accountOnly.includes(n));
      if (lim < 0) continue;
      checked++;
      const session = names.indexOf("requireSession");
      if (session < 0 || session > lim) wrong.push(`${f}: ${(m[1] || m[2]).toUpperCase()} ${m[3]} (${names[lim]} before requireSession)`);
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
      if (lim < 0 || !/keyGenerator:[^\n]*req\.actor/.test(head) || IP_KEY.test(head)) continue;
      const session = head.indexOf("requireSession");
      if (session < 0 || session > lim) wrong.push(`${f}: ${m[1].toUpperCase()} ${head.slice(m[0].length, m[0].length + 40).trim()} (inline rateLimit before requireSession)`);
    }
  }
  assert.deepEqual(wrong, []);
});

// A school's devices usually share one address, so a limit per address lets one class use up the whole school's
// messages, Christie turns or well-being check-ins.
it("a limiter on a signed-in route counts the account, not the address", () => {
  const wrong = [];
  let checked = 0;
  // A school node (src/eden) limits its own "sync now" for the whole node on purpose.
  for (const f of walk("src").filter(x => !x.startsWith(path.join("src", "eden")))) {
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/const (\w+)\s*=\s*rateLimit\(\{((?:[^{}]|\{[^{}]*\})*)\}\)/g)) {
      const routes = s.split("\n").filter(l => new RegExp(`[\\[,(]\\s*${m[1]}\\s*[,\\]]`).test(l) && /requireSession/.test(l));
      checked += routes.length;
      if (!/keyGenerator/.test(m[2])) for (const l of routes) wrong.push(`${f}: ${l.trim().slice(0, 80)}`);
    }
  }
  assert.ok(checked > 200, `checked ${checked} routes`);
  assert.deepEqual(wrong, []);
});
