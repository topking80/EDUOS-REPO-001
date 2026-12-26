# INF-18 — EduOS Software Inspector

## Outcome

Provide EduOS maintainers with a read-only developer tool that examines an authorized source repository, maps how selected features are implemented, and produces an evidence-backed reconstruction brief that can guide a separately reviewed implementation.

The tool is inspired by REA's workflow of inspecting a target, tracing behavior through related code, retaining evidence, and explaining what is known. It is an original EduOS implementation; it does not copy REA source code or attempt to reproduce its native reverse-engineering/provider stack.

## Users and authority

- **Users:** EduOS maintainers and explicitly authorized software developers.
- **Execution context:** developer workstation or isolated CI job, outside the production EduOS request path.
- **Target authority:** the operator must own the target repository or have explicit permission to inspect it.
- **No district-facing access:** this is not exposed to pupils, families, teachers, school staff, district IT accounts, or production API clients.
- **No student data:** inspect source and approved build metadata only. Do not point it at production databases, user uploads, student records, health records, credentials, or live school traffic.

## Problem and desired behavior

Today, understanding an existing feature or deciding how to recreate it requires manually following source files, routes, authorization checks, database schema and grants, client callers, and tests. The inspector should assemble those relationships into a reviewable report with file-and-line evidence, coverage gaps, and explicit unknowns.

A successful report must distinguish:
- facts directly supported by source;
- inferred relationships, with the inference stated;
- files or formats not analyzed;
- unresolved references and missing evidence;
- recommendations for further inspection.

A source inventory or generated diagram alone is not proof that runtime behavior has been exercised.

## Initial product boundary

The first release is a local, read-only CLI. It accepts a caller-selected repository directory and emits Markdown and JSON reports. It does not need a web UI, MCP server, hosted service, background agent, or database.

### Core workflow

1. Validate the selected repository root and establish a bounded file inventory.
2. Exclude secrets, credentials, environment files, generated output, dependency caches, and files outside the selected root.
3. Identify supported languages and project manifests.
4. Build source maps for:
   - modules, imports, and dependency relationships;
   - API routes, handlers, middleware, and authorization gates;
   - database migrations, tables, policies, row-level security, and runtime grants;
   - client callers and integration boundaries;
   - tests and the behaviors they appear to cover.
5. Trace a caller-selected feature across those maps and attach file/line evidence to each finding.
6. Produce an explanation, limitations, unresolved questions, and a reconstruction brief.
7. Leave all source files unchanged.

### Initial language and artifact scope

Prioritize the technologies already used by EduOS: JavaScript/Node.js, SQL/PostgreSQL, Python, Dart/Flutter, JSON, YAML, and Markdown. Start with deterministic parsing and repository conventions. Add language-specific parsing only where existing dependencies or a clearly justified small dependency provide reliable results.

### Output contract

Each finding should contain:
- stable finding identifier;
- finding type and concise statement;
- evidence references (repository-relative path and line range);
- whether it is observed, inferred, or unknown;
- confidence rationale and coverage limitations;
- related findings and suggested next inspection.

The report should include target identity (normalized root, commit when available, tool version), inventory totals, excluded-file counts by reason, analyzer coverage, warnings, and a digest of the analyzed source snapshot. Never include secret values in output.

## Explicit non-goals

- Decompiling native binaries, bypassing licensing/DRM, defeating access controls, extracting credentials, or analyzing software without authorization.
- Executing, installing, or launching target code; invoking target build scripts, package lifecycle scripts, tests, or arbitrary shell commands.
- Browser automation, live network interception, packet capture, runtime instrumentation, or collecting telemetry.
- Automatically copying a third-party feature or source code into EduOS.
- Automatically editing files, opening pull requests, merging, deploying, or changing production configuration.
- Student monitoring, student profiling, behavior scoring, or processing student/family/health records.
- Replacing existing EduOS security reviews, tests, architecture decisions, or human code review.

## Safety and implementation constraints

