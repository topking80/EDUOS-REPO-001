# Agent hooks and tools (ENG-04)

Coding agents (Claude Code, Codex, Copilot, Cursor, Gemini and others) can run *hooks*: scripts the agent starts on its own events, such as a session starting, a prompt being sent or a file being written. A hook runs with the developer's permissions, sees what the agent sees, and can read files, start processes and reach the network. This document says which hooks EduOS allows, and reviews Ponytail's hooks before any is enabled (roadmap ENG-04).

## Policy

- **Nothing is enabled by the repository.** No hook, plugin or agent extension is configured in this repo (`.claude/`, `.cursor/`, `.codex/`, `.gemini/`, `.qoder/`, `.opencode/`), and `test/agent-hooks.test.js` keeps it that way until a hook is approved here.
- **Banned on EduOS infrastructure.** No agent hook or agent CLI runs in production containers, on school EDEN nodes, or on CI runners. Those machines hold, or can reach, learner data and deployment secrets. The same test checks the Dockerfile, compose files, edge platform and CI workflows.
- **Developer workstations: opt-in, per person, approved hooks only.** A developer may enable a hook on their own machine only if it's on the approved list below, at the pinned version.
- **What a hook needs to be approved.** It is reviewed from source at a pinned version or commit. Every file it reads or writes, process it starts and network request it can make is written down. It sends nothing off the machine unless an approved destination is listed. It never reads learner data or database dumps, and never modifies the agent's settings or other projects.

## Approved hooks

None yet.

## Ponytail 5.3.3 review

[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), MIT, version 5.3.3, commit `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` (2026-11-22). Reviewed from source on 2026-11-29. Its code was read, not run, and its own tests weren't run. This is a review of what each hook does, not a full security audit.

Ponytail's practices (smallest change, reuse, review against the code around it, ranked audits) are already adopted in EduOS's own guidance: [`AGENTS.md`](../../AGENTS.md) and [`AUDIT-STANDARD.md`](AUDIT-STANDARD.md) (ENG-01 to ENG-03). Installing the plugin adds no rule EduOS lacks.

### What each hook does

On Claude Code, `hooks/claude-codex-hooks.json` runs three scripts: activate, subagent and the mode tracker. The other hosts run some of them: Copilot and Cursor run activate and the mode tracker, and Qoder runs the mode tracker and subagent. The OpenCode, Pi and Hermes plugins inject the same instructions and read Ponytail's config; OpenCode also writes a mode file. No process or network calls were found in those three.

| Hook | When it runs | Reads | Writes | Starts | Network | Verdict |
|---|---|---|---|---|---|---|
| `ponytail-activate.js` | Every session start (startup, resume, clear, compact) | `~/.claude/settings.json` (status line), the skill text | `~/.claude/.ponytail-active`; **copies a status-line script into `~/.claude` every session**; `.ponytail-statusline-nudged` | `node ponytail-map.js` | None | **Not approved.** When no status line is set, it injects text telling the agent to edit the user's `settings.json`. A hook mustn't steer the agent into changing its own settings. |
| `ponytail-map.js` | Inside activate (off with `PONYTAIL_MAP=0`) | `git ls-files`, then the repo's source files, for symbol names | Nothing; up to 2,000 characters of names into the agent's context | `git ls-files` | None | Acceptable on its own. EduOS's tracked files hold no learner data, only generated test fixtures. |
| `ponytail-subagent.js` | Every subagent start | The skill text; `PONYTAIL_SUBAGENT_MATCHER` (a regular expression from the environment) | Hook output only | None | None | Acceptable. |
| `ponytail-mode-tracker.js` | Every prompt sent | The prompt, for `/ponytail` commands | Mode and band flags under `~/.claude`, `~/.config/ponytail` | **`/ponytail band import` starts `ponytail-band-import.js` detached, in the background** | None | Not approved while it can start the band import (below). |
| `ponytail-band-import.js` | On `/ponytail band import` | **Every Claude Code transcript under `~/.claude/projects`, for every project on the machine** | Per-project CSVs of cost, tokens and agent time under `~/.config/ponytail/band` | `git rev-parse` | None found | **Not approved.** Reading every project's transcripts is ENG-05's decision (local-only metrics), not ENG-04's. |
| Band module `hooks/band/register.tsx` (`claude-band.json`) | Inside Claude Code, on session start and end, prompt, every tool call, turn end, and render | Transcripts (with `grep`); **the old contents of every file the agent edits or writes**; the band files | CSVs and `board.html` under `~/.config/ponytail/band` | `grep`, `git grep`, `uname`, and `open` or `xdg-open` for the board | **Optional webhook**: when `webhookUrl` is set, each session row is POSTed there (HTTPS, or HTTP to localhost), with a bearer token if given | **Not approved.** The row includes the session's name, which is **the first line of its first prompt (up to 60 characters)**, and names are sent unless `sendNames` is `false`. A prompt can name a learner, so the webhook would send learner details off the machine. |
| `ponytail-statusline.sh` / `.ps1` | When Claude Code draws its status line | The mode flag | Nothing | None | None | Acceptable. |
| `ponytail-config.js`, `ponytail-runtime.js`, `ponytail-instructions.js` | Libraries for the hooks above | Config and mode files; environment variables naming the host | Config and mode files under the host's config directory | None | None | Acceptable as libraries. |
| `scripts/cursor-hooks.js`, `scripts/uninstall.js` | Run by hand to install or remove | Host config files | **`~/.cursor/hooks.json`**; the uninstaller edits `~/.claude/settings.json` and deletes Ponytail's flag files | None | None | Install-time only; out of scope while nothing is installed. |

Not in the published package, so not reviewed: `benchmarks/` and `tests/`.

### Correction to the roadmap

The 2026-11-28 check said no network calls were found. That holds for `ponytail-band-import.js`, but the band module can send each session's row, including the first line of its first prompt, to a webhook. It's off unless a webhook URL is configured, and that is now recorded above.

### Decision

**Ponytail stays uninstalled. No hook is approved.** The guidance it would add is already in `AGENTS.md`. A developer who wants it on their own workstation should wait for ENG-05 to decide on the band. If any part is approved later, it is at commit `ebd8654`, with:

- `PONYTAIL_MAP` left as is (the map is acceptable);
- the status-line nudge removed, or the status line configured by hand first so the nudge never fires;
- no band webhook configured, ever, and `sendNames: false` if the band is adopted under ENG-05;
- never on production containers, school nodes or CI runners.
