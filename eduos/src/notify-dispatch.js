// 32.4.0: hand pending external notifications (email/SMS/push) to their
// adapters. Run as the migration OWNER role, like the retention job:
//   DATABASE_URL=<owner url> node src/notify-dispatch.js
//   docker compose --profile ops run --rm notify
// SMTP email and Twilio SMS require channel-specific verified recipient consent.
// Push (db/214) goes only to the person's active registered phones.
//
// Outcomes: delivered_at is set only when an adapter confirms delivery;
// "skipped" (dry run, channel off) is not a delivery. A temporary failure waits
// for next_attempt_at (exponential back-off) and becomes "failed" after
// MAX_ATTEMPTS; every attempt sets last_attempt_at.
//
// Leases (no transaction is open while an adapter works):
//   1. claim: a short transaction marks up to `batch` due rows with a fresh
//      lease_token and lease_expires_at, and commits;
//   2. send: each claimed row goes to its adapter with no transaction or row
//      lock held, so a slow sender can't tie up connections or block the rows;
//   3. settle: a short transaction records the outcome only if the row still
//      carries this lease (WHERE lease_token=$token), then clears the lease.
// A dispatcher that dies mid-batch leaves leases that run out after
// `leaseSeconds`; the next run claims those rows again. The adapter is handed
// the row id, which provider APIs can use as an idempotency key. SMTP has no
// standard idempotency contract, so ambiguous relay acceptance can still
// produce a duplicate if the dispatcher crashes before settling the row.
//
// Slow senders: a batch is claimed together but sent one row at a time, so a
// row's claim could run out while earlier rows are still being sent, and a
// second dispatcher could take it. So just before each send the dispatcher
// renews that row's lease (only if it still holds it; otherwise it skips the
// row), and every send is cut off at `sendTimeoutSeconds`, which must be well
// inside the lease: a row is never sent under a lease that can run out mid-send.
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./db.js";
import { adapterFor, attemptOutcome } from "./notify.js";

