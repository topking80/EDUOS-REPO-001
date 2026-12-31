// APP-03: a teacher's report says plainly when it was refused, unconfirmed or sent.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = app.slice(app.indexOf("const REPORT_TEAMS ="), app.indexOf("VIEWS.dashboard = async () => {"));

class ApiError extends Error { constructor(status, body) { super("x"); this.status = status; this.body = body; } }

async function view(post, list = { data: [], page: { nextOffset: null } }) {
  const said = [], text = [], nodes = [];
  let reloads = 0, loads = 0;
  const h = (tag, props, ...children) => {
    const node = { tag, ...props, value: "", replaceChildren: (...c) => { node.shown = c; } };
    for (const child of children.flat()) if (typeof child === "string") text.push(child);
    nodes.push(node);
    return node;
  };
  const context = { VIEWS: {}, h, ApiError, ago: () => "now", back: () => h("button", {}), empty: t => h("p", {}, t),
    safe: async p => { try { return await p; } catch { return null; } },
    api: { get: async () => { loads++; if (!list) throw new Error("down"); return list; }, post }, toast: t => said.push(t), go: () => { reloads++; } };
  runInNewContext(source, context);
  await context.VIEWS.teacherreports();
  const form = nodes.find(n => n.tag === "form"), send = nodes.find(n => n.tag === "button" && n.type === "submit");
  for (const n of nodes) if (["input", "textarea", "select"].includes(n.tag)) n.value = { "tr-team": "facilities", "tr-priority": "normal" }[n.id] || " Window ";
  return { said, text, send, reloads: () => reloads, loads: () => loads, submit: () => form.onsubmit({ preventDefault() {} }) };
}

it("APP-03: a report is sent once, to the chosen team", async () => {
  const posts = [];
  const v = await view(async (path, body) => { posts.push([path, { ...body }]); });
  await Promise.all([v.submit(), v.submit()]);
  assert.deepEqual(posts, [["/api/school-operations/facilities", { kind: "Window", summary: "Window", priority: "normal" }]]);
  assert.deepEqual([v.said.join(), v.reloads()], ["Report sent.", 1]);
});

it("APP-03: a refused report stays as typed; a lost reply reloads only the list and says so", async () => {
  const refused = await view(async () => { throw new ApiError(400, { message: "Remove the student's name." }); });
  await refused.submit();
  assert.deepEqual([refused.said.join(), refused.send.disabled, refused.reloads()], ["Remove the student's name.", false, 0]);
  for (const failure of [new TypeError("fetch failed"), new ApiError(502)]) {
    const lost = await view(async () => { throw failure; });
    await lost.submit();
    assert.match(lost.said.join(), /couldn't confirm whether that report was sent/);
    assert.deepEqual([lost.reloads(), lost.loads(), lost.send.disabled], [0, 2, false], "the typed report stays");
  }
});

it("APP-03: reports that failed to load don't look empty", async () => {
  const v = await view(async () => {}, null);
  assert.ok(v.text.includes("Your reports couldn't be loaded."));
  assert.ok(!v.text.includes("You haven't sent any reports."));
});
