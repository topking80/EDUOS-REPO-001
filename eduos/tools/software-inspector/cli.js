#!/usr/bin/env node
// Usage: node tools/software-inspector/cli.js <repository> --out <report directory> [--feature <name>]
// Exit: 0 complete, 3 partial coverage (see the report's warnings), 2 refused.
import { parseArgs } from "node:util";
import { inventory, writeReports } from "./inventory.js";
import { sourceMap } from "./sourcemap.js";
import { architecture } from "./architecture.js";
import { trace, traceMarkdown } from "./trace.js";

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" }, feature: { type: "string" } } });
  if (positionals.length !== 1 || !values.out) throw new Error("usage: cli.js <repository> --out <report directory> [--feature <name>]");
  if (values.feature !== undefined && values.feature.trim().length < 3) throw new Error("--feature needs at least 3 characters");
  const contents = new Map();
  const report = inventory(positionals[0], {}, contents);
  report.sourceMap = sourceMap(report.files, contents);
  report.sourceMap.findings.push(...architecture(report.files, contents));
  report.coverage.analyzers.push("source-map", "architecture");
  report.coverage.notAnalyzed = "Imports, routes, SQL statements and path references are matched by text pattern, not parsed. Nothing here is evidence of runtime behaviour or of security.";
  const extra = [];
  if (values.feature !== undefined) {
    const feature = trace(report, values.feature.trim());
    extra.push(["feature.json", `${JSON.stringify(feature, null, 2)}\n`], ["feature.md", traceMarkdown(feature)]);
  }
  for (const file of writeReports(report, values.out, extra)) console.log(file);
  process.exitCode = report.coverage.status === "complete" ? 0 : 3;
} catch (e) {
  console.error(`software-inspector: ${e.message}`);
  process.exitCode = 2;
}
