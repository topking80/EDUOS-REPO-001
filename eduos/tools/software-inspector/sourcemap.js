// INF-18B (docs/EDUOS-SOFTWARE-INSPECTOR.md): which file refers to which, with
// the line that says so. It matches patterns line by line and does not parse, so
// a link shows that the text is there, not that the code runs.
import { createHash } from "node:crypto";
import path from "node:path";

export const adder = findings => (type, file, line, status, statement, rationale, extra = {}, end = line) => findings.push({
  id: createHash("sha256").update(`${type}\0${file}\0${line}\0${statement}`).digest("hex").slice(0, 16),
  type, status, statement, rationale, evidence: { path: file, lines: [line, end] }, ...extra,
});

const COMMENT = /^\s*(\/\/|\/\*|\*|#)/;
// Each pattern captures the module named; `js` and `dart` read one line at a time.
const JS = [
  /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/, /^\s*import\s*(['"])([^'"]+)\1/,
  /^\s*\}\s*from\s*(['"])([^'"]+)\1/, /\b(?:import|require)\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
];
const DYNAMIC = /(?<![.\w])(?:import|require)\s*\(\s*(?!['"][^'"]*['"]\s*\))[^)\s]/;
const DART = [/^\s*(?:import|export|part)\s+(['"])([^'"]+)\1/];
const PY = /^\s*(?:from\s+(\.*[\w.]*)\s+import\b|import\s+([\w.]+(?:\s*,\s*[\w.]+)*))/;

const specifiers = {
  javascript: line => JS.flatMap(rx => rx.global ? [...line.matchAll(rx)].map(m => m[2]) : [rx.exec(line)?.[2]]).filter(Boolean),
  dart: line => DART.map(rx => rx.exec(line)?.[2]).filter(Boolean),
  python: line => { const m = PY.exec(line); return !m ? [] : m[1] !== undefined ? [m[1]] : m[2].split(",").map(s => s.trim()); },
};

// What a specifier points to among the inventoried files.
function resolve(language, from, spec, files, pubs) {
  const here = path.posix.dirname(from);
  const first = list => list.find(f => files.has(f));
  if (language === "javascript") {
    if (!/^\.\.?(\/|$)/.test(spec)) return { external: spec.startsWith("node:") ? spec : spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/") };
    const p = path.posix.join(here, spec);
    return { file: first([p, `${p}.js`, `${p}.mjs`, `${p}.json`, `${p}/index.js`]) };
  }
  if (language === "dart") {
    const pkg = /^package:([^/]+)\/(.+)$/.exec(spec);
    if (spec.startsWith("dart:")) return { external: spec };
    if (!pkg) return { file: first([path.posix.join(here, spec)]) };
    return pubs.has(pkg[1]) ? { file: first([path.posix.join(pubs.get(pkg[1]), "lib", pkg[2])]) } : { external: pkg[1] };
  }
  const dots = /^\.*/.exec(spec)[0].length;
  const rest = spec.slice(dots).replaceAll(".", "/");
  const base = dots ? path.posix.join(here, "../".repeat(dots - 1), rest) : path.posix.join(here, rest);
  const file = first([`${base}.py`, `${base}/__init__.py`]);
  return file || dots ? { file } : { external: spec.split(".")[0] };
}

export function sourceMap(files, contents) {
  const known = new Set(files.map(f => f.path));
  const pubs = new Map();
  for (const f of files) if (path.posix.basename(f.path) === "pubspec.yaml") {
    const name = /^name:\s*([\w]+)/m.exec(contents.get(f.path).toString("utf8"))?.[1];
    if (name) pubs.set(name, path.posix.dirname(f.path));
  }
  const findings = [], covered = {}, skipped = {};
  const add = adder(findings);
  for (const f of files) {
    const read = specifiers[f.language];
    if (!read) { skipped[f.language] = (skipped[f.language] ?? 0) + 1; continue; }
    covered[f.language] = (covered[f.language] ?? 0) + 1;
    contents.get(f.path).toString("utf8").split("\n").forEach((line, i) => {
      if (COMMENT.test(line)) return;
      for (const spec of new Set(read(line))) {
        const to = resolve(f.language, f.path, spec, known, pubs);
        if (to.file) add("import", f.path, i + 1, "observed", `${f.path} imports ${to.file}`, "A literal reference that matches an inventoried file.", { target: to.file });
        else if (to.external) add("external", f.path, i + 1, "observed", `${f.path} uses ${to.external}`, "A literal reference to a module outside this tree.", { target: to.external });
        else add("unresolved", f.path, i + 1, "unknown", `${f.path} names ${spec}`, "No inventoried file matches; it may be excluded, generated or missing.", { target: spec });
      }
      if (f.language === "javascript" && DYNAMIC.test(line)) add("dynamic", f.path, i + 1, "unknown", `${f.path} loads a module named at run time`, "The name is not a literal.");
    });
  }
  return { findings, coverage: { covered, notCovered: skipped, method: "line patterns; multi-line forms other than a closing `} from` and references built at run time are not resolved" } };
}
