import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL superuser URL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000003a1";
describe("TRN-01 stop add, retirement, and order", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, serial = 0;
  const as = who => client(server.base, sessions[who]);
  const asRole = async (role, user, school, sql, params=[], district=ID.d1) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district,user,role,school ?? ""]);
      return await appDb.query(sql,params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const route = async () => {
    const x=await as("p1")("POST","/api/transport/routes",{name:`Stop edit ${++serial}`,busLabel:"Bus 1",direction:"am",driverUserId:DRIVER,stops:[{name:"First"},{name:"Second"}]});
    assert.equal(x.status,201,JSON.stringify(x.body));
    return {id:x.body.data.id,stops:(await admin.query("SELECT id FROM transport_stops WHERE route_id=$1 AND active ORDER BY seq",[x.body.data.id])).rows.map(r=>r.id)};
  };
  before(async()=>{
    db=await createDatabase(); idp=await startIdp();
    const env=baseEnv({OIDC_ISSUER:idp.issuer,EDUOS_APP_ROLE:db.names.app});
    const m=await run(["src/migrate.js"],{...env,DATABASE_URL:db.ownerUrl}); assert.equal(m.code,0,m.out);
    await seed(db.adminUrl,idp.issuer);
    admin=new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,'trn01-stop-driver','Stop driver','trn01-stop@test.invalid','active')",[DRIVER,idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)",[DRIVER,ID.d1,ID.s1]);
    appDb=new pg.Client(db.appUrl); await appDb.connect(); server=await startServer({...env,DATABASE_URL:db.appUrl});
    for(const who of ["p1","p2","supt1","supt2","vp1","t1"]) sessions[who]=await login(server.base,idp,who,{email_verified:true});
    sessions.driver=await login(server.base,idp,"trn01-stop-driver",{email_verified:true});
  });
  after(async()=>{await server?.stop();await appDb?.end();await admin?.end();await idp?.close();await db?.drop?.();});

  it("adds and reorders stops; bad lists and out-of-scope roles cannot change them",async()=>{
    const r=await route();
    const added=await as("p1")("POST",`/api/transport/routes/${r.id}/stops`,{name:"Third"});
    assert.equal(added.status,201,JSON.stringify(added.body));
    const vpRoute=await route();
    const vpAdded=await as("vp1")("POST",`/api/transport/routes/${vpRoute.id}/stops`,{name:"Vice Principal Stop"});
    assert.equal(vpAdded.status,201,JSON.stringify(vpAdded.body));
    const ids=[...r.stops,added.body.data.id];
    for(const [stopIds,status] of [[[ids[0],ids[1]],422],[[...ids,ids[0]],400],[[ids[0],ids[0],ids[2]],400]]) {
      const bad=await as("p1")("PUT",`/api/transport/routes/${r.id}/stops/order`,{stopIds});
      assert.equal(bad.status,status);
    }
    const moved=await as("p1")("PUT",`/api/transport/routes/${r.id}/stops/order`,{stopIds:[ids[2],ids[0],ids[1]]});
    assert.deepEqual([moved.status,moved.body.data.count],[200,3]);
    assert.deepEqual((await admin.query("SELECT id FROM transport_stops WHERE route_id=$1 AND active ORDER BY seq",[r.id])).rows.map(x=>x.id),[ids[2],ids[0],ids[1]]);
    for(const who of ["t1","p2","supt2"]) assert.equal((await as(who)("POST",`/api/transport/routes/${r.id}/stops`,{name:"Blocked"})).status,403,who);
    await assert.rejects(asRole("principal",USERS.p2[0],ID.s2,"SELECT * FROM eduos_transport_stop_edit($1,'add','Blocked',NULL,NULL)",[r.id]),e=>e.code==="42501");
    await assert.rejects(asRole("superintendent",USERS.supt2[0],null,"SELECT * FROM eduos_transport_stop_edit($1,'add','Blocked',NULL,NULL)",[r.id],ID.d2),e=>e.code==="42501");
    assert.equal((await as("p1")("POST",`/api/transport/routes/${r.id}/stops`,{name:"",time:null})).status,400);
    const history=(await as("p1")("GET",`/api/transport/routes/${r.id}/history`)).body.data;
    assert.ok(history.some(h=>h.kind==="stop_added")); assert.ok(history.some(h=>h.kind==="stops_reordered"));
  });

  it("retires without deleting, refuses riders and direct-SQL scope or history writes",async()=>{
    const r=await route();
    const retired=await as("p1")("POST",`/api/transport/routes/${r.id}/stops/${r.stops[1]}/retire`);
    assert.equal(retired.status,200,JSON.stringify(retired.body));
    assert.deepEqual((await admin.query("SELECT active,seq FROM transport_stops WHERE id=$1",[r.stops[1]])).rows[0],{active:false,seq:null});
    assert.equal((await admin.query("SELECT count(*)::int n FROM transport_stops WHERE route_id=$1 AND active",[r.id])).rows[0].n,1);
    await assert.rejects(asRole("principal",USERS.p2[0],ID.s2,"INSERT INTO transport_stops(district_id,school_id,route_id,seq,name) VALUES($1,$2,$3,1,'No')",[ID.d1,ID.s1,r.id]));
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"INSERT INTO transport_stops(district_id,school_id,route_id,seq,name) VALUES($1,$2,$3,9,'Gap')",[ID.d1,ID.s1,r.id]),e=>e.code==="23514");
    await assert.rejects(asRole("teacher",USERS.t1[0],ID.s1,"INSERT INTO transport_stops(district_id,school_id,route_id,seq,name) VALUES($1,$2,$3,3,'No')",[ID.d1,ID.s1,r.id]),e=>["42501","23514"].includes(e.code));
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1",[USERS.p1[0]]);
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"INSERT INTO transport_stops(district_id,school_id,route_id,seq,name) VALUES($1,$2,$3,3,'No')",[ID.d1,ID.s1,r.id]),e=>["42501","23514"].includes(e.code));
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1",[USERS.p1[0]]);
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"UPDATE transport_stops SET seq=1 WHERE id=$1",[r.stops[0]]));
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"UPDATE transport_stops SET seq=2 WHERE id=$1",[r.stops[0]]),e=>e.code==="42501");
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"UPDATE transport_stops SET seq=9 WHERE id=$1",[r.stops[0]]),e=>e.code==="42501");
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"SELECT * FROM eduos_transport_stop_edit($1,'reorder',NULL,NULL,$2::uuid[])",[r.id,[]]),e=>e.code==="22023");
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"SELECT * FROM eduos_transport_stop_edit($1,'reorder',NULL,NULL,$2::uuid[])",[r.id,[r.stops[0],r.stops[0]]]),e=>e.code==="22023");
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"DELETE FROM transport_stops WHERE id=$1",[r.stops[0]]));
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"INSERT INTO transport_route_changes(district_id,school_id,route_id,kind,changes) VALUES($1,$2,$3,'stop_added','{}')",[ID.d1,ID.s1,r.id]));
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"UPDATE transport_route_changes SET changes='{}'"));
  });

  it("refuses stop retirement with active riders, during today's run, and on a retired route",async()=>{
    const r=await route(), stop=r.stops[0];
    await admin.query("INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)",[ID.d1,ID.s1,r.id,stop,ID.alice,USERS.p1[0]]);
    assert.equal((await as("p1")("POST",`/api/transport/routes/${r.id}/stops/${stop}/retire`)).status,409);
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"SELECT * FROM eduos_transport_stop_edit($1,'remove',NULL,NULL,$2::uuid[])",[r.id,[stop]]),e=>e.code==="23514");
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=now(),revoked_by=$2 WHERE route_id=$1",[r.id,USERS.p1[0]]);
    const today=(await asRole("principal",USERS.p1[0],ID.s1,"SELECT eduos_school_today($1)::text AS d",[ID.s1])).rows[0].d;
    await admin.query("INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date) VALUES($1,$2,$3,$4,$5)",[ID.d1,ID.s1,r.id,DRIVER,today]);
    assert.equal((await as("p1")("POST",`/api/transport/routes/${r.id}/stops/${stop}/retire`)).status,409);
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"SELECT * FROM eduos_transport_stop_edit($1,'remove',NULL,NULL,$2::uuid[])",[r.id,[stop]]),e=>e.code==="23514");
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"INSERT INTO transport_stops(district_id,school_id,route_id,seq,name) VALUES($1,$2,$3,3,'No')",[ID.d1,ID.s1,r.id]),e=>e.code==="23514");
    await admin.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE route_id=$1",[r.id]);
    await admin.query("UPDATE transport_routes SET status='retired' WHERE id=$1",[r.id]);
    assert.equal((await as("p1")("POST",`/api/transport/routes/${r.id}/stops`,{name:"No"})).status,409);
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,"INSERT INTO transport_stops(district_id,school_id,route_id,seq,name) VALUES($1,$2,$3,3,'No')",[ID.d1,ID.s1,r.id]),e=>e.code==="23514");
  });

  it("refuses assignments, edits, and check-ins at retired stops",async()=>{
    const r=await route(), retired=r.stops[1], active=r.stops[0];
    assert.equal((await as("p1")("POST",`/api/transport/routes/${r.id}/stops/${retired}/retire`)).status,200);
    assert.equal((await as("p1")("POST",`/api/transport/routes/${r.id}/riders`,{studentId:ID.alice,stopId:retired})).status,400);
    await assert.rejects(asRole("principal",USERS.p1[0],ID.s1,
      "INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)",
      [ID.d1,ID.s1,r.id,retired,ID.alice,USERS.p1[0]]));
    const edit=await as("p1")("PATCH",`/api/transport/routes/${r.id}/stops/${retired}`,{name:"Changed"});
    assert.equal(edit.status,404,JSON.stringify(edit.body));

    await admin.query("INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)",[ID.d1,ID.s1,r.id,active,ID.alice,USERS.p1[0]]);
    const today=(await asRole("principal",USERS.p1[0],ID.s1,"SELECT eduos_school_today($1)::text AS d",[ID.s1])).rows[0].d;
    const runId=(await admin.query("INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date,status,started_at) VALUES($1,$2,$3,$4,$5,'in_progress',now()) RETURNING id",[ID.d1,ID.s1,r.id,DRIVER,today])).rows[0].id;
    const checkin=await client(server.base,sessions.driver)("POST",`/api/transport/runs/${runId}/checkins`,{studentId:ID.alice,stopId:retired,event:"boarded"});
    assert.equal(checkin.status,400,JSON.stringify(checkin.body));
    await assert.rejects(asRole("driver",DRIVER,ID.s1,
      "INSERT INTO transport_checkins(district_id,school_id,run_id,student_id,stop_id,event,recorded_by) VALUES($1,$2,$3,$4,$5,'boarded',$6)",
      [ID.d1,ID.s1,runId,ID.alice,retired,DRIVER]));
  });
});
