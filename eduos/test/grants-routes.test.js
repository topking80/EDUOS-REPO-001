import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { baseEnv, ID } from "./integration/harness.js";

Object.assign(process.env, baseEnv({ DATABASE_URL: "postgres://localhost/unused" }));
const { requireSession, requireCsrf } = await import("../src/auth.js");
const { registerGrantRoutes } = await import("../src/grants-routes.js");
const routes = new Map();
registerGrantRoutes({
  get: (path, ...handlers) => routes.set("GET " + path, handlers),
  post: (path, ...handlers) => routes.set("POST " + path, handlers)
});
const base = "/api/finance/grants";

test("all six grant routes authenticate before the shared limiter and protect writes with CSRF", () => {
  assert.match(readFileSync(new URL("../src/server.js", import.meta.url), "utf8"), /registerGrantRoutes\(app\)/);
  const limiter = routes.get("GET " + base)[1];
  assert.equal(typeof limiter, "function");
  assert.equal(routes.size, 6);
  for (const suffix of ["", "/:id"]) {
    assert.deepEqual(routes.get("GET " + base + suffix).slice(0, -1), [requireSession, limiter]);
  }
  for (const suffix of ["", "/:id/activate", "/:id/close", "/:id/expenditures"]) {
    assert.deepEqual(routes.get("POST " + base + suffix).slice(0, -1), [requireSession, limiter, requireCsrf]);
  }
});

test("invalid grant writes fail before opening a transaction", async () => {
  const invalid = async (suffix, body, id = ID.s1) => {
    const handler = routes.get("POST " + base + suffix).at(-1);
    const res = { status(code) { this.code = code; return this; }, json() {} };
    await handler({ actor: { role: "superintendent" }, params: suffix ? { id } : {}, body }, res, assert.fail);
    assert.equal(res.code, 400);
  };
  const draft = { grantCode: "X", title: "Books", grantorName: "Friends", awardedCents: 1000,
    startsOn: "2025-08-01", endsOn: "2026-06-01", fiscalYear: "2025-26" };
  for (const change of [{ awardedCents: 0 }, { awardedCents: 1.5 }, { status: "active" }, { title: " " },
    { fiscalYear: "2025-27" }, { endsOn: "2025-07-31" }, { reportingDueOn: "2026-02-29" }, { currency: "us" }]) {
    await invalid("", { ...draft, ...change });
  }
  for (const change of [{ amountCents: -1 }, { purpose: "" }, { financialActionId: "x" }, { recordedBy: ID.s1 }]) {
    await invalid("/:id/expenditures", { amountCents: 10, purpose: "Books", category: "Materials", ...change });
  }
  await invalid("/:id/activate", { approvedBy: ID.s1 });
  await invalid("/:id/close", {}, "invalid");
});
