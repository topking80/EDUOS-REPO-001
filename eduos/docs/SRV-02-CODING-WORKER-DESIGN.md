# SRV-02 — EdOS coding worker (design)

**Status:** Proposed, 2026-12-24. Nothing is built until the product owner approves this design.
Runs on the coding server from [SRV-01](SRV-01-CODING-SERVER-DESIGN.md). It is not **Master Control** (FED-03).

## Problem and outcome

Someone has to start each coding session today. Outcome: the owner labels a GitHub issue; the server turns it into
a pull request, fixes its own failed checks, gets an independent review, and stops for the owner's approval.

## What exists already (audited 2026-12-24)

| Need | Already here | Decision |
|---|---|---|
| Coding agent | Claude Code sessions; they opened most of the 26 pull requests merged in the nine hours before this audit | Reuse it, started by the server |
| Rules, skills | `AGENTS.md`, `skills/`, `.agent/skills/` | Reuse unchanged |
| Failed-check repair | `skills/eduos-ci-repair` | Reuse as the repair instructions |
| Independent review | `.coderabbit.yaml` is written; the app isn't installed | Install the app |
| Review evidence | `scripts/check-agent-handoff.js` | Leave as is |
| Test machines | GitHub Actions, ten required checks | Reuse; no runner on the server |
| Work list | `MASTER-ROADMAP-PR-BACKLOG.md` | The owner opens an issue naming a row |
| Task queue, dashboard, history | GitHub issues, pull requests and labels | Use GitHub; no new database |

`src/agent-*.js` and `eduos/docs/ENG-06-AGENT-*` are for agents that serve school staff. They are not used here.

## Approaches

| Approach | Trade-off |
|---|---|
| 1. One worker script on a timer (**recommended**) | Small; survives restarts because GitHub holds the state; one task at a time |
| 2. Cloud sessions only | Nothing to build; someone starts each task |
| 3. Orchestrator, task database, several agent types and a dashboard | Most to build and secure; 6 GB of memory allows one worker anyway |

## Design (approach 1)

1. **Pick.** Every few minutes, take the oldest open issue that has the `agent-ready` label and was **written by the
   owner**. The repository is public, so other people's issues and comments are never instructions.
2. **Work.** Fresh branch from `main`; `claude -p` follows `AGENTS.md`, runs the relevant tests and opens one pull
   request.
3. **Repair.** When a required check fails, run again with that log. After three tries, label the pull request
   `agent-stuck` and stop.
4. **Review.** A different company's reviewer comments. The worker answers with fixes, within the same three tries.
5. **Approve.** The owner approves and merges. The worker can't do either.

**Limits.** One task at a time. systemd caps memory (4 GB), processor share and run time; Claude Code caps spending
per run (`--max-budget-usd`). Android, iOS, Windows and full browser runs stay on GitHub: the Android build alone asks for
4 GB.

**Access.** A separate `edos-agent` user: no sudo, no Docker group, no access to the owner's files. Its own GitHub
identity, limited to this repository's code, issues and pull requests: no settings, no workflow files, no merge.
Integration tests use a local PostgreSQL that the server starts for it, holding made-up data only.

**Stop.** `sudo systemctl stop edos-worker.timer edos-worker.service`, or remove the label. **After a power cut** it reads GitHub
and carries on. **History:** GitHub, plus the server's own log.

## Must be true before it runs unattended

- `main` requires one approval. Today it requires **none**.
- The worker has its own GitHub identity. The owner can't approve a pull request opened as themselves.
- The owner has chosen how Claude is paid for and set a spending limit.

## Slices (one pull request each)

| Slice | Delivers | Proof |
|---|---|---|
| SRV-02a | Restricted user, limits, stop switch and local test database | The user can't use sudo, Docker or the owner's files; a memory hog is killed; stop works |
| SRV-02b | Pick, work, open a pull request | An outsider's issue and an unlabelled issue are ignored; one labelled test issue becomes one pull request; a restart makes no duplicate |
| SRV-02c | Repair | A deliberately failing check is fixed; a hopeless one stops after three tries |
| SRV-02d | Independent review | The reviewer's finding is answered; the worker's merge attempt is refused |

## Out of scope

Choosing its own work from the roadmap, automatic merging, more than one worker, local AI models, a custom dashboard,
production access. Revisit after 20 worker pull requests, with their pass and repair counts.
