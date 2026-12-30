// APP-06: the page follower keeps a list's filter when it asks for the next page.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("async function allPages(");
const source = app.slice(from, app.indexOf("\n}\n", from) + 3);

it("APP-06: later pages add the offset to a path that already has a filter", async () => {
  for (const [path, second] of [["/api/cos/followups?status=active", "/api/cos/followups?status=active&offset=300"], ["/api/activities", "/api/activities?offset=300"]]) {
    const asked = [];
    const context = {
      actList: v => v || [], safe: p => p,
      api: { get: async url => { asked.push(url); return { data: [asked.length], page: { nextOffset: asked.length === 1 ? 300 : null } }; } }
    };
    runInNewContext(`${source}\nthis.run = allPages;`, context);
    const result = await context.run(path);
    assert.deepEqual(asked, [path, second]);
    assert.equal(result.data.length, 2);
    assert.equal(result.incomplete, false);
  }
});
