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
| Independent review | `ENG-06-AGENT-REVIEW-HANDOFF.md`: one agent builds, another reviews | Same idea, with Claude and Codex |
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

## Where the time goes (measured 2026-12-24)

The last 60 merged pull requests took 49 minutes each at the median. The `integration` check alone takes about 40;
the other required checks take 7 or less. CI failed in 5 of 96 runs. Splitting `integration` into parallel parts
is a separate roadmap item, and would save more time than the worker can.

## Design (approach 1)

1. **Pick.** Every few minutes, take the oldest open issue that has the `agent-ready` label and was **written by the
   owner**. The repository is public, so other people's issues and comments are never instructions.
2. **Work.** Fresh branch from `main`; `claude -p` follows `AGENTS.md`, runs the relevant tests and opens one pull
   request.
3. **Repair, asking for help when it's hard.** Each step up gets the failing log and what was already tried:

   | Try | Who | When |
   |---|---|---|
   | 1 | Claude Code on a cheaper model | Every task starts here |
   | 2 | Claude Code on the strongest model | A required check still fails, or try 1 says the task is too big |
   | 3 | Codex (`codex exec`) | Still failing: a different company's view of the same problem |
   | Stop | The owner | Label `agent-stuck`, with one plain question |

   Work on the database, sign-in, permissions or health data starts at try 2.
4. **Review.** Whichever of Claude and Codex did not write the change reviews it.
5. **Merge.** The worker turns on GitHub's auto-merge. GitHub merges once the required checks pass and the owner has
   approved. The worker can't approve, and branch rules stop it from merging early.

**Limits.** One task at a time. systemd caps memory (4 GB), processor share and run time; Claude Code caps spending
per run (`--max-budget-usd`). Android, iOS, Windows and full browser runs stay on GitHub: the Android build alone asks for
4 GB.

**Access.** A separate `edos-agent` user: no sudo, no Docker group, no access to the owner's files. Its own GitHub
identity, limited to this repository's code, issues and pull requests: no settings and no workflow files.
Integration tests use a local PostgreSQL that the server starts for it, holding made-up data only.

**Stop.** `sudo systemctl stop edos-worker.timer edos-worker.service`, or remove the label. **After a power cut** it reads GitHub
and carries on. **History:** GitHub, plus the server's own log.

## Must be true before it runs unattended

- `main` requires one approval; today it requires **none**. The owner is on that rule's bypass list, for pull requests
  only. Without the bypass, the owner's own cloud sessions would be stuck, because nobody can approve their own pull
  request.
- The worker has its own GitHub identity, so the rule applies to it and the owner can approve its work.
- Auto-merge is switched on in the repository settings. Today it is off.
- The owner has chosen how Claude and Codex are paid for and set spending limits.

## Slices (one pull request each)

| Slice | Delivers | Proof |
|---|---|---|
| SRV-02a | Restricted user, limits, stop switch and local test database | The user can't use sudo, Docker or the owner's files; a memory hog is killed; stop works |
| SRV-02b | Pick, work, open a pull request | An outsider's issue and an unlabelled issue are ignored; one labelled test issue becomes one pull request; a restart makes no duplicate |
| SRV-02c | Repair | A failing check is fixed; a harder one moves up to the next helper; a hopeless one stops with a question |
| SRV-02d | Independent review | The other company's agent reviews; an unapproved merge is refused; an approved one merges by itself |

## Out of scope

Choosing its own work from the roadmap, merging without the owner's approval, more than one worker, local AI models, a custom dashboard,
production access. Revisit after 20 worker pull requests, with their pass and repair counts.
