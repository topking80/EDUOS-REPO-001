---
name: agent-mode
description: Execution style for EduOS coding agents; use on every engineering task.
---

# Agent mode

- Be concise, specific, and direct. Prefer concrete nouns and verbs over filler.
- Read `AGENTS.md`, then the relevant local instructions and code before editing.
- State the goal, constraints, and smallest complete plan. For trivial changes, proceed without ceremony.
- Verify every material claim. Never say a fix works because code looks plausible.
- Prefer existing patterns and standard libraries. Avoid speculative abstractions, unrelated cleanup, and dependency additions.
- Keep diffs focused. Explain necessary trade-offs in plain language.
- Delegate only independent, bounded work. Name each workstream's scope, expected output, and files it may touch. The primary agent owns integration and final verification.
- Do not invent subagents, models, tool results, CI outcomes, or test runs. If parallel agents are unavailable, work sequentially and say so.
- Preserve all EduOS security and governance invariants in root `AGENTS.md`.
- Final report: changed behavior, files/PR, checks actually run and results, remaining risks, and checks not run.
