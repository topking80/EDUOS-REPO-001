// INF-18C (docs/EDUOS-SOFTWARE-INSPECTOR.md): Express routes and their gates,
// SQL tables, row-level security, policies and grants, and which client and test
// files name each route. Patterns over text: it shows what is written, never
// that a permission holds when the code runs.
import { adder } from "./sourcemap.js";

const ROUTE = /\b(?:app|router)\s*\.\s*(get|post|put|patch|delete)\(\s*(["'`])(\/[^"'`]*)\2/g;
const GATE = /\b(require[A-Z]\w*|\w*[Ll]imit(?:er)?\w*|only\w*|nodeAuth)\b/g;
// A statement starts a line or follows another on it.
const SQL = [
  ["table", /(?<=^|;)[ \t]*CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?(\w+)/gim],
  ["rls", /(?<=^|;)[ \t]*ALTER TABLE\s+(?:IF EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?(\w+)\s+(ENABLE|FORCE|DISABLE|NO FORCE)\s+ROW LEVEL SECURITY/gim],
  ["policy", /(?<=^|;)[ \t]*(CREATE|DROP|ALTER) POLICY\s+(?:IF EXISTS\s+)?(\w+)\s+ON\s+(?:public\.)?(\w+)/gim],
  ["grant", /(?<=^|;)[ \t]*(GRANT|REVOKE)\s+([^;]+?)\s+(?:TO|FROM)\s+([\w, "]+);/gim],
  ["dynamic-sql", /\bformat\(\s*'(?=[^']*%I)(?=[^']*(?:POLICY|ROW LEVEL SECURITY|GRANT))/gim],
];

// `...write` stands for the list `const write = [ ... ]` in the same file.
function gatesIn(head, text, seen = new Set()) {
  const names = [...head.matchAll(GATE)].map(g => g[1]);
  for (const [, name] of head.matchAll(/\.\.\.(\w+)/g)) {
    if (seen.has(name)) continue;
    seen.add(name);
    const list = new RegExp(`\\b(?:const|let)\\s+${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(text)?.[1];
    names.push(...(list === undefined ? [`...${name}`] : gatesIn(list, text, seen)));
  }
  return names;
}

const lineAt = (text, i) => text.slice(0, i).split("\n").length;
const blank = s => s.replace(/[^\n]/g, " ");
const withoutComments = (text, language) => language === "sql"
  ? text.replace(/--[^\n]*/g, blank).replace(/\/\*[\s\S]*?\*\//g, blank)
  : text.replace(/(?<=^|;)[ \t]*\/\/[^\n]*/gm, blank);
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const isTest = p => /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?js$|_test\.dart$/.test(p);

export function architecture(files, contents) {
  const findings = [], add = adder(findings), routes = [], sources = [];
  for (const f of files) {
    if (!["javascript", "dart", "sql"].includes(f.language)) continue;
    const text = withoutComments(contents.get(f.path).toString("utf8"), f.language);
    sources.push({ ...f, text });
    if (f.language === "sql") {
      for (const [type, rx] of SQL) for (const m of text.matchAll(rx)) {
        const line = lineAt(text, m.index + m[0].search(/\S/)), end = lineAt(text, m.index + m[0].length);
        const clean = m[0].trim().replace(/\s+/g, " ");
        if (type === "dynamic-sql") add(type, f.path, line, "unknown", `${f.path} builds row security or grants for names chosen at run time`, "The table names are not in this statement.", {}, end);
        else add(type, f.path, line, "observed", clean.slice(0, 300), "A statement in a SQL file; later files can change it.",
          type === "grant" ? { objects: (/\bON\s+(?:TABLE\s+|FUNCTION\s+|SEQUENCE\s+)?([\s\S]*)/i.exec(m[2])?.[1] ?? "").match(/\w+/g) ?? [] }
            : { object: type === "policy" ? m[3] : m[1] }, end);
      }
    } else if (f.language === "javascript" && !isTest(f.path)) {
      for (const m of text.matchAll(ROUTE)) {
        const method = m[1].toUpperCase(), route = m[3];
        // The gates written between the path and the handler, never past this registration.
        const head = text.slice(m.index + m[0].length, m.index + m[0].length + 600).split(/=>|\brun\(|\bschool\(|\)\s*;|\b(?:app|router)\s*\./)[0];
        const gates = [...new Set(gatesIn(head, text))];
        const line = lineAt(text, m.index);
        const built = route.includes("${");
        add("route", f.path, line, built ? "unknown" : "observed", `${method} ${route}`, built ? "Part of the path is filled in at run time." : "A literal route registration.", { method, route, gates }, lineAt(text, m.index + m[0].length + head.length));
        if (!gates.includes("requireSession")) add("gate-unknown", f.path, line, "unknown", `${method} ${route}: no requireSession on the registration`,
          "It may be checked by a mount, a wrapper or the handler, or be public. This is not a security verdict.", { route });
        routes.push({ method, route, file: f.path });
      }
    }
  }
  // Who names each route path. A `:param` matches one segment or an interpolation.
  const routeFiles = new Map();
  for (const { route, file } of routes) {
    if (!routeFiles.has(route)) routeFiles.set(route, new Set());
    routeFiles.get(route).add(file);
  }
  for (const [route, registeredFiles] of routeFiles) {
    if (route.length < 5) continue;
    const rx = new RegExp(`["'\`]${route.split(/:\w+/).map(escape).join(`(?:\\$\\{[^}]*\\}|\\$\\w+|[^/"'\`?]+)`)}(?=["'\`?])`);
    for (const s of sources) {
      if (s.language === "sql" || registeredFiles.has(s.path)) continue;
      const m = rx.exec(s.text);
      if (!m) continue;
      const test = isTest(s.path);
      add(test ? "test-reference" : "caller", s.path, lineAt(s.text, m.index), "inferred", `${s.path} names ${route}`,
        test ? "The path text appears in a test file; that does not show which method or behaviour it asserts." : "The path text appears in a source file; that does not show the call is made.", { route });
    }
  }
  return findings;
}
