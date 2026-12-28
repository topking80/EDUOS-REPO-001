// VISIT-01, the state offender list (db/422): the server's daily copy of a state's own public file.
//
// Runs only for a state some district's superintendent turned on. It asks the state for the same whole file every
// time, so nothing about a visitor, school or district is sent, and it keeps only each person's name and birth
// year. A failed, unreadable or suddenly short file leaves the last good copy in use and is shown as a problem.
import { pool } from "./db.js";
import { request } from "./integrations/http.js";
import { MAX_BYTES, OFFENDER_SOURCES, parseOffenderCsv } from "./offender-list-files.js";

async function fetchOffenderList(state) {
  const r = await request(OFFENDER_SOURCES[state].url, { headers: { accept: "text/csv, */*" }, options: { maxBytes: MAX_BYTES } });
  if (r.status !== 200) throw new Error(`the state answered ${r.status}`);
  return parseOffenderCsv(r.text);
}

/** One check: copy each list that is due. The database hands a due list to one server only. */
export async function sweepOffenderLists({ db = pool, fetchList = fetchOffenderList, log = console } = {}) {
  for (const { state } of (await db.query("SELECT eduos_offender_lists_due() AS state")).rows) {
    try { await db.query("SELECT eduos_offender_list_store($1,$2::jsonb)", [state, JSON.stringify(await fetchList(state))]); }
    catch (e) {
      log.error("State offender list not copied", { state, message: e.message });
      await db.query("SELECT eduos_offender_list_failed($1,$2)", [state, e.unreadable ? "unreadable" : "unreachable"]);
    }
  }
}
