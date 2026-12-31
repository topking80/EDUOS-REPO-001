// CI-only projection of a synthetic restore report. Never publish raw dump/manifest
// data or arbitrary strings (including table names or error messages).
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const names = ["dump", "checksum", "archive", "districtArchive", "manifest",
  "populatedDistricts", "connect", "differentSource", "roles", "headroom",
  "createNewDatabase", "target", "empty", "restore", "migrations", "counts",
  "forcedRls", "constraints", "indexes", "grants", "districtIsolation",
  "districtTables", "crossDistrictWrite"];

const number = n => Number.isSafeInteger(n) && n >= 0;
const require = ok => { if (!ok) throw new Error("invalid drill report"); };
export function sanitize(report, outcome) {
  require(["success", "failure"].includes(outcome));
  require(report && typeof report.ok === "boolean" && typeof report.created === "boolean" &&
    number(report.ms) && report.checks && typeof report.checks === "object" &&
    !Array.isArray(report.checks));
  require(report.ok === (outcome === "success"));
  require(!report.ok || (report.created && report.headroom && report.isolation &&
    ["dumpBytes", "sourceDatabaseBytes", "databaseBytes"].every(key => number(report[key]))));
  const result = { ok: report.ok, created: report.created, ms: report.ms, checks: {} };
  for (const name of names) {
    const entry = report.checks[name];
    if (entry === undefined) {
      require(!report.ok);
      continue;
    }
    require(entry && typeof entry.ok === "boolean" && number(entry.ms));
    require(!report.ok || entry.ok);
    result.checks[name] = { ok: entry.ok, ms: entry.ms };
  }
  require(Object.keys(result.checks).length > 0);
  for (const key of ["dumpBytes", "sourceDatabaseBytes", "databaseBytes"]) {
    if (report[key] !== undefined) {
      require(number(report[key]));
      result[key] = report[key];
    }
  }
  if (report.headroom !== undefined) {
    const h = report.headroom;
    require(h && typeof h.ok === "boolean" && (!report.ok || h.ok) && number(h.neededBytes) &&
      number(h.minFreeBytes) && number(h.minFreeInodes) && Array.isArray(h.volumes));
    result.headroom = { ok: h.ok, neededBytes: h.neededBytes,
      minFreeBytes: h.minFreeBytes, minFreeInodes: h.minFreeInodes,
      volumes: h.volumes.map(v => {
        require(v && number(v.freeBytes) && (v.freeInodes === null || number(v.freeInodes)));
        return { freeBytes: v.freeBytes, freeInodes: v.freeInodes };
      }) };
  }
  if (report.isolation !== undefined) {
    const i = report.isolation;
    require(i && number(i.checked) && number(i.withRows) && i.withRows <= i.checked &&
      Array.isArray(i.runtimeCannotRead) && Array.isArray(i.notForced));
    result.isolation = { checked: i.checked, withRows: i.withRows,
      runtimeCannotReadCount: i.runtimeCannotRead.length, notForcedCount: i.notForced.length };
  }
  return result;
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? "")) {
  const [source, destination, outcome] = process.argv.slice(2);
  try {
    let raw;
    try { raw = await readFile(source, "utf8"); }
    catch (error) {
      // A snapshot or preflight failure can occur before a report exists.
      if (outcome !== "failure" || error.code !== "ENOENT") throw error;
    }
    if (raw !== undefined) {
      await writeFile(destination, JSON.stringify(sanitize(JSON.parse(raw), outcome)) + "\n",
        { flag: "wx", mode: 0o600 });
    }
  } catch {
    console.error("Synthetic restore report unavailable or invalid; no raw evidence uploaded.");
    process.exitCode = 1;
  }
}
