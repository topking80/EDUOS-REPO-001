// Every server path the Flutter app calls must exist on the server: the app's
// '/api/...' and '/auth/...' strings (with Dart interpolations as
// parameters) are matched against the Express routes in src/.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Dart string literals, keeping ${...} interpolations whole (they may contain quotes).
function dartStrings(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    if (src.startsWith("//", i)) { const n = src.indexOf("\n", i); i = n < 0 ? src.length : n; continue; }
    const q = src[i];
    if (q !== "'" && q !== '"') continue;
    let j = i + 1, buf = "";
    while (j < src.length && src[j] !== q && src[j] !== "\n") {
      if (src[j] === "\\") { buf += src.slice(j, j + 2); j += 2; continue; }
      if (src[j] === "$" && src[j + 1] === "{") {
        let d = 1, k = j + 2;
        while (k < src.length && d) { if (src[k] === "{") d++; else if (src[k] === "}") d--; k++; }
        buf += "${" + src.slice(j + 2, k - 1) + "}"; j = k; continue;
      }
      buf += src[j++];
    }
    out.push(buf); i = j;
  }
  return out;
}

function clientPaths() {
  const found = new Map();
  for (const f of walk(path.join(ROOT, "mobile/flutter/lib"), ".dart")) {
    const src = fs.readFileSync(f, "utf8");
    // String getters and constants used as path prefixes (e.g. `String get _base => '/api/...'`).
    const vars = Object.fromEntries([...src.matchAll(/String get (_?\w+)\s*=>\s*'([^']*)'/g), ...src.matchAll(/(?:const|final) (?:String )?(_?\w+)\s*=\s*'(\/[^']*)'/g)].map(m => [m[1], m[2]]));
    for (let s of dartStrings(src)) {
      for (const [k, v] of Object.entries(vars)) s = s.split("${" + k + "}").join(v).replace(new RegExp("\\$" + k + "(?![\\w])", "g"), v);
      if (!/^\/(api|auth)\//.test(s)) continue;
      const p = s.split("?")[0].replace(/\$\{[^}]*\}|\$[A-Za-z_]\w*/g, ":p");
      if (/:p$/.test(p) && Object.values(vars).some(v => p === v.replace(/\$\{[^}]*\}|\$[A-Za-z_]\w*/g, ":p"))) continue; // a getter's own definition
      if (!found.has(p)) found.set(p, path.relative(ROOT, f));
    }
  }
  return found;
}

