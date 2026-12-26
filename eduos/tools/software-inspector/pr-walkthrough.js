#!/usr/bin/env node
// Local, commit-pinned review aid. No source text is placed in the report.
import { execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sourceMap } from "./sourcemap.js";

const MAX_FILES = 200, MAX_BLOB = 256 * 1024, MAX_OUTPUT = 4 * 1024 * 1024, MAX_ANALYSIS_BYTES = 8 * 1024 * 1024;
const SHA = /^[0-9a-f]{40}$/;
const ENV = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_ALLOW_PROTOCOL: "",
  GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1", GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" };
function git(repo, ...args) {
  return execFileSync("git", ["-C", repo, "-c", "protocol.allow=never", ...args], {
    env: ENV, maxBuffer: MAX_OUTPUT, timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
  });
}
const str = b => new TextDecoder("utf-8", {fatal: true}).decode(b);
const nul = b => str(b).split("\0").slice(0, -1);
// Mirror the inventory's exclusions; the additional character allowlist withholds
// paths that cannot be safely represented as ready-to-use source evidence URLs.
const EXCLUDED_DIRS = new Set([".git", "node_modules", "vendor", "Pods", ".venv", "venv", "__pycache__", ".cache", ".gradle", ".dart_tool", "build", "dist", "coverage", "target", ".next", "artifacts", "secrets", ".ssh", ".aws", ".gnupg"]);
const SECRET_FILE = /^(\.env(\..*)?|.*\.env|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p8|p12|pfx|jks|keystore|mobileprovision)|.*(credential|secret|service[-_]?account).*\.(json|ya?ml|txt|properties)|google-services\.json|GoogleService-Info\.plist|key\.properties)$/i;
const safe = s => {
  const parts = s.split("/");
  return parts.length <= 33 && /^(?:[\w.@()+\-, ]+\/)*[\w.@()+\-, ]+$/.test(s) &&
    !parts.some(part => part === "." || part === ".." || EXCLUDED_DIRS.has(part) || SECRET_FILE.test(part));
};
const html = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const testPath = p => /(^|\/)(test|tests|__tests__)(\/|$)|\.(test|spec)\.[cm]?js$|_test\.dart$|(^|\/)test_[^/]+\.py$/.test(p);
function group(p) {
  if (testPath(p)) return "Changed tests (not coverage)";
  if (p.startsWith("eduos/public/")) return "Web";
  if (p.startsWith("eduos/mobile/")) return "Mobile";
  if (p.startsWith("eduos/src/")) return "API";
  if (p.startsWith("eduos/db/")) return "Database";
  if (p.startsWith("eduos/docs/") || p.startsWith("docs/") || p.endsWith(".md")) return "Documentation";
  if (p.startsWith("eduos/tools/") || p.startsWith("eduos/scripts/") || p.startsWith("skills/")) return "Developer tools";
  return "Other / unknown";
}
function evidence(linked, commit, filename, line) {
  if (!filename) return "—";
  if (!safe(filename)) return "[withheld path]";
  if (!linked) return "<code>" + html(commit + ":" + filename + (line ? ":" + line : "")) + "</code>";
  const href = "https://github.com/topking80/EDUOS-REPO-001/blob/" + commit + "/" +
    filename.split("/").map(encodeURIComponent).join("/") + (line ? "#L" + line : "");
  return '<a rel="noreferrer noopener" href="' + html(href) + '">' + html(filename) + (line ? ":" + line : "") + "</a>";
}
function changes(repo, base, head) {
  const tokens = nul(git(repo, "diff", "--name-status", "-z", "--no-ext-diff", "--no-textconv", "--find-renames=100%", "-l200", base, head, "--"));
  const items = [];
  for (let i = 0; i < tokens.length;) {
    const status = tokens[i++], first = tokens[i++], rename = status === "R100";
    if (!first || (rename && !tokens[i])) throw Error("Malformed changes");
    items.push({status, old: status === "A" ? null : first, next: status === "D" ? null : rename ? tokens[i++] : first});
    if (items.length > MAX_FILES) throw Error("More than 200 changed files; choose a smaller commit pair");
  }
  return items;
}
const language = p => /\.[cm]?js$/.test(p) ? "javascript" : p.endsWith(".dart") ? "dart" : p.endsWith(".py") ? "python" : null;
function relationships(repo, commit, paths) {
  const files = [], contents = new Map();
  let unknown = 0, bytes = 0;
  for (const filename of [...new Set(paths)].sort()) {
    if (!safe(filename) || !language(filename)) { unknown++; continue; }
    const tree = str(git(repo, "ls-tree", "-z", commit, "--", filename));
    // Read regular blobs only, never dereference links or checkouts.
    const match = /^(100644|100755) blob ([0-9a-f]{40})\t([^\0]+)\0$/.exec(tree);
    if (!match || match[3] !== filename) { unknown++; continue; }
    const size = Number(str(git(repo, "cat-file", "-s", match[2])));
    if (!Number.isSafeInteger(size) || size > MAX_BLOB || bytes + size > MAX_ANALYSIS_BYTES) { unknown++; continue; }
    const content = git(repo, "cat-file", "blob", match[2]);
    try { str(content); } catch { unknown++; continue; }
    if (content.includes(0)) { unknown++; continue; }
    bytes += size;
    files.push({path: filename, language: language(filename)});
    contents.set(filename, content);
  }
  const {findings} = sourceMap(files, contents);
  const edges = findings.filter(f => f.type === "import" && f.status === "observed" && contents.has(f.target));
  const unresolved = findings.filter(f => f.status === "unknown").length;
  return {edges, unknown, unresolved};
}
function render(linked, base, head, items, before, after) {
  const groups = new Map();
  for (const item of items) {
    const label = item.withheld ? "Withheld paths" : group(item.next || item.old);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(item);
  }
  const sections = [...groups].sort(([a],[b]) => a.localeCompare(b)).map(([name, entries]) =>
    "<section><details open><summary><strong>" + html(name) + " (" + entries.length + ")</strong></summary><table><thead><tr><th scope='col'>Change</th><th scope='col'>Base evidence</th><th scope='col'>Head evidence</th></tr></thead><tbody>" +
    entries.map(i => "<tr><td>" + html(i.status) + "</td><td>" + (i.withheld ? "[withheld path]" : evidence(linked,base,i.old)) + "</td><td>" + (i.withheld ? "[withheld path]" : evidence(linked,head,i.next)) + "</td></tr>").join("") +
    "</tbody></table></details></section>").join("");
  const relationshipsFor = (label, commit, side) => "<section><h2>" + label + " literal changed-file import references</h2><p>" +
    side.unknown + " files not inspected (unsupported, withheld, oversized, aggregate limit or non-regular); " + side.unresolved + " unresolved/dynamic patterns among inspected files. Neither is proof of a missing dependency.</p>" +
    (side.edges.length ? "<ul>" + side.edges.map(f => "<li>" + evidence(linked,commit,f.evidence.path,f.evidence.lines[0]) + " → " + evidence(linked,commit,f.target) + "</li>").join("") + "</ul>" : "<p>No matching references observed.</p>") + "</section>";
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>PR change walkthrough</title><style>body{font:16px/1.5 system-ui,sans-serif;color:#172333;background:#f7f9fc;max-width:1200px;margin:2rem auto;padding:0 1rem}code,td{overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;table-layout:fixed;background:white}th,td{text-align:left;padding:.6rem;border:1px solid #bdc8d6;vertical-align:top}th:first-child{width:4rem}a{color:#174d91}a:focus-visible{outline:3px solid #174d91}section{margin:2rem 0}</style><main><h1>PR change walkthrough</h1><p>Base <code>' +
    base + '</code><br>Head <code>' + head + '</code></p><p>' + items.length +
    ' changed paths; exact-content renames only (edited renames may appear as add/delete). This is a source-level review aid, not runtime call tracing, test coverage or approval. No tests executed. Only changed files are considered; each side has a 256 KiB per-file and 8 MiB aggregate import-analysis budget. The import map uses line patterns, not a parser. Unchanged callers, aliases, multiline patterns and runtime behavior remain unverified. Keep this report local. ' + (linked ? "Evidence links open GitHub only when selected; unpublished SHAs may not resolve there." : "Unrecognized local origin: evidence is an inert commit:path reference.") + "</p>" +
    sections + relationshipsFor("Base",base,before) + relationshipsFor("Head",head,after) + "</main></html>\n";
}
function main() {
  const [repository, base, head, output, ...extra] = process.argv.slice(2);
  if (!repository || !SHA.test(base ?? "") || !SHA.test(head ?? "") || !output || extra.length) {
    throw Error("Usage: node pr-walkthrough.js REPO BASE_SHA HEAD_SHA /outside/report.html (full commit SHAs)");
  }
  const repo = realpathSync(repository);
  if (realpathSync(str(git(repo,"rev-parse","--show-toplevel")).trim()) !== repo) throw Error("Use the repository root");
  for (const sha of [base,head]) if (str(git(repo,"cat-file","-t",sha)).trim() !== "commit") throw Error("Both IDs must be local commit objects");
  const out = path.join(realpathSync(path.dirname(path.resolve(output))), path.basename(output));
  if (out === repo || out.startsWith(repo + path.sep) || !out.endsWith(".html")) throw Error("Use a new .html file outside the checkout");
  const items = changes(repo,base,head);
  for (const item of items) item.withheld = [item.old,item.next].filter(Boolean).some(p => !safe(p));
  const side = key => items.filter(i => !i.withheld).map(i => i[key]).filter(Boolean);
  // Only a matching local origin config permits links. Never contact the origin.
  let origin = "";
  try { origin = str(git(repo,"config","--local","--get","remote.origin.url")).trim(); } catch {}
  const linked = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)topking80\/EDUOS-REPO-001(?:\.git)?$/i.test(origin);
  const before = relationships(repo,base,side("old")), after = relationships(repo,head,side("next"));
  const report = render(linked,base,head,items,before,after);
  if (Buffer.byteLength(report) > MAX_OUTPUT) throw Error("Report exceeds 4 MiB; choose a smaller commit pair");
  writeFileSync(out,report,{flag:"wx",mode:0o600});
  console.log("Wrote local PR walkthrough.");
}
try { main(); } catch (error) {
  // Do not print untrusted Git stderr or source paths.
  console.error(error.code ? "Unable to read local Git objects or write new report; no remote fetch is permitted." : error.message);
  process.exitCode = 2;
}
