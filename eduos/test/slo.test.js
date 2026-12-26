import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { SLOS, BURN_ALERTS, LATENCY_THRESHOLD_SECONDS, reportQuery, reportTrafficQuery, AVAILABILITY_EXCLUDED_ROUTES, LATENCY_EXCLUDED_ROUTES } from "../src/slo.js";
import { buildReport, toMarkdown, parsePeriod } from "../src/slo-report.js";
import { render } from "../scripts/generate-slo-rules.mjs";

const read = p => fs.readFileSync(new URL(p, import.meta.url), "utf8");

test("the SLO rules and their promtool tests are generated from src/slo.js and up to date", () => {
  const r = spawnSync(process.execPath, [new URL("../scripts/generate-slo-rules.mjs", import.meta.url).pathname, "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("SLIs use only metrics and labels EduOS exports", () => {
  const metrics = read("../src/federation/prometheus.js");
  for (const name of ["eduos_http_requests_total", "eduos_http_request_duration_seconds"]) assert.ok(metrics.includes(name));
  const buckets = JSON.parse(/LATENCY_BUCKETS = (\[[^\]]+\])/.exec(metrics)[1]);
  assert.ok(buckets.includes(LATENCY_THRESHOLD_SECONDS), "the latency threshold is a histogram bucket boundary");
  const rules = render();
  // Only bounded labels: no district, school, user or raw path.
  for (const bad of ["district", "school", "user", "student", "path="]) assert.ok(!rules.includes(bad), `no ${bad} label`);
  // Excluded routes exist in the server, so a rename can't silently re-include them.
  const server = fs.readdirSync(new URL("../src/", import.meta.url), { recursive: true }).filter(f => f.endsWith(".js") && f !== "slo.js").map(f => read(`../src/${f}`)).join("\n");
  for (const route of new Set([...AVAILABILITY_EXCLUDED_ROUTES, ...LATENCY_EXCLUDED_ROUTES])) assert.ok(server.includes(`"${route}"`), `route ${route} exists`);
});

test("every SLO has burn-rate alerts at each window, with a runbook", () => {
  const rules = render();
  for (const slo of SLOS.filter(s => s.id !== "uptime")) for (const a of BURN_ALERTS)
    assert.match(rules, new RegExp(`alert: EduOS${slo.id[0].toUpperCase() + slo.id.slice(1)}BudgetBurn${a.name}\\n`));
  assert.match(rules, /alert: EduOSUptimeBudgetExhausted/);
  assert.equal((rules.match(/runbook: "docs\/SLOS.md"/g) || []).length, (rules.match(/- alert:/g) || []).length);
  assert.ok(fs.existsSync(new URL("../docs/SLOS.md", import.meta.url)));
  // Fast burn: 14.4 x the 0.1% availability budget.
  assert.match(rules, /eduos:slo_availability_bad_ratio:rate1h > 0\.0144\n/);
});

test("report periods", () => {
  const now = new Date("2026-11-21T12:00:00Z");
  assert.deepEqual(parsePeriod(["--month", "2026-10"], now).days, 31);
  assert.equal(parsePeriod(["--month", "2026-10"], now).end.toISOString(), "2026-11-01T00:00:00.000Z");
  assert.throws(() => parsePeriod(["--month", "2026-11"], now), /hasn't ended/);
  assert.throws(() => parsePeriod(["--month", "26-1"], now), /--month/);
  assert.equal(parsePeriod([], now).days, 30);
  assert.equal(parsePeriod(["--days", "7"], now).days, 7);
  assert.throws(() => parsePeriod(["--days", "0"], now));
});

test("the report reads each objective from Prometheus and flags misses and missing data", async (t) => {
  const seen = [];
  const answers = { availability: [0.0004, 1e6], latency: [0.02, 1e6], uptime: null };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    assert.equal(req.headers.authorization, "Bearer tok");
    const query = u.searchParams.get("query");
    seen.push({ query, time: u.searchParams.get("time") });
    const id = SLOS.map(s => s.id).find(id => query === reportQuery(id, 31)) || SLOS.map(s => s.id).find(id => query.includes(id === "uptime" ? "up{" : id === "latency" ? "duration_seconds_count" : "requests_total"));
    const isRatio = SLOS.some(s => query === reportQuery(s.id, 31));
    const a = answers[id];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ status: "success", data: { resultType: "vector", result: a ? [{ metric: {}, value: [0, String(isRatio ? a[0] : a[1])] }] : [] } }));
  }).listen(0);
  t.after(() => server.close());
  const period = parsePeriod(["--month", "2026-10"], new Date("2026-11-21T00:00:00Z"));
  const report = await buildReport({ base: `http://127.0.0.1:${server.address().port}`, period, token: "tok" });
  assert.ok(seen.every(s => s.time === String(Date.parse("2026-11-01T00:00:00Z") / 1000)), "queried at the period's end");
  assert.ok(seen.some(s => s.query.includes("[31d]")), "over the period's length");
  const by = Object.fromEntries(report.slos.map(r => [r.id, r]));
  assert.equal(by.availability.met, true);
  assert.ok(Math.abs(by.availability.budgetUsed - 0.4) < 1e-9);
  assert.equal(by.latency.met, false);
  assert.equal(by.uptime.met, null);
  const md = toMarkdown(report);
  assert.match(md, /EduOS service levels: 2026-10/);
  assert.match(md, /\| Requests succeed \| 99\.9% \| 99\.96% \| 40% \| Met \|/);
  assert.match(md, /\*\*Missed\*\*/);
  assert.match(md, /No data" means/);
  assert.match(md, /not a contractual SLA/);
});

