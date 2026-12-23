import test from "node:test";
import assert from "node:assert/strict";
import manifest from "../src/social-studies.json" with { type: "json" };
import { resourceManifest, validateManifest } from "../src/resource-manifest.js";

test("Social studies proposals match the National Archives agent check", () => {
  const entries = resourceManifest({ manifestId: "social-studies" });
  const titles = ["The Bill of Rights: A Transcription", "Declaration of Independence: A Transcription",
    "The Constitution of the United States: A Transcription", "America's Founding Documents High Resolution Downloads"];
  const paths = ["bill-of-rights-transcript", "declaration-transcript", "constitution-transcript", "downloads"];
  assert.equal(entries.length, 4);
  entries.forEach(({ id, provenance: p }, i) => {
    const url = "https://www.archives.gov/founding-docs/" + paths[i];
    assert.equal(id, i === 3 ? "nara-founding-docs-hires-downloads" : "nara-" + paths[i]);
    assert.deepEqual(p, { title: titles[i], url, checked: "2026-12-23", source: "National Archives", subject: "Social studies",
      status: "proposed", note: "Agent source check 2026-12-23, not a district approval",
      rightsUrl: i === 3 ? url : "https://www.archives.gov/global-pages/privacy.html",
      use: i === 3 ? "redistributable" : "link_only", license: i === 3 ? "Public domain" : "Rights not stated (link only)",
      rights: i === 3 ? "These images are in the public domain and no permission is required to use them. Please credit the National Archives as the original source." : "none on the page" });
  });
});

test("both URLs require the exact public HTTPS source", () => {
  for (const key of ["url", "rightsUrl"]) {
    for (const url of ["http://www.archives.gov/", "javascript:x", "data:,x", "file:///x", "https://user:pass@www.archives.gov/",
      "https://localhost/", "https://127.0.0.1/", "https://10.1.1.1/", "https://[::1]/", "https://host.internal/", "https://host.local/",
      "https://host/", "https://www.archives.gov:444/", "https://www.archives.gov.evil.org/", "https://www.archives.gov/a b", "https://www.archives.gov/\0"]) {
      const copy = structuredClone(manifest);
      copy.entries[3][key] = url;
      assert.throws(() => validateManifest(copy), e => e.status === 400 && e.extra.problem === `nara-founding-docs-hires-downloads: Unsafe ${key}`);
    }
  }
});

test("reject unknown imports, duplicate IDs, unsupported rights and malformed proposals", () => {
  for (const body of [{ manifestId: "other" }, manifest]) assert.throws(() => resourceManifest(body), /unknown_manifest/);
  for (const mutate of [m => m.entries.push(m.entries[0]), m => m.source = "Other", m => m.entries[3].license = "Restricted",
    m => m.entries[0].extra = true, m => m.entries[0].use = "approved", m => m.entries = Array(51).fill(m.entries[0]),
    m => m.entries[0].title = "x".repeat(65536), m => m.status = "approved"]) {
    const copy = structuredClone(manifest);
    mutate(copy);
    assert.throws(() => validateManifest(copy), /invalid_manifest/);
  }
});