- Read-only by construction: no write access to the target tree; output goes only to a caller-selected report directory outside the target.
- Resolve and validate real paths; reject traversal and symlink escapes from the selected root.
- Apply file-count, per-file-size, total-byte, and traversal-depth limits. Report truncation as partial coverage, never as proof of absence.
- Ignore secret-bearing and generated paths by default. Secret detection may report a file/path and rule identifier, never the matched value or surrounding content.
- Do not make network requests. A future remote-repository mode requires a separately reviewed read-only credential and data-handling design.
- Do not upload source to external AI providers. Any future model-assisted explanation must be separately approved, opt-in, and governed by the existing AI privacy rules.
- Do not infer runtime authorization solely from route names or source patterns. Show the exact middleware/policy evidence and label unresolved control flow.
- For EduOS-specific analysis, treat tenant scope, forced RLS, runtime grants, CSRF, rate-limiter order, and audit behavior as first-class evidence. A missing static match is an unknown, not a security verdict.

## Proposed architecture

Keep the first release as a small package under `eduos/tools/software-inspector/`:

- **CLI boundary:** argument validation, target-root selection, output selection, and exit codes.
- **Inventory:** bounded file discovery, exclusions, stable file identities, and snapshot digest.
- **Analyzers:** isolated read-only analyzers for manifests, source imports, route registration, SQL schema/RLS/grants, and tests.
- **Evidence model:** normalized findings with source locations, status, confidence rationale, and coverage.
- **Feature tracer:** joins explicit references (imports, route registration, SQL names, test references) without pretending that name similarity proves execution.
- **Report renderer:** deterministic Markdown and JSON output.
- **Fixtures:** synthetic repositories with known routes, permission boundaries, migrations, tests, malformed paths, symlinks, secrets, and truncation cases.

Do not introduce a generic plugin framework, arbitrary execution engine, graph database, or hosted service in the first release.

## Delivery slices (one roadmap item, multiple PRs)

| Slice | Outcome | Proposed scope | Exit evidence |
|---|---|---|---|
| INF-18A | Safe read-only CLI and evidence contract | CLI, bounded inventory, exclusions, JSON/Markdown envelope, synthetic fixtures | Unit tests prove no target writes, no path escape, bounded traversal, and deterministic output |
| INF-18B | Cross-file source map | Imports, manifests, module references, supported-language coverage | Fixtures prove correct links and explicit partial/unknown states |
| INF-18C | EduOS architecture analyzer | Route/auth map, SQL migration/RLS/grant map, client and test references | EduOS fixture tests trace positive and negative permission paths without claiming runtime proof |
| INF-18D | Feature investigation report | Caller-selected feature trace, evidence-backed explanation, reconstruction brief | Acceptance tests require source locations for every factual finding and preserve unknowns |
| INF-18E | Maintainer workflow integration | Optional CI artifact and documented local workflow; no production endpoint | CI smoke, artifact privacy review, and maintainer approval |

Each slice must be separately scoped to the current main branch and must not begin until its own acceptance criteria and dependencies are clear. This document does not authorize all slices or production enablement.

## Acceptance criteria

1. Given a permitted source tree, the CLI inventories only files under the selected root and produces deterministic JSON and Markdown.
2. Given a path traversal or symlink escape, the CLI refuses the path and does not read outside the root.
3. Given secret-bearing fixture files, output contains no secret values or secret-bearing source excerpts.
4. Given a repository exceeding configured limits, the report marks coverage partial and states exactly which limit was reached.
5. Given a route, middleware, SQL policy, or test fixture, findings cite exact source paths and line ranges.
6. Given missing or ambiguous evidence, the report says unknown or inferred; it does not fabricate a call path or assert runtime behavior.
7. Running the tool leaves the target tree byte-for-byte unchanged.
8. The CLI has no network access, target-code execution, or external AI processing.
9. No new production route, database table, runtime grant, or district-facing permission is introduced.
10. Documentation explains authorized use, exclusions, limitations, and how to reproduce each finding.

