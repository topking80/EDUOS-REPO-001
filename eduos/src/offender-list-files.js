// VISIT-01: which states publish their offender list as one file, and how the file is read (src/offender-lists.js fetches it).
//
// Add a state only when its own agency publishes the whole list at a fixed address with no sign-in, form or human
// check, and its terms allow an automatic copy (docs/VISIT-01-FRONT-OFFICE-VISITORS-REQUIREMENTS.md, section 11).
import { parseCsv } from "./csv.js";

export const OFFENDER_SOURCES = {
  GA: { name: "Georgia", agency: "Georgia Bureau of Investigation", url: "https://state.sor.gbi.ga.gov/SORT_PUBLIC/sor.csv" },
};
export const MAX_BYTES = 64 * 1024 * 1024;
const BIRTH = ["YEAR OF BIRTH", "BIRTH YEAR", "DATE OF BIRTH", "BIRTH DATE", "DOB"];
const unreadable = message => Object.assign(new Error(message), { unreadable: true });

/** The people in a state's CSV file: [{ name, birthYear }]. Throws when the file isn't a list of names. */
export function parseOffenderCsv(text) {
  let table;
  try { table = parseCsv(text, MAX_BYTES).map(r => r.values); } catch (e) { throw unreadable(e.message); }
  const header = (table.shift() || []).map(c => c.trim().toUpperCase().replace(/[\s_]+/g, " "));
  const at = name => header.indexOf(name), whole = at("NAME"), last = at("LAST NAME"), first = at("FIRST NAME"), middle = at("MIDDLE NAME"), born = header.findIndex(c => BIRTH.includes(c));
  if (whole < 0 && (last < 0 || first < 0)) throw unreadable("no name column");
  const tidy = s => (s || "").replace(/\s*,\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, 200);
  const people = new Map();
  for (const row of table) {
    const name = tidy(whole >= 0 ? row[whole] : `${row[last] || ""}, ${row[first] || ""} ${row[middle] || ""}`);
    if ((name.match(/\p{L}/gu) || []).length < 2) continue;
    const year = Number(/(?:18|19|20)\d\d/.exec(row[born] || "")?.[0]);
    const birthYear = year >= 1880 ? year : null;
    people.set(`${name}|${birthYear}`, { name, birthYear });
  }
  if (!people.size) throw unreadable("no names");
  return [...people.values()];
}
