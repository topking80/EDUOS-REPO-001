// Create a district and its first superintendent (32.1.0).
//
// EduOS only lets *provisioned* identities sign in, and from then on people are
// managed in the UI (Administration). Something has to create the first
// account: this command, run once by the operator as the migration OWNER role.
//
//   DATABASE_URL=<owner url> OIDC_ISSUER=<issuer> npm run db:bootstrap -- \
//     --district "Riverside Unified" --sub <superintendent's OIDC sub> \
//     --name "Dr. Maya Chen" --email maya.chen@district.org \
//     --location "Riverside, CA, US" --time-zone America/Los_Angeles
//
// A new district needs its location and time zone (asked for when the command
// runs in a terminal without them). The time zone is the district's day, and
// each new school starts in it. Before anything is saved the command checks
// this server's clock against a time server (--time-server, default
// TIME_SERVER or pool.ntp.org; "off" to skip) and refuses a clock that's off
// by more than CLOCK_MAX_OFFSET_MS (2 s): fix time sync on the host first. If
// the time server can't be reached it says so and carries on.
//
// Compose: docker compose run --rm migrate node src/bootstrap-district.js --district ... (same flags)
//
// The `sub` is the subject claim your identity provider puts in the ID token
// (Entra ID: the user's object id is NOT the sub; use the `sub` from a test
// sign-in or the provider's documentation). Idempotent: re-running with the
// same values changes nothing. It never deletes or demotes anyone.
import pg from "pg";
import { parseArgs } from "node:util";
import readline from "node:readline/promises";
import { checkClock, describeClock, DEFAULT_TIME_SERVER, DEFAULT_MAX_OFFSET_MS } from "./clock-check.js";

const EMAIL_RE = /^[^\s@]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;
const SUBJECT_RE = /^[A-Za-z0-9._:@|-]{1,255}$/;

const validZone = tz => { try { return typeof tz === "string" && tz.length <= 64 && Boolean(new Intl.DateTimeFormat("en-US", { timeZone: tz })); } catch { return false; } };

