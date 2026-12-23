// INF-18D (docs/EDUOS-SOFTWARE-INSPECTOR.md): gather what the other analyzers
// found about one feature, chosen by name. Every line cites a file, what was not
// found is listed as a question, and nothing is filled in.
import { code } from "./inventory.js";

export function trace(report, feature) {
  const all = report.sourceMap.findings, want = feature.toLowerCase();
  const has = s => typeof s === "string" && s.toLowerCase().includes(want);
  const ofType = (...types) => all.filter(f => types.includes(f.type));

  // Tables by their own name: a migration named for a feature often creates others too.
  const tables = [...new Set(ofType("table").filter(f => has(f.object)).map(f => f.object))].sort();
  const data = all.filter(f => (["table", "rls", "policy"].includes(f.type) && tables.includes(f.object))
    || (f.type === "grant" && f.objects.some(o => tables.includes(o) || has(o))));
  const routes = ofType("route").filter(f => has(f.route) || has(f.evidence.path));
  const paths = new Set(routes.map(f => f.route));
  const refs = ofType("caller", "test-reference").filter(f => paths.has(f.route));
  const files = [...new Set([...data, ...routes].map(f => f.evidence.path).concat(report.files.map(f => f.path).filter(has)))].sort();
  const imports = ofType("import").filter(f => files.includes(f.evidence.path) || files.includes(f.target));
  const unknowns = all.filter(f => f.status === "unknown" && files.includes(f.evidence.path));

  const questions = [];
  if (!routes.length) questions.push("No route registration matched this name.");
  if (!tables.length) questions.push("No table matched this name.");
  for (const t of tables) for (const need of ["ENABLE", "FORCE"])
    if (!data.some(f => f.type === "rls" && f.object === t && new RegExp(`\\s${need} ROW`, "i").test(f.statement)))
      questions.push(`${t}: no literal statement to ${need} row-level security was found; it may be applied by name at run time.`);
  for (const route of [...paths].sort()) if (!refs.some(f => f.type === "test-reference" && f.route === route))
    questions.push(`${route}: no test file names this path.`);

  return {
    feature, snapshot: report.snapshot, commit: report.target.commit, coverage: report.coverage,
    matching: "Names containing the text, plus one step of imports and path references. A related part under another name is not included.",
    data, routes, callers: refs.filter(f => f.type === "caller"), tests: refs.filter(f => f.type === "test-reference"), imports, unknowns, files, questions,
  };
}

const cite = f => `- ${code(f.statement)} (${code(`${f.evidence.path}:${f.evidence.lines[0]}${f.evidence.lines[1] > f.evidence.lines[0] ? `-${f.evidence.lines[1]}` : ""}`)}, ${f.status}${f.gates ? `; gates written: ${f.gates.join(", ") || "none"}` : ""})`;
const section = (title, lines) => [`## ${title}`, "", ...(lines.length ? lines : ["Nothing found."]), ""];

export function traceMarkdown(t) {
  return [`# Feature report: ${code(t.feature)}`, "",
    `- Commit: ${t.commit ?? "unknown"}`, `- Snapshot: ${t.snapshot}`, `- Coverage: ${t.coverage.status}. ${t.coverage.notAnalyzed}`, `- Matching: ${t.matching}`, "",
    "This is a reconstruction brief from source text. Review it and the cited lines before building from it; it shows no runtime behaviour.", "",
    ...section("1. Data: tables, row security, policies and grants", t.data.map(cite)),
    ...section("2. API: routes and the gates written on them", t.routes.map(cite)),
    ...section("3. Callers", t.callers.map(cite)),
    ...section("4. Tests that name these routes", t.tests.map(cite)),
    ...section("5. Imports one step away", t.imports.map(cite)),
    ...section("6. Unresolved in these files", t.unknowns.map(cite)),
    ...section("7. Open questions", t.questions.map(q => `- ${code(q)}`))].join("\n");
}
