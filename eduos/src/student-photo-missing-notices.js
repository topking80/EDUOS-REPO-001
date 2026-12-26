// PHOTO-01 slice 5: a weekly neutral in-app notice to a school's leaders when a student has no photo (db/326).
// Same shape as the SAFE-08 reminders. The notice names no student and does not mention photos.
import { pool } from "./db.js";
import { config } from "./config.js";
import { enqueueNotifications } from "./notify.js";

const TEXT = ["Please check EduOS", "Open EduOS to review an item."];

export async function runStudentPhotoMissingNotices({ db = pool, limit = 200 } = {}) {
  const out = { sent: 0, skipped: 0, errors: 0 };
  const due = (await db.query("SELECT * FROM eduos_photo_missing_due($1)", [limit])).rows;
  for (const d of due) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.district_id',$1,true)", [d.district_id]);
      const who = (await client.query("SELECT user_id FROM eduos_photo_missing_stage($1,$2)", [d.district_id, d.school_id])).rows;
      if (who.length) {
        await enqueueNotifications(client, { districtId: d.district_id, schoolId: d.school_id, recipients: [...new Set(who.map(r => r.user_id))], kind: "message",
          title: TEXT[0], body: TEXT[1], refType: "student_photo_missing", refId: d.school_id });
        out.sent++;
      } else out.skipped++;
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      out.errors++;
      console.error("student photo missing notices failed", { school: d.school_id, message: e.message });
    } finally { client.release(); }
  }
  return out;
}

let running = false;
export function startStudentPhotoMissingNotices() {
  if (!config.photoMissingNoticeIntervalSeconds) return null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runStudentPhotoMissingNotices().catch(e => console.error("student photo missing notices failed", { message: e.message })).finally(() => { running = false; });
  }, config.photoMissingNoticeIntervalSeconds * 1000);
  timer.unref?.();
  return timer;
}
