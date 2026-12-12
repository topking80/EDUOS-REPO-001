import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseRulebook, parseRuleModification } = await import("../src/athletic-rulebook-routes.js");

const id = randomUUID();
const book = {
  activityId: id, associationRef: "nfhs", seasonLabel: "2098–99", title: "Basketball rules",
  editionLabel: "2098 edition", effectiveFrom: "2098-01-01", effectiveTo: "2098-06-30",
};
const modification = { rulebookId: id, sectionRef: "3.1", summary: "Shorten warm-up", rationale: "Shared gym schedule" };

test("rulebook input validates metadata, dates, and HTTPS publisher URLs", () => {
  assert.deepEqual(parseRulebook({ ...book, title: " Basketball rules ", publisherUrl: null }), book);
  const publisherUrl = "https://example.org:8443/rules?edition=21#basketball";
  assert.equal(parseRulebook({ ...book, publisherUrl }).publisherUrl, publisherUrl);
  for (const patch of [
    { activityId: [] }, { associationRef: "NFHS" }, { title: "\0" }, { editionLabel: "" },
    { seasonLabel: "a".repeat(101) }, { effectiveFrom: "2098-02-29" }, { effectiveTo: "2097-09-01" },
    { publisherUrl: "http://example.org" }, { publisherUrl: "https://" }, { publisherUrl: "https://bad host" },
    { publisherUrl: "https://user:secret@example.org" }, { publisherUrl: "https://example.org\\somewhere" },
    { publisherUrl: "https://example.org:99999/rules" }, { publisherUrl: 42 }, { file: null },
  ]) assert.throws(() => parseRulebook({ ...book, ...patch }), { status: 400 });
});

test("local modification input requires bounded summaries and rationale", () => {
  assert.deepEqual(parseRuleModification({ ...modification, sectionRef: " 3.1 " }), modification);
  for (const patch of [
    { rulebookId: null }, { sectionRef: "" }, { summary: "a".repeat(501) },
    { rationale: null }, { rationale: " \t " }, { status: "approved" }, { approvedBy: null },
  ]) assert.throws(() => parseRuleModification({ ...modification, ...patch }), { status: 400 });
});
