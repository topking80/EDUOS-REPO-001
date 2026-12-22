import { test } from "node:test";
import assert from "node:assert/strict";
import { baseEnv } from "./integration/harness.js";

Object.assign(process.env, baseEnv({ DATABASE_URL: "postgres://localhost/test",
  COX_REMINDER_INTERVAL_SECONDS: "0", NOTIFY_EMAIL_ADAPTER: "log" }));
const { runCoxReminders, startCoxReminders, notifyCoxCommand } = await import("../src/cox-reminders.js");

test("command dispatch clears actor context and sends fixed copy under each recipient district", async () => {
  const calls = [];
  const client = { async query(sql, args) {
    calls.push({ sql, args });
    return { rows: ["one","two"].map(d => ({ district_id: d, school_id: null, recipients: [d + "-staff"] })) };
  } };
  await notifyCoxCommand(client, { districtId: "one", userId: "private" }, "key");
  assert.match(calls[0].sql, /'app.user_id',''/);
  for (const [i, d] of [[2,"one"],[4,"two"]]) {
    assert.match(calls[i].sql, /app.district_id/);
    assert.deepEqual(calls[i].args, [d]);
    const { args } = calls[i+1];
    assert.deepEqual(args[0], [d,d]);
    assert.deepEqual(args[2], [d+"-staff",d+"-staff"]);
    assert.deepEqual(args[3], ["in_app","email"]);
    assert.deepEqual(args[6], ["Open Classroom Exchange in EduOS for an update.",null]);
    assert.deepEqual(args[8], [null,null]);
    assert.doesNotMatch(JSON.stringify(args), /private|key|pickup|dispute/i);
  }
});

test("disabled timer stays off and failed outbox writes roll back reminder stamps", async () => {
  assert.equal(startCoxReminders(), null);
  const calls = [];
  const client = { async query(sql) {
    calls.push(sql);
    if (sql.includes("INSERT INTO notification_outbox")) throw new Error("outbox unavailable");
    return { rows: [{ district_id: "one", recipients: ["staff"] }] };
  }, release() { calls.push("release"); } };
  await assert.rejects(runCoxReminders({ db: { connect: async () => client } }), /outbox unavailable/);
  assert.deepEqual(calls.slice(-2), ["ROLLBACK","release"]);
});
