// ENG-04 (docs/AGENT-HOOKS.md): no coding-agent hook, plugin or extension is
// enabled by the repository, and none is installed on EduOS infrastructure
// (production containers, school EDEN nodes, CI runners). Approving a hook
// means listing it in docs/AGENT-HOOKS.md and changing this test with it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const eduos = new URL("../", import.meta.url).pathname;

test("the repository enables no agent hook, plugin or extension", () => {
  for (const p of [".claude/settings.json", ".claude/hooks", ".claude/plugins", ".cursor/hooks.json", ".codex/hooks.json", ".gemini/extensions",
    ".qoder", ".opencode", ".github/hooks", "gemini-extension.json", ".claude-plugin"])
    for (const base of [root, eduos]) assert.ok(!existsSync(join(base, p)), `${join(base, p)} would enable agent tooling; see docs/AGENT-HOOKS.md`);
});

test("no agent CLI or hook is installed in containers, school nodes or CI", () => {
  const files = [];
  const walk = dir => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (f === "node_modules" || f.startsWith(".git") && f !== ".github") continue;
    if (statSync(p).isDirectory()) walk(p); else if (/(Dockerfile|docker-compose[^/]*\.ya?ml|\.service|\.sh|\.ya?ml)$/.test(f)) files.push(p); } };
  for (const d of [join(root, ".github"), join(eduos, "edge-platform"), join(eduos, "deploy")]) if (existsSync(d)) walk(d);
  for (const f of readdirSync(eduos)) if (/^(Dockerfile|docker-compose.*\.ya?ml)$/.test(f)) files.push(join(eduos, f));
  assert.ok(files.length > 3, "found the container, node and CI definitions");
  const banned = /ponytail|@anthropic-ai\/claude-code|claude-code\b|@openai\/codex|copilot-cli|cursor-agent|gemini-cli/i;
  const hits = files.filter(f => banned.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits, []);
});

test("the hook review lists Ponytail's hooks and approves none", () => {
  const doc = readFileSync(join(eduos, "docs/AGENT-HOOKS.md"), "utf8");
  for (const hook of ["ponytail-activate.js", "ponytail-map.js", "ponytail-subagent.js", "ponytail-mode-tracker.js", "ponytail-band-import.js", "register.tsx", "ponytail-statusline.sh"])
    assert.ok(doc.includes(hook), hook);
  assert.match(doc, /## Approved hooks\s+None yet\./);
});

test("ENG-05: developer metrics are not adopted, and a reconsidered proposal keeps counts only and stays local", () => {
  const doc = readFileSync(join(eduos, "docs/DEVELOPER-METRICS.md"), "utf8");
  assert.match(doc, /## Decision\s+\*\*Not adopted\.\*\*/);
  for (const rule of ["Opt-in, per developer", "Keeps counts only", "No network."]) assert.ok(doc.includes(rule), rule);
});
