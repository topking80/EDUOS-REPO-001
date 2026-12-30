import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readCiWorkflow } from "./helpers/ci-workflow.js";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("queue alert rules use only metrics exported by EduOS", async () => {
  const [rules, metrics] = await Promise.all([
    read("../monitoring/eduos-alerts.yml"),
    read("../src/federation/prometheus.js")
  ]);
  const metricNames = [
    "eduos_queue_backlog_up",
    "eduos_queue_oldest_ready_seconds",
    "eduos_queue_jobs",
    "eduos_db_pool_connections",
    "eduos_http_requests_total"
  ];
  for (const name of metricNames) {
    assert.ok(metrics.includes(name), `metric is exported: ${name}`);
    assert.ok(rules.includes(name), `metric is used by an alert: ${name}`);
  }
});

test("every alert has a unique name, duration, severity and operator guidance", async () => {
  const rules = await read("../monitoring/eduos-alerts.yml");
  const blocks = rules.split(/^      - alert: /m).slice(1);
  assert.equal(blocks.length, 9, "all nine operational alerts are present");
  const names = blocks.map(block => block.split("\n", 1)[0].trim());
  assert.equal(new Set(names).size, names.length, "alert names are unique");
  for (const block of blocks) {
    assert.match(block, /^        expr:/m);
    assert.match(block, /^        for: [1-9]/m);
    assert.match(block, /^          severity: (warning|critical)$/m);
    assert.match(block, /^          service: eduos$/m);
    assert.match(block, /^          summary: .+/m);
    assert.match(block, /^          description: .+/m);
    assert.match(block, /^          runbook: docs\/OPERATIONS-QUEUE-ALERTS\.md$/m);
  }
});

test("scrape alert detects both a failed target and a missing target", async () => {
  const rules = await read("../monitoring/eduos-alerts.yml");
  const scrapeAlert = rules.split(/^      - alert: /m).find(block => block.startsWith("EduOSScrapeUnavailable\n"));
  assert.ok(scrapeAlert, "scrape-health alert exists");
  assert.match(scrapeAlert, /up\{job="eduos"\} == 0/);
  assert.match(scrapeAlert, /absent\(up\{job="eduos"\}\)/);
  assert.match(scrapeAlert, /^        for: 2m$/m);
});

test("HTTP error ratio uses a small denominator floor and retains its traffic gate", async () => {
  const rules = await read("../monitoring/eduos-alerts.yml");
  assert.match(rules, /clamp_min\(sum\(rate\(eduos_http_requests_total\[5m\]\)\), 0\.000001\)/);
  assert.match(rules, /sum\(rate\(eduos_http_requests_total\[5m\]\)\) > 0\.1/);
});

test("queue alerts retain the documented operational thresholds and failure states", async () => {
  const rules = await read("../monitoring/eduos-alerts.yml");
  assert.match(rules, /eduos_queue_oldest_ready_seconds\{queue="webhook"\} > 300/);
  assert.match(rules, /eduos_queue_oldest_ready_seconds\{queue="notification"\} > 120/);
  assert.match(rules, /eduos_queue_jobs\{queue="webhook",state="dead_letter"\} > 0/);
  assert.match(rules, /eduos_queue_jobs\{queue="notification",state="failed"\} > 0/);
  assert.match(rules, /eduos_queue_backlog_up == 0/);
  assert.match(rules, /eduos_db_pool_connections\{state="waiting"\} > 0/);
  assert.match(rules, /eduos_queue_oldest_ready_seconds\{queue="support"\} > 172800/);
});

test("alert rules and runbook do not introduce learner or district identifiers as metric labels", async () => {
  const [rules, runbook] = await Promise.all([
    read("../monitoring/eduos-alerts.yml"),
    read("../docs/OPERATIONS-QUEUE-ALERTS.md")
  ]);
  assert.doesNotMatch(rules, /\b(student|learner|recipient|district_id|school_id|webhook_url)=/i);
  assert.match(runbook, /do not label samples by district, school, student, recipient/i);
  assert.match(runbook, /skipped.*not delivered/is);
  assert.match(runbook, /at-least-once delivery/i);
});

