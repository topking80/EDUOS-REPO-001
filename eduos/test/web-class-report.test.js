// APP-03: the teacher's class report shows each class's counts and never passes a failed load off as empty.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = app.slice(app.indexOf("VIEWS.classreport = async"), app.indexOf("VIEWS.dashboard = async () => {"));

async function view(report) {
  const text = [], nodes = [], opened = [];
  const h = (tag, props, ...children) => {
    const node = { tag, ...props };
    for (const child of children.flat()) if (typeof child === "string") text.push(child);
    nodes.push(node);
    return node;
  };
  const context = { VIEWS: {}, h, back: () => h("button", {}), empty: t => h("p", {}, t), go: () => {},
    openView: (name, args) => opened.push([name, { ...args }]),
    safe: async p => { try { return await p; } catch { return null; } },
    api: { get: async () => { if (!report) throw new Error("down"); return { data: report }; } } };
  runInNewContext(source, context);
  await context.VIEWS.classreport();
  return { text, nodes, opened };
}

const course = over => ({ id: "c1", title: "Math", term: "Year", students: 2,
  attendance: { present: 3, tardy: 1, absent: 0, excused: 0 },
  grades: { average: 82.5, below70: 1, ungraded: 0, missing: 1, toGrade: 2, toReview: 0 },
  support: { students: 1, referrals: 2, cases: 0 }, ...over });

it("APP-03: each class shows attendance, grades and support, and opens its gradebook", async () => {
  const v = await view({ since: "2026-12-02", today: "2026-12-31", courses: [course()] });
  for (const line of ["3 present · 1 tardy · 0 absent · 0 excused", "Class average 82.5% · 1 below 70% · 0 with no grade",
    "1 missing item · 2 to grade · 0 quiz answer sets to review", "1 student with open support: 2 referrals, 0 cases"])
    assert.ok(v.text.includes(line), line);
  v.nodes.find(n => n["aria-label"] === "Open gradebook: Math").onclick();
  assert.deepEqual(v.opened, [["gradebook", { courseId: "c1" }]]);
});

it("APP-03: nothing recorded reads as such, not as zero results", async () => {
  const v = await view({ since: "a", today: "b", courses: [course({ attendance: { present: 0, tardy: 0, absent: 0, excused: 0 },
    grades: { average: null, below70: 0, ungraded: 2, missing: 0, toGrade: 0, toReview: 0 }, support: { students: 0, referrals: 0, cases: 0 } })] });
  for (const line of ["No attendance recorded in these 30 days.", "No graded work yet.", "No open referrals or cases that you can see."])
    assert.ok(v.text.includes(line), line);
});

it("APP-03: a report that failed to load offers Retry instead of looking empty", async () => {
  const v = await view(null);
  assert.ok(v.text.includes("Your class report couldn't be loaded."));
  assert.ok(v.text.includes("Retry"));
  assert.ok(!v.text.includes("You have no active classes."));
});
