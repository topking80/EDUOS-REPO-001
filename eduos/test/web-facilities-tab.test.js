// OPS-06: the Facilities tab (the equipment and asset register, inspections, parts
// and work orders). A role gets the tab exactly when the server lets it read the
// register (src/school-asset-routes.js); district roles read it, school roles keep it.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const routes = fs.readFileSync("src/school-asset-routes.js", "utf8");
const list = name => JSON.parse(routes.match(new RegExp(`const ${name} = (\\[[^\\]]*\\]);`))[1]);
const DISTRICT = list("DISTRICT"), SCHOOL = list("SCHOOL");
const tabsSrc = app.slice(app.indexOf("const ROLE_TABS"), app.indexOf("};", app.indexOf("const ROLE_TABS")) + 2);
const tabsForSrc = app.slice(app.indexOf("const isVP ="), app.indexOf("const roleName ="));
const { ROLE_TABS } = runInNewContext(`${tabsSrc}\n;({ ROLE_TABS })`, {});
const tabs = me => runInNewContext(`${tabsSrc}\nconst state={me:${JSON.stringify(me)}};\n${tabsForSrc}\n;tabsFor().map(t => t[0])`, {});
// A vice principal signs in with the principal's role (authorityRole in src/auth.js).
const signIn = role => role === "vice_principal" ? { role: "principal", membershipRole: role } : { role };

it("the server's register readers are the roles the tab is for", () => {
  assert.deepEqual(DISTRICT, ["superintendent", "it_admin"]);
  assert.deepEqual(SCHOOL, ["principal", "maintenance"]);
});

it("every role the server lets read the register gets one Facilities tab", () => {
  for (const role of ["superintendent", "it_admin", "principal", "vice_principal", "maintenance"]) {
    const ids = tabs(signIn(role));
    assert.equal(ids.filter(id => id === "facilities").length, 1, role);
  }
});

it("no role the server refuses gets the Facilities tab", () => {
  const readers = new Set([...DISTRICT, ...SCHOOL, "vice_principal"]);
  const refused = Object.keys(ROLE_TABS).filter(role => !readers.has(role));
  assert.ok(refused.length >= 10, "read ROLE_TABS from app.js");
  for (const role of refused) assert.ok(!tabs(signIn(role)).includes("facilities"), `${role} must not get the tab`);
});

it("the view shows school keepers the editable register and district roles the read-only one", () => {
  const view = app.slice(app.indexOf("async function specializedOpsView"), app.indexOf("VIEWS.operations = specializedOpsView"));
  const readers = JSON.parse(view.match(/canReadAssets = domain === "facilities" && (\[[^\]]*\])/)[1]);
  const managers = JSON.parse(view.match(/assetRegisterPanel\(assets, (\[[^\]]*\])\.includes\(state\.me\.role\)\)/)[1]);
  for (const role of [...DISTRICT, ...SCHOOL]) assert.ok(readers.includes(role), `${role} reads the register`);
  for (const role of SCHOOL) assert.ok(managers.includes(role), `${role} keeps the register`);
  for (const role of DISTRICT) assert.ok(!managers.includes(role), `${role} must only read the register`);
  assert.match(app, /VIEWS\.facilities = specializedOpsView;/);
  // On the Facilities tab a vice principal sees the Facilities heading, not their Operations queue's title.
  assert.match(view, /const opsRole = OPS_ROLE\[domain && state\.me\.membershipRole === "vice_principal" \? "" : state\.me\.membershipRole \|\| state\.me\.role\];/);
});