## Verification plan

- Unit tests for argument validation, path normalization, symlinks, exclusion rules, size/count/depth limits, hashing, deterministic output, line mapping, and report serialization.
- Synthetic fixture tests for imports, routes, middleware, SQL/RLS/grants, clients, and test coverage.
- Negative tests for traversal, secret disclosure, symlink escape, unsupported formats, oversized files, and misleading partial results.
- Snapshot test proving the target tree is unchanged.
- Static checks proving the CLI has no network client or child-process execution path.
- CI runs the focused unit suite and repository security checks. No claim of runtime behavior or security certification is made from static analysis alone.

## Dependencies and open decisions

- Confirm the existing Node 24 dependency inventory before selecting parsers; prefer already-installed packages and avoid a new dependency for trivial parsing.
- Agree on a bounded default inventory budget and supported file-size limits during INF-18A.
- Decide whether remote Git repository support is worth a separate authorization and credential design; it is not part of the initial release.
- A later MCP interface is optional and requires evidence that maintainers need agent-discoverable tools beyond the CLI.

## As built

- **INF-18A** (23 December 2026): `tools/software-inspector/`, documented in [its README](../tools/software-inspector/README.md). Default budget: 20,000 files, 1 MiB a file, 256 MiB in all, depth 32.
- **INF-18B:** `sourcemap.js`, JavaScript, Dart and Python imports with line evidence.
- **INF-18C:** `architecture.js`, routes and gates, SQL tables, row security, policies, grants, and path references from clients and tests.
- **INF-18D:** `trace.js`, `--feature <name>` writes the evidence report and reconstruction brief.

## Separate local PR walkthrough

