import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("UI-02: applying an unbranded school or district restores the header logo", async () => {
  const logo = { innerHTML: "✦", style: { background: "" } };
  const document = {
    documentElement: { style: { setProperty() {} }, dataset: {}, toggleAttribute() {} },
    head: { querySelector: () => ({}) },
    getElementById: id => id === "eduos-branding-css" ? {} : null,
    querySelector: selector => selector === ".brand .logo" ? logo : null,
    addEventListener() {}
  };
  const window = {};
  for (const script of ["eduos-contrast", "eduos-brand-model", "eduos-branding"]) {
    runInNewContext(readFileSync(new URL(`../public/${script}.js`, import.meta.url), "utf8"), { window, document });
  }
  const brand = window.EduOSBranding;
  const load = async (school, mascot) => {
    const data = { school, districtName: "Demo District", branding: window.EduOSBrandModel.effective(), mascot };
    const paths = [];
    await brand.init({ request: async path => { paths.push(path); return { data }; } });
    assert.deepEqual(paths, ["/api/branding/current"]);
    assert.equal(brand.current(), data);
  };
  const a = { name: "School A" }, b = { name: "School B" };
  await load(a, { 96: "/demo/a.png" });
  assert.match(logo.innerHTML, /src="\/demo\/a\.png"/);
  await load(b, null);
  assert.match(brand.homeBanner({}), /School B/);
  assert.equal(logo.innerHTML, "✦");
  assert.equal(logo.style.background, "");
  await load(b, { 96: "/demo/b.png" });
  assert.match(logo.innerHTML, /src="\/demo\/b\.png"/);
  await load(null, null);
  assert.match(brand.homeBanner({}), /Demo District/);
  assert.equal(logo.innerHTML, "✦");
  assert.equal(logo.style.background, "");
});
