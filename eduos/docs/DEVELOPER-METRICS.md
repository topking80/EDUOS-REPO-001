# Developer metrics (ENG-05)

Roadmap ENG-05 asked whether EduOS should use local-only reporting of coding-agent usage (tokens, time, cost), such as Ponytail's band, as long as it never collects source code, student information or prompts and never sends transcripts to a shared EduOS service. Decided 2026-11-29.

## Decision

**Not adopted.** EduOS collects no developer or agent usage metrics, and the project doesn't recommend or configure a tool that does. Ponytail's band and band import stay unapproved ([`AGENT-HOOKS.md`](AGENT-HOOKS.md)).

A developer can still see their own usage in their agent's built-in display (in Claude Code, `/cost` and `/usage`). That reads nothing beyond what the agent already holds and writes nothing new, so it needs no approval.

## Why

- **It reads more than it reports.** To produce cost and time per session, the band import reads every Claude Code transcript on the machine, for every project, not just EduOS. A transcript holds every prompt, every file the agent read and every command's output. A developer who looked into a support issue may have real learner details in one.
- **What it keeps isn't only numbers.** Each row is named after the first line of the session's first prompt, kept in plain-text CSV and an HTML board under `~/.config/ponytail/band`. That's prompt text, outside EduOS's retention and deletion (db/205).
- **One setting away from leaving the machine.** The band can POST each row to a webhook, with names on by default. Local-only would depend on nobody ever setting it.
- **What it would tell us, we can get without it.** The things worth tracking are already in the repository: change size and churn in git, test results in CI, the time from audit finding to fix in the PR history. Agent cost is a budget question for whoever pays for the accounts, and the provider's own billing answers it.

## If this is reconsidered

Any proposal comes back here with all of the following, and goes through [`AGENT-HOOKS.md`](AGENT-HOOKS.md) for approval:

- **Opt-in, per developer**, never enabled by the repository, and never on production containers, school nodes or CI runners.
- **Reads only the developer's EduOS sessions**, not other projects' transcripts.
- **Keeps counts only**: tokens, duration, cost, model, date. No prompt text, file names, file contents, command output or session titles.
- **Writes locally**, to a documented path, which the developer can delete at any time.
- **No network.** No webhook or upload, and no setting that turns one on.
- **What it reads and writes**, written down here before anyone runs it.
