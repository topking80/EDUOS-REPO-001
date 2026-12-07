// OPS-11 slice 3b: the missing-child job (db/257). Detection never waits for a
// staff action: each run opens the alerts that are due (a program or trip child
// with no check-in 15 minutes after the start, school time), tells the child's
// parents and the activity's staff, and, if the child is still unaccounted for
// 15 minutes after that (or a parent answers unknown_whereabouts), tells the
// school's principal and vice principals. Every notice is neutral: no name and
// no reason in the text; the details stay in EduOS. Each stamp and its notice
// are one transaction, so a notice is sent once, or not stamped.
//
//   MISSING_CHILD_INTERVAL_SECONDS   how often the API runs it (default 60; 0 = off, e.g. when cron runs it)
import { pool } from "./db.js";
import { config } from "./config.js";
import { enqueueNotifications } from "./notify.js";

const TEXT = {
  notify: ["Please check EduOS", "Open EduOS for an update about your child's activity today."],
  escalate: ["An activity needs attention", "Open EduOS to see an activity that needs attention at your school."]
};

// asOf is injectable so tests do not depend on the wall clock.
export async function runMissingChildSweep({ db = pool, asOf = new Date(), limit = 200 } = {}) {
  const out = { notified: 0, escalated: 0, skipped: 0, errors: 0 };
  const due = (await db.query("SELECT * FROM eduos_missing_child_due($1::timestamptz, $2)", [asOf, limit])).rows;
  for (const d of due) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.district_id', $1, true)", [d.district_id]);
      const who = (await client.query("SELECT school_id, user_id FROM eduos_missing_child_stage($1, $2, $3)", [d.district_id, d.alert_id, d.stage])).rows;
      if (who.length) {
        await enqueueNotifications(client, { districtId: d.district_id, schoolId: who[0].school_id, recipients: who.map(r => r.user_id), kind: "pickup",
          title: TEXT[d.stage][0], body: TEXT[d.stage][1], refType: "activity_missing_alert", refId: d.alert_id });
        out[d.stage === "notify" ? "notified" : "escalated"]++;
      } else out.skipped++;
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      out.errors++;
      console.error("missing-child sweep failed", { alert: d.alert_id, message: e.message });
    } finally { client.release(); }
  }
  return out;
}

let running = false;
export function startMissingChildSweep() {
  if (!config.missingChildIntervalSeconds) return null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runMissingChildSweep().catch(e => console.error("missing-child sweep failed", { message: e.message })).finally(() => { running = false; });
  }, config.missingChildIntervalSeconds * 1000);
  timer.unref?.();
  return timer;
}
