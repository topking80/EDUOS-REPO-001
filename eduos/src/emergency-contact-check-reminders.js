// SAFE-08 reminders reuse the OPS-04 owner job and neutral in-app notice.
import { pool } from "./db.js";
import { config } from "./config.js";
import { enqueueNotifications } from "./notify.js";

const TEXT = ["Please check EduOS", "Open EduOS to review an item."];

export async function runEmergencyContactCheckReminders({ db = pool, limit = 200 } = {}) {
  const out = { sent: 0, skipped: 0, errors: 0 };
  const due = (await db.query("SELECT * FROM eduos_contact_check_reminders_due($1)", [limit])).rows;
  for (const d of due) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.district_id',$1,true)", [d.district_id]);
      const who = (await client.query("SELECT school_id,user_id FROM eduos_contact_check_reminder_stage($1,$2)", [d.district_id,d.check_id])).rows;
      if (who.length) {
        await enqueueNotifications(client, { districtId: d.district_id, schoolId: who[0].school_id, recipients: [...new Set(who.map(r => r.user_id))], kind: "message",
          title: TEXT[0], body: TEXT[1], refType: "emergency_contact_check", refId: d.check_id });
        out.sent++;
      } else out.skipped++;
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      out.errors++;
      console.error("contact check reminders failed", { check: d.check_id, message: e.message });
    } finally { client.release(); }
  }
  return out;
}

let running = false;
export function startEmergencyContactCheckReminders() {
  if (!config.contactCheckReminderIntervalSeconds) return null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runEmergencyContactCheckReminders().catch(e => console.error("contact check reminders failed", { message: e.message })).finally(() => { running = false; });
  }, config.contactCheckReminderIntervalSeconds * 1000);
  timer.unref?.();
  return timer;
}
