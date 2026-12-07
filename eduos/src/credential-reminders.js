// OPS-04 reminders (db/264): tells a staff member and their school's principal
// and vice principals when a live credential is 60 days or less from expiring,
// and again when it has expired. The notice is neutral: no credential kind and
// no name; the details stay in EduOS. Each stamp and its notice are one
// transaction, so a reminder is sent once, or not stamped.
//
//   CREDENTIAL_REMINDER_INTERVAL_SECONDS   how often the API runs it (default 3600; 0 = off, e.g. when cron runs it)
import { pool } from "./db.js";
import { config } from "./config.js";
import { enqueueNotifications } from "./notify.js";

const TEXT = ["Please check EduOS", "Open EduOS to see an item that needs attention."];

// asOf is injectable so tests do not depend on the wall clock.
export async function runCredentialReminders({ db = pool, asOf = new Date(), limit = 200 } = {}) {
  const out = { sent: 0, skipped: 0, errors: 0 };
  const due = (await db.query("SELECT * FROM eduos_credential_reminders_due($1::timestamptz, $2)", [asOf, limit])).rows;
  for (const d of due) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.district_id', $1, true)", [d.district_id]);
      const who = (await client.query("SELECT school_id, user_id FROM eduos_credential_reminder_stage($1, $2, $3)", [d.district_id, d.credential_id, d.stage])).rows;
      if (who.length) {
        await enqueueNotifications(client, { districtId: d.district_id, schoolId: who[0].school_id, recipients: who.map(r => r.user_id), kind: "message",
          title: TEXT[0], body: TEXT[1], refType: "staff_credential", refId: d.credential_id });
        out.sent++;
      } else out.skipped++;
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      out.errors++;
      console.error("credential reminders failed", { credential: d.credential_id, message: e.message });
    } finally { client.release(); }
  }
  return out;
}

let running = false;
export function startCredentialReminders() {
  if (!config.credentialReminderIntervalSeconds) return null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runCredentialReminders().catch(e => console.error("credential reminders failed", { message: e.message })).finally(() => { running = false; });
  }, config.credentialReminderIntervalSeconds * 1000);
  timer.unref?.();
  return timer;
}
