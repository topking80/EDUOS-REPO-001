// B1: every function a migration creates has a fixed search_path, and a new
// function (not CREATE OR REPLACE, which keeps its privileges) is revoked from
// PUBLIC in the same file. Semgrep can't pair statements, so this is a test.
// Migrations up to 207 predate the rule; the template still revokes EXECUTE on
// every function from PUBLIC, and every SECURITY DEFINER there has a fixed path.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const FIRST_CHECKED = 208;

function functionProblems(source) {
  const sql = source.replace(/--[^\n]*/g, "");
  const problems = [];
  for (const m of sql.matchAll(/\bCREATE\s+(OR\s+REPLACE\s+)?FUNCTION\s+([\w.]+)\s*\([\s\S]*?\bAS\s+\$\w*\$/gi)) {
    const [header, replace, name] = m;
    if (!/\bSET\s+search_path\s*(=|\bTO\b)/i.test(header)) problems.push(`${name}: no SET search_path`);
    const revoked = new RegExp(String.raw`\bREVOKE\s+ALL\s+ON\s+FUNCTION\b[^;]*\b${name}\s*\([^;]*\bFROM\s+PUBLIC\b`, "i").test(sql);
    if (!replace && !revoked) problems.push(`${name}: no REVOKE ALL ON FUNCTION … FROM PUBLIC`);
  }
  return problems;
}

it("the check catches a missing search_path or REVOKE, and passes a correct function", () => {
  const ok = `CREATE FUNCTION f(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp AS $$ SELECT true $$;
    REVOKE ALL ON FUNCTION f(uuid), g(uuid) FROM PUBLIC;`;
  assert.deepEqual(functionProblems(ok), []);
  assert.deepEqual(functionProblems(ok.replace(/SET search_path[^A]*/, "")), ["f: no SET search_path"]);
  assert.deepEqual(functionProblems(ok.replace(/REVOKE[^;]*;/, "")), ["f: no REVOKE ALL ON FUNCTION … FROM PUBLIC"]);
  assert.deepEqual(functionProblems(ok.replace(/REVOKE[^;]*;/, "-- REVOKE ALL ON FUNCTION f(uuid) FROM PUBLIC;")),
    ["f: no REVOKE ALL ON FUNCTION … FROM PUBLIC"], "a commented-out REVOKE doesn't count");
  assert.deepEqual(functionProblems(ok.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION").replace(/REVOKE[^;]*;/, "")), [],
    "a replaced function keeps its privileges");
  assert.deepEqual(functionProblems(`CREATE FUNCTION t() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RETURN NEW; END $fn$;`),
    ["t: no SET search_path", "t: no REVOKE ALL ON FUNCTION … FROM PUBLIC"]);
});

it(`every function in migrations from ${FIRST_CHECKED} on has a fixed search_path and is revoked from PUBLIC`, () => {
  const bad = fs.readdirSync("db").filter(f => /^\d{3}_.+\.sql$/.test(f) && Number(f.slice(0, 3)) >= FIRST_CHECKED)
    .flatMap(f => functionProblems(fs.readFileSync(`db/${f}`, "utf8")).map(p => `${f}: ${p}`));
  assert.deepEqual(bad, []);
});
