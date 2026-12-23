// INF-18A (docs/EDUOS-SOFTWARE-INSPECTOR.md): a bounded, read-only inventory of
// a source tree. It reads files only: nothing from the target is executed or
// imported, and nothing is sent anywhere.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const TOOL_VERSION = "0.1.0";
export const LIMITS = { maxFiles: 20_000, maxFileBytes: 1_048_576, maxTotalBytes: 268_435_456, maxDepth: 32 };

const VENDORED = new Set([".git", "node_modules", "vendor", "Pods", ".venv", "venv", "__pycache__", ".cache", ".gradle", ".dart_tool"]);
// shortcut: a source folder with one of these names is skipped too (and counted); add an override when a real target needs it.
const GENERATED = new Set(["build", "dist", "coverage", "target", ".next", "artifacts"]);
const SECRET_DIRS = new Set(["secrets", ".ssh", ".aws", ".gnupg"]);
const SECRET_FILE = /^(\.env(\..*)?|.*\.env|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p8|p12|pfx|jks|keystore|mobileprovision)|.*(credential|secret|service[-_]?account).*\.(json|ya?ml|txt|properties)|google-services\.json|GoogleService-Info\.plist|key\.properties)$/i;

const LANGUAGES = { ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".sql": "sql", ".py": "python",
  ".dart": "dart", ".json": "json", ".yml": "yaml", ".yaml": "yaml", ".md": "markdown" };
const MANIFESTS = new Set(["package.json", "pubspec.yaml", "requirements.txt", "pyproject.toml", "Dockerfile", "docker-compose.yml"]);

const sha256 = data => createHash("sha256").update(data).digest("hex");
const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

// Read without following a link that replaced the file after it was listed.
function readRegular(file, max) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    if (st.size > max) return { tooLarge: true };
    return { data: fs.readFileSync(fd) };
  } finally { fs.closeSync(fd); }
}

// The checked-out commit, only from a .git folder inside the root and without running git.
function commitOf(root) {
  const read = rel => {
    try {
      const file = path.join(root, ".git", rel);
      if (fs.realpathSync(file) !== file) return null;
      return readRegular(file, LIMITS.maxFileBytes)?.data?.toString("utf8") ?? null;
    } catch { return null; }
  };
  const head = read("HEAD")?.trim();
  const ref = /^ref: (refs\/heads\/[\w./-]+)$/.exec(head ?? "")?.[1];
  const value = !ref ? head : ref.includes("..") ? null
    : read(ref)?.trim() ?? read("packed-refs")?.split("\n").find(l => l.endsWith(` ${ref}`))?.split(" ")[0];
  return /^[0-9a-f]{40,64}$/.test(value ?? "") ? value : null;
}

