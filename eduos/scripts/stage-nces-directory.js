// Offline staging only. Never provisions tenants or writes to the database.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const SOURCE = "https://nces.ed.gov/ccd/Data/zip/ccd_lea_029_2425_w_1a_073025.zip";
const jurisdictions = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" "));

// Strict CSV parser supporting quoted fields, escaped quotes, and multiline values.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", state = "start";
  const push = () => { row.push(field); field = ""; state = "start"; };
  const finish = () => { push(); rows.push(row); row = []; };
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === "quoted") {
      if (c === '"' && text[i+1] === '"') { field += '"'; i++; }
      else if (c === '"') state = "closed";
      else field += c;
    } else if (c === ",") push();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i+1] === "\n") i++;
      finish();
    } else if (state === "closed") throw new Error("Unexpected character after closing quote");
    else if (c === '"') {
      if (state !== "start") throw new Error("Unexpected quote");
      state = "quoted";
    } else { field += c; state = "plain"; }
  }
  if (state === "quoted") throw new Error("Unterminated quoted field");
  if (row.length || field.length || state !== "start") finish();
  return rows;
}

export function stageDirectory(text, sourceSha256) {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error("Empty directory");
  const keys = header.map(x => x.trim().toUpperCase());
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate column");
  for (const key of ["LEAID","LEA_NAME","ST","ST_LEAID","SCHOOL_YEAR"]) {
    if (!keys.includes(key)) throw new Error("Missing required column: " + key);
  }
  const seen = new Set(), records = [], excluded = {};
  const counts = Object.fromEntries([...jurisdictions].sort().map(x => [x, 0]));
  for (const row of rows) {
    if (row.length === 1 && row[0] === "") continue;
    if (row.length !== keys.length) throw new Error("Invalid row width");
    const r = Object.fromEntries(keys.map((key,i) => [key,row[i].trim()]));
    if (r.SCHOOL_YEAR !== "2024-2025") throw new Error("Unexpected school year: " + r.SCHOOL_YEAR);
    if (!/^\d{7}$/.test(r.LEAID) || !r.LEA_NAME || !/^[A-Z]{2}$/.test(r.ST)) throw new Error("Invalid agency identity");
    if (seen.has(r.LEAID)) throw new Error("Duplicate LEAID: " + r.LEAID);
    seen.add(r.LEAID);
    if (!jurisdictions.has(r.ST)) { excluded[r.ST] = (excluded[r.ST] || 0) + 1; continue; }
    const optional = key => r[key] && !["-1","-2","-9","M","N","S"].includes(r[key]) ? r[key] : null;
    records.push({
      ncesLeaId: r.LEAID, stateLeaId: optional("ST_LEAID"), name: r.LEA_NAME, jurisdiction: r.ST,
      agencyType: optional("LEA_TYPE"), operationalStatus: optional("SY_STATUS") ?? optional("STATUS"),
      physicalAddress: { street: optional("LSTREET1"), street2: optional("LSTREET2"), city: optional("LCITY"), state: optional("LSTATE"), zip: optional("LZIP"), zip4: optional("LZIP4") },
      phone: optional("PHONE"), website: optional("WEBSITE"),
      reportingYear: r.SCHOOL_YEAR
    });
    counts[r.ST]++;
  }
  if (!records.length) throw new Error("No in-scope agency records");
  records.sort((a,b) => a.ncesLeaId.localeCompare(b.ncesLeaId));
  return { source: SOURCE, sourceSha256, reportingYear: "2024-2025", records, counts, excluded, missingJurisdictions: Object.keys(counts).filter(k => !counts[k]) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { input: { type: "string" }, output: { type: "string" } } });
    if (!values.input || !values.output) throw new Error("Use --input extracted.csv --output staging.json");
    const bytes = readFileSync(values.input);
    const staged = stageDirectory(new TextDecoder("utf-8", {fatal:true}).decode(bytes), createHash("sha256").update(bytes).digest("hex"));
    writeFileSync(values.output, JSON.stringify(staged, null, 2) + "\n", {flag:"wx"});
    console.log(JSON.stringify({ records: staged.records.length, counts: staged.counts, excluded: staged.excluded, missingJurisdictions: staged.missingJurisdictions }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