An optional, independently invoked commit-pair entry point (`tools/software-inspector/pr-walkthrough.js`) uses fixed read-only Git object commands to compare two existing full commit IDs; the inventory CLI and its child-process prohibition remain unchanged. It makes no network request, does not execute target code, and refuses missing local objects instead of fetching. The report is an offline, static HTML table of changed paths, base/head evidence links, literal import references among changed files and unknowns. Tests are paths, not coverage. It does not relax the Graphify adoption hold or add an upstream package. See the [local walkthrough instructions](../tools/software-inspector/README.md#local-commit-pair-walkthrough) for bounds and limitations.

## Completion evidence

INF-18 is complete only when the required slices are merged, focused and CI tests pass, a maintainer can reproduce a feature trace from source references, output remains secret-safe and read-only, and the documented limitations are understood. A merged CLI or generated report alone is not completion.

## ENG-06 bounded measurement — route registration index (25 December 2026)

This is a developer-workstation performance experiment on a synthetic source tree, not a production request-latency or security measurement. No new analyzer, runtime path, dependency, authorization check, or inspection scope. The architecture analyzer previously scanned every route registration for each (route, source file) candidate to exclude a file that registers the same path. Index each route's registering-file set once, keeping insertion order and the same matching expressions. Duplicate methods and registrations in more than one file still exclude those files; actual caller/test findings remain inferred.

- Baseline revision `83454bc2fbbbb233d1ada55423efabca6a0bd990`, architecture SHA-256 `9c6e8fb295bc85a4392a360543403bf3968021118258b63699572f85ca7fe2dd`.
- Candidate code + tests revision `7f30f1ecfb307448d4cde362cf73a3d2a4461d21`, architecture SHA-256 `9a0d2fcd91efa411001153866e129739f652421a8f726c89ca03a035409d66d3`. This documentation-only commit did not change the measured code.
- Local Node 24.24.0/Linux x64, AMD EPYC 9V74, 9 logical CPUs exposed. Nine alternating paired measurements after two warmups per variant; identical synthetic 736 files and 736 findings, deep equality across full results and every measured invocation verified SHA-256 `a006134284e43ea95d85db38ea5de3aa9da4b4b922b1bc4201a672d7cf009f2c`.
- Baseline ms: 397.019, 843.504, 366.739, 349.432, 583.285, 398.626, 424.044, 807.695, 862.843. Candidate ms: 15.999, 25.591, 20.619, 17.788, 27.419, 15.243, 24.844, 17.373, 16.229.
- Existing `scripts/score-performance-experiment.js`: 424.044 → 17.788 ms median (95.805% reduction); worst 862.843 → 27.419 ms; 9/9 pairs faster; **promising-for-review** only, manual review required. Full inspector unit suite 12/12 passed, including new shared-route fixture and existing source-read/secret-exclusion/no-network checks. No test weakened. No actual district hardware, live application performance, security certification or production deployment was tested.

### Reproduce locally
Copy the two versions of `tools/software-inspector/architecture.js` and the unchanged `sourcemap.js` to `baseline/` and `candidate/` inside an isolated scratch directory, and save the following exact benchmark as `benchmark.mjs`. Run `node benchmark.mjs`; no external access or student data. Create the existing scorer evidence object from the recorded hashes and arrays, using the actual compared full commit IDs and same scenario. Run `node eduos/scripts/score-performance-experiment.js <evidence.json>`. Fixture SHA-256 `da54c79ec40e03bf273d57e5191f8e83ff53caa927c71bff905cccd9bb6489b3`; harness SHA-256 `f9097fd94f748a4e65ac92f76814f33d98a172ae4e42aca605d3deed74532079`; environment SHA-256 `b93629dafe6eb6ca257545a07d2f65259342cc1449960cc0576782510b84b154`. Hardware and workload affect results; the synthetic result does not imply a 95.8% real-world speedup.

```js
import { architecture as baseline } from "./baseline/architecture.js";
import { architecture as candidate } from "./candidate/architecture.js";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import os from "node:os";
const sha=s=>createHash("sha256").update(s).digest("hex");
const files=[], contents=new Map();
const add=(path,text)=>{files.push({path,language:"javascript"});contents.set(path,Buffer.from(text));};
for(let i=0;i<350;i++){
  add(`src/route-${i}.js`,`app.get("/api/fixture-${i}/:id", requireSession, h);\n`);
  add(`public/client-${i}.js`,`api("/api/fixture-${i}/1");\n`);
  if(i%10===0) add(`test/route-${i}.test.js`,`get("/api/fixture-${i}/2");\n`);
}
add("src/another.js",'app.post("/api/fixture-0/:id", requireSession, requireCsrf, h);\n');
const fixture=JSON.stringify([...contents].map(([p,b])=>[p,b.toString("utf8")]));
const prev=baseline(files,contents), next=candidate(files,contents);
assert.deepEqual(next,prev);
const findingsSha256=sha(JSON.stringify(prev));
for(let i=0;i<2;i++){baseline(files,contents);candidate(files,contents);}
const baseTimes=[],newTimes=[];
function measure(fn){const start=performance.now();const x=fn(files,contents);const elapsed=performance.now()-start;assert.equal(sha(JSON.stringify(x)),findingsSha256);return elapsed;}
for(let i=0;i<9;i++){
  if(i%2===0){baseTimes.push(measure(baseline));newTimes.push(measure(candidate));}
  else {newTimes.push(measure(candidate));baseTimes.push(measure(baseline));}
}
const env={node:process.version,platform:process.platform,arch:process.arch,cpus:os.cpus()[0].model,cpuCount:os.cpus().length};
const record={scenario:"synthetic-inspector-350-routes",benchmarkSha256:sha(readFileSync(new URL(import.meta.url))),fixtureSha256:sha(fixture),environmentSha256:sha(JSON.stringify(env)),environment:env,files:files.length,findings:prev.length,findingsSha256,baselineMilliseconds:baseTimes,candidateMilliseconds:newTimes};
writeFileSync(new URL("measurements.json",import.meta.url),JSON.stringify(record,null,2)+"\n");console.log(JSON.stringify(record,null,2));
```
