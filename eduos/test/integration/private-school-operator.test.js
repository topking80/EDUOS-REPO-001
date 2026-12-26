// HSP-03b: private-school operator registry and association boundaries,
// exercised against real PostgreSQL through the non-owner runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const TABLES = ["private_school_operators","private_school_operator_memberships","private_school_operator_schools","private_school_operator_audit_events"];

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
    for(const n of ["pa","pb"]) s[n]=await login(server.base,idp,n,{email_verified:true});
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

  it("forces RLS on every operator-owned table",async()=>{
    const {rows}=await admin.query("SELECT relname,relforcerowsecurity FROM pg_class WHERE relname=ANY($1) AND relkind='r'",[TABLES]);
    assert.equal(rows.length,TABLES.length);
    for(const row of rows) assert.ok(row.relforcerowsecurity,row.relname);
  });
});
