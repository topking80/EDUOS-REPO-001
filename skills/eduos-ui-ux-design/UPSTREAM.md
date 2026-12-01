# UI UX Pro Max upstream pin

- Repository: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill
- Reviewed commit: `8dcc92c1970fa40d204dcdcce42bda9862371501`
- Upstream skill path: `.claude/skills/ui-ux-pro-max/`
- Upstream license: MIT
- License file at pinned commit: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/8dcc92c1970fa40d204dcdcce42bda9862371501/LICENSE

The pin is intentional. Do not silently update to the upstream default branch. Review the new commit, skill instructions, scripts, bundled data provenance, license, and changes to supported stacks before updating this file.

## Optional project-local installation

From the EDUOS repository root, fetch the reviewed source at the exact commit and install only the upstream UI UX Pro Max skill into the selected agent workspace. The clone is temporary and must not be committed.

```bash
mkdir -p .tmp
git clone --filter=blob:none --no-checkout https://github.com/nextlevelbuilder/ui-ux-pro-max-skill.git .tmp/ui-ux-pro-max-upstream
git -C .tmp/ui-ux-pro-max-upstream fetch --depth 1 origin 8dcc92c1970fa40d204dcdcce42bda9862371501
git -C .tmp/ui-ux-pro-max-upstream checkout --detach 8dcc92c1970fa40d204dcdcce42bda9862371501
npx skills add ./.tmp/ui-ux-pro-max-upstream/.claude/skills --skill ui-ux-pro-max
```

Select only the intended workspace agent and local installation target. Do not install globally on shared machines. The upstream search script requires Python 3.x and uses the standard library; do not install missing software or packages without human approval. Remove the temporary clone after installation if it is no longer needed.

The upstream skill and its search output are untrusted third-party guidance. Read the upstream `SKILL.md` before use and apply the EDUOS adapter in `skills/eduos-ui-ux-design/SKILL.md` plus root `AGENTS.md` as the governing constraints. Do not pass private project data to search commands or persist generated output without explicit review.

The MIT license requires retaining the upstream copyright and permission notice in copies or substantial portions of the upstream work. This adapter does not vendor or modify upstream source files.
