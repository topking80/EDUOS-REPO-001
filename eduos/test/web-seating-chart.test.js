// APP-03: the web seating chart refuses a position the server would reject
// before sending anything, names the learner, and keeps each seat's label.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("function seatingChartPanel(");
const source = app.slice(from, app.indexOf("\n}\n", from) + 3);

async function open() {
  const sent = [], said = [];
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity).filter(Boolean), value: attrs.value ?? "", checked: Boolean(attrs.checked), id: attrs.id };
    node.replaceChildren = (...next) => { node.kids = next; };
    return node;
  };
  const data = { canManage: true, chart: { rowsCount: 3, colsCount: 4 }, assignments: [{ studentId: "a", row: 1, col: 1, label: "Front" }],
    students: [{ studentId: "a", name: "Alice A", grade: "3" }, { studentId: "b", name: "Bob B", grade: "3" }], rooms: [] };
  const api = { get: async () => ({ data }), req: async (method, path, body) => { sent.push(body); return { data: {} }; } };
  const context = { api, h, toast: text => said.push(text), courseId: "c1" };
  runInNewContext(`${source}\nthis.panel = seatingChartPanel(courseId);`, context);
  await new Promise(r => setImmediate(r));
  const all = node => node && typeof node === "object" ? [node, ...(node.kids || []).flatMap(all)] : [];
  const nodes = all(context.panel);
  const box = label => nodes.find(n => n.attrs?.["aria-label"] === label);
  const save = () => nodes.find(n => n.tag === "button" && n.kids.includes("Save seating chart")).attrs.onclick();
  return { box, save, sent, said };
}

it("APP-03: a saved chart keeps each seat's label", async () => {
  const { box, save, sent } = await open();
  box("Row for Bob B").value = "2";
  box("Seat for Bob B").value = "4";
  await save();
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].assignments)), [
    { studentId: "a", row: 1, col: 1, label: "Front" }, { studentId: "b", row: 2, col: 4, label: "" }]);
});

it("APP-03: an impossible seat is named and nothing is sent", async () => {
  for (const [row, col, label, badInput, said] of [
    ["4", "1", "", false, /Bob B: use a row from 1 to 3 and a seat from 1 to 4/],
    ["2", "", "", false, /Bob B: use a row/],
    ["1.5", "2", "", false, /Bob B: use a row/],
    ["", "", "Aisle", false, /Bob B: use a row/],
    ["", "", "", true, /Bob B: use a row/],
    ["1", "1", "", false, /Alice A and Bob B have the same seat/]
  ]) {
    const { box, save, sent, said: messages } = await open();
    Object.assign(box("Row for Bob B"), { value: row, validity: { badInput } });
    box("Seat for Bob B").value = col;
    box("Label for Bob B").value = label;
    await save();
    assert.equal(sent.length, 0, `${row}/${col}/${label}`);
    assert.match(messages.at(-1), said);
  }
});
