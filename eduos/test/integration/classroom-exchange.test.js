import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";
import { CHROME, Page, startChrome } from "../browser/cdp.js";

const BASE = "/api/classroom-exchange";
const lotData = { title: "Classroom book set", category: "books", condition: "good", ownership: "school", quantity: 25, authorized: true };
const t2 = "a0000000-0000-4000-8000-0000000002a1";
const t3 = "a0000000-0000-4000-8000-0000000002a2";
const s3 = "53000000-0000-4000-8000-0000000002a3";
const outside = "a0000000-0000-4000-8000-0000000002a4";
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };

describe("COX-01 Classroom Exchange", { skip: !PG_URL, concurrency: false }, () => {
  let db, idp, server, admin;
  const sessions = {};
  const as = who => client(server.base, sessions[who]);
  const home = async who => ok(await as(who)("GET", BASE));
  const command = (who, suffix, extras = {}) => as(who)("POST", BASE + suffix, { commandId: randomUUID(), ...extras });
  const make = (who = "t1", lot = lotData) => command(who, "/lots", { lot });
  const advance = (who, lot, action, extra) => command(who, `/lots/${lot}/${action}`, extra);
  const claim = (who, id, action) => command(who, `/claims/${id}/${action}`);
  const setup = (who, school, enabled = true) => as(who)("PUT", `${BASE}/schools/${school}`, { enabled });
  const toggle = (who, school, networkEnabled = true) =>
    as(who)("PUT", `${BASE}/schools/${school}`, { enabled:true, networkEnabled });
  const review = (actor, id, decision, commandId=randomUUID()) =>
    command(actor, `/pickup-reviews/${id}`, {decision,commandId});
  const resolve = (actor, id, resolution="release_lot", commandId=randomUUID()) =>
    command(actor, `/pickup-reviews/${id}/resolve`, {resolution,commandId});
  const pendingPickup = async (actor, id) => (await home(actor)).pickupReview.find(x => x.claimId === id);
  const custody = async id => (await admin.query(`SELECT c.status AS claim, l.status AS lot, c.sender_ack, c.receiver_ack
    FROM classroom_exchange_claims c JOIN classroom_exchange_lots l ON l.id=c.lot_id WHERE c.id=$1`,[id])).rows[0];
  async function publish(title, networkKind) {
    const { id } = ok(await make("t1", { ...lotData, title, networkKind }), 201);
    ok(await advance("t1", id, "submit"));
    ok(await advance("p1", id, "approve"));
    return id;
  }
  function get(data, key, id) { return data[key].find(r => r.id === id); }

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ COX_REMINDER_INTERVAL_SECONDS: "0", OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO schools(id,district_id,name) VALUES($1,$2,'River School')",[s3,ID.d1]);
    for (const [key, id, district, school] of [["t2",t2,ID.d1,ID.s2],["t3",t3,ID.d1,s3],["outside",outside,ID.d2,ID.sd2]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)",[id,idp.issuer,key,`${key}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)",[id,district,school]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1","supt1b","supt2","p1","p2","t1","pa","pu","vp1","t2","t3","outside"]) {
      sessions[name] = await login(server.base,idp,name, { email: USERS[name]?.[2] ?? `${name}@test.invalid`, email_verified:true });
      assert.equal(sessions[name].status,303,name);
    }
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("defaults off and only a live district superintendent can enable their own schools", async () => {
    assert.deepEqual(await home("t1"),{enabled:false});
    for (const who of ["pa","pu","vp1"]) assert.equal((await as(who)("GET",BASE)).status,403);
    assert.equal((await fetch(server.base+BASE)).status,401);
    assert.equal((await make()).status,403);
    assert.equal((await setup("p1",ID.s1)).status,403);
    assert.equal((await setup("supt1",ID.sd2)).status,404);
    assert.ok((await home("supt1")).schools.every(s => !s.enabled));
    ok(await setup("supt1",ID.s1)); ok(await setup("supt1",ID.s2)); ok(await setup("supt1",s3)); ok(await setup("supt2",ID.sd2));
    const cs = await fetch(server.base+BASE+"/lots", { method:"POST", headers:{ cookie:sessions.t1.cookie, "content-type":"application/json" },
      body:JSON.stringify({ commandId:randomUUID(), lot:lotData }) });
    assert.equal(cs.status,403);
  });

  it("COX-04 routes once per command and reminds only eligible staff at each threshold", async () => {
    Object.assign(process.env, baseEnv({ DATABASE_URL: db.appUrl }));
    const { runCoxReminders } = await import("../../src/cox-reminders.js");
    const runtime = new pg.Pool({ connectionString: db.appUrl });
    const runAt = asOf => runCoxReminders({ db: runtime, asOf });
    const notices = async () => (await admin.query(`SELECT district_id,school_id,recipient_user_id,title,body,ref_id
      FROM notification_outbox WHERE ref_type='classroom_exchange' AND channel='in_app' ORDER BY created_at,id`)).rows;
    let seen = 0;
    async function expectRecipients(...ids) {
      const rows = (await notices()).slice(seen);
      seen += rows.length;
      assert.deepEqual(rows.map(r => r.recipient_user_id).sort(), ids.sort());
      for (const r of rows) {
        const remote = [outside,USERS.supt2[0]].includes(r.recipient_user_id);
        assert.equal(r.district_id, remote ? ID.d2 : ID.d1);
        assert.equal(r.school_id, idsOfLeaders.includes(r.recipient_user_id) ? null : remote ? ID.sd2 : ID.s1);
        assert.equal(r.title, "Classroom Exchange");
        assert.equal(r.body, "Open Classroom Exchange in EduOS for an update.");
        assert.equal(r.ref_id, null);
      }
    }
    const idsOfLeaders = [USERS.supt1[0],USERS.supt1b[0],USERS.supt2[0]];
    const principal = USERS.p1[0];
    try {
      ok(await toggle("supt1",ID.s1)); ok(await toggle("supt2",ID.sd2));
      const lot = ok(await make("t1",{ ...lotData, title: "Private local title", networkKind: "reading_books" }),201).id;
      const commandId = randomUUID();
      for (const result of await Promise.all([1,2].map(() => advance("t1",lot,"submit",{ commandId })))) ok(result);
      await expectRecipients(principal);
      ok(await advance("p1",lot,"approve"));
      await expectRecipients(USERS.t1[0]);
      const id = ok(await advance("outside",lot,"request"),201).id;
      await expectRecipients(principal);
      ok(await claim("p1",id,"reserve"));
      await expectRecipients(outside);
      const expiry = new Date("2040-01-03T00:00:00Z");
      await admin.query("UPDATE classroom_exchange_claims SET expires_at=$2 WHERE id=$1",[id,expiry]);
      const due = new Date(+expiry - 12*3600000);
      await runAt(new Date(+due-1)); await runAt(expiry);
      ok(await toggle("supt2",ID.sd2,false));
      await runAt(due);
      await expectRecipients();
      ok(await toggle("supt2",ID.sd2));
      await Promise.all([runAt(due),runAt(due)]);
      await runAt(due);
      await expectRecipients(principal,outside);
      ok(await claim("p1",id,"acknowledge"));
      await expectRecipients(outside,...idsOfLeaders);
      const { rows: [ack] } = await admin.query(`SELECT ceil(extract(epoch FROM at)*1000)::bigint AS ms
        FROM classroom_exchange_events WHERE target_id=$1 AND action='acknowledge'`,[id]);
      const stalled = Number(ack.ms)+24*3600000;
      await runAt(new Date(stalled-1));
      await expectRecipients();
      ok(await review("supt1",id,"contact_schools"));
      await expectRecipients(principal);
      await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1",[outside]);
      try {
        await runAt(new Date(stalled));
        await expectRecipients(USERS.supt2[0]);
      } finally { await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1",[outside]); }
      await runAt(new Date(stalled)); await runAt(new Date(stalled));
      await expectRecipients(outside);
      ok(await claim("outside",id,"acknowledge"));
      await expectRecipients(principal);
      await runAt(expiry);
      await expectRecipients();

      const second = await publish("More books","reading_books");
      const request = ok(await advance("outside",second,"request"),201).id;
      ok(await claim("p1",request,"reserve"));
      await expectRecipients(principal,USERS.t1[0],principal,outside);
      ok(await claim("outside",request,"cancel"));
      await expectRecipients(principal);
      const { rows: [cancelled] } = await admin.query("SELECT expires_at FROM classroom_exchange_claims WHERE id=$1",[request]);
      await runAt(new Date(+cancelled.expires_at-3600000));
      await expectRecipients();
      ok(await advance("outside",second,"request"),201);
      ok(await advance("p1",second,"withdraw"));
      await expectRecipients(principal,USERS.t1[0],outside);
    } finally {
      await runtime.end();
      ok(await toggle("supt1",ID.s1,false)); ok(await toggle("supt2",ID.sd2,false));
    }
  });

  it("COX-04 denies direct runtime access to stamps, dispatch and staff lookup", async () => {
    const runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    try {
      for (const name of ["pu","pa","supt2","p1"]) {
        await runtime.query("SELECT set_config('app.role',$1,false),set_config('app.user_id',$2,false),set_config('app.district_id',$3,false)",
          [USERS[name][3][0][2],USERS[name][0],name==="supt2" ? ID.d2 : ID.d1]);
        for (const sql of ["SELECT * FROM classroom_exchange_reminders","INSERT INTO classroom_exchange_reminders DEFAULT VALUES",
          "SELECT * FROM eduos_cox_staff(NULL,NULL,NULL)", "SELECT * FROM eduos_cox_stage_reminders(now())",
          "SELECT * FROM eduos_cox_event_notices(NULL,NULL,NULL)"]) {
          await assert.rejects(runtime.query(sql),{ code: "42501" });
        }
      }
    } finally { await runtime.end(); }
  });

  it("COX-02 reports every offering-school metric through the full lot lifecycle", async () => {
    const snapshot = async () => get(await home("supt1"),"schools",ID.s1);
    const keys = ["draftLots","pendingReviews","unreservedLots","activeReservations","awaitingConfirmation","completedTransfers","expiredReservations"];
    const baseline = await snapshot();
    const check = async (...delta) => {
      const current = await snapshot();
      for (const [i,key] of keys.entries()) assert.equal(current[key],baseline[key]+delta[i],key);
    };
    const item = ok(await make("t1"),201).id;
    await check(1,0,0,0,0,0,0);
    ok(await advance("t1",item,"submit"));
    await check(0,1,0,0,0,0,0);
    ok(await advance("p1",item,"approve"));
    await check(0,0,1,0,0,0,0);
    const a = ok(await advance("t2",item,"request"),201).id;
    ok(await claim("p1",a,"reserve"));
    await check(0,0,0,1,0,0,0);
    await admin.query("UPDATE classroom_exchange_claims SET expires_at=now()-interval '1 second' WHERE id=$1",[a]);
    await check(0,0,1,0,0,0,1);
    const b = ok(await advance("t2",item,"request"),201).id;
    ok(await claim("p1",b,"reserve"));
    await check(0,0,0,1,0,0,1);
    ok(await claim("p1",b,"acknowledge"));
    await check(0,0,0,0,1,0,1);
    ok(await claim("t2",b,"acknowledge"));
    await check(0,0,0,0,0,1,1);
    ok(await setup("supt1",ID.s1,false));
    try { await check(0,0,0,0,0,1,1); }
    finally { ok(await setup("supt1",ID.s1)); }
  });

  it("requires independent school review; browse exposes no person IDs or other districts’ lots", async () => {
    for (const invalid of [{price:3},{title:"https://example.test"},{title:"Student records"},{category:"chemicals"},{quantity:501},{authorized:false}])
      assert.equal((await make("t1",{...lotData,...invalid})).status,400,JSON.stringify(invalid));
    const key = randomUUID();
    const created = ok(await make("t1"),201).id;
    assert.equal(get(await home("t2"),"catalog",created),undefined);
    assert.equal((await advance("t2",created,"request")).status,404);
    ok(await advance("t1",created,"submit",{commandId:key}));
    ok(await advance("t1",created,"submit",{commandId:key}));
    assert.equal((await advance("t1",created,"withdraw",{commandId:key})).status,409);
    assert.equal((await advance("t1",created,"approve")).status,409);
    assert.equal((await advance("p2",created,"approve")).status,404);
    // Keep the review and browser commands off the shared principal’s account limit.
    const reviewer = randomUUID();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'reviewer','Release reviewer','reviewer@test.invalid')",[reviewer,idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'principal',true)",[reviewer,ID.d1,ID.s1]);
    sessions.reviewer = await login(server.base,idp,"reviewer",{email:"reviewer@test.invalid",email_verified:true});
    for (const reason of [undefined, null, "   ", "no", "x".repeat(501), 12])
      assert.equal((await advance("reviewer",created,"reject",{reason})).status,400);
    const refusal = {commandId:randomUUID(),reason:"Still needed in class"};
    ok(await advance("reviewer",created,"reject",refusal));
    ok(await advance("reviewer",created,"reject",refusal));
    assert.equal((await advance("reviewer",created,"reject",{...refusal,reason:"Changed reason"})).status,409);
    assert.equal((await advance("reviewer",created,"approve")).status,409);
    assert.equal((await advance("t2",created,"request")).status,404);
    assert.equal(get(await home("t1"),"listings",created).refusalReason,refusal.reason);
    assert.ok(!("refusalReason" in get(await home("reviewer"),"listings",created)));
    assert.equal(get(await home("t2"),"catalog",created),undefined);
    ok(await advance("t1",created,"edit",{lot:{...lotData,title:"Updated classroom book set"}}));
    ok(await advance("t1",created,"submit"));
    ok(await advance("reviewer",created,"approve"));
    assert.ok(!("refusalReason" in get(await home("t1"),"listings",created)));
    const visible=get(await home("t2"),"catalog",created);
    assert.equal(visible.title,"Updated classroom book set");
    assert.deepEqual(Object.keys(visible).sort(),["canRequest","category","condition","district","id","ownership","quantity","school","title"]);
    assert.equal(get(await home("outside"),"catalog",created),undefined);
    assert.equal((await advance("outside",created,"request")).status,404);
    const own = ok(await make("p1"),201).id;
    ok(await advance("p1",own,"submit"));
    assert.equal((await advance("p1",own,"approve")).status,409);
    ok(await advance("p1",own,"withdraw"));
    const events=await admin.query("SELECT action,refusal_reason FROM classroom_exchange_events WHERE result_id=$1 ORDER BY id",[created]);
    assert.equal(events.rows[2].refusal_reason,refusal.reason);
    assert.deepEqual(events.rows.map(e=>e.action),["create","submit","reject","edit","submit","approve"]);
  });

  it("serializes competing reservations and requires two distinct pickup acknowledgments", async () => {
    const item = await publish("Two school book request");
    const reqA = ok(await advance("t2",item,"request"),201).id, reqB = ok(await advance("t3",item,"request"),201).id;
    assert.equal((await advance("p2",item,"request")).status,409,"one open request per receiving school");
    assert.equal((await claim("p2",reqA,"reserve")).status,404);
    const results = await Promise.all([claim("p1",reqA,"reserve"),claim("p1",reqB,"reserve")]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const [winning, who, losing] = results[0].status===200 ? [reqA,"t2",reqB] : [reqB,"t3",reqA];
    assert.equal(get(await home("t2"),"catalog",item),undefined);
    assert.equal((await claim("outside",winning,"acknowledge")).status,404);
    ok(await claim("p1",winning,"acknowledge"));
    const oversight = get(await home("supt1"),"schools",ID.s1);
    assert.equal(oversight.awaitingConfirmation,1);
    assert.equal(oversight.activeReservations,0);
    const queue = (await home("supt1")).pickupReview;
    const pending = queue.find(x => x.claimId === winning);
    assert.deepEqual(pending, {claimId:winning, offeringSchoolId:ID.s1,
      receivingSchoolId:who==="t2"?ID.s2:s3, confirmedSide:"offering",
      crossDistrict:false, participationPaused:false, latestDecision:null, ownResolution:null, awaitingOtherDistrict:false});
    assert.ok(!(await home("supt2")).pickupReview.some(x=>x.claimId===winning));
    assert.equal((await home(who)).pickupReview,undefined);
    const reviewKey = randomUUID();
    assert.equal((await review("p1",winning,"disputed")).status,403);
    assert.equal((await review("supt2",winning,"disputed")).status,404);
    assert.equal((await review("supt1",winning,"release_lot")).status,400);
    ok(await review("supt1",winning,"disputed",reviewKey));
    ok(await review("supt1",winning,"disputed",reviewKey));
    assert.equal((await review("supt1",winning,"awaiting_evidence",reviewKey)).status,409);
    assert.equal((await review("supt1",losing,"disputed")).status,409);
    const reviewEvents = (await admin.query("SELECT action FROM classroom_exchange_events WHERE target_id=$1 AND action LIKE 'pickup_review_%'",[winning])).rows;
    assert.deepEqual(reviewEvents,[{action:"pickup_review_disputed"}]);
    assert.equal(get(await home(who),"requests",winning).status,"reserved");
    assert.equal(get(await home("supt2"),"schools",ID.s1),undefined);
    assert.equal((await home("t2")).schools,undefined);

    assert.equal(get(await home(who),"requests",winning).status,"reserved");
    assert.ok(!("expiresAt" in get(await home(who),"requests",winning)),"a partly acknowledged pickup must not expire");
    assert.equal((await claim("p1",winning,"acknowledge")).status,409);
    assert.equal((await claim(who,winning,"cancel")).status,409);
    ok(await claim(who,winning,"acknowledge"));
    assert.equal(get(await home(who),"requests",winning).status,"transferred");
    assert.ok(!(await home("supt1")).pickupReview.some(x=>x.claimId===winning));
    assert.equal((await review("supt1",winning,"awaiting_evidence")).status,409);
    assert.equal((await resolve("supt1b",winning)).status,409);
    assert.equal((await claim("p1",losing,"reserve")).status,409);
    const row=(await admin.query("SELECT sender_ack,receiver_ack FROM classroom_exchange_claims WHERE id=$1",[winning])).rows[0];
    assert.notEqual(row.sender_ack,row.receiver_ack);
  });

  it("releases unconfirmed expired or cancelled reservations, and denies paused or revoked staff", async () => {
    const item=await publish("Reusable classroom furniture");
    const a=ok(await advance("t2",item,"request"),201).id;
    ok(await claim("p1",a,"reserve"));
    await admin.query("UPDATE classroom_exchange_claims SET expires_at=now()-interval '1 second' WHERE id=$1",[a]);
    assert.equal(get(await home("t2"),"requests",a).status,"expired");
    assert.equal((await claim("t2",a,"acknowledge")).status,409);
    assert.equal(get(await home("t3"),"catalog",item).canRequest,true);
    const b=ok(await advance("t2",item,"request"),201).id;
    ok(await claim("p1",b,"reserve")); ok(await claim("t2",b,"cancel"));
    assert.equal(get(await home("t3"),"catalog",item).canRequest,true);
    ok(await setup("supt1",ID.s1,false));
    assert.equal(get(await home("t2"),"catalog",item),undefined);
    assert.equal((await advance("t2",item,"request")).status,404);
    ok(await setup("supt1",ID.s1));
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND school_id=$2",[t3,s3]);
    try {
      assert.ok([401,403].includes((await advance("t3",item,"request")).status));
    } finally { await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1 AND school_id=$2",[t3,s3]); }
    await admin.query("UPDATE schools SET status='inactive' WHERE id=$1",[s3]);
    try {
      assert.deepEqual(await home("t3"),{enabled:false});
      assert.equal((await setup("supt1",s3)).status,404);
    } finally { await admin.query("UPDATE schools SET status='active' WHERE id=$1",[s3]); }
    assert.deepEqual(await home("t3"),{enabled:false});
    ok(await setup("supt1",s3));
    const runtime=new pg.Client(db.appUrl); await runtime.connect();
    try {
      for (const table of ["classroom_exchange_schools","classroom_exchange_lots","classroom_exchange_claims","classroom_exchange_events"])
        await assert.rejects(runtime.query(`SELECT * FROM ${table}`),{code:"42501"});
      await assert.rejects(runtime.query("SELECT eduos_cox_resolve_pickup(gen_random_uuid(),gen_random_uuid(),'release_lot')"),{code:"42501"});
      await assert.rejects(runtime.query("SELECT eduos_cox_command('create',NULL,gen_random_uuid(),NULL)"),{code:"42501"});
    } finally { await runtime.end(); }
  });

  async function reserveLocal() {
    const lot = await publish("District reading set");
    const id = ok(await advance("t2",lot,"request"),201).id;
    ok(await claim("p1",id,"reserve"));
    return {lot,id};
  }

  it("COX-03C2 restricts resolution and releases a disputed lot exactly once", async () => {
    const {lot,id} = await reserveLocal();
    assert.equal((await resolve("supt1b",id)).status,409);
    ok(await claim("p1",id,"acknowledge"));
    for (const actor of ["t1","p1"]) assert.equal((await resolve(actor,id)).status,403);
    assert.equal((await resolve("supt2",id)).status,404);
    assert.equal((await resolve("supt1b",id,"transfer")).status,400);
    assert.equal((await resolve("supt1b",id)).status,409);
    const key = randomUUID();
    ok(await review("supt1",id,"disputed"));
    const first = await resolve("supt1b",id,"release_lot",key);
    assert.deepEqual(ok(first),{id});
    assert.equal(first.headers.get("cache-control"),"no-store");
    assert.deepEqual(ok(await resolve("supt1b",id,"release_lot",key)),{id});
    assert.equal((await resolve("supt1b",id,"withdraw_lot",key)).status,409);
    assert.equal((await resolve("supt1b",randomUUID(),"release_lot",key)).status,409);
    assert.equal((await admin.query("SELECT id FROM classroom_exchange_events WHERE command_id=$1",[key])).rowCount,1);
    assert.deepEqual(await custody(id),{claim:"cancelled",lot:"available",sender_ack:USERS.p1[0],receiver_ack:null});
    assert.equal(await pendingPickup("supt1b",id),undefined);
    const next = ok(await advance("t2",lot,"request"),201).id;
    ok(await claim("p1",next,"reserve"));
  });

  it("COX-03C2 withdraws a disputed lot and preserves the receiving acknowledgment", async () => {
    const {lot,id} = await reserveLocal();
    ok(await claim("t2",id,"acknowledge"));
    ok(await review("supt1b",id,"disputed"));
    ok(await resolve("supt1b",id,"withdraw_lot"));
    assert.deepEqual(await custody(id),{claim:"cancelled",lot:"withdrawn",sender_ack:null,receiver_ack:t2});
    assert.equal(await pendingPickup("supt1b",id),undefined);
    assert.equal(get(await home("t2"),"catalog",lot),undefined);
  });

  it("COX-03C2 serializes resolution with the second school confirmation", async () => {
    const {id} = await reserveLocal();
    ok(await claim("p1",id,"acknowledge"));
    ok(await review("supt1b",id,"disputed"));
    const results = await Promise.all([resolve("supt1b",id),claim("t2",id,"acknowledge")]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal(results.find(r=>r.status===409).body.error,"exchange_action_unavailable");
    assert.deepEqual(await custody(id),results[0].status===200
      ? {claim:"cancelled",lot:"available",sender_ack:USERS.p1[0],receiver_ack:null}
      : {claim:"transferred",lot:"transferred",sender_ack:USERS.p1[0],receiver_ack:t2});
  });

  it("shares only structured resource details when both schools opt in", async () => {
    const other = ok(await make("t1", { ...lotData, title:"Teacher draft title is private" }), 201).id;
    const { id } = ok(await make("t1", { ...lotData, title:"Teacher draft with local class nickname", networkKind:"reading_books" }), 201);
    ok(await advance("t1",other,"submit")); ok(await advance("p1",other,"approve"));
    ok(await advance("t1",id,"submit")); ok(await advance("p1",id,"approve"));
    assert.equal((await make("t1", { ...lotData, networkKind:"other custom text" })).status,400);
    assert.equal((await make("t1", { ...lotData, networkKind:"chairs" })).status,400,"every kind belongs to its category");
    assert.equal((await make("t1", { ...lotData, networkKind:"reading_books", attachment:"no" })).status,400);
    assert.equal((await toggle("supt1",ID.sd2)).status,404);
    assert.equal((await toggle("p1",ID.s1)).status,403);
    ok(await toggle("supt1",ID.s1));
    assert.equal(get(await home("outside"),"catalog",id),undefined,"sender only");
    assert.equal((await advance("outside",id,"request")).status,404);
    ok(await toggle("supt2",ID.sd2));
    try {
      const catalog = await home("outside");
      const card = get(catalog,"catalog",id);
      assert.equal(card.title,"Reading books");
      assert.equal(card.quantity,25);
      assert.equal(card.canRequest,true);
      assert.ok(card.school && card.district);
      assert.deepEqual(Object.keys(card).sort(),["canRequest","category","condition","district","id","ownership","quantity","school","title"]);
      assert.equal(get(catalog,"catalog",other),undefined,"district-only lot does not appear with both schools opted in");
      assert.doesNotMatch(JSON.stringify(catalog),/local class nickname|Teacher draft title|student|requestedBy|createdBy/i);
      assert.equal(get(await home("t2"),"catalog",id).title,"Teacher draft with local class nickname","same district retains its local title");
      assert.equal((await advance("outside",other,"request")).status,404);
      const requested = ok(await advance("outside",id,"request"),201).id;
      assert.equal(get(await home("outside"),"requests",requested).title,"Reading books");
      assert.equal(get(await home("p1"),"requests",requested).title,"Reading books");
      assert.equal(get(await home("t2"),"requests",requested),undefined,"nonparticipants cannot see cross-district claims");
      assert.equal((await claim("t2",requested,"acknowledge")).status,404);
      ok(await toggle("supt2",ID.sd2,false));
      assert.equal(get(await home("outside"),"requests",requested),undefined);
      assert.equal((await claim("p1",requested,"reserve")).status,404);
      ok(await toggle("supt2",ID.sd2));
      ok(await claim("p1",requested,"reserve"));
      ok(await claim("outside",requested,"acknowledge"));
      ok(await toggle("supt2",ID.sd2,false));
      try {
        for (const actor of ["supt1","supt2"])
          ok(await command(actor,`/pickup-reviews/${requested}`,{decision:"awaiting_evidence"}));
        const reviews=(await admin.query("SELECT district_id,action FROM classroom_exchange_events WHERE target_id=$1 AND action='pickup_review_awaiting_evidence'",[requested])).rows;
        assert.deepEqual(reviews.map(r=>r.district_id).sort(),[ID.d1,ID.d2].sort());
        assert.equal((await admin.query("SELECT status FROM classroom_exchange_claims WHERE id=$1",[requested])).rows[0].status,"reserved");
      } finally { await toggle("supt2",ID.sd2); }
      assert.equal(get(await home("p1"),"requests",requested).status,"reserved");
      ok(await claim("p1",requested,"acknowledge"));
      assert.equal(get(await home("outside"),"requests",requested).status,"transferred");
      const row = (await admin.query("SELECT district_id,receiving_district_id FROM classroom_exchange_claims WHERE id=$1",[requested])).rows[0];
      assert.deepEqual(row,{district_id:ID.d1,receiving_district_id:ID.d2});

    } finally {
      ok(await toggle("supt1",ID.s1,false)); ok(await toggle("supt2",ID.sd2,false));
    }
  });

  it("COX-03C2 requires matching district choices even while sharing is paused", async () => {
    ok(await toggle("supt1b",ID.s1));
    ok(await toggle("supt2",ID.sd2));
    try {
      const lot = await publish("Shared reading set","reading_books");
      const dispute = ok(await advance("outside",lot,"request"),201).id;
      ok(await claim("p1",dispute,"reserve"));
      ok(await claim("outside",dispute,"acknowledge"));
      ok(await toggle("supt2",ID.sd2,false));
      ok(await review("supt1b",dispute,"disputed"));
      // A superseded choice must not match the other district's later proposal.
      ok(await resolve("supt1b",dispute,"withdraw_lot"));
      ok(await resolve("supt1b",dispute));
      const reserved = {claim:"reserved",lot:"available",sender_ack:null,receiver_ack:outside};
      assert.deepEqual(await custody(dispute),reserved);
      const own = await pendingPickup("supt1b",dispute);
      assert.equal(own.latestDecision,"disputed");
      assert.equal(own.ownResolution,"release_lot");
      assert.equal(own.awaitingOtherDistrict,true);
      assert.equal(own.participationPaused,true);
      const otherSide = await pendingPickup("supt2",dispute);
      assert.equal(otherSide.latestDecision,null);
      assert.equal(otherSide.ownResolution,null);
      assert.equal(otherSide.awaitingOtherDistrict,false);
      assert.equal((await resolve("supt2",dispute)).status,409);
      ok(await review("supt2",dispute,"disputed"));
      ok(await resolve("supt2",dispute,"withdraw_lot"));
      assert.deepEqual(await custody(dispute),reserved);
      ok(await resolve("supt2",dispute));
      assert.deepEqual(await custody(dispute),{...reserved,claim:"cancelled"});
      for (const actor of ["supt1b","supt2"]) assert.equal(await pendingPickup(actor,dispute),undefined);
    } finally {
      ok(await toggle("supt1",ID.s1,false)); ok(await toggle("supt2",ID.sd2,false));
    }
  });

  it("web: opted-in districts publish and transfer a resource without sharing its local title", { skip: !CHROME }, async t => {
    const chrome = await startChrome(t);
    const page = await Page.open(chrome.port); t.after(() => page.close());
    page.ws.addEventListener("message", event => {
      const {method,params} = JSON.parse(event.data);
      if (method === "Runtime.consoleAPICalled" && params.type === "error") page.errors.push(params.args);
    });
    await page.send("Network.enable");
    await page.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    const root=server.base+"/app/#/classroomexchange";
    const wait=async (needle, title = null) => {
      for (let i=0;i<120;i++) {
        const text = await page.callFunction("function(title){const e=title?[...document.querySelectorAll('#main li')].find(li=>li.querySelector('h3')?.textContent===title):document.querySelector('#main');return e?.innerText||'';}", title);
        if (text.includes(needle)) return;
        await new Promise(r=>setTimeout(r,100));
      }
      assert.fail(`${needle} not visible: ${await page.mainText()}`);
    };
    const open=async who=>{
      await page.send("Page.navigate",{url:"about:blank"});
      const value=sessions[who].cookie.slice("eduos_session=".length);
      const c=await page.send("Network.setCookie",{ name:"eduos_session", value, url:server.base, path:"/", httpOnly:true });
      assert.equal(c.result.success,true);
      await page.send("Page.navigate",{url:root});
      await wait("Classroom Exchange");
    };
    const click=async (name, scope="#main")=>{
      for (let i=0;i<100;i++) {
        const found=await page.callFunction("function(name,scope){const b=[...document.querySelectorAll(scope+' button')].find(b=>b.textContent.trim()===name&&!b.disabled);if(!b)return false;b.click();return true}",name,scope);
        if(found)return;
        await new Promise(r=>setTimeout(r,100));
      }
      assert.fail(`Missing control: ${name}: ${await page.mainText()}`);
    };
    for (const [who, school] of [["supt1", ID.s1], ["supt2", ID.sd2]]) {
      const name = (await admin.query("SELECT name FROM schools WHERE id=$1",[school])).rows[0].name;
      await open(who);
      const selected = await page.callFunction("function(label){const b=[...document.querySelectorAll('#main button')].find(b=>b.getAttribute('aria-label')===label);if(!b)return false;b.click();return true}", `Allow cross-district sharing for ${name}`);
      assert.ok(selected, `Can't enroll ${name} from the web workspace`);
      await click("Allow sharing","dialog[open]");
      await wait("Cross-district enabled",name);
    }
    await open("t1"); await click("My listings"); await wait("List an item");
    await page.eval(`(() => { const f = document.querySelector('#main form'); f.elements.title.value = 'Fictional Atlas Book Set'; f.elements.quantity.value = 4; f.elements.authorized.checked = true; f.elements.networkKind.value = 'reference_books'; })()`);
    await click("Save draft"); await wait("Fictional Atlas Book Set");
    const record=await admin.query("SELECT id FROM classroom_exchange_lots WHERE title='Fictional Atlas Book Set'");
    const item=record.rows[0].id;
    const inRow=async(name,title="Fictional Atlas Book Set")=>{
      const found=await page.callFunction("function(name,title){const li=[...document.querySelectorAll('#main li')].find(e=>e.querySelector('h3')?.textContent===title);const b=[...(li?.querySelectorAll('button')||[])].find(b=>b.textContent.trim()===name&&!b.disabled);if(!b)return false;b.click();return true}",name,title);
      assert.ok(found,`${name} not found for ${title}`);
    };
    await inRow("Send for review"); await wait("In review","Fictional Atlas Book Set");
    await open("reviewer"); await click("Review"); await wait("Fictional Atlas Book Set");
    await wait("Cross-district label: Reference books","Fictional Atlas Book Set");
    await inRow("Refuse release");
    assert.equal(await page.eval("document.activeElement.getAttribute('aria-label')"), "Reason for the lister (3–500 characters)");
    assert.ok(await page.eval("document.documentElement.scrollWidth <= innerWidth"));
    if (process.env.EDUOS_AXE_PATH) {
      await page.send("Runtime.evaluate", {expression:readFileSync(process.env.EDUOS_AXE_PATH,"utf8")});
      assert.deepEqual(await page.eval(`axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22a","wcag22aa"]}}).then(r=>r.violations.map(v=>v.id))`),[]);
    }
    await page.send("Input.insertText",{text:"Check inventory first"});
    for (const [key, windowsVirtualKeyCode] of [["Tab",9],["Enter",13]]) {
      for (const type of ["keyDown","keyUp"]) await page.send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode,text:key==="Enter"?"\r":""});
    }
    await wait("No listings are waiting");
    assert.equal(await page.eval("document.activeElement.dataset.exchangeTab"),"Review");
    await open("t1"); await click("My listings"); await wait("Check inventory first");
    await inRow("Edit draft"); await wait("Save changes");
    await page.eval("document.querySelector('#main form').elements.authorized.checked=true");
    await click("Save changes"); await wait("Send for review","Fictional Atlas Book Set");
    await inRow("Send for review"); await wait("In review","Fictional Atlas Book Set");
    await open("reviewer"); await click("Review"); await wait("Fictional Atlas Book Set");
    await inRow("Approve release and publish"); await wait("No listings are waiting");
    await open("outside"); await wait("Reference books");
    await wait("Release approved","Reference books");
    assert.doesNotMatch(await page.mainText(),/Fictional Atlas Book Set/);
    const filter = async (name,value,event) => page.callFunction("function(name,value,event){const e=document.querySelector('#main [name='+name+']');e.value=value;e.dispatchEvent(new Event(event,{bubbles:true}));}",name,value,event);
    await filter("exchangeSearch","Fictional Atlas Book Set","input");
    await wait("No available items match these filters.");
    await filter("exchangeSearch","REFERENCE BOOKS","input");
    await wait("Reference books","Reference books");
    await filter("filter","furniture","change");
    await wait("No available items match these filters.");
    await filter("filter","books","change");
    await filter("conditionFilter","new","change");
    await wait("No available items match these filters.");
    await filter("conditionFilter","good","change");
    await wait("Reference books","Reference books");
    await click("Clear filters");
    await wait("Reference books","Reference books");
    assert.doesNotMatch(await page.mainText(),/Fictional Atlas Book Set/);
    await inRow("Add favorite","Reference books");
    await wait("Remove favorite","Reference books");
    assert.equal(await page.eval("document.activeElement.getAttribute('aria-pressed')"),"true");
    await click("Favorites only"); await wait("Reference books","Reference books");
    await inRow("Remove favorite","Reference books");
    await wait("No available items match these filters.");
    await click("Favorites only");
    await filter("exchangeSearch","REFERENCE BOOKS","input");
    await click("Save current search");
    await click("Clear filters");
    await click("Restore saved search");
    assert.equal(await page.eval("document.querySelector('[name=exchangeSearch]').value"),"REFERENCE BOOKS");
    await click("Forget saved search");
    await click("Clear filters");
    await filter("exchangeSearch","x".repeat(101),"input");
    await click("Save current search");
    await click("Clear filters");
    assert.match(await page.eval("document.querySelector('#toast').textContent"),/100 characters/);
    assert.equal(await page.eval("[...document.querySelectorAll('#main button')].find(b=>b.textContent==='Restore saved search').disabled"),true);
    await inRow("Add favorite","Reference books");
    await wait("Remove favorite","Reference books");
    await filter("exchangeSearch","REFERENCE BOOKS","input");
    await click("Save current search");
    await click("Clear filters");
    await open("reviewer"); await wait("Available lots");
    assert.doesNotMatch(await page.mainText(),/Remove favorite/);
    assert.equal(await page.eval("[...document.querySelectorAll('#main button')].find(b=>b.textContent==='Restore saved search').disabled"),true);
    await open("outside"); await wait("Reference books","Reference books");
    await wait("Remove favorite","Reference books");
    await click("Restore saved search");
    assert.equal(await page.eval("document.querySelector('[name=exchangeSearch]').value"),"REFERENCE BOOKS");
    await inRow("Request lot","Reference books"); await wait("Already requested.","Reference books");
    await open("reviewer"); await click("Requests"); await wait("Reference books");
    await wait("Release approved at publication","Reference books");
    await inRow("Reserve requested lot","Reference books"); await wait("within 48 hours","Reference books");
    await inRow("Confirm pickup","Reference books"); await click("Confirm pickup","dialog[open]");
    await wait("One side has confirmed pickup","Reference books");
    await open("supt1"); await wait("Pending pickup review");
    await wait("Offering school confirmed");
    await wait("Cross-district exchange");
    assert.doesNotMatch(await page.mainText(),/Fictional Atlas Book Set/);
    await open("supt2"); await wait("Offering school confirmed");
    assert.doesNotMatch(await page.mainText(),/Fictional Atlas Book Set/);
    await open("outside"); await click("Requests"); await wait("Reference books");
    await inRow("Confirm pickup","Reference books"); await click("Confirm pickup","dialog[open]");
    await wait("Picked up","Reference books");
    assert.equal((await admin.query("SELECT status FROM classroom_exchange_lots WHERE id=$1",[item])).rows[0].status,"transferred");
    const s1=(await admin.query("SELECT name FROM schools WHERE id=$1",[ID.s1])).rows[0].name;
    await open("supt1"); await wait("picked up",s1);
    await wait("No pickups awaiting confirmation.");
    assert.doesNotMatch(await page.mainText(),/Fictional Atlas Book Set/);
    assert.equal(await page.eval("document.documentElement.scrollWidth <= innerWidth"),true);
    const {id} = await reserveLocal();
    ok(await claim("p1",id,"acknowledge"));
    await open("supt1b"); await wait("Offering school confirmed");
    assert.doesNotMatch(await page.mainText(),/Release lot|Withdraw lot/);
    await click("Mark disputed"); await click("Mark disputed","dialog[open]");
    await wait("Your district’s decision: Disputed");
    assert.equal(await page.eval("document.documentElement.scrollWidth <= innerWidth"),true);
    await click("Release lot"); await click("Release lot","dialog[open]");
    await wait("No pickups awaiting confirmation.");
    assert.equal((await custody(id)).claim,"cancelled");
    assert.deepEqual(page.errors,[]);
  });

  it("COX-06B keeps private filters and favorites across logins and rechecks catalog visibility", async () => {
    const { rows: [lotRow] } = await admin.query(`INSERT INTO classroom_exchange_lots
      (district_id,school_id,created_by,title,category,condition,ownership,quantity,status,reviewed_by)
      VALUES ($1,$2,$3,'Favorite reading set','books','good','school',1,'available',$4) RETURNING id`,
    [ID.d1,ID.s1,USERS.t1[0],USERS.p1[0]]);
    const lot = lotRow.id;
    const path = BASE + "/favorites/" + lot;
    const search = BASE + "/saved-search";
    const filters = { search: "reading", category: "books", condition: "good" };
    const principal = as("p2");
    const manager = await home("supt1b");
    assert.ok(!("favorites" in manager) && !("savedSearch" in manager));
    for (const url of [path, search]) {
      for (const method of ["PUT", "DELETE"]) {
        assert.equal((await fetch(server.base + url, { method, headers: { cookie: sessions.p2.cookie } })).status, 403);
        for (const who of ["supt1b", "pa", "pu"]) assert.equal((await as(who)(method, url, filters)).status, 403);
      }
    }
    for (const bad of [{ extra: true }, { category: "other" }, { condition: "bad" }, { search: "x".repeat(101) }, { search: 3 }]) {
      assert.equal((await principal("PUT", search, { ...filters, ...bad })).status, 400);
    }
    ok(await principal("PUT", search, { search: "", category: "", condition: "" }));
    assert.deepEqual(ok(await principal("PUT", search, { ...filters, search: "  reading " })), filters);
    ok(await principal("PUT", path));
    ok(await principal("PUT", path));
    const other = await home("t2");
    assert.deepEqual(other.favorites, []);
    assert.equal(other.savedSearch, null);
    ok(await as("t2")("DELETE", path));
    ok(await as("t2")("DELETE", search));
    const fresh = await login(server.base, idp, "p2", { email: USERS.p2[2], email_verified: true });
    const restored = ok(await client(server.base, fresh)("GET", BASE));
    assert.deepEqual(restored.favorites, [lot]);
    assert.deepEqual(restored.savedSearch, filters);
    const missing = await principal("PUT", BASE + "/favorites/" + randomUUID());
    assert.equal(missing.status, 404);
    const hidden = async () => {
      const data = await home("p2");
      assert.deepEqual(data.favorites, []);
      assert.equal(get(data, "catalog", lot), undefined);
      const refused = await principal("PUT", path);
      assert.equal(refused.status, 404);
      assert.deepEqual(refused.body, missing.body);
    };
    const request = ok(await advance("t2", lot, "request"), 201).id;
    ok(await claim("p1", request, "reserve"));
    await hidden();
    ok(await claim("t2", request, "cancel"));
    assert.deepEqual((await home("p2")).favorites, [lot]);
    ok(await setup("supt1", ID.s1, false));
    try { await hidden(); } finally { ok(await setup("supt1", ID.s1)); }
    ok(await setup("supt1", ID.s2, false));
    try {
      assert.deepEqual(await home("p2"), { enabled: false });
      assert.equal((await principal("PUT", search, filters)).status, 403);
      assert.equal((await principal("PUT", path)).status, 403);
    } finally { ok(await setup("supt1", ID.s2)); }
    assert.deepEqual((await home("p2")).favorites, [lot]);
    for (let i = 0; i < 2; i++) {
      ok(await principal("DELETE", path));
      ok(await principal("DELETE", search));
    }
    const cleared = await home("p2");
    assert.equal(cleared.savedSearch, null);
    assert.deepEqual(cleared.favorites, []);
    ok(await principal("PUT", path));
    await admin.query("UPDATE classroom_exchange_lots SET status='withdrawn' WHERE id=$1", [lot]);
    await hidden();
  });

  const actorContext = runtime => (user, role, school, district = ID.d1) => runtime.query(`SELECT
      set_config('app.user_id',$1,false), set_config('app.role',$2,false), set_config('app.membership_role',$2,false),
      set_config('app.school_id',$3,false), set_config('app.district_id',$4,false)`, [user, role, school, district]);

  it("COX-07 guards decisions and pickup through the runtime command", async () => {
    const runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    const context = actorContext(runtime);
    const act = async (action, id, body) => (await runtime.query(
      "SELECT eduos_cox_command($1,$2,gen_random_uuid(),$3) AS id", [action,id,body])).rows[0].id;
    const principal = USERS.p1[0];
    try {
      await context(principal,"principal",ID.s1);
      const own = await act("create",null,lotData);
      await act("submit",own);
      for (const action of ["approve","reject"])
        await assert.rejects(act(action,own,action === "reject" ? {reason:"Still needed"} : null),{code:"55000"});
      await context(USERS.t1[0],"teacher",ID.s1);
      const lot = await act("create",null,lotData);
      await act("submit",lot);
      await assert.rejects(act("approve",lot),{code:"55000"});
      await context(USERS.p2[0],"principal",ID.s2);
      await assert.rejects(act("approve",lot),{code:"P0002"});
      await context(outside,"teacher",ID.sd2,ID.d2);
      await assert.rejects(act("reject",lot,{reason:"Still needed"}),{code:"P0002"});
      await context(principal,"principal",ID.s1);
      await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1",[principal]);
      try { await assert.rejects(act("approve",lot),{code:"42501"}); }
      finally { await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1",[principal]); }
      for (const body of [null, {reason:"  "}, {reason:42}, {reason:"x".repeat(501)}])
        await assert.rejects(act("reject",lot,body),{code:"23514"});
      await act("reject",lot,{reason:"Still needed"});
      await assert.rejects(act("approve",lot),{code:"55000"});
      await assert.rejects(runtime.query("UPDATE classroom_exchange_events SET refusal_reason=NULL"),{code:"42501"});
      // Simulate a stale claim that cannot be created through the API.
      const {rows:[request]} = await admin.query(`INSERT INTO classroom_exchange_claims
        (district_id,lot_id,receiving_district_id,school_id,requested_by) VALUES ($1,$2,$1,$3,$4) RETURNING id`,
      [ID.d1,lot,ID.s2,t2]);
      assert.equal((await claim("reviewer",request.id,"reserve")).status,409);
      await assert.rejects(act("reserve",request.id),{code:"55000"});
      await admin.query("UPDATE classroom_exchange_claims SET status='reserved',expires_at=now()+interval '1 hour' WHERE id=$1",[request.id]);
      await assert.rejects(act("acknowledge",request.id),{code:"55000"});
      await context(t2,"teacher",ID.s2);
      assert.equal(get(await home("t2"),"requests",request.id),undefined);
      assert.equal((await claim("t2",request.id,"acknowledge")).status,409);
      await assert.rejects(act("acknowledge",request.id),{code:"55000"});
      const personal = await act("create",null,{...lotData,ownership:"teacher"});
      await act("submit",personal);
      await context(USERS.p2[0],"principal",ID.s2);
      await act("reject",personal);
    } finally { await runtime.end(); }
  });

  it("COX-06B enforces own rows, live membership, district and visible lots in runtime SQL", async () => {
    const runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    const context = actorContext(runtime);
    const lot = (await home("t2")).catalog[0].id;
    const add = (user, district = ID.d1, id = lot) => runtime.query(
      "INSERT INTO classroom_exchange_favorites VALUES ($1,$2,$3)", [district,user,id]);
    const save = (user, district = ID.d1) => runtime.query(
      "INSERT INTO classroom_exchange_saved_searches VALUES ($1,$2,'private','','')", [district,user]);
    const denied = async (user, district) => {
      for (const sql of ["SELECT * FROM classroom_exchange_favorites", "SELECT * FROM classroom_exchange_saved_searches",
        "DELETE FROM classroom_exchange_saved_searches",
        "UPDATE classroom_exchange_saved_searches SET search='changed'"]) {
        assert.equal((await runtime.query(sql)).rowCount, 0, sql);
      }
      await assert.rejects(runtime.query("DELETE FROM classroom_exchange_favorites"), { code: "42501" });
      await runtime.query("SELECT eduos_cox_remove_favorite($1)", [lot]);
      await assert.rejects(add(user, district), { code: "42501" });
      await assert.rejects(save(user, district), { code: "42501" });
    };
    try {
      await context(t2, "teacher", ID.s2);
      await add(t2);
      await save(t2);
      const withdrawn = await admin.query("SELECT id FROM classroom_exchange_lots WHERE status='withdrawn' LIMIT 1");
      for (const id of [withdrawn.rows[0].id, randomUUID()]) {
        await assert.rejects(add(t2, ID.d1, id), { code: "42501" });
      }
      await assert.rejects(runtime.query("UPDATE classroom_exchange_favorites SET lot_id=gen_random_uuid()"), { code: "42501" });
      await assert.rejects(runtime.query("UPDATE classroom_exchange_saved_searches SET user_id=gen_random_uuid()"), { code: "42501" });
      await context(USERS.p2[0], "principal", ID.s2);
      await denied(t2);
      for (const who of ["supt1", "pu", "pa"]) {
        const [user,,, [[,school,role]]] = USERS[who];
        await context(user, role, ID[school] || "");
        await denied(user);
      }
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role) VALUES ($1,$2,$3,'teacher')", [t2,ID.d2,ID.sd2]);
      await context(t2, "teacher", ID.sd2, ID.d2);
      await denied(t2, ID.d1);
      await context(t2, "teacher", ID.s2);
      await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND district_id=$2", [t2,ID.d1]);
      try { await denied(t2); }
      finally { await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1 AND district_id=$2", [t2,ID.d1]); }
      assert.deepEqual((await runtime.query("SELECT lot_id FROM classroom_exchange_favorites")).rows, [{ lot_id: lot }]);
      assert.equal((await runtime.query("SELECT search FROM classroom_exchange_saved_searches")).rows[0].search, "private");
    } finally { await runtime.end(); }
  });

  it("COX-06B accepts duplicates at the limit and frees a slot when all 100 favorites are hidden", async () => {
    const [first, second] = (await home("t3")).catalog;
    await admin.query(`WITH hidden AS (
      INSERT INTO classroom_exchange_lots (district_id,school_id,created_by,title,category,condition,ownership,quantity,status)
      SELECT $1,$2,$3,'Old books','books','good','school',1,'withdrawn' FROM generate_series(1,99) RETURNING id
    ) INSERT INTO classroom_exchange_favorites SELECT $1,$4,id FROM hidden`, [ID.d1,ID.s1,USERS.t1[0],t3]);
    const add = lot => as("t3")("PUT", BASE + "/favorites/" + lot.id);
    const results = await Promise.all([add(first), add(second)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
    assert.equal(results.find(r => r.status === 409).body.error, "exchange_favorite_limit");
    const winner = results[0].status === 200 ? first : second;
    ok(await add(winner));
    assert.deepEqual((await home("t3")).favorites, [winner.id]);

    await admin.query("UPDATE classroom_exchange_lots SET status='withdrawn' WHERE id=$1", [winner.id]);
    assert.deepEqual((await home("t3")).favorites, []);
    const runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    try {
      await runtime.query(`SELECT set_config('app.user_id',$1,false), set_config('app.role','teacher',false),
        set_config('app.membership_role','teacher',false), set_config('app.school_id',$2,false),
        set_config('app.district_id',$3,false)`, [t3, s3, ID.d1]);
      assert.deepEqual((await runtime.query("SELECT lot_id FROM classroom_exchange_favorites")).rows, []);
    } finally { await runtime.end(); }
    const remaining = winner === first ? second : first;
    assert.equal((await add(remaining)).status, 409);
    const path = BASE + "/favorites/" + winner.id;
    const stored = async () => (await admin.query(
      "SELECT 1 FROM classroom_exchange_favorites WHERE district_id=$1 AND user_id=$2 AND lot_id=$3",
      [ID.d1, t3, winner.id])).rowCount;
    ok(await as("p2")("DELETE", path));
    assert.equal(await stored(), 1);
    const removed = ok(await as("t3")("DELETE", path));
    assert.equal(await stored(), 0);
    assert.equal(removed, null);
    assert.deepEqual(ok(await as("t3")("DELETE", path)), removed);
    ok(await add(remaining));
  });
});