// `contents`, when given, is filled with path → bytes for the analyzers; it never enters the report.
export function inventory(target, limits = {}, contents = null) {
  const max = { ...LIMITS, ...limits };
  const root = fs.realpathSync(target);
  if (!fs.statSync(root).isDirectory()) throw new Error("target is not a directory");
  const files = [], reached = new Set();
  const excluded = { vendored: 0, generated: 0, secret: 0, symlink: 0, special: 0, too_large: 0, unreadable: 0, too_deep: 0 };
  let bytes = 0, full = false;

  const walk = (dir, depth) => {
    let entries;
    try {
      // shortcut: a folder swapped for a link between this check and the reads would be followed;
      // inspect a still copy of a tree that someone else can change while you read it.
      const here = path.join(root, dir);
      if (fs.realpathSync(here) !== here) throw new Error("moved");
      entries = fs.readdirSync(here, { withFileTypes: true }).sort(byName);
    } catch { excluded.unreadable++; return; }
    for (const e of entries) {
      if (full) return;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isSymbolicLink()) excluded.symlink++;
      else if (e.isDirectory()) {
        if (VENDORED.has(e.name)) excluded.vendored++;
        else if (GENERATED.has(e.name)) excluded.generated++;
        else if (SECRET_DIRS.has(e.name)) excluded.secret++;
        else if (depth >= max.maxDepth) { excluded.too_deep++; reached.add("maxDepth"); }
        else walk(rel, depth + 1);
      } else if (!e.isFile()) excluded.special++;
      else if (SECRET_FILE.test(e.name)) excluded.secret++;
      else if (files.length >= max.maxFiles) { full = true; reached.add("maxFiles"); }
      else {
        let read;
        try { read = readRegular(path.join(root, rel), max.maxFileBytes); }
        catch { excluded.unreadable++; continue; }
        if (!read) excluded.special++;
        else if (read.tooLarge) { excluded.too_large++; reached.add("maxFileBytes"); }
        else if (bytes + read.data.length > max.maxTotalBytes) { full = true; reached.add("maxTotalBytes"); }
        else {
          bytes += read.data.length;
          contents?.set(rel, read.data);
          files.push({ path: rel, bytes: read.data.length, language: LANGUAGES[path.extname(e.name).toLowerCase()] ?? "other", sha256: sha256(read.data) });
        }
      }
    }
  };
  walk("", 0);

  const languages = {};
  for (const f of files) languages[f.language] = (languages[f.language] ?? 0) + 1;
  const warnings = [...reached].sort().map(l => `limit reached: ${l}=${max[l]}; anything past it is missing from this report`);
  if (excluded.unreadable) warnings.push("some paths could not be read");
  return {
    tool: { name: "eduos-software-inspector", version: TOOL_VERSION },
    target: { root, commit: commitOf(root) },
    coverage: { status: warnings.length ? "partial" : "complete", analyzers: ["inventory"],
      notAnalyzed: "File contents are hashed, not parsed. Nothing here is evidence of runtime behaviour or of security." },
    limits: max,
    totals: { files: files.length, bytes, languages: Object.fromEntries(Object.entries(languages).sort()) },
    excluded,
    warnings,
    manifests: files.filter(f => MANIFESTS.has(path.posix.basename(f.path))).map(f => f.path),
    snapshot: sha256(files.map(f => `${f.path}\0${f.sha256}\n`).join("")),
    files,
  };
}

// A file name from the target must not be able to add lines or markup to the report.
export const code = s => `\`${String(s).replace(/[\x00-\x1f\x7f`]/g, "?")}\``;
const table = (title, rows) => [`## ${title}`, "", "| Item | Count |", "|---|---|", ...Object.entries(rows).map(([k, v]) => `| ${k} | ${v} |`), ""];
const list = (title, items) => [`## ${title}`, "", ...(items.length ? items.map(i => `- ${i}`) : ["None."]), ""];

export function toMarkdown(r) {
  return ["# Software inspector report", "",
    `- Target: ${code(r.target.root)}`, `- Commit: ${r.target.commit ?? "unknown"}`, `- Tool version: ${r.tool.version}`,
    `- Snapshot: ${r.snapshot}`, `- Coverage: ${r.coverage.status}. ${r.coverage.notAnalyzed}`, "",
    ...table("Files by language", r.totals.languages),
    ...table("Excluded paths", r.excluded),
    ...list("Manifests", r.manifests.map(code)),
    ...(r.sourceMap ? [
      ...table("Source map findings", r.sourceMap.findings.reduce((n, f) => ({ ...n, [f.type]: (n[f.type] ?? 0) + 1 }), {})),
      ...list("Unresolved (first 100)", r.sourceMap.findings.filter(f => f.status === "unknown").slice(0, 100).map(f => `${code(`${f.evidence.path}:${f.evidence.lines[0]}`)} ${code(f.statement)}`)),
    ] : []),
    ...list("Warnings", r.warnings)].join("\n");
}

// Reports go outside the target, so inspecting never changes it.
export function writeReports(report, out, extra = []) {
  const wanted = path.resolve(out);
  let existing = wanted;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  const real = path.join(fs.realpathSync(existing), path.relative(existing, wanted));
  const inside = path.relative(report.target.root, real);
  if (inside !== ".." && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside)) throw new Error("the report directory must be outside the target");
  fs.mkdirSync(real, { recursive: true });
  return [["report.json", `${JSON.stringify(report, null, 2)}\n`], ["report.md", toMarkdown(report)], ...extra].map(([name, text]) => {
    const file = path.join(real, name);
    fs.rmSync(file, { force: true });      // removes a link itself, never what it points to
    fs.writeFileSync(file, text, { flag: "wx" });
    return file;
  });
}
