// The clock check against a local SNTP server whose clock is set ahead or
// behind ours: the offset it reports, a spoofed reply that doesn't answer our
// request, an unsynchronised server and one that never answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeTimeServer } from "./helpers/fake-time-server.js";
import { sntpQuery, checkClock, describeClock, validTimeServer, startClockMonitor } from "../src/clock-check.js";

test("time server names: a host or address with an optional port, nothing else", () => {
  for (const ok of ["pool.ntp.org", "time.cloudflare.com", "127.0.0.1:1234", "time-a.nist.gov", "::1", "[::1]:123"]) assert.ok(validTimeServer(ok), ok);
  for (const bad of ["", "ntp://pool.ntp.org", "pool.ntp.org:0", "pool.ntp.org:99999", "a b", "x".repeat(300)]) assert.equal(validTimeServer(bad), false, bad);
});

test("reports how far off this clock is, either way", async () => {
  for (const skew of [0, 90_000, -45_000]) {
    const t = await fakeTimeServer({ skewMs: skew });
    try {
      const { offsetMs } = await sntpQuery(t.server, { timeoutMs: 2000 });
      assert.ok(Math.abs(offsetMs - skew) < 250, `skew ${skew}: got ${offsetMs}`);
    } finally { await t.close(); }
  }
});

test("a clock off by more than the limit is not ok, and says what to do", async () => {
  const t = await fakeTimeServer({ skewMs: 60_000 });
  try {
    const c = await checkClock({ server: t.server, maxOffsetMs: 2000, timeoutMs: 2000 });
    assert.equal(c.ok, false);
    assert.match(describeClock(c), /60\.\d s behind .*Turn on time sync on the host/);
    const right = await checkClock({ server: t.server, maxOffsetMs: 120_000, timeoutMs: 2000 });
    assert.equal(right.ok, true);
  } finally { await t.close(); }
});

test("a reply that doesn't answer our request, an unsynchronised server, or silence: not checked, never 'right'", async () => {
  const spoof = await fakeTimeServer({ echo: false }), unsync = await fakeTimeServer({ leap: 3 }), silent = await fakeTimeServer({ silent: true });
  try {
    assert.deepEqual([(await checkClock({ server: spoof.server, timeoutMs: 400 })).ok, (await checkClock({ server: spoof.server, timeoutMs: 400 })).error], [null, "time_server_timeout"]);
    assert.deepEqual([(await checkClock({ server: unsync.server, timeoutMs: 1000 })).error], ["time_server_not_synchronised"]);
    const c = await checkClock({ server: silent.server, timeoutMs: 400 });
    assert.equal(c.ok, null);
    assert.match(describeClock(c), /Couldn't reach the time server/);
  } finally { await spoof.close(); await unsync.close(); await silent.close(); }
});

test("the monitor keeps the latest result and logs when the clock goes wrong", async () => {
  const t = await fakeTimeServer({ skewMs: 30_000 }), warnings = [];
  const m = startClockMonitor({ server: t.server, intervalMinutes: 0, maxOffsetMs: 2000, log: { warn: w => warnings.push(w), info: () => {} } });
  try {
    await m.ready;
    assert.equal(m.latest().ok, false);
    assert.equal(warnings.length, 1);
  } finally { m.stop(); await t.close(); }
});

test("an older clock check cannot overwrite a newer warning or emit a false recovery", async () => {
  const pending = [], warnings = [], infos = [];
  const check = () => new Promise(resolve => pending.push(resolve));
  const m = startClockMonitor({ server: "fixture.invalid", intervalMinutes: 0, check,
    log: { warn: w => warnings.push(w), info: i => infos.push(i) } });
  try {
    const newer = m.checkNow();
    const bad = { server: "fixture.invalid", ok: false, offsetMs: 30000, checkedAt: "2026-12-25T00:01:00.000Z" };
    const good = { ...bad, ok: true, offsetMs: 0, checkedAt: "2026-12-25T00:00:00.000Z" };
    pending[1](bad);
    await newer;
    assert.deepEqual(m.latest(), bad);
    pending[0](good);
    await m.ready;
    assert.deepEqual(m.latest(), bad);
    assert.equal(warnings.length, 1);
    assert.equal(infos.length, 0);
  } finally { m.stop(); }
});

test("overlapping clock checks log transitions against the last published result", async () => {
  const pending = [], warnings = [], infos = [];
  const check = () => new Promise(resolve => pending.push(resolve));
  const m = startClockMonitor({ server: "fixture.invalid", intervalMinutes: 0, check,
    log: { warn: w => warnings.push(w), info: i => infos.push(i) } });
  try {
    const next = m.checkNow();
    const bad = { server: "fixture.invalid", ok: false, offsetMs: 30000, checkedAt: "2026-12-25T00:00:00.000Z" };
    pending[0](bad);
    await m.ready;
    pending[1]({ ...bad, checkedAt: "2026-12-25T00:01:00.000Z" });
    await next;
    assert.equal(warnings.length, 1);
    const old = m.checkNow(), recovery = m.checkNow();
    const good = { ...bad, ok: true, offsetMs: 0, checkedAt: "2026-12-25T00:03:00.000Z" };
    pending[3](good);
    await recovery;
    pending[2]({ ...bad, checkedAt: "2026-12-25T00:02:00.000Z" });
    await old;
    assert.deepEqual(m.latest(), good);
    assert.equal(warnings.length, 1);
    assert.equal(infos.length, 1);
  } finally { m.stop(); }
});
