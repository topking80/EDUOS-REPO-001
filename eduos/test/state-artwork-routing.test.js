import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, lstatSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { JURISDICTIONS } from "../src/state-index-data.js";

const appJs = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/app/app.css", import.meta.url), "utf8");
const screenDart = readFileSync(new URL("../mobile/flutter/lib/ui/screens/state_artwork_screens.dart", import.meta.url), "utf8");
const pubspec = readFileSync(new URL("../mobile/flutter/pubspec.yaml", import.meta.url), "utf8");

const sheets = [
  "132-puerto-rico-home.webp",
  "133-american-samoa-home.webp",
  "134-us-virgin-islands-home.webp",
  "135-guam-home.webp",
  "136-northern-mariana-islands-home.webp",
  "137-select-your-state-or-territory.webp",
  "138-arizona-select-a-district.webp",
  "139-alabama-select-a-district.webp",
  "140-arkansas-select-a-district.webp",
  "141-california-select-a-district.webp",
  "142-alaska-select-a-district.webp",
  "143-connecticut-select-a-district.webp",
  "144-georgia-select-a-district.webp",
  "145-colorado-select-a-district.webp",
  "147-florida-select-a-district.webp",
  "149-delaware-select-a-district.webp",
  "150-hawaii-select-a-district.webp",
  "151-iowa-select-a-district.webp",
  "152-indiana-select-a-district.webp",
  "153-illinois-select-a-district.webp",
  "154-idaho-select-a-district.webp",
  "155-maryland-select-a-district.webp",
  "156-maine-select-a-district.webp",
  "157-kansas-select-a-district.webp",
  "158-kentucky-select-a-district.webp",
  "159-louisiana-select-a-district.webp",
  "160-michigan-select-a-district.webp",
  "161-massachusetts-select-a-district.webp",
  "162-montana-select-a-district.webp",
  "163-missouri-select-a-district.webp",
  "164-minnesota-select-a-district.webp",
  "165-mississippi-select-a-district.webp",
  "166-nebraska-select-a-district.webp",
  "167-new-york-select-a-district.webp",
  "168-new-hampshire-select-a-district.webp",
  "169-new-jersey-select-a-district.webp",
  "170-nevada-select-a-district.webp",
  "171-new-mexico-select-a-district.webp",
  "172-north-dakota-select-a-district.webp",
  "173-ohio-select-a-district.webp",
  "174-oklahoma-select-a-district.webp",
  "175-oregon-select-a-district.webp",
  "176-north-carolina-select-a-district.webp",
  "177-pennsylvania-select-a-district.webp",
  "178-rhode-island-select-a-district.webp",
  "179-south-dakota-select-a-district.webp",
  "180-texas-select-a-district.webp",
  "181-tennessee-select-a-district.webp",
  "182-south-carolina-select-a-district.webp",
  "183-utah-select-a-district.webp",
  "188-washington-select-a-district.webp",
  "189-vermont-select-a-district.webp",
  "190-west-virginia-select-a-district.webp",
  "191-wisconsin-select-a-district.webp",
  "192-virginia-select-a-district.webp",
  "193-northern-mariana-islands-select-a-district.webp",
  "194-american-samoa-select-a-district.webp",
  "195-guam-select-a-district.webp",
  "196-us-virgin-islands-select-a-district.webp",
  "197-puerto-rico-select-a-district.webp",
  "198-wyoming-select-a-district.webp",
];
const stateCodes = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
];
const territoryCodes = ["AS", "GU", "MP", "PR", "VI"];

