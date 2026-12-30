import test from "node:test";
import assert from "node:assert/strict";
import { runSecurityCheck } from "../src/master-control/security-check.js";

const db = { query: async () => ({ rows: [] }) };

test("an empty audit and no alerts pass without a configured signing secret", async () => {
  const report = await runSecurityCheck(db, {});
  assert.deepEqual(report.alerts, []);
  assert.equal(report.page, false);
});

test("open incidents page only at high or critical severity", async () => {
  for (const severity of ["low", "moderate", "high", "critical"]) {
    const report = await runSecurityCheck({
      query: async sql => ({ rows: sql.includes("FROM incidents") ? [{ severity }] : [] })
    }, {});
    assert.equal(report.alerts[0].kind, "open_incident");
    assert.equal(report.page, ["high", "critical"].includes(severity));
  }
});

test("thrown, missing and malformed checks page without exposing errors", async () => {
  for (const query of [
    async () => { throw new Error("private"); },
    async () => ({}),
    async () => ({ rows: "" }),
    async sql => ({ rows: sql.includes("FROM incidents") ? [{ severity: "unknown" }] : [] })
  ]) {
    const report = await runSecurityCheck({ query }, {});
    assert.equal(report.page, true);
    assert.deepEqual(report.alerts, [{ severity: "critical", kind: "check_failed", detail: { check: "security_alerts" } }]);
  }
});

test("unreadable or invalid signing secrets page alongside existing findings", async () => {
  for (const env of [{ MC_POLICY_SIGNING_SECRET_FILE: "/missing/eduos-secret" }, { MC_POLICY_SIGNING_SECRET: "short" }]) {
    const report = await runSecurityCheck({
      query: async sql => ({ rows: sql.includes("GROUP BY actor") ? [{ actor: "op", n: 10 }] : [] })
    }, env);
    assert.deepEqual(report.alerts.map(a => a.kind), ["check_failed", "repeated_denials"]);
    assert.equal(report.alerts[0].severity, "critical");
    assert.equal(report.page, true);
  }
});
