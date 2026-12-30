// HD-02: both help-desk lists follow their pages and keep the queue's filter.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("async function allPages(");
const source = app.slice(from, app.indexOf("\n}\n", from) + 3);

it("HD-02: later pages add the offset, and a failed page is reported", async () => {
  for (const [path, second] of [["/api/support/queue?status=new", "/api/support/queue?status=new&offset=200"], ["/api/support/requests", "/api/support/requests?offset=200"]]) {
    for (const failing of [false, true]) {
      const asked = [];
      const context = {
        actList: v => v || [], safe: async p => { try { return await p; } catch { return null; } },
        api: { get: async url => {
          asked.push(url);
          if (asked.length === 1) return { data: [1], page: { nextOffset: 200 } };
          if (failing) throw new Error("offline");
          return { data: [2], page: { nextOffset: null } };
        } }
      };
      runInNewContext(`${source}\nthis.run = allPages;`, context);
      const result = await context.run(path);
      assert.deepEqual(asked, [path, second]);
      assert.equal(result.data.length, failing ? 1 : 2);
      assert.equal(result.incomplete, failing);
    }
  }
});
