// AUD-08 (finding 18): the upgrade guide's migration inventory drifted from db/
// for three migrations before anyone noticed, and nothing checked the Flutter
// version. These keep both in step with the package release.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { RELEASE, RELEASE_RE } from "./helpers/release.js";

const root = new URL("../", import.meta.url);
const read = p => readFileSync(new URL(p, root), "utf8");
const migrations = readdirSync(new URL("db/", root)).filter(f => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();

test("the upgrade guide's migration inventory matches db/", () => {
  const guide = read(`docs/UPGRADING-${RELEASE}.md`);
  const prose = guide.replace(/\s+/g, " ");
  const newest = migrations[migrations.length - 1];
  assert.match(prose, new RegExp(`\\*\\*${migrations.length} numbered migration files\\*\\*`), `guide must say **${migrations.length} numbered migration files**`);
  assert.ok(prose.includes(`\`${newest}\``), `guide must name the newest migration, ${newest}`);
  // Every migration from the first one the guide's table lists onward must be in the table.
  const listed = [...guide.matchAll(/^\| `(\d{3}_[a-z0-9_]+\.sql)` \|/gm)].map(m => m[1]);
  assert.ok(listed.length, "guide lists the post-release migrations in a table");
  for (const file of listed) assert.ok(migrations.includes(file), `guide lists ${file}, which is not in db/`);
  const missing = migrations.filter(f => f >= listed[0] && !listed.includes(f));
  assert.deepEqual(missing, [], "migrations missing from the guide's table");
});

test("the FIN-13c recovery instructions cover missing and nonfinite approval timestamps", () => {
  const row = read("docs/UPGRADING-37.7.4.md").split("\n").find(line => line.startsWith("| `319_"));
  assert.match(row ?? "", /missing or nonfinite timestamps/);
});

test("the Flutter app version names the package release", () => {
  const line = read("mobile/flutter/pubspec.yaml").split("\n").find(l => l.startsWith("version:"));
  assert.match(line ?? "", new RegExp(`^version: ${RELEASE_RE}\\+\\d+$`));
});

test("the Roku channel names the package release", () => {
  const manifest = read("clients/roku/src/manifest");
  const n = key => manifest.match(new RegExp(`^${key}_version=(\\d+)$`, "m"))?.[1];
  assert.equal(`${n("major")}.${n("minor")}.${n("build")}`, RELEASE, "clients/roku/src/manifest");
  const lock = JSON.parse(read("clients/roku/package-lock.json"));
  for (const v of [JSON.parse(read("clients/roku/package.json")).version, lock.version, lock.packages[""].version]) assert.equal(v, RELEASE);
});
