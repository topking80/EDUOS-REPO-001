// SEC-04 (2026-11-29 audit, High 3): grants live only in runtime_grants.template.sql.
// Migrations up to 194 also granted straight to a role literally named eduos_app;
// the template now revokes everything from the runtime role first, and migrate.js
// strips a stray eduos_app that isn't the runtime role. New migrations grant nothing.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const FIRST_CLEAN = 195;
const migrations = fs.readdirSync("db").filter(f => /^\d{3}_.+\.sql$/.test(f));

it("no migration from 195 on names the runtime role or grants to it", () => {
  const bad = migrations.filter(f => Number(f.slice(0, 3)) >= FIRST_CLEAN)
    .filter(f => /\beduos_app\b|\bGRANT\b[^;]*\bTO\b/i.test(fs.readFileSync(`db/${f}`, "utf8").replace(/--[^\n]*/g, "")));
  assert.deepEqual(bad, [], "put grants in db/runtime_grants.template.sql instead");
});

it("the template starts from nothing for the runtime role", () => {
  const t = fs.readFileSync("db/runtime_grants.template.sql", "utf8");
  const firstGrant = t.search(/^GRANT /m);
  for (const kind of ["TABLES", "SEQUENCES", "FUNCTIONS"]) {
    const at = t.indexOf(`REVOKE ALL ON ALL ${kind} IN SCHEMA public FROM eduos_app;`);
    assert.ok(at >= 0 && at < firstGrant, `REVOKE ALL ON ALL ${kind} … FROM eduos_app comes before the first GRANT`);
  }
});

it("migrate.js strips a stray eduos_app role that isn't the runtime role", () => {
  const m = fs.readFileSync("src/migrate.js", "utf8");
  assert.match(m, /appRole !== "eduos_app"[\s\S]{0,200}REVOKE ALL ON ALL TABLES IN SCHEMA public FROM eduos_app/);
});
