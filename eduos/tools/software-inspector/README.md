# EduOS Software Inspector (INF-18, slices A to D)

A read-only inventory and import map of a source repository you own or may inspect. Scope: [the INF-18 brief](../../docs/EDUOS-SOFTWARE-INSPECTOR.md).

```
node tools/software-inspector/cli.js <repository> --out <report directory outside it> [--feature <name>]
```

It writes `report.json` and `report.md`. Exit status is 0 for complete coverage, 3 for partial (the warnings name each limit reached) and 2 when it refuses.

- **Reads only.** It runs nothing from the target, uses no network and writes only the two reports.
- **Never read:** symbolic links, dependency and build folders, and files whose names mark them as secrets (`.env*`, keys, keystores, credential files). They are counted, not listed.
- **Source map:** JavaScript, Dart and Python imports, matched line by line with the file and line of each. A link is `observed`; a name with no matching file or one built at run time is `unknown`. Other languages are counted as not covered.
- **Architecture:** Express route registrations and the gates written on them, SQL tables, row-level security, policies and grants, and the client and test files that name a route path. References are `inferred`; a route with no `requireSession` written on it is `unknown`, not a fault.
- **Feature report:** `--feature support` also writes `feature.md` and `feature.json`: the matching tables with their row security and grants, routes, callers, tests, imports one step away and open questions, each fact with its file and line.
- **Limits:** 20,000 files, 1 MiB a file, 256 MiB in all, 32 folders deep.
- **Not yet:** a CI artifact and maintainer workflow are slice E. A secret typed into an ordinary source file is hashed like any other line; its value is never written to a report.
- **To check a finding:** hash the named file with `sha256sum` and compare it with `files[].sha256`.

## Local commit-pair walkthrough

From the repository root, using a complete local, authorized EduOS Git checkout:

```sh
node eduos/tools/software-inspector/pr-walkthrough.js . BASE_FULL_SHA HEAD_FULL_SHA /tmp/pr-walkthrough.html
node --test eduos/test/pr-walkthrough.test.js
```

Replace both SHAs with full 40-character commit IDs. Compare a PR's merge base with its head for PR-only changes; choosing two other commits compares those snapshots directly. The independent entry point invokes only fixed Git object-reading commands (no target code, checkout, hooks, arbitrary Git arguments or network; missing objects cause refusal). The original inventory CLI is unchanged and still starts no child process. Only changed paths are shown, with base/head links pinned to each commit, including removals. Identical-content renames are detected; edited renames may appear as add/delete.

The static HTML has no scripts, images, fonts, external resources or uploads. It links to the canonical EduOS GitHub repository on explicit click only if the checkout has a matching locally configured origin; for other origins it shows inert commit/path references. Unpublished commits cannot be browsed on GitHub, so verify locally with `git show SHA:path`. It is a private developer artifact, not a publishable export. Do not inspect production data or keep generated output in the repository. Output must be a **new** HTML file outside the input checkout; existing files are not overwritten. Exit 0 means report produced, 2 means refusal. Bounds are 200 changed paths, 256 KiB per regular text blob and 8 MiB total per side, 4 MiB output, with a 15-second timeout per Git command. Unsupported languages, unsafe names, generated, vendored or secret paths, unreadable/oversized files and dynamic/unresolved imports remain explicit gaps. Only literal changed-to-changed import-pattern references have line evidence; they are not verified call paths. Changed test paths are not coverage, and no tests run as part of report generation. This tool does not install or adopt Graphify or Archify.

## Optional Craft Anything compatibility evaluation (INF-18)

This developer-only probe evaluates the upstream archive comparator on three original,
tiny ZIP files generated for the check. It is not a general-purpose connector and
does not replace the inspector, source inspection, independent reviews or release
tests. It never supplies a repository path, learner data or build commands to Craft
Anything. The reference and deliberately changed candidate are compared, then the
manually refined fixture is compared again. Success requires the exact expected added,
removed, changed and unchanged files, no row truncation and unchanged input hashes.
The tool's coverage remains unknown; static file equality is not runtime equality.

Prerequisites: Linux x86_64, Python 3.11+, util-linux `unshare`, bubblewrap, user/network
namespaces allowed by the host, and compatible glibc. Obtain the official
[Craft Anything 0.7.0 release](https://github.com/storytold/craft-anything/releases/tag/v0.7.0)
(`craft-anything-0.7.0-linux-x86_64.tar.gz`) separately, then run from repository root
with the path to that downloaded file:

```sh
python3 eduos/tools/software-inspector/craft-anything-smoke.py /path/to/craft-anything-0.7.0-linux-x86_64.tar.gz
node --test eduos/test/craft-anything-smoke.test.js
```

The probe checks a fixed archive and extracted CLI SHA-256 before running, extracts
only one regular binary to a private temporary directory, and requires a separate
network namespace plus a read-only fixture bind mount. It clears the environment
and exposes only system libraries, isolated temporary storage and the generated
fixtures to the CLI. There is no fallback if isolation fails. No desktop app, setup
command, MCP server, API keys, coding backend, browser or target execution is enabled.
The CLI is removed with the temporary directory; no package installs or downloads run
inside the probe. The upstream tool supports much broader operations in Deep mode;
this invocation is expressly confined to the synthetic ZIPs and must not be expanded
to real targets or credentials.

The upstream source (tag v0.7.0, commit
`147ae6fec8af767c5e90dc190794c2610431d52e`) is MIT OR Apache-2.0; bundled assets
have separate terms. No upstream code or assets are committed. Upstream's release
manifest and API publish archive SHA-256
`841e9967166df83413f03642c367716fd3f0f0175d5b3dc8617d5e79502b9df5`;
the published manifest signature verified against the included key, but the key
identity was not independently certified. The probe pins the extracted CLI SHA-256
as well. Actual builder integration, benchmark on the Dell, security review of the
complete upstream tool, and processing approved real sources remain separate decisions.