function serverRoutes() {
  const pats = [];
  for (const f of walk(path.join(ROOT, "src"), ".js")) {
    const src = fs.readFileSync(f, "utf8");
    const bases = [...new Set([...src.matchAll(/['"`](\/(?:api|auth)[A-Za-z0-9/_\-:]*)['"`]/g)].map(m => m[1]))];
    const loops = {};
    for (const m of src.matchAll(/for \(const \[(\w+)[^\]]*\] of \[([\s\S]*?)\]\)/g)) loops[m[1]] = [...m[2].matchAll(/\[\s*"([^"]+)"/g)].map(x => x[1]);
    for (const m of src.matchAll(/for \(const (\w+) of \[([^\]]*)\]\)/g)) loops[m[1]] = [...m[2].matchAll(/"([^"]+)"/g)].map(x => x[1]);
    const add = r => pats.push(new RegExp("^" + esc(r).replace(/:[A-Za-z_]+(?:\\\([^)]*\\\))?/g, "[^/]+") + "$"));
    for (const m of src.matchAll(/\b(?:app|router)\.(?:get|post|put|patch|delete|all)\(\s*(['"`])(.*?)\1/g)) {
      let cands = [m[2]];
      for (let guard = 0; cands.some(c => c.includes("${")) && guard < 4; guard++)
        cands = cands.flatMap(c => { const v = /\$\{(\w+)\}/.exec(c); if (!v) return [];
          return (loops[v[1]] || bases).map(b => c.slice(0, v.index) + b + c.slice(v.index + v[0].length)); });
      cands.filter(c => !c.includes("${")).forEach(add);
    }
    // A loop's own variable registered as the path, e.g. `app.post(path, …)` over [path, wrap] pairs
    // in src/learner-transfer-routes.js.
    for (const [name, values] of Object.entries(loops))
      if (new RegExp(`\\b(?:app|router)\\.(?:get|post|put|patch|delete|all)\\(\\s*${name}\\s*,`).test(src)) values.filter(v => /^\/(api|auth)\//.test(v)).forEach(add);
    // Routes registered with a path constant, e.g. `app.get(base, …)` in src/integrations/routes.js
    // (or `const base="…"` written without spaces, as in src/procurement-vendor-routes.js).
    for (const m of src.matchAll(/const (\w+)\s*=\s*"(\/(?:api|auth)[^"$]*)";/g))
      if (new RegExp(`\\b(?:app|router)\\.(?:get|post|put|patch|delete|all)\\(\\s*${m[1]}\\s*,`).test(src)) add(m[2]);
    // ...and template constants built from one, e.g. `const records = `${path}/:id/records`` in src/readiness-routes.js.
    const strs = Object.fromEntries([...src.matchAll(/const (\w+) = "(\/(?:api|auth)[^"$]*)";/g)].map(m => [m[1], m[2]]));
    for (const m of src.matchAll(/const (\w+) = `([^`]*)`;/g)) {
      const full = m[2].replace(/\$\{(\w+)\}/g, (all, k) => strs[k] ?? all);
      if (/^\/(?:api|auth)\//.test(full) && !full.includes("${")
        && new RegExp(`\\b(?:app|router)\\.(?:get|post|put|patch|delete|all)\\(\\s*${m[1]}\\s*,`).test(src)) add(full);
    }
    // Helpers that map a method/path pair through app[method], including role-app routes.
    for (const m of src.matchAll(/const route = \(method, path,[\s\S]{0,100}?=> app\[method\]/g)) {
      for (const call of src.matchAll(/\broute\("(?:get|post|put|patch|delete)",\s*"(\/[^" ]+)"/g)) add(call[1]);
    }
    // Helpers that register `${prefix}/${name}` routes, e.g. the safety lead transitions.
    for (const m of src.matchAll(/const (\w+) = \(path, handler\) => app\.\w+\(`([^`]*)\$\{path\}`/g))
      for (const n of src.matchAll(new RegExp(`\\b${m[1]}\\("([\\w-]+)"`, "g"))) add(m[2] + n[1]);
  }
  return pats;
}

// Paths whose last segment is chosen at run time, with the values the app uses.
const RUNTIME_SEGMENTS = {
  "/api/school-operations/:p/:p/:p": ["status", "escalate"], // operations_screen.dart: _item(it, 'status' | 'escalate', ...)
  "/api/reunification/records/:p/:p": ["exception", "transfer"], // reunification_screen.dart: terminal record actions
};

test("every server path the Flutter app calls exists", () => {
  const client = clientPaths(), routes = serverRoutes();
  assert.ok(client.size > 100, `found ${client.size} client paths`);
  assert.ok(!routes.some(r => r.test("/api/no-such-thing/X")), "the matcher isn't a wildcard");
  const variants = p => RUNTIME_SEGMENTS[p] ? RUNTIME_SEGMENTS[p].map(last => p.replace(/:p$/, last)) : [p];
  const missing = [...client].filter(([p]) => !variants(p).every(v => routes.some(r => r.test(v.replaceAll(":p", "X1"))))).map(([p, f]) => `${p} (${f})`);
  assert.deepEqual(missing, []);
});

test("the Flutter app's Arbiter links are the web app's", () => {
  const web = /const ARBITER_LINKS = \[([\s\S]*?)\];/.exec(fs.readFileSync(path.join(ROOT, "public/app/app.js"), "utf8"))[1];
  const dart = /const arbiterLinks = \[([\s\S]*?)\];/.exec(fs.readFileSync(path.join(ROOT, "mobile/flutter/lib/ui/arbiter_links.dart"), "utf8"))[1];
  const pairs = (src, re) => [...src.matchAll(re)].map(m => [m[1], m[2]]);
  const w = pairs(web, /\["([^"]+)", "([^"]+)"\]/g), d = pairs(dart, /\('([^']+)', '([^']+)'\)/g);
  assert.equal(w.length, 3);
  assert.deepEqual(d.map(([l, u]) => [l.replace(/\\'/g, "'"), u]), w);
  for (const [, u] of w) assert.match(u, /^https:\/\/arbiter\.io\//);
});

test("the visitor desk's national search is one plain address, the same on the phone, with nothing of a visitor in it", () => {
  const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
  const web = /const NATIONAL_SEARCH = "([^"]*)";/.exec(read("public/app/app.js"))?.[1], dart = /const nationalSearch = '([^']*)';/.exec(read("mobile/flutter/lib/ui/screens/visitor_screens.dart"))?.[1];
  assert.equal(web, "https://www.nsopw.gov/");
  assert.equal(dart, web);
});
