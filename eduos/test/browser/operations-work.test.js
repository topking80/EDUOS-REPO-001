import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CHROME, startChrome, Page } from "./cdp.js";

// Exercise the production views in a blank Chromium tab. Only the surrounding
// shell, unrelated panels and HTTP transport are replaced with synthetic data.
const ui = fs.readFileSync(new URL("../../public/app/app.js", import.meta.url), "utf8");
const between = (from, to) => ui.slice(ui.indexOf(from), ui.indexOf(to, ui.indexOf(from)));
const views = [
  between("function h(tag,", "function svg("),
  between("const OPS_TABS =", "const ASSET_CATEGORIES"),
  ...ui.split("\n").filter(line => /^const (safe|INSPECTORS|stat|chip|empty) = /.test(line)),
  between("const unanswered =", "// A change that failed"),
  between("const PART_ERRORS =", "VIEWS.operations ="),
].join("\n");

test("OPS-01 Web filters before limits, retries and preserves the selected work order", async t => {
  if (!CHROME && process.env.EDUOS_REQUIRE_BROWSER !== "1") return t.skip("Chrome unavailable");
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  for (const file of ["eduos-tokens.css", "app.css", "eduos-visual-system.css"]) {
    const css = fs.readFileSync(new URL("../../public/app/" + file, import.meta.url), "utf8");
    await page.eval(`document.head.appendChild(document.createElement("style")).textContent = ${JSON.stringify(css)}; void 0`);
  }
  await page.eval(views + `
    const state = { tab: "operations", navSeq: 1, me: { schoolId: "s1", role: "principal" } };
    const rlToday = () => "2026-01-01", STATUS_ICON = {}, ago = () => "", heroIcon = () => null, assetRegisterPanel = () => null, facilityPlanningPanels = () => [];
    const go = () => {}, toast = () => {}, sent = [], requests = [];
    const repair = { id: "r", school_id: "s1", summary: "Gate latch", status: "open", domain: "facilities", kind: "repair" };
    const meals = Array.from({length:250}, (_,i) => ({...repair, domain:"meal_service", id:"m"+i, summary:"Meal "+i, priority:"urgent"}));
    const history = Array.from({length:100}, (_,i) => ({...repair, status:"completed", id:"c"+i, summary:"Past "+i}));
    let fail = false, pause, legacy = false, extra = [];
    const api = {
      post: async (path, body) => { sent.push({path, body}); return {data:{on_hand:2}}; },
      get: async path => {
        if (path === "/api/facilities/parts") return {data:[{id:"p", name:"Filter", on_hand:3}]};
        if (path === "/api/substitute-coverage/staff") return {data:[{role:"maintenance", userId:"u", schoolId:"s1", displayName:"Crew"}]};
        if (path === "/api/facilities/assets?limit=50") return {data:[]};
        const url = new URL(path,"https://example.invalid"), q = url.searchParams;
        const center = url.pathname === "/api/school-operations/command-center";
        if (!center && url.pathname !== "/api/school-operations/facilities") throw Error(path);
        const offset = Number(q.get("offset")), limit = Number(q.get("limit")) || (center ? 250 : 100);
        requests.push(path);
        if (pause === true) await new Promise(resolve => { pause = resolve; });
        if (fail) { fail = false; throw Error("offline"); }
        const all = (center ? [...meals,repair,...extra] : [...history,repair]).filter(w =>
          (!q.has("domain") || q.get("domain") === w.domain) &&
          (!q.has("status") || (q.get("status") === "active" ? w.status === "open" : q.get("status") === w.status)));
        const rows = all.slice(offset,offset+limit);
        return {data:center ? {summary:[],work:rows} : rows, ...legacy ? {} : {page:{offset,limit,returned:rows.length,
          nextOffset:all.length > offset+limit ? offset+limit : null}}};
      }
    };
    const find = label => document.querySelector('[aria-label="'+label+'"]');
    const choose = (name,value) => { const el=find(name); el.value=value; el.dispatchEvent(new Event("change")); };
    const work = () => find("Work items");
    const render = async () => document.body.replaceChildren(...(await specializedOpsView()).filter(Boolean));
    void 0;
  `);
  const run = code => page.eval("(async()=>{" + code + "})()");
  await run("await render(); choose('Work area','facilities')");
  assert.match(await page.eval("work().textContent"), /Work items loaded: 1.*Gate latch/);
  await run("state.tab='facilities'; extra=history.slice(0,50).map(w=>({...w,status:'open'})); await render()");
  assert.equal(await page.eval("work().querySelector('li h3').textContent"), "Gate latch");
  await run("choose('Work status','completed'); choose('What happened','used')");
  assert.equal(await page.eval("work().querySelectorAll('li').length"), 50);
  await page.eval("const more = work().querySelector('button'); more.focus()");
  assert.equal(await page.eval("more.innerText"), "Load more work items");
  assert.ok(await page.eval("more.getClientRects().length && document.activeElement === more"));
  await run("more.click()");
  assert.equal(await page.eval("work().querySelectorAll('li').length"), 100);
  assert.ok(await page.eval("!more.isConnected && more.disabled && !more.getClientRects().length"));
  assert.ok(await page.eval("document.activeElement === work().querySelector('[role=status]')"));
  await run("choose('Work status','cancelled')");
  assert.match(await page.eval("work().textContent"), /No matching work items/);
  await run("find('Work order').value='c2'; fail=true; find('Facilities work orders').querySelector('button').click()");
  assert.match(await page.eval("find('Record stock').textContent"), /Retry loading/);
  await run("find('Record stock').querySelector('button').click()");
  assert.equal(await page.eval("requests.at(-1)===requests.at(-2) && find('Work order').length"), 51);
  assert.equal(await page.eval("find('Work order').value"), "c2");
  await run(`find("How many").value=1; find("Record stock").requestSubmit();
    find("Assign Past 49 to").value="u"; find("Assign Past 49").requestSubmit();`);
  assert.deepEqual(await page.eval("sent"), [
    {path:"/api/facilities/parts/p/movements",body:{reason:"used",change:-1,workId:"c2"}},
    {path:"/api/school-operations/facilities/c49/assign",body:{assignedTo:"u"}},
  ]);
  for (const change of ["state.me.schoolId='s2'", "state.me={...state.me}", "state.navSeq++"]) {
    await run("state.me.schoolId='s1'; await render(); pause=true; choose('Work status','completed'); " + change + "; pause(); pause=null");
    assert.equal(await page.eval("work().querySelectorAll('li').length"), 0);
  }
  await run("await render(); pause=true; choose('Work status','completed'); choose('Work status','open'); pause(); pause=null");
  assert.equal(await page.eval("work().querySelectorAll('li').length"), 1);
  await run("extra=[{...repair,id:'foreign',school_id:'s2'}]; await render()");
  assert.equal(await page.eval("find('Work order').length"), 0);
  assert.match(await page.eval("find('Facilities work orders').textContent"), /List incomplete/);
  await run("legacy=true; await render(); choose('Work status','cancelled')");
  assert.match(await page.eval("work().textContent"), /may be incomplete/);
});