test("uptime report refuses incomplete scrape coverage instead of reporting a pass", async (t) => {
  const period = parsePeriod(["--days", "1"], new Date("2026-12-25T00:00:00Z"));
  const ratios = new Map(SLOS.map(s => [reportQuery(s.id, 1), s.id]));
  const traffic = new Map(SLOS.map(s => [reportTrafficQuery(s.id, 1), s.id]));
  let uptimeSamples = 60;
  let noDataRatio = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const query = url.searchParams.get("query");
    const id = ratios.get(query) || traffic.get(query);
    assert.ok(id, "existing aggregate query");
    const value = ratios.has(query) ? (id === "uptime" ? noDataRatio : 0)
      : (id === "uptime" ? uptimeSamples : 600);
    return Response.json({ status: "success", data: { resultType: "vector",
      result: [{ metric: {}, value: [0, String(value)] }] } });
  });
  for (const samples of [60, 1439, 0]) {
    uptimeSamples = samples;
    const report = await buildReport({ base: "http://prometheus.invalid", period });
    const up = report.slos.find(r => r.id === "uptime");
    assert.equal(up.events, samples);
    assert.equal(up.met, null, "partial or missing uptime samples are not a pass");
    assert.equal(up.measured, null);
    assert.equal(up.budgetUsed, null);
    assert.ok(!Object.hasOwn(up, "downMinutes"), "do not extrapolate a partial period");
    assert.match(toMarkdown(report), /No data/);
  }
  // The source query uses a minute-resolution subquery. Full-period coverage
  // may include the evaluation boundary sample.
  for (const samples of [1440, 1441]) {
    uptimeSamples = samples;
    noDataRatio = 1 / 1440;
    const report = await buildReport({ base: "http://prometheus.invalid", period });
    const up = report.slos.find(r => r.id === "uptime");
    assert.equal(up.met, true);
    assert.equal(up.downMinutes, 1);
    assert.ok(report.slos.filter(r => r.id !== "uptime").every(r => r.met === true));
  }
});

