// HSP-03b: private-school operator registry and association boundaries,
// exercised against real PostgreSQL through the non-owner runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createHash, randomBytes } from "node:crypto";
import { PG_URL, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const TABLES = ["private_school_operator_invitations","private_school_operators","private_school_operator_memberships","private_school_operator_schools","private_school_operator_audit_events"];

describe("HSP-03b private-school operator registry", {skip}, () => {
  let db,idp,server,admin,env,s={};
  const as=n=>client(server.base,s[n]);
  const ok=(r,code=200)=>{assert.equal(r.status,code,JSON.stringify(r.body));return r.body.data;};
  const switchTo=async(n,membershipId)=>{
    const r=await fetch(`${server.base}/api/session/context`,{method:"POST",headers:{"content-type":"application/json",cookie:s[n].cookie,"x-csrf-token":s[n].csrf},
      body:JSON.stringify({kind:"private_school",membershipId})});
    const j=await r.json(); if(r.status!==200)return r.status;
    s[n]={cookie:r.headers.getSetCookie().map(c=>c.split(";")[0]).find(c=>!c.endsWith("=")),csrf:j.csrfToken}; return 200;
  };
  before(async()=>{
    db=await createDatabase(); idp=await startIdp();
    env=baseEnv({OIDC_ISSUER:idp.issuer,EDUOS_APP_ROLE:db.names.app});
    const m=await run(["src/migrate.js"],{...env,DATABASE_URL:db.ownerUrl}); assert.equal(m.code,0,m.out);
    await seed(db.adminUrl,idp.issuer); admin=new pg.Client(db.adminUrl); await admin.connect();
    server=await startServer({...env,DATABASE_URL:db.appUrl});
    for(const n of ["pa","pb","tp"]) s[n]=await login(server.base,idp,n,{email_verified:true});
  });
  after(async()=>{await server?.stop();await admin?.end();await idp?.close();await db?.drop();});

  it("creates an operator owned by the authenticated user and lists only active memberships",async()=>{
    const created=ok(await as("pa")("POST","/api/private-school/operators",{legalName:"Northstar Education Group LLC",displayName:"Northstar Education Group"}),201);
    assert.ok(created.operatorId); assert.ok(created.membershipId);
    const list=ok(await as("pa")("GET","/api/private-school/operators"));
    assert.equal(list.length,1); assert.equal(list[0].role,"operator_owner");
    assert.equal((await as("pb")("GET",`/api/private-school/operators/${created.operatorId}`)).status,403);
    assert.equal((await as("pb")("GET","/api/private-school/operators")).body.data.length,0);
  });

  it("associates only a school whose acting user is its active school administrator",async()=>{
    const operator=ok(await as("pa")("POST","/api/private-school/operators",{legalName:"Northstar Schools Inc.",displayName:"Northstar Schools"}),201);
    const school=ok(await as("pa")("POST","/api/private-school/schools",{legalName:"Northstar Academy LLC",displayName:"Northstar Academy",campusName:"Main Campus"}),201);
    assert.equal(await switchTo("pa",school.membershipId),200);
    const association=ok(await as("pa")("POST",`/api/private-school/operators/${operator.operatorId}/schools`,{schoolId:school.schoolId}),201);
    assert.equal(association.schoolId,school.schoolId);
    const schools=ok(await as("pa")("GET",`/api/private-school/operators/${operator.operatorId}/schools`));
    assert.equal(schools.length,1); assert.equal(schools[0].school_name,"Northstar Academy");
    const overview=ok(await as("pa")("GET",`/api/private-school/operators/${operator.operatorId}`));
    assert.equal(overview.schoolCount,1);
    assert.equal((await as("pb")("POST",`/api/private-school/operators/${operator.operatorId}/schools`,{schoolId:school.schoolId})).status,403);
  });

  it("ending an association does not delete or merge the school tenant",async()=>{
    const ops=ok(await as("pa")("GET","/api/private-school/operators"));
    const operator=ops.find(o=>o.operator_name==="Northstar Schools");
    if(!operator) return; // the preceding test owns the association lifecycle
    const schools=ok(await as("pa")("GET",`/api/private-school/operators/${operator.operator_id}/schools`));
    const school=schools[0];
    ok(await as("pa")("DELETE",`/api/private-school/operators/${operator.operator_id}/schools/${school.school_id}`));
    assert.equal((await admin.query("SELECT status FROM private_schools WHERE id=$1",[school.school_id])).rows[0].status,"pending_verification");
    assert.equal((await admin.query("SELECT status FROM private_school_operator_schools WHERE id=$1",[school.association_id])).rows[0].status,"ended");
  });

  const group=async name=>ok(await as("pa")("POST","/api/private-school/operators",{legalName:`${name} LLC`,displayName:name}),201).operatorId;
  const invite=(who,op,email,role="group_admin")=>as(who)("POST",`/api/private-school/operators/${op}/invitations`,{email,role});
  const accept=(who,token)=>as(who)("POST","/api/private-school/operator-invitations/accept",{token});

  it("a group owner invites a person, who joins only with the invited email",async()=>{
    const op=await group("Invite Group");
    const inv=ok(await invite("pa",op,"  Parent.Bob@D1.test "),201);
    assert.match(inv.token,/^[A-Za-z0-9_-]{30,100}$/);
    assert.equal(inv.link,`/app/#/private-school-group-invite/${inv.token}`);
    let people=ok(await as("pa")("GET",`/api/private-school/operators/${op}/people`));
    assert.deepEqual(people.invitations.map(i=>[i.email,i.role]),[["parent.bob@d1.test","group_admin"]]);
    assert.ok(!JSON.stringify(people).includes(inv.token));
    assert.equal((await accept("tp",inv.token)).body.error,"invitation_for_another_email");
    assert.equal(ok(await accept("pb",inv.token)).role,"group_admin");
    assert.equal((await accept("pb",inv.token)).body.error,"invitation_not_valid");
    assert.equal(ok(await as("pb")("GET",`/api/private-school/operators/${op}`)).operatorId,op);
    people=ok(await as("pa")("GET",`/api/private-school/operators/${op}/people`));
    assert.deepEqual(people.people.map(x=>x.role).sort(),["group_admin","operator_owner"]);
    assert.equal(people.invitations.length,0);
    const audit=(await admin.query("SELECT action FROM private_school_operator_audit_events WHERE operator_id=$1 ORDER BY id",[op])).rows.map(r=>r.action);
    assert.deepEqual(audit,["create","invite_person","accept_invitation"]);
  });

  it("only the owner manages people; other members and outsiders are refused",async()=>{
    const op=await group("Closed Group");
    ok(await accept("pb",ok(await invite("pa",op,"parent.bob@d1.test"),201).token));
    const open=ok(await invite("pa",op,"someone@d1.test","group_auditor"),201);
    const {people}=ok(await as("pa")("GET",`/api/private-school/operators/${op}/people`));
    const ownerId=people.find(x=>x.role==="operator_owner").membershipId;
    for(const who of ["pb","tp"]) {
      assert.equal((await as(who)("GET",`/api/private-school/operators/${op}/people`)).status,403,who);
      assert.equal((await invite(who,op,"x@d1.test")).status,403,who);
      assert.equal((await as(who)("POST",`/api/private-school/operators/${op}/invitations/${open.id}/revoke`,{})).status,403,who);
      assert.equal((await as(who)("DELETE",`/api/private-school/operators/${op}/people/${ownerId}`)).status,403,who);
    }
    assert.equal((await invite("pa",op,"x@d1.test","operator_owner")).status,400);
    assert.equal((await invite("pa",op,"not-an-email")).status,400);
    assert.equal((await as("pa")("DELETE",`/api/private-school/operators/${op}/people/${ownerId}`)).status,404);
    // another group's owner can't reach this group's rows by its ids
    const other=await group("Other Group");
    assert.equal((await as("pa")("POST",`/api/private-school/operators/${other}/invitations/${open.id}/revoke`,{})).status,404);
  });

  it("a removed person loses the group, and a revoked or replaced link stops working",async()=>{
    const op=await group("Remove Group");
    const first=ok(await invite("pa",op,"parent.bob@d1.test"),201);
    const second=ok(await invite("pa",op,"parent.bob@d1.test","group_auditor"),201);
    assert.equal((await accept("pb",first.token)).body.error,"invitation_not_valid");
    ok(await as("pa")("POST",`/api/private-school/operators/${op}/invitations/${second.id}/revoke`,{}));
    assert.equal((await accept("pb",second.token)).body.error,"invitation_not_valid");
    ok(await accept("pb",ok(await invite("pa",op,"parent.bob@d1.test"),201).token));
    assert.equal((await accept("pb",ok(await invite("pa",op,"parent.bob@d1.test"),201).token)).body.error,"already_a_member");
    const {people}=ok(await as("pa")("GET",`/api/private-school/operators/${op}/people`));
    const bob=people.find(x=>x.role==="group_admin").membershipId;
    ok(await as("pa")("DELETE",`/api/private-school/operators/${op}/people/${bob}`));
    assert.equal((await as("pb")("GET",`/api/private-school/operators/${op}`)).status,403);
  });

  it("replacement wins while acceptance waits for the operator lock", {timeout:30000}, async()=>{
    const op=await group("Lock Order Group"), email=USERS.pb[2];
    const first=ok(await invite("pa",op,email),201);
    const owner=new pg.Client(db.appUrl), joining=new pg.Client(db.appUrl);
    const sha256=value=>createHash("sha256").update(value).digest("hex");
    const issue=(address,token)=>owner.query(
      "SELECT eduos_ps_operator_invite($1,$2,'group_admin',$3)",[op,address,sha256(token)]);
    const replacement=randomBytes(32).toString("base64url");
    try {
      for(const [session,user] of [[owner,USERS.pa],[joining,USERS.pb]]){
        await session.connect();
        await session.query("BEGIN; SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='10s'");
        await session.query("SELECT set_config('app.user_id',$1,true)",[user[0]]);
      }
      // Hold the operator via a different address, leaving the first invitation untouched.
      await issue("other@d1.test","other-lock-order-test-only");
      const pending=joining.query("SELECT eduos_ps_operator_accept($1,$2,$3) AS result",
        [USERS.pb[0],email,sha256(first.token)]).then(r=>r.rows[0].result,err=>err);

      // Observe the wait before replacing. In 428 the waiter already holds the invitation.
      const deadline=Date.now()+5000;
      while(true){
        const {rows}=await owner.query("SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS blocked",[joining.processID]);
        if(rows[0].blocked) break;
        assert.ok(Date.now()<deadline,"acceptance never waited for the owner");
      }
      await issue(email,replacement);
      await owner.query("COMMIT");
      const result=await pending;
      if(result instanceof Error) throw result;
      assert.deepEqual(result,{ok:false,error:"invitation_not_valid"});
      await joining.query("COMMIT");
    } finally {
      await Promise.all([owner.end(),joining.end()]);
    }
    assert.equal((await accept("pb",first.token)).body.error,"invitation_not_valid");
    assert.equal(ok(await accept("pb",replacement)).operatorId,op);
    assert.equal((await accept("pb",replacement)).body.error,"invitation_not_valid");
  });

  it("an expired link is refused",async()=>{
    const op=await group("Expiry Group");
    const inv=ok(await invite("pa",op,"parent.bob@d1.test"),201);
    await admin.query("UPDATE private_school_operator_invitations SET expires_at=now()-interval '1 minute' WHERE id=$1",[inv.id]);
    assert.equal((await accept("pb",inv.token)).body.error,"invitation_not_valid");
  });

  it("forces RLS on every operator-owned table",async()=>{
    const {rows}=await admin.query("SELECT relname,relforcerowsecurity FROM pg_class WHERE relname=ANY($1) AND relkind='r'",[TABLES]);
    assert.equal(rows.length,TABLES.length);
    for(const row of rows) assert.ok(row.relforcerowsecurity,row.relname);
  });
});
