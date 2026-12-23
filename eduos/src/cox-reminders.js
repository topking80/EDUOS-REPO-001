import { config } from "./config.js";
import { pool } from "./db.js";
import { enqueueNotifications } from "./notify.js";

async function enqueue(client, groups) {
  for (const { district_id: districtId, school_id: schoolId, recipients } of groups) {
    await client.query("SELECT set_config('app.district_id',$1,true)", [districtId]);
    await enqueueNotifications(client, { districtId, schoolId, recipients, kind: "message",
      title: "Classroom Exchange", body: "Open Classroom Exchange in EduOS for an update.", refType: "classroom_exchange" });
  }
}

// Last step before commit. Never carry the initiating session into another district.
export async function notifyCoxCommand(client, actor, commandId) {
  await client.query(`SELECT set_config('app.district_id','',true), set_config('app.school_id','',true),
    set_config('app.user_id','',true), set_config('app.role','',true), set_config('app.membership_role','',true),
    set_config('app.session_id','',true), set_config('app.viewer_id','',true)`);
  const { rows } = await client.query("SELECT * FROM eduos_cox_event_notices($1,$2,$3)",
    [actor.districtId, actor.userId, commandId]);
  await enqueue(client, rows);
}

export async function runCoxReminders({ db = pool, asOf = new Date() } = {}) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM eduos_cox_stage_reminders($1)", [asOf]);
    await enqueue(client, rows);
    await client.query("COMMIT");
    return { sent: rows.reduce((n, group) => n + group.recipients.length, 0) };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}

let running = false;
export function startCoxReminders() {
  if (!config.coxReminderIntervalSeconds) return null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runCoxReminders().catch(error => console.error("Classroom Exchange reminders failed", { code: error.code }))
      .finally(() => { running = false; });
  }, config.coxReminderIntervalSeconds * 1000);
  timer.unref?.();
  return timer;
}
