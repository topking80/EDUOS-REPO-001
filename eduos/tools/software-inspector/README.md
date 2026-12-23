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
