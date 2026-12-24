// HSP-10 reminders (db/397): tells the person a private-school credential belongs to, and the school's administrators and
// HR representatives, when an approved credential is 60 days or less from expiring, and again when it has expired. A private
// school has no district outbox, so the notice is in the app only (ps_notices, GET /api/private-school/notices). It is
// neutral, as OPS-04's (src/credential-reminders.js): no credential kind, number or name. Each stamp and its notices are one
// statement, so a reminder is sent once, or not stamped. Each run also deletes notices older than 90 days.
//
//   PS_CREDENTIAL_REMINDER_INTERVAL_SECONDS   how often the API runs it (default 3600; 0 = off, e.g. when cron runs it)
import { pool } from "./db.js";
import { config } from "./config.js";

// asOf is injectable so tests do not depend on the wall clock (retention always uses the database clock).
export async function runPsCredentialReminders({ db = pool, asOf = new Date(), limit = 200 } = {}) {
  const out = { sent: 0, skipped: 0, errors: 0, removed: 0 };
  out.removed = (await db.query("SELECT eduos_ps_notices_expire() AS n")).rows[0].n;
  const due = (await db.query("SELECT * FROM eduos_ps_credential_reminders_due($1::timestamptz, $2)", [asOf, limit])).rows;
  for (const d of due) {
    try {
      const n = (await db.query("SELECT eduos_ps_credential_reminder_stage($1, $2) AS n", [d.credential_id, d.stage])).rows[0].n;
      if (n) out.sent++; else out.skipped++;
    } catch (e) {
      out.errors++;
      console.error("private-school credential reminders failed", { credential: d.credential_id, message: e.message });
    }
  }
  return out;
}

let running = false;
export function startPsCredentialReminders() {
  if (!config.psCredentialReminderIntervalSeconds) return null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runPsCredentialReminders().catch(e => console.error("private-school credential reminders failed", { message: e.message })).finally(() => { running = false; });
  }, config.psCredentialReminderIntervalSeconds * 1000);
  timer.unref?.();
  return timer;
}