test("CLI reports incomplete uptime as no data and exits 2", async t => {
  const ratios = new Map(SLOS.map(s => [reportQuery(s.id, 1), s.id]));
  const traffic = new Map(SLOS.map(s => [reportTrafficQuery(s.id, 1), s.id]));
  const server = http.createServer((req, res) => {
    const query = new URL(req.url, "http://fixture.invalid").searchParams.get("query");
    const id = ratios.get(query) || traffic.get(query);
    assert.ok(id);
    const value = ratios.has(query) ? 0 : id === "uptime" ? 60 : 600;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ status: "success", data: { resultType: "vector",
      result: [{ metric: {}, value: [0, String(value)] }] } }));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const script = new URL("../src/slo-report.js", import.meta.url).pathname;
  const child = spawn(process.execPath, [script, "--days", "1", "--json"], {
    env: { PATH: process.env.PATH, PROMETHEUS_URL: `http://127.0.0.1:${server.address().port}` },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  assert.equal(code, 2, stderr);
  const up = JSON.parse(stdout).slos.find(r => r.id === "uptime");
  assert.equal(up.met, null);
  assert.equal(up.events, 60);
});

for (const [name, kind, samples] of [
  ["negative bad ratio", "ratio", ["-0.01"]],
  ["ratio above one", "ratio", ["1.01"]],
  ["empty numeric sample", "ratio", [""]],
  ["negative event count", "traffic", ["-1"]],
  ["infinite event count", "traffic", ["Infinity"]],
  ["missing count", "traffic", []],
  ["ambiguous multiple ratio samples", "ratio", ["0", "1"]],
  ["malformed sample tuple", "ratio", ["tuple-fixture"]],
]) {
  test("invalid SLO sample: " + name + " is not a measurement", async t => {
    const period = parsePeriod(["--days", "1"], new Date("2026-12-25T00:00:00Z"));
    const ratio = reportQuery("availability", 1);
    const traffic = reportTrafficQuery("availability", 1);
    const ratios = new Set(SLOS.map(s => reportQuery(s.id, 1)));
    t.mock.method(globalThis, "fetch", async url => {
      const query = url.searchParams.get("query");
      const values = query === (kind === "ratio" ? ratio : traffic) ? samples
        : [ratios.has(query) ? "0" : query === reportTrafficQuery("uptime", 1) ? "1440" : "20.5"];
      return Response.json({ status: "success", data: { resultType: "vector",
        result: values.map(value => ({ metric: {}, value: value === "tuple-fixture" ? "x0" : [0, value] })) } });
    });
    const report = await buildReport({ base: "http://prometheus.invalid", period });
    const row = report.slos.find(r => r.id === "availability");
    assert.equal(row.met, null);
    assert.equal(row.measured, null);
    assert.equal(row.budgetUsed, null);
    assert.equal(row.events, kind === "traffic" ? null : 20.5);
    assert.ok(report.slos.filter(r => r.id !== "availability").every(r => r.met === true));
    assert.match(toMarkdown(report), /Requests succeed \| 99\.9% \| no data \| no data \| No data/);
  });
}

test("CLI exits 2 for an impossible bad ratio instead of printing over 100% availability", async t => {
  const ratios = new Set(SLOS.map(s => reportQuery(s.id, 1)));
  const server = http.createServer((req, res) => {
    const query = new URL(req.url, "http://fixture.invalid").searchParams.get("query");
    const value = query === reportQuery("availability", 1) ? "-0.01"
      : ratios.has(query) ? "0" : query === reportTrafficQuery("uptime", 1) ? "1440" : "20.5";
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ status: "success", data: { resultType: "vector",
      result: [{ metric: {}, value: [0, value] }] } }));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const script = new URL("../src/slo-report.js", import.meta.url).pathname;
  const child = spawn(process.execPath, [script, "--days", "1", "--json"], {
    env: { PATH: process.env.PATH, PROMETHEUS_URL: `http://127.0.0.1:${server.address().port}` },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  assert.equal(code, 2, stderr);
  assert.equal(JSON.parse(stdout).slos.find(r => r.id === "availability").met, null);
});
