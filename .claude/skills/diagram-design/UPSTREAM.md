# Upstream

Copied from https://github.com/cathrynlavery/diagram-design (`skills/diagram-design/`), commit `bba73a8115d619bf7b48256b1bf81d5351f26463` (6 December 2026). MIT licence: see `LICENSE` here and `eduos/docs/THIRD-PARTY-NOTICES.md`.

Changes from upstream (the rest is unmodified):
- Removed `scripts/report_issue.py` (it files issues in a public GitHub repository) and `scripts/mcp_server.py` (not needed).
- `SKILL.md` section 13 replaced with a note that issue reporting is not installed.

Reviewed before install: `SKILL.md` and the helper scripts. Fonts load from Google Fonts unless offline output is asked for.

To update, review the upstream diff, copy the new commit over this directory, reapply the changes above, and change the commit. In EduOS the skill is for documentation diagrams only; it never receives learner, family or staff data (use synthetic names).