export async function dispatchPending({ db = pool, limit = 500, batch = 50, leaseSeconds = 120, sendTimeoutSeconds = Math.floor(leaseSeconds / 2),
  log = console.log, adapters = adapterFor } = {}) {
  if (!(sendTimeoutSeconds > 0 && sendTimeoutSeconds < leaseSeconds)) throw new Error("sendTimeoutSeconds must be above 0 and below leaseSeconds");
  const districts = (await db.query("SELECT id FROM districts WHERE status='active'")).rows;
  const tally = { handled: 0, accepted: 0, delivered: 0, skipped: 0, retrying: 0, failed: 0, lostLease: 0 };
  for (const d of districts) {
    for (let done = 0; done < limit;) {
      const token = crypto.randomUUID();
      const claimed = await inTx(db, d.id, c => c.query(
        `UPDATE notification_outbox o SET lease_token=$2, lease_expires_at=now()+make_interval(secs => $3::float8)
          WHERE o.id IN (SELECT id FROM notification_outbox
                          WHERE district_id=$1 AND status='pending' AND channel<>'in_app'
                            AND (next_attempt_at IS NULL OR next_attempt_at<=now())
                            AND (not_before IS NULL OR not_before<=now()) -- db/188 quiet hours
                            AND (lease_expires_at IS NULL OR lease_expires_at<=now())
                          ORDER BY created_at,id LIMIT $4 FOR UPDATE SKIP LOCKED)
          RETURNING o.id,o.channel,o.recipient_user_id,o.attempts,o.created_at`,
        [d.id, token, leaseSeconds, Math.min(batch, limit - done)]));
      const rows = claimed.rows.sort((a, b) => a.created_at - b.created_at || String(a.id).localeCompare(String(b.id)));
      if (!rows.length) break;
      for (const row of rows) {
        const adapter = adapters(row.channel);
        // Renew immediately before sending. For real SMTP, read the current
        // address/number and consent in this same short transaction so stale batch
        // claims cannot send after a contact change or an earlier opt-out.
        const renewed = await inTx(db, d.id, async c => {
          const lease = await c.query(
            `UPDATE notification_outbox SET lease_expires_at=now()+make_interval(secs => $3::float8)
              WHERE id=$1 AND lease_token=$2 AND lease_expires_at>now() AND status='pending' RETURNING id`,
            [row.id, token, leaseSeconds]);
          if (lease.rowCount && row.channel === "push" && (adapter.name === "native" || adapter.name === "relay")) {
            const devices = await c.query(
              `SELECT d.id,d.provider,d.token,d.environment,d.app_id AS "appId" FROM push_devices d JOIN users u ON u.id=d.user_id AND u.status='active'
                WHERE d.user_id=$1 AND d.district_id=$2 AND d.active
                  AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=d.user_id AND m.district_id=d.district_id AND m.status='active')
                ORDER BY d.updated_at DESC LIMIT 10`, [row.recipient_user_id, d.id]);
            return { ...lease, devices: devices.rows };
          }
          if (!lease.rowCount || !((row.channel === "email" && adapter.name === "smtp") || (row.channel === "sms" && adapter.name === "twilio"))) return lease;
          const contact = await c.query(
            `SELECT u.email,p.phone_e164,
                    coalesce(p.email_notifications_enabled,false) AS email_opted_in,
                    coalesce(p.sms_notifications_enabled,false) AS sms_opted_in,
                    p.phone_verified_at
               FROM users u LEFT JOIN user_preferences p ON p.user_id=u.id AND p.district_id=$2
              WHERE u.id=$1`, [row.recipient_user_id, d.id]);
          const person = contact.rows[0] || {};
          return { ...lease, recipientEmail: person.email || null, emailOptedIn: Boolean(person.email_opted_in),
            recipientPhone: person.phone_verified_at ? person.phone_e164 : null, smsOptedIn: Boolean(person.sms_opted_in) };
        });
        if (!renewed.rowCount) { done++; tally.lostLease++; continue; }
        let result, timer;
        const sendController = new AbortController();
        try {
          if (row.channel === "email" && adapter.name === "smtp" && !renewed.emailOptedIn) {
            result = { status: "skipped", note: "recipient has not opted in to email notifications" };
          } else if (row.channel === "sms" && adapter.name === "twilio" && !renewed.smsOptedIn) {
            result = { status: "skipped", note: "recipient has not opted in to SMS notifications" };
          } else {
            result = await Promise.race([
              adapter.send({ id: row.id, channel: row.channel, recipient_user_id: row.recipient_user_id,
                recipient_email: row.channel === "email" ? renewed.recipientEmail : undefined,
                recipient_phone: row.channel === "sms" ? renewed.recipientPhone : undefined,
                recipient_devices: row.channel === "push" ? (renewed.devices || []) : undefined }, log, { signal: sendController.signal }),
              new Promise((_, reject) => {
                timer = setTimeout(() => {
                  const error = new Error("no answer within " + sendTimeoutSeconds + " s");
                  // Stop the provider request before releasing its row lease.
                  sendController.abort(error);
                  reject(error);
                }, sendTimeoutSeconds * 1000);
                timer.unref?.();
              })
            ]);
          }
        } catch (e) { result = { status: "pending", note: String(e?.message || e).slice(0, 300) }; }
        finally { clearTimeout(timer); }
        const out = attemptOutcome(result, row.attempts);
        const settled = await inTx(db, d.id, c => c.query(
          `UPDATE notification_outbox SET status=$2, attempts=$3, last_error=$4, last_attempt_at=now(),
                  delivered_at=CASE WHEN $2='delivered' THEN now() END,
                  next_attempt_at=CASE WHEN $5::int IS NULL THEN NULL ELSE now()+make_interval(secs => $5::int) END,
                  lease_token=NULL, lease_expires_at=NULL
            WHERE id=$1 AND lease_token=$6`,
          [row.id, out.status, out.attempts, out.status === "delivered" ? null : out.note, out.retryInSeconds, token]));
        if (row.channel === "push" && Array.isArray(result?.dead) && result.dead.length)
          await inTx(db, d.id, c => c.query(`UPDATE push_devices SET active=false,inactive_reason='provider_unregistered',updated_at=now()
            WHERE district_id=$1 AND id=ANY($2::uuid[]) AND active`, [d.id, result.dead]));
        // A carrier STOP withdraws SMS consent: turn SMS off (keeping the consent date as history) for
        // the number this message went to, so a number changed meanwhile stays on. The recipient acted, so
        // they are the audit actor; the detail is IDs only.
        if (row.channel === "sms" && result?.optedOut === true && renewed.recipientPhone)
          await inTx(db, d.id, async c => {
            await c.query("SELECT set_config('app.user_id',$1,true)", [row.recipient_user_id]);
            await c.query(`WITH off AS (UPDATE user_preferences SET sms_notifications_enabled=false, updated_at=now()
                 WHERE user_id=$1 AND district_id=$2 AND sms_notifications_enabled AND phone_e164=$3 RETURNING user_id)
              INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,outcome,detail)
              SELECT $2, off.user_id,
                     coalesce((SELECT m.role FROM memberships m WHERE m.user_id=off.user_id AND m.district_id=$2
                                ORDER BY m.status='active' DESC, m.is_default DESC, m.id LIMIT 1), 'unknown'),
                     'notification.preference.carrier_opt_out','notification_preference',off.user_id::text,'success',
                     json_build_object('smsEnabled',false,'notificationId',$4::uuid)::text
                FROM off`, [row.recipient_user_id, d.id, renewed.recipientPhone, row.id]);
          });
        done++;
        if (!settled.rowCount) { tally.lostLease++; continue; }
        tally.handled++;
        tally[out.status === "pending" ? "retrying" : out.status]++;
      }
    }
  }
  return tally;
}

async function inTx(db, districtId, fn) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.district_id',$1,true)", [districtId]);
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  dispatchPending().then(t => { console.log(`notification dispatch: ${t.handled} handled (${t.accepted} provider-accepted, ${t.delivered} delivered, ${t.skipped} skipped, ${t.retrying} to retry, ${t.failed} failed${t.lostLease ? `, ${t.lostLease} lease lost` : ""})`); return pool.end(); })
    .catch(async e => { console.error(`notification dispatch failed: ${e.message}`); await pool.end(); process.exit(1); });
}
