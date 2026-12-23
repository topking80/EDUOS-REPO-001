# EduOS Software Inspector (INF-18, slice A)

A read-only inventory of a source repository you own or may inspect. Scope: [the INF-18 brief](../../docs/EDUOS-SOFTWARE-INSPECTOR.md).

```
node tools/software-inspector/cli.js <repository> --out <report directory outside it>
```

It writes `report.json` and `report.md`. Exit status is 0 for complete coverage, 3 for partial (the warnings name each limit reached) and 2 when it refuses.

- **Reads only.** It runs nothing from the target, uses no network and writes only the two reports.
- **Never read:** symbolic links, dependency and build folders, and files whose names mark them as secrets (`.env*`, keys, keystores, credential files). They are counted, not listed.
- **Limits:** 20,000 files, 1 MiB a file, 256 MiB in all, 32 folders deep.
- **Not yet:** imports, routes, SQL policies, tests and feature tracing are slices B to D. A secret typed into an ordinary source file is hashed like any other line; its value is never written to a report.
- **To check a finding:** hash the named file with `sha256sum` and compare it with `files[].sha256`.
