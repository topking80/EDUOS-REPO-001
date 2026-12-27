import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = suffix => readFileSync(new URL("../scripts/lesson-media/mascot-pleatfin." + suffix, import.meta.url));
const source = read("svg");
const credit = JSON.parse(read("credit.json"));

test("MSW-20 draft credit covers only the exact editable Pleatfin mark", () => {
  assert.equal(credit.source, "mascot-pleatfin.svg");
  assert.equal(credit.svgBytes, source.length);
  assert.equal(credit.sourceSha256, createHash("sha256").update(source).digest("hex"));
  assert.equal(credit.status, "draft-awaiting-human-review");
  for (const field of ["trademarkClearanceVerified", "rightsVerified", "mediaSafetyVerified", "publicationAuthorized"]) {
    assert.equal(credit[field], false, field);
  }
});

test("MSW-20 mark has accessible identity and self-contained static geometry", () => {
  const svg = source.toString("utf8");
  assert.equal(credit.fictionalManufacturer, "Pleatfin");
  assert.match(svg, /role="img" aria-labelledby="title desc"/);
  assert.ok(svg.includes(`<title id="title">${credit.fictionalManufacturer}</title>`));
  assert.match(svg, /<desc id="desc">[^<]+Fictional paper prop workshop draft\.<\/desc>/);
  assert.match(svg, /<g id="paper-fish"/);
  assert.match(svg, /<g id="lettering"/);
  for (const [, tag] of svg.matchAll(/<([^\s/>]+)/g)) {
    assert.ok(["svg", "title", "desc", "g", "path", "circle"].includes(tag), tag);
  }
  assert.doesNotMatch(svg, /href|url\s*\(|\son\w+\s*=|\sstyle\s*=/i);
});