export async function bootstrapDistrict({ databaseUrl, issuer, district, sub, name, email, location, timeZone,
  timeServer = process.env.TIME_SERVER || DEFAULT_TIME_SERVER, maxOffsetMs = Number(process.env.CLOCK_MAX_OFFSET_MS || DEFAULT_MAX_OFFSET_MS), clockCheck = checkClock }) {
  if (!databaseUrl) throw new Error("DATABASE_URL (migration owner role) is required");
  if (!issuer || !/^https?:\/\//.test(issuer)) throw new Error("OIDC_ISSUER is required");
  if (!district || district.trim().length < 2 || district.length > 160) throw new Error("--district is required");
  if (!sub || !SUBJECT_RE.test(sub)) throw new Error("--sub must be the identity provider's subject claim");
  if (!name || !name.trim() || name.length > 160) throw new Error("--name is required");
  if (!email || !EMAIL_RE.test(email)) throw new Error("--email must be an email address");
  if (location !== undefined && (typeof location !== "string" || location.trim().length < 2 || location.length > 160)) throw new Error("--location must be the district's city and region, e.g. \"Riverside, CA, US\"");
  if (timeZone !== undefined && !validZone(timeZone)) throw new Error("--time-zone must be an IANA time zone, e.g. America/Los_Angeles");
  // The clock first: nothing is saved on a server whose clock is wrong.
  const clock = timeServer === "off" ? null : await clockCheck({ server: timeServer, maxOffsetMs });
  if (clock?.ok === false) throw new Error(describeClock(clock));
  const iss = issuer.replace(/\/$/, "");
  const client = new pg.Client({ connectionString: databaseUrl, application_name: "eduos-bootstrap" });
  await client.connect();
  const q = (sql, params) => client.query(sql, params);
  try {
    await q("BEGIN");
    // districts has no RLS of its own; look the district up by name first.
    let districtId = (await q("SELECT id FROM districts WHERE lower(name)=lower($1)", [district.trim()])).rows[0]?.id;
    const createdDistrict = !districtId;
    if (!districtId) districtId = (await q("SELECT gen_random_uuid() AS id")).rows[0].id;
    // FORCE ROW LEVEL SECURITY applies to the owner too: act inside the district.
    await q("SELECT set_config('app.district_id',$1,true)", [districtId]);
    if (createdDistrict) {
      await q("INSERT INTO districts(id,name) VALUES($1,$2)", [districtId, district.trim()]);
      // TRN-06 (db/386): a new district starts on "require"; districts without a row (those already on EduOS) warn.
      await q("INSERT INTO transport_eligibility_rules(district_id,rider_check) VALUES($1,'require')", [districtId]);
    }
    // Location and time zone: required until the district has them; given again, they're updated.
    const place = (await q("SELECT location, time_zone FROM district_place WHERE district_id=$1", [districtId])).rows[0];
    if (!place && (location === undefined || timeZone === undefined)) throw new Error("--location and --time-zone are required to set up a district");
    if (location !== undefined || timeZone !== undefined) {
      if (!(await q("SELECT 1 FROM pg_timezone_names WHERE name=$1", [timeZone ?? place.time_zone])).rowCount) throw new Error("--time-zone isn't one this database knows");
      await q(`INSERT INTO district_place(district_id,location,time_zone) VALUES($1,$2,$3)
               ON CONFLICT(district_id) DO UPDATE SET location=EXCLUDED.location,time_zone=EXCLUDED.time_zone,changed_by=NULL,changed_at=now()`,
        [districtId, (location ?? place.location).trim(), timeZone ?? place.time_zone]);
    }
    let user = (await q("SELECT id FROM users WHERE oidc_issuer=$1 AND oidc_subject=$2", [iss, sub])).rows[0];
    if (user) {
      const elsewhere = await q("SELECT 1 FROM memberships WHERE user_id=$1 AND district_id<>$2 LIMIT 1", [user.id, districtId]);
      if (elsewhere.rowCount) throw new Error("This identity already belongs to another district");
    } else {
      user = (await q("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$4) RETURNING id",
        [iss, sub, name.trim(), email.trim().toLowerCase()])).rows[0];
    }
    const m = await q(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default)
                       VALUES($1,$2,NULL,'superintendent',true) ON CONFLICT DO NOTHING RETURNING id`, [user.id, districtId]);
    await q(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,outcome,detail)
             VALUES($1::uuid,$3,'operator','bootstrap','district',$1::text,'success',$2)`,
      [districtId, JSON.stringify({ createdDistrict, superintendent: user.id, membershipCreated: m.rowCount === 1,
        ...(location !== undefined || timeZone !== undefined ? { location: location?.trim(), timeZone } : {}),
        clock: clock ? { server: clock.server, offsetMs: clock.offsetMs, error: clock.error } : "not_checked" }), user.id]);
    await q("COMMIT");
    return { districtId, userId: user.id, createdDistrict, membershipCreated: m.rowCount === 1, clock };
  } catch (e) { await q("ROLLBACK").catch(() => {}); throw e; }
  finally { await client.end(); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const { values } = parseArgs({ options: { district: { type: "string" }, sub: { type: "string" }, name: { type: "string" }, email: { type: "string" },
      location: { type: "string" }, "time-zone": { type: "string" }, "time-server": { type: "string" } } });
    // In a terminal, ask for what's missing.
    if (process.stdin.isTTY && (values.location === undefined || values["time-zone"] === undefined)) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        if (values.location === undefined) values.location = (await rl.question("Where is the district? (city, region, country, e.g. Riverside, CA, US): ")).trim() || undefined;
        if (values["time-zone"] === undefined) {
          const guess = Intl.DateTimeFormat().resolvedOptions().timeZone;
          values["time-zone"] = (await rl.question(`The district's time zone (IANA name) [${guess}]: `)).trim() || guess;
        }
      } finally { rl.close(); }
    }
    const r = await bootstrapDistrict({ databaseUrl: process.env.DATABASE_URL, issuer: process.env.OIDC_ISSUER, district: values.district, sub: values.sub,
      name: values.name, email: values.email, location: values.location, timeZone: values["time-zone"], ...(values["time-server"] ? { timeServer: values["time-server"] } : {}) });
    console.log(r.clock ? describeClock(r.clock) : "The clock wasn't checked (--time-server off).");
    console.log(`${r.createdDistrict ? "Created" : "Using existing"} district ${r.districtId}; superintendent ${values.name} ` +
      `(${values.sub}) ${r.membershipCreated ? "provisioned" : "was already provisioned"}. They can now sign in and add schools and people under Administration.`);
  } catch (e) { console.error(`bootstrap failed: ${e.message}`); process.exit(1); }
}