test("FED-09: federation alert rules use only gauges Master Control and EduOS export, and every runbook anchor exists", async () => {
  const [rules, mc, edu, runbook] = await Promise.all([read("../monitoring/federation-alerts.yml"), read("../src/master-control/metrics.js"),
    read("../src/federation-metrics.js"), read("../docs/OPERATIONS-FEDERATION.md")]);
  const exprs = [...rules.matchAll(/expr: (.+)/g)].map(m => m[1]).join(" ");
  const names = new Set([...exprs.matchAll(/\b(mc_[a-z_]+|eduos_federation_[a-z_]+)/g)].map(m => m[1]));
  assert.ok(names.size >= 8);
  for (const n of names) {
    const [src, rest] = n.startsWith("mc_") ? [mc, n.slice(3)] : [edu, n.slice("eduos_federation_".length)];
    assert.ok(src.includes(`"${rest}"`), `exported: ${n}`);
  }
  const anchors = new Set([...runbook.matchAll(/^###? (.+)$/gm)].map(m => m[1].toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-")));
  for (const [, a] of rules.matchAll(/runbook: docs\/OPERATIONS-FEDERATION\.md#([a-z-]+)/g)) assert.ok(anchors.has(a), `runbook section: ${a}`);
});

test("operator guidance distinguishes scrape warning severity from a configured page", async () => {
  const [rules, slo] = await Promise.all([read("../monitoring/eduos-alerts.yml"), read("../docs/SLOS.md")]);
  const scrape = rules.split(/^      - alert: /m).find(block => block.startsWith("EduOSScrapeUnavailable\n"));
  const severity = /^          severity: (\w+)$/m.exec(scrape)?.[1];
  assert.equal(severity, "warning");
  assert.match(slo, /\x60EduOSScrapeUnavailable\x60[^\n]*warning-level/);
  assert.match(slo, /paging depends on the deployment.s configured routing/i);
});

test("queue guidance reflects available notification adapters without implying external delivery", async () => {
  const [runbook, config, notify] = await Promise.all([read("../docs/OPERATIONS-QUEUE-ALERTS.md"),
    read("../src/config.js"), read("../src/notify.js")]);
  assert.match(config, /\["off", "log", "smtp"\].*notifyEmailAdapter/);
  assert.match(config, /\["off", "log", "twilio"\].*notifySmsAdapter/);
  assert.match(config, /\["off", "log", "native", "relay"\].*notifyPushAdapter/);
  assert.match(notify, /accepted\s+provider accepted the message; final device delivery is unknown/);
  for (const adapter of ["smtp", "twilio", "native", "relay"])
    assert.ok(runbook.includes("\x60" + adapter + "\x60"), "runbook lists " + adapter);
  assert.match(runbook, /external adapters are off by default/i);
  assert.match(runbook, /\x60accepted\x60 is not (confirmed )?delivery/i);
  assert.doesNotMatch(runbook, /currently ships.*off.*log.*only/is);
});

// promtool runs the cases; this fails when an alert has none.
test("every queue and API alert has a synthetic firing case", async () => {
  const [rules, cases] = await Promise.all([read("../monitoring/eduos-alerts.yml"), read("../monitoring/eduos-alerts.test.yml")]);
  for (const [, name] of rules.matchAll(/^      - alert: (\w+)$/gm)) assert.ok(cases.includes(`alertname="${name}"`), `${name} has no firing case`);
});

test("CI runs every promtool case file", async () => {
  const run = /test rules (.+)/.exec(readCiWorkflow())[1].split(" ");
  const files = (await readdir(new URL("../monitoring/", import.meta.url))).filter(f => f.endsWith(".test.yml"));
  assert.deepEqual(run.sort(), files.sort());
});

// The drill stops the app, so any other Compose project must be refused before that. Docker here is a stand-in.
test("the alert drill refuses another Compose project before stopping anything", async () => {
  const bin = await mkdtemp(join(tmpdir(), "fake-docker-"));
  try {
    await writeFile(join(bin, "docker"), `#!/bin/sh
echo "$*" >> "${bin}/calls"
case "$*" in *" ps -q app") echo app-container ;; *com.docker.compose.project*) echo production ;; esac
`);
    await chmod(join(bin, "docker"), 0o755);
    await assert.rejects(promisify(execFile)("bash",
      [fileURLToPath(new URL("../scripts/compose-alert-drill.sh", import.meta.url)), "-p", "production"],
      { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }), /refused/);
    assert.doesNotMatch(await read(join(bin, "calls")), /^(stop|start|run|rm) /m);
  } finally { await rm(bin, { recursive: true, force: true }); }
});
