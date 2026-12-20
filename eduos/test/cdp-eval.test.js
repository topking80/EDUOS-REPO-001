import assert from "node:assert/strict";
import test from "node:test";
import { Page } from "./browser/cdp.js";

for (const method of ["eval", "callFunction"]) {
  test(`Page.${method} returns values and surfaces runtime and protocol errors`, async () => {
    const page = new Page({});
    let response = { result: { result: { value: 42 } } };
    page.send = async (_, params) => params.expression === "window"
      ? { result: { result: { objectId: "window" } } } : response;
    const run = () => page[method](method === "eval" ? "42" : "() => 42");
    assert.equal(await run(), 42);
    response = { result: { exceptionDetails: { text: "Uncaught", exception: { description: "Error: broken" } } } };
    await assert.rejects(run, /Error: broken/);
    response = { error: { message: "Context lost" } };
    await assert.rejects(run, /Context lost/);
  });
}
