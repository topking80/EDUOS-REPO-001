// STATE-01: the state index and educators' licenses against real PostgreSQL, as
// the runtime role: everyone reads the index; the superintendent sets the
// district's state and adds sourced entries; an educator records their own
// licenses; the district verifies; a change needs verifying again; a principal
// reads only their school's people; other districts see nothing.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("STATE-01 state index and licenses against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s = {}, lic;
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const inDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "t1", "pa"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("lists every state and DC; one state's index carries its sources", async () => {
    const all = ok(await as("pa")("GET", "/api/states"));
    assert.equal(all.states.length, 51);
    assert.equal(all.districtState, null);
    const tx = ok(await as("t1")("GET", "/api/states/tx"));
    assert.equal(tx.name, "Texas");
    const agency = tx.sections.find(x => x.key === "agency").entries;
    assert.ok(agency.length > 0, "Texas has an education agency entry");
    assert.ok(agency.every(e => e.url.startsWith("https://") && e.source && e.checked), "every curated link has a source and a date");
    assert.ok(tx.sections.find(x => x.key === "athletics").entries.some(e => e.from === "national"));
    assert.equal((await as("t1")("GET", "/api/states/zz")).status, 404);
  });

  it("serves the Maine and West Virginia school-data links to a signed-in parent", async () => {
    for (const [code, url, source] of [
      ["ME", "https://www.maine.gov/doe/index.php/dashboard", "https://www.maine.gov/doe/node/4059"],
      ["WV", "https://wvde.us/data-school-improvement/education-data", "https://wvde.us/data-school-improvement/education-data"]
    ]) {
      const index = ok(await as("pa")("GET", `/api/states/${code}`));
      assert.equal(index.code, code);
      const agency = index.sections.find(section => section.key === "agency");
      const link = agency?.entries.find(entry => entry.url === url);
      assert.ok(link, `${code} exposes its school-data link under Education agency`);
      assert.equal(link.source, source);
      assert.equal(link.from, "eduos");
      assert.match(link.checked, /^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("serves the supplemental state school-data links alongside contacts to a signed-in parent", async () => {
    const all = ok(await as("pa")("GET", "/api/states"));
    for (const [code, url, source] of [
      ["AK", "https://education.alaska.gov/DOE_Rolodex/SchoolCalendar", "https://education.alaska.gov/DOE_Rolodex/SchoolCalendar"],
      ["AL", "https://www.alabamaachieves.org/al-ppsl/", "https://www.alabamaachieves.org/al-ppsl/"],
      ["AR", "https://myschoolinfo.arkansas.gov/search", "https://myschoolinfo.arkansas.gov/search"],
      ["AZ", "https://azreportcards.azed.gov/search", "https://www.azed.gov/data/public-data-sets"],
      ["CA", "https://www.cde.ca.gov/SchoolDirectory/", "https://www.cde.ca.gov/SchoolDirectory/"],
      ["CT", "https://portal.ct.gov/en/sde/performance/edsight", "https://portal.ct.gov/en/sde/performance/edsight"],
      ["FL", "https://edudata.fldoe.org/", "https://edudata.fldoe.org/"],
      ["GA", "https://goews.georgia.gov/dashboards-data-report-card/georgia-school-grades-reports", "https://goews.georgia.gov/dashboards-data-report-card/georgia-school-grades-reports"],
      ["IL", "https://irc.isbe.net/", "https://irc.isbe.net/Help"],
      ["MA", "https://reportcards.doe.mass.edu/", "https://www.doe.mass.edu/accountability/report-cards/default.html"],
      ["DE", "https://reportcard.doe.k12.de.us/", "https://education.delaware.gov/community/data/report-card-resources/"],
      ["HI", "https://hawaiipublicschools.org/data-reports/school-reports/", "https://hawaiipublicschools.org/data-reports/school-reports/"],
      ["IA", "https://educate.iowa.gov/pk-12/essa", "https://educate.iowa.gov/pk-12/essa"],
      ["ID", "https://www.idahoreportcard.org/", "https://www.idahoreportcard.org/"],
      ["KS", "https://ksreportcard.ksde.gov/", "https://ksreportcard.ksde.gov/"],
      ["LA", "https://doe.louisiana.gov/data-and-reports/performance-scores", "https://doe.louisiana.gov/data-and-reports/performance-scores"],
      ["MT", "https://opi.mt.gov/Innovative-Learning/School-Improvement/Report-Card", "https://opi.mt.gov/Innovative-Learning/School-Improvement/Report-Card"],
      ["NE", "https://www.education.ne.gov/dataservices/nep/", "https://www.education.ne.gov/dataservices/nep/"],
      ["NV", "https://doe.nv.gov/offices/office-of-assessment-data-and-accountability-management-adam/accountability/nevada-report-card", "https://doe.nv.gov/offices/office-of-assessment-data-and-accountability-management-adam/accountability/nevada-report-card"],
      ["NH", "https://my.doe.nh.gov/iplatform", "https://my.doe.nh.gov/iplatform"],
      ["NM", "https://web.ped.nm.gov/bureaus/accountability/accountability-system-nm-vistas/", "https://web.ped.nm.gov/bureaus/accountability/accountability-system-nm-vistas/"],
      ["ND", "https://insights.nd.gov/Education/MapSearch", "https://insights.nd.gov/Education/MapSearch"],
      ["RI", "https://reportcard.ride.ri.gov/", "https://reportcard.ride.ri.gov/"],
      ["MS", "https://msrc.mdek12.org/", "https://msrc.mdek12.org/"],
      ["VT", "https://schoolsnapshot.vermont.gov/", "https://schoolsnapshot.vermont.gov/"],
      ["WY", "https://edu.wyoming.gov/transparency/essa-state-report-card/", "https://edu.wyoming.gov/transparency/essa-state-report-card/"],
      ["DC", "https://osse.dc.gov/page/dc-school-report-card-resource-library", "https://osse.dc.gov/page/dc-school-report-card-resource-library"],
      ["OK", "https://oklahoma.gov/education/oklaschools/public-school-report-card.html", "https://oklahoma.gov/education/oklaschools/public-school-report-card.html"],
      ["UT", "https://reportcard.schools.utah.gov/", "https://reportcard.schools.utah.gov/"],
      ["SC", "https://screportcards.ed.sc.gov/", "https://screportcards.ed.sc.gov/"],
      ["SD", "https://doe.sd.gov/reportcard/", "https://doe.sd.gov/reportcard/"],
      ["MD", "https://reportcard.msde.maryland.gov/Main/Index", "https://reportcard.msde.maryland.gov/Main/Index"],
      ["NJ", "https://www.nj.gov/education/spr/", "https://www.nj.gov/education/spr/"],
      ["OR", "https://www.oregon.gov/ode/schools-and-districts/reportcards/reportcards/Pages/default.aspx", "https://www.oregon.gov/ode/schools-and-districts/reportcards/reportcards/Pages/default.aspx"],
      ["CO", "https://www.cde.state.co.us/schoolview/explore/welcome", "https://www.cde.state.co.us/schoolview/explore/welcome"],
      ["MN", "https://rc.education.mn.gov/", "https://rc.education.mn.gov/"],
      ["WA", "https://reportcard.ospi.k12.wa.us/", "https://reportcard.ospi.k12.wa.us/"],
      ["IN", "https://www.in.gov/doe/indiana-graduates-prepared-to-succeed-indiana-gps/", "https://www.in.gov/doe/indiana-graduates-prepared-to-succeed-indiana-gps/"],
      ["KY", "https://www.education.ky.gov/Open-House/Pages/School-Report-Card-Suite.aspx", "https://www.education.ky.gov/Open-House/Pages/School-Report-Card-Suite.aspx"],
      ["MO", "https://dese.mo.gov/data-system-management/directory", "https://dese.mo.gov/data-system-management/directory"],
      ["MI", "https://www.michigan.gov/mde/services/school-performance-supports/accountability/parent-dashboard", "https://www.michigan.gov/mde/services/school-performance-supports/accountability/parent-dashboard"],
      ["PA", "https://www.pa.gov/agencies/education/programs-and-services/schools/every-student-succeeds-act-essa/future-ready-pa-index", "https://www.pa.gov/agencies/education/programs-and-services/schools/every-student-succeeds-act-essa/future-ready-pa-index"],
      ["WI", "https://apps6.dpi.wi.gov/reportcards", "https://apps6.dpi.wi.gov/reportcards"],
      ["NC", "https://www.dpi.nc.gov/data-reports/school-report-cards", "https://www.dpi.nc.gov/data-reports/school-report-cards"],
      ["TN", "https://www.tn.gov/education/families/report-card.html.html", "https://www.tn.gov/education/families/report-card.html.html"],
      ["VA", "https://schoolquality.virginia.gov/", "https://schoolquality.virginia.gov/"],
      ["NY", "https://data.nysed.gov/", "https://datasupport.nysed.gov/hc/en-us/articles/115000783763-Where-can-I-find-the-New-York-State-Report-Cards"],
      ["OH", "https://education.ohio.gov/Topics/Data/Report-Card-Resources/Local-Report-Cards", "https://education.ohio.gov/Topics/Data/Report-Card-Resources/Local-Report-Cards"],
      ["TX", "https://tea.texas.gov/school-and-district-leaders/accountability/academic-accountability/performance-reporting/school-report-cards", "https://tea.texas.gov/school-and-district-leaders/accountability/academic-accountability/performance-reporting/school-report-cards"]
    ]) {
      const index = ok(await as("pa")("GET", `/api/states/${code}`));
      const agency = index.sections.find(section => section.key === "agency").entries;
      const entry = agency.find(e => e.url === url);
      assert.ok(entry, code);
      assert.equal(entry.source, source);
      assert.equal(entry.from, "eduos");
      assert.match(entry.checked, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(agency.some(e => e.url === `https://www.ed.gov/about/contact-us/state-contacts/${code.toLowerCase()}`), code);
      assert.equal(all.states.find(s => s.code === code).counts.agency, agency.length);
    }
  });

  it("the superintendent sets the state and adds sourced entries; others cannot", async () => {
    assert.equal((await as("p1")("PUT", "/api/district/state", { stateCode: "TX" })).status, 403);
    assert.equal((await as("supt1")("PUT", "/api/district/state", { stateCode: "XX" })).body.error, "invalid_state");
    for (const stateCode of ["constructor", "__proto__", ["TX"]]) {
      const invalid = await as("supt1")("PUT", "/api/district/state", { stateCode });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error, "invalid_state");
    }
    ok(await as("supt1")("PUT", "/api/district/state", { stateCode: "TX" }));
    assert.equal(ok(await as("t1")("GET", "/api/states")).districtState, "TX");
    const bad = { category: "licensing", title: "Certificate lookup", url: "http://example.org/x", verifiedOn: today };
    assert.equal((await as("supt1")("POST", "/api/states/TX/entries", bad)).body.error, "invalid_state_entry", "https only");
    assert.equal((await as("supt1")("POST", "/api/states/TX/entries", { ...bad, url: "https://example.org/x", verifiedOn: inDays(3) })).status, 400, "not checked in the future");
    assert.equal((await as("t1")("POST", "/api/states/TX/entries", { ...bad, url: "https://example.org/x" })).status, 403);
    const validEntry = { ...bad, url: "https://example.org/x", verifiedOn: "2024-02-29" };
    for (const patch of [
      { category: "constructor" }, { category: ["agency"] },
      { url: "HTTPS://example.org/x" }, { url: "https://example.org/a b" },
      { sourceUrl: " https://example.org/" }, { sourceUrl: ["https://example.org/"] }
    ]) {
      const invalid = await as("supt1")("POST", "/api/states/TX/entries", { ...validEntry, ...patch });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error, "invalid_state_entry");
    }
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM district_state_entries")).rows[0].n, 0);
    for (const verifiedOn of ["2025-13-01", "2025-02-29"]) {
      const rejected = await as("supt1")("POST", "/api/states/TX/entries", { ...bad, url: "https://example.org/lookup", verifiedOn });
      assert.equal(rejected.status, 400, verifiedOn);
      assert.equal(rejected.body.error, "invalid_state_entry");
    }
    const e = ok(await as("supt1")("POST", "/api/states/TX/entries", { ...bad, url: "https://example.org/lookup", sourceUrl: "https://example.org/", verifiedOn: "2024-02-29", description: "Look up a certificate" }), 201);
    const tx = ok(await as("t1")("GET", "/api/states/TX"));
    const lic = tx.sections.find(x => x.key === "licensing").entries;
    assert.equal(lic[0]?.checked, "2024-02-29");
    assert.deepEqual(lic.map(x => [x.title, x.from, x.addedBy]), [["Certificate lookup", "district", "Supt One"]]);
    assert.equal(ok(await as("supt2")("GET", "/api/states/TX")).sections.find(x => x.key === "licensing").entries.length, 0, "another district does not see it");
    ok(await as("supt1")("POST", `/api/state-entries/${e.id}/retire`, {}));
    assert.equal(ok(await as("t1")("GET", "/api/states/TX")).sections.find(x => x.key === "licensing").entries.length, 0);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM district_state_entries WHERE retired_at IS NOT NULL`)).rows[0].n, 1, "kept, retired");
  });

  it("uses the district calendar for source verification, including opposite time zones", async () => {
    const utc = (await admin.query("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day")).rows[0].day;
    assert.equal(ok(await as("supt1")("GET", "/api/states/TX")).districtToday, utc, "unset district falls back to UTC");
    for (const [name, districtId, zone] of [["supt1", ID.d1, "Pacific/Kiritimati"], ["supt2", ID.d2, "Etc/GMT+12"]]) {
      await admin.query("INSERT INTO district_place(district_id,location,time_zone) VALUES($1,'Date fixture',$2)", [districtId, zone]);
      try {
        const expected = (await admin.query("SELECT to_char(now() AT TIME ZONE $1::text, 'YYYY-MM-DD') AS day", [zone])).rows[0].day;
        const detail = ok(await as(name)("GET", "/api/states/TX"));
        assert.equal(detail.districtToday, expected, zone);
        const tomorrow = new Date(Date.parse(expected + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
        const entry = { category: "agency", title: "Date fixture", url: "https://example.invalid/source", verifiedOn: expected };
        assert.equal((await as(name)("POST", "/api/states/TX/entries", { ...entry, verifiedOn: tomorrow })).status, 400, zone);
        const created = ok(await as(name)("POST", "/api/states/TX/entries", entry), 201);
        assert.ok(ok(await as(name)("GET", "/api/states/TX")).sections.find(x => x.key === "agency").entries.some(e => e.id === created.id && e.checked === expected));
        ok(await as(name)("POST", `/api/state-entries/${created.id}/retire`, {}));
      } finally {
        await admin.query("DELETE FROM district_place WHERE district_id=$1", [districtId]);
      }
    }
  });

  it("an educator records a license; the district verifies; an edit needs verifying again", async () => {
    assert.equal((await as("pa")("GET", "/api/licenses/mine")).status, 403);
    assert.equal((await as("t1")("POST", "/api/licenses", { stateCode: "TX", number: "123", type: "Standard", issuedOn: inDays(10), expiresOn: inDays(5) })).body.error, "invalid_license");
    const record = { stateCode: "TX", number: "TX-445566", type: "Standard Teaching", endorsements: "Math 7-12", issuedOn: "2024-02-29", expiresOn: inDays(40) };
    for (const [key, value] of [["issuedOn", "2025-13-01"], ["expiresOn", "2025-01-32"]]) {
      const rejected = await as("t1")("POST", "/api/licenses", { ...record, [key]: value });
      assert.equal(rejected.status, 400, key);
      assert.equal(rejected.body.error, "invalid_license");
    }

    for (const stateCode of ["constructor", "__proto__"]) {
      const invalid = await as("t1")("POST", "/api/licenses", { ...record, stateCode });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error, "invalid_license");
    }
    lic = ok(await as("t1")("POST", "/api/licenses", record), 201);
    const invalidStateEdit = await as("t1")("PUT", `/api/licenses/${lic.id}`, { ...record, stateCode: "constructor" });
    assert.equal(invalidStateEdit.status, 400);
    assert.equal(invalidStateEdit.body.error, "invalid_license");

    assert.equal(lic.issuedOn, "2024-02-29");
    const rejectedEdit = await as("t1")("PUT", `/api/licenses/${lic.id}`, { ...record, expiresOn: "2025-13-01" });
    assert.equal(rejectedEdit.status, 400);
    assert.equal(rejectedEdit.body.error, "invalid_license");
    assert.deepEqual([lic.status, lic.daysLeft, lic.state], ["self_reported", 40, "Texas"]);
    ok(await as("p2")("POST", "/api/licenses", { stateCode: "OH", number: "OH-1", type: "Principal", expiresOn: inDays(400) }), 201);

    // Nobody but the district verifies, not even the owner.
    assert.equal((await as("t1")("POST", `/api/licenses/${lic.id}/verify`, { decision: "verified" })).status, 403);
    const { district_id } = (await admin.query(`SELECT district_id FROM educator_licenses WHERE id=$1`, [lic.id])).rows[0];
    await assert.rejects(admin.query(`SET ROLE ${db.names.app}; SELECT set_config('app.district_id','${district_id}',false),
      set_config('app.user_id','${USERS.t1[0]}',false), set_config('app.role','teacher',false); UPDATE educator_licenses SET status='verified',verified_by='${USERS.t1[0]}' WHERE id='${lic.id}'`), /only the district verifies/)
      .finally(() => admin.query(`RESET ROLE`));

    const v = ok(await as("supt1")("POST", `/api/licenses/${lic.id}/verify`, { decision: "verified", note: "Checked on the state lookup" }));
    assert.deepEqual([v.status, v.note], ["verified", "Checked on the state lookup"]);
    assert.equal(ok(await as("t1")("GET", "/api/licenses/mine"))[0].verifiedBy, "Supt One");

    const edited = ok(await as("t1")("PUT", `/api/licenses/${lic.id}`, { stateCode: "TX", number: "TX-445566", type: "Standard Teaching", endorsements: "Math 7-12, Physics", issuedOn: "2022-07-01", expiresOn: inDays(40) }));
    assert.deepEqual([edited.status, edited.verifiedBy ?? null], ["self_reported", null], "an edit resets verification");
    assert.equal((await as("p1")("PUT", `/api/licenses/${lic.id}`, { stateCode: "TX", number: "x", type: "y" })).status, 404, "only the owner edits");
  });

  it("leaders see licenses in scope, with expiring soon", async () => {
    const district = ok(await as("supt1")("GET", "/api/licenses"));
    assert.deepEqual(district.map(l => l.name).sort(), ["Principal S2", "Teacher S1"]);
    assert.deepEqual(ok(await as("supt1")("GET", "/api/licenses?expiringWithin=90")).map(l => l.name), ["Teacher S1"]);
    assert.deepEqual(ok(await as("p1")("GET", "/api/licenses")).map(l => l.name), ["Teacher S1"], "a principal: their own school only");
    assert.deepEqual(ok(await as("p2")("GET", "/api/licenses")).map(l => l.name), ["Principal S2"]);
    assert.deepEqual(ok(await as("supt2")("GET", "/api/licenses")), [], "other districts see none");
    assert.equal((await as("t1")("GET", "/api/licenses")).status, 403);
  });

  it("an educator retires their own license; it is kept", async () => {
    ok(await as("t1")("POST", `/api/licenses/${lic.id}/retire`, {}));
    assert.deepEqual(ok(await as("t1")("GET", "/api/licenses/mine")), []);
    assert.equal((await as("supt1")("POST", `/api/licenses/${lic.id}/retire`, {})).status, 404, "only the owner retires");
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM educator_licenses WHERE id=$1`, [lic.id])).rows[0].n, 1);
  });

  it("keeps both district-date boundaries visible behind 1,000 expired licenses", async () => {
    await admin.query("INSERT INTO district_place(district_id,location,time_zone) VALUES($1,'Date fixture','Pacific/Kiritimati')", [ID.d1]);
    await admin.query(`INSERT INTO educator_licenses(district_id,user_id,state_code,license_number,license_type,expires_on)
      SELECT $1,$2,'TX','TX-' || n,'Teaching',(now() AT TIME ZONE 'Pacific/Kiritimati')::date + n
      FROM generate_series(-1000,91) n WHERE n <= 0 OR n >= 90`, [ID.d1, USERS.t1[0]]);
    const list = ok(await as("supt1")("GET", "/api/licenses?expiringWithin=90"));
    assert.deepEqual(list.map(l => [l.number, l.daysLeft]), [["TX-0", 0], ["TX-90", 90]]);
  });

  it("pages all matching staff licenses with stable ties and district isolation", async () => {
    await admin.query(`INSERT INTO educator_licenses(district_id,user_id,state_code,license_number,license_type,expires_on)
      SELECT $1,$2,'TX','PAGING-' || n,'Teaching',(now() AT TIME ZONE 'UTC')::date + 5
      FROM generate_series(1,1001) n`, [ID.d2, USERS.supt2[0]]);
    const expected = (await admin.query("SELECT id FROM educator_licenses WHERE district_id=$1 ORDER BY id", [ID.d2])).rows.map(r => r.id);
    assert.equal(expected.length, 1001);
    for (const filter of ["", "status=self_reported", "expiringWithin=90"]) {
      const join = filter ? filter + "&" : "";
      const first = await as("supt2")("GET", `/api/licenses?${join}page=1`);
      const second = await as("supt2")("GET", `/api/licenses?${join}page=2`);
      assert.equal(ok(first).length, 1000);
      assert.deepEqual(first.body.pagination, { page: 1, hasMore: true });
      assert.equal(ok(second).length, 1);
      assert.deepEqual(second.body.pagination, { page: 2, hasMore: false });
      assert.deepEqual([...first.body.data, ...second.body.data].map(l => l.id), expected);
    }
    const invalid = await as("supt2")("GET", "/api/licenses?page=0");
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, "invalid_page");
    assert.equal((await as("t1")("GET", "/api/licenses?page=2")).status, 403);
    assert.ok(ok(await as("supt1")("GET", "/api/licenses?page=2")).every(l => !expected.includes(l.id)));
  });
});
