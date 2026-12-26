---
name: investigation
description: Explain EduOS behavior, architecture, or design rationale before proposing changes.
---

# Investigation playbook

- **How does it work?** Trace entry points, callers, middleware, services, data access, events, and user-visible outputs. Cite repository paths and symbols.
- **Why is it designed this way?** Inspect commit history, ADRs, docs, tests, migrations, grants, and compatibility constraints. Separate documented rationale from inference.
- **Teach the system** by explaining the data flow, trust boundaries, invariants, and failure modes in order.
- For security-sensitive paths, trace the runtime database role and actual RLS policies—not only owner-level behavior.
- For UI behavior, check both web and Flutter where applicable.
- Record unknowns and evidence gaps. Do not fill gaps with assumptions.
- Do not edit code during a read-only investigation unless the user asks to proceed with a fix.
- Finish with a concise explanation, concrete evidence locations, risks, and the smallest safe next step.
