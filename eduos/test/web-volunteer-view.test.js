// OPS-11: the volunteer's own screen on the web. The owner decided (27 December)
// that a volunteer never picks a child up: only guardians and adults the family
// named collect a child, released by staff. The API refuses it
// (test/integration/volunteer-role.test.js); this checks the screen offers only
// the roll and drop-offs, and never asks a pick-up route.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = app.slice(app.indexOf("// OPS-11 the volunteer's own view"), app.indexOf("async function activitiesLiveView"));

it("OPS-11: a volunteer's list offers the roll and drop-offs, and no pick-up", async () => {
  assert.ok(source.length > 0 && source.includes("VIEWS.volunteering"), "the volunteer's view is where this test looks");
  const asked = [];
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity).filter(k => k !== null && k !== undefined), value: "" };
    node.replaceChildren = (...next) => { node.kids = next; };
    return node;
  };
  const reply = path => path === "/api/volunteers/my-activities"
    ? { data: [{ activityId: "a1", title: "Homework club", kind: "program", meetsToday: true }] }
    : { data: [{ studentId: "k1", name: "Ava L", gradeLevel: "4", enrollment: "active", physicalOnFile: true, slips: { total: 0, granted: 0 } }] };
  const api = {
    get: async path => { asked.push(["GET", path]); return reply(path); },
    post: async path => { asked.push(["POST", path]); return { data: { recorded: 1 } }; },
    put: async path => { asked.push(["PUT", path]); return { data: { recorded: 1 } }; }
  };
  const VIEWS = {};
  runInNewContext(source, { VIEWS, api, h, empty: text => h("p", {}, text), toast: () => {}, actList: v => Array.isArray(v) ? v : [],
    safe: async (p, fallback) => { try { return await p; } catch { return fallback; } },
    ROLL_MARKS: [["present", "Present"], ["late", "Late"], ["excused", "Excused"], ["absent", "Absent"]] });
  const all = node => node && typeof node === "object" ? [node, ...(node.kids || []).flatMap(all)] : [];
  const buttons = tree => tree.flatMap(all).filter(n => n.tag === "button");
  const text = tree => JSON.stringify(tree.flatMap(all).flatMap(n => n.kids.filter(k => typeof k === "string")));

  const view = await VIEWS.volunteering();
  const open = buttons(view).find(b => b.kids.includes("Open list"));
  await open.attrs.onclick();
  const labels = [...buttons(view)].map(b => b.kids.filter(k => typeof k === "string").join(""));
  assert.deepEqual(labels, ["Open list", "Dropped off", "Save roll"]);
  for (const b of buttons(view)) if (b.kids.includes("Dropped off") || b.kids.includes("Save roll")) await b.attrs.onclick();
  assert.doesNotMatch(text(view), /pick/i, "no pick-up words or actions");
  assert.ok(asked.some(([m, p]) => m === "POST" && p === "/api/activities/a1/volunteer-drop-offs"), JSON.stringify(asked));
  assert.ok(asked.every(([, p]) => !/pick/i.test(p)), JSON.stringify(asked));
});
