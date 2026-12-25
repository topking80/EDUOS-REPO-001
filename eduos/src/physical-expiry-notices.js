// ATH-07 (db/400): 30 days before a sports physical expires, the learner's guardians and the school's nurse, and its
// athletic trainer for a current athlete, are told once. The words are the ones agreed in the requirements (section 8):
// a first name and a date, no condition. Email, text and push carry only the generic line (src/notify.js).
// The stamps and their notices are one transaction, so a notice is sent once, or not stamped.
//
//   PHYSICAL_EXPIRY_NOTICE_INTERVAL_SECONDS   how often the API runs it (default 3600; 0 = off, e.g. when cron runs it)
import { pool } from "./db.js";
import { config } from "./config.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";
import { plainDay } from "./sports-eligibility.js";

registerNotificationKind("health");

// asOf is injectable so tests do not depend on the wall clock.
export async function runPhysicalExpiryNotices({ db = pool, asOf = new Date(), limit = 200 } = {}) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const due = (await client.query("SELECT s.*, s.expires_on::text AS day FROM eduos_physical_expiry_stage($1::timestamptz, $2) s", [asOf, limit])).rows;
    for (const d of due) {
      await client.query("SELECT set_config('app.district_id', $1, true)", [d.district_id]);
      await enqueueNotifications(client, { districtId: d.district_id, schoolId: d.school_id, recipients: d.recipients, kind: "health",
        title: "Sports clearance", body: `${d.first_name || "A learner"}'s sports physical expires on ${plainDay(d.day)}.`,
        refType: "sports_clearance", refId: d.clearance_id });
    }
    await client.query("COMMIT");
    return { sent: due.length };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { client.release(); }
}

let running = false;
export function startPhysicalExpiryNotices() {
  if (!config.physicalExpiryNoticeIntervalSeconds) return null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runPhysicalExpiryNotices().catch(e => console.error("physical expiry notices failed", { code: e.code })).finally(() => { running = false; });
  }, config.physicalExpiryNoticeIntervalSeconds * 1000);
  timer.unref?.();
  return timer;
}