test("ART-2 web routes and data table are wired", () => {
  for (const name of ["VIEWS.statepicker", "VIEWS.territory", "VIEWS.districtpicker"]) {
    assert.match(appJs, new RegExp(name.replace(".", "\\.") + "\\s*=\\s*async"));
  }
  assert.match(appJs, /"statepicker", "territory", "districtpicker"/);
  for (const id of ["pr", "as", "vi", "gu", "mp"]) assert.match(appJs, new RegExp(`id: '${id}'`));
  assert.equal(stateCodes.length, 50);
  for (const code of stateCodes) {
    assert.match(appJs, new RegExp(`code: '${code}', name:`));
  }
  for (const code of territoryCodes) {
    assert.match(appJs, new RegExp(`code: '${code}', name:`));
  }
  for (const sheet of sheets) {
    assert.ok(appJs.includes(sheet), sheet);
  }
  assert.match(appJs, /ART_SHEETS\s*=\s*'\/app\/artwork'/);
  assert.match(appJs, /openView\('territory', \{ territoryId:/);
  assert.match(appJs, /openView\('districtpicker', \{ districtStateCode:/);
  assert.match(appJs, /go\("statepicker"\)/);
  // Territory pickers are registered for deep links but not listed as state tiles.
  assert.match(appJs, /DISTRICT_PICK_STATES_ONLY/);
  assert.match(appJs, /TERRITORY_PICK_CODES/);
  assert.match(appJs, /const stateTiles = DISTRICT_PICK_STATES_ONLY\.map/);
});

test("ART-2 artwork tiles have accessible labels and focusable controls", () => {
  assert.match(appJs, /aria-label': label/);
  assert.match(appJs, /class: 'art-tile'/);
  assert.match(appJs, /alt/); // artSheet takes alt
  assert.match(css, /\.art-tile[\s\S]*min-height:\s*44px/);
  assert.match(css, /\.art-tile:focus-visible/);
});

test("ART-2 ships real artwork assets (no symlinks)", () => {
  for (const sheet of sheets) {
    const web = new URL(`../public/app/artwork/${sheet}`, import.meta.url);
    const flutter = new URL(`../mobile/flutter/assets/artwork/${sheet}`, import.meta.url);
    assert.ok(existsSync(web), `missing web ${sheet}`);
    assert.ok(existsSync(flutter), `missing flutter ${sheet}`);
    assert.equal(lstatSync(web).isSymbolicLink(), false, `web ${sheet} is a symlink`);
    assert.equal(lstatSync(flutter).isSymbolicLink(), false, `flutter ${sheet} is a symlink`);
  }
  // The old symlink locations must not come back.
  for (const p of ["../public/artwork", "../mobile/flutter/assets/artwork/132-puerto-rico-home.png"]) {
    const u = new URL(p, import.meta.url);
    if (existsSync(u)) assert.equal(lstatSync(u).isSymbolicLink(), false, `${p} must not be a symlink`);
  }
  for (const sheet of sheets) {
    assert.ok(screenDart.includes(sheet), sheet);
  }
  assert.match(pubspec, /- assets\/artwork\//);
});

// Execute the actual router with synthetic browser/rendering boundaries. The
// browser smoke test separately verifies real navigation and the final heading.
function routerFixture() {
  const helpersAt = appJs.indexOf("function locationKey(");
  const goAt = appJs.indexOf("async function go(");
  const goEnd = appJs.indexOf("const liveIncidents =", goAt);
  const artwork = appJs.slice(appJs.indexOf("const ART_SHEETS ="), appJs.indexOf("const levelChip ="));
  const router = appJs.slice(helpersAt < 0 ? goAt : helpersAt, goEnd);
  return runInNewContext(`(() => {
    const state = { me: { role: "parent" }, safety: [] };
    const location = { hash: "#/statepicker" }, history = { pushState: (_, __, url) => { location.hash = url; } };
    const classList = { toggle() {}, remove() {} };
    const document = { body: { classList } }, window = { scrollTo() {} };
    const main = { replaceChildren() {}, querySelector() { return null; }, removeAttribute() {}, focus() {} };
    const VIEWS = { territory: () => [], districtpicker: () => [], stateinfo: () => [], statepicker: () => [], safety: () => [] };
    const STAFF_ROLES = [], DISMISSAL_CREW_ROLES = [], liveIncidents = () => state.safety;
    const renderTabs = () => {}, refreshUnread = () => {}, $main = () => main, familyBar = () => null, districtAlertBanner = () => null;
    const h = () => null, clearInterval = () => {};
    ${artwork}
    ${router}
    const parse = typeof viewFromHash === "function" ? viewFromHash : hash => hash.replace(/^#\\//, "");
    return { go, parse, location, state };
  })()`, {});
}

test("ART-2 selections are serialized into their history destinations", async () => {
  const { go, location, state } = routerFixture();
  state.territoryId = "gu";
  await go("territory");
  assert.equal(location.hash, "#/territory/gu");
  state.territoryId = "mp";
  await go("territory");
  assert.equal(location.hash, "#/territory/mp");
  state.districtStateCode = "CA";
  await go("districtpicker");
  assert.equal(location.hash, "#/districtpicker/CA");
  for (const code of ["CO", "TX", "WY", "GU"]) {
    state.districtStateCode = code;
    await go("districtpicker");
    assert.equal(location.hash, `#/districtpicker/${code}`);
  }
  state.stateCode = "CA";
  await go("stateinfo");
  assert.equal(location.hash, "#/stateinfo/CA");
});

test("ART-2 deep links restore the selected code; missing or unknown artwork ids return to picker", () => {
  const { parse, state } = routerFixture();
  assert.equal(parse("#/territory/gu"), "territory");
  assert.equal(state.territoryId, "gu");
  assert.equal(parse("#/territory/mp"), "territory");
  assert.equal(state.territoryId, "mp");
  assert.equal(parse("#/territory/unknown"), "statepicker");
  assert.equal(state.territoryId, undefined);
  assert.equal(parse("#/territory"), "statepicker");
  assert.equal(parse("#/districtpicker/CA"), "districtpicker");
  assert.equal(state.districtStateCode, "CA");
  for (const code of ["CO", "TX", "WY"]) {
    assert.equal(parse(`#/districtpicker/${code}`), "districtpicker");
    assert.equal(state.districtStateCode, code);
  }
  for (const code of ["AS", "GU", "MP", "PR", "VI"]) {
    assert.equal(parse(`#/districtpicker/${code}`), "districtpicker");
    assert.equal(state.districtStateCode, code);
  }
  assert.equal(parse("#/districtpicker/ZZ"), "statepicker");
  assert.equal(parse("#/stateinfo/CA"), "stateinfo");
  assert.equal(state.stateCode, "CA");
  assert.equal(parse("#/stateinfo"), "states");
  assert.equal(state.stateCode, undefined);
  assert.equal(parse("#/scan?code=fixture"), "scan?code=fixture");
});

test("ART-2 navigation still yields to a live incident", async () => {
  const { go, state, location } = routerFixture();
  state.safety = [{ status: "active" }];
  state.territoryId = "gu";
  await go("territory");
  assert.equal(location.hash, "#/safety");
});

test("ART-2 Flutter state index shortcuts match the signed-in index coverage", () => {
  const indexCodes = new Set(JURISDICTIONS.map(([code]) => code));
  assert.equal(indexCodes.size, 51);
  for (const code of stateCodes) assert.ok(indexCodes.has(code), code);
  for (const code of territoryCodes) assert.ok(!indexCodes.has(code), code);
  // Territory directory artwork stays available, but the state-specific index
  // route would call /api/states/:code and return state_not_found.
  assert.match(screenDart, /if \(!territoryPickCodes\.contains\(s\.code\)\)\s+_NavTile\([\s\S]*?path: '\/app\/#\/stateinfo\/\$\{s\.code\}'/);
  assert.doesNotMatch(screenDart, /states and territories index/i);
  assert.equal(screenDart.match(/State index \(50 states and D\.C\.\)/g)?.length, 3);
});


test("territory shortcuts follow the role's available tabs", async () => {
  const part = (start, end) => appJs.slice(appJs.indexOf(start), appJs.indexOf(end, appJs.indexOf(start)));
  const state = { territoryId: "gu" };
  const territory = runInNewContext(`
    ${part("const ROLE_TABS =", "const APP_NAME =")}
    ${part("const ART_SHEETS =", "const levelChip =")}
    ${part("function validLocation(", "function viewHash(")}
    const tabsFor = () => ROLE_TABS[state.me.role];
    ${part("VIEWS.territory =", "VIEWS.districtpicker =")}
    VIEWS.territory`, { state, VIEWS: {}, h: (_, attrs, ...kids) => kids, icon: () => null, back: () => null });
  for (const role of ["it_admin", "chief_of_staff", "teacher", "pupil"]) {
    state.me = { role };
    const labels = (await territory()).flat(Infinity);
    assert.equal(labels.includes("School notices and calendar"), ["teacher", "pupil"].includes(role), role);
    assert.equal(labels.includes("Messages"), role === "teacher", role);
    assert.equal(labels.includes("Help"), role === "pupil", role);
  }
});

test("the state index distinguishes state links from national directories", () => {
  assert.doesNotMatch(appJs, /states and territories index/i);
  assert.equal(appJs.match(/State index \(50 states and D\.C\.\)/g)?.length, 3);
  assert.match(appJs, /State links .*Object\.values\(x\.counts\)/);
  assert.match(appJs, /Counts exclude national directories/);
});
