import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSchoolWorkActivity } from "../src/learning-activity.js";

const base = {
  consentGranted: true,
  schoolWorkOnly: true,
  sessionId: "11111111-1111-4111-8111-111111111111",
  workItemId: "22222222-2222-4222-8222-222222222222",
  workType: "assignment",
  activeSeconds: 1800,
};

test("accepts a consented session explicitly linked to school work", () => {
  assert.deepEqual(normalizeSchoolWorkActivity(base), {
    sessionId: base.sessionId,
    workItemId: base.workItemId,
    workType: "assignment",
    activeSeconds: 1800,
  });
});

test("rejects sessions when consent or school-work-only mode is absent", () => {
  assert.equal(normalizeSchoolWorkActivity({ ...base, consentGranted: false }), null);
  assert.equal(normalizeSchoolWorkActivity({ ...base, schoolWorkOnly: false }), null);
  assert.equal(normalizeSchoolWorkActivity({ ...base, consentGranted: undefined }), null);
});

test("rejects unrelated activity and sessions not linked to an EduOS work item", () => {
  assert.equal(normalizeSchoolWorkActivity({ ...base, workType: "gaming" }), null);
  assert.equal(normalizeSchoolWorkActivity({ ...base, workItemId: null }), null);
});

test("rejects malformed identifiers and invalid active durations", () => {
  assert.equal(normalizeSchoolWorkActivity({ ...base, sessionId: "not-a-uuid" }), null);
  assert.equal(normalizeSchoolWorkActivity({ ...base, activeSeconds: 0 }), null);
  assert.equal(normalizeSchoolWorkActivity({ ...base, activeSeconds: 43201 }), null);
  assert.equal(normalizeSchoolWorkActivity({ ...base, activeSeconds: 1.5 }), null);
});

test("returns only the approved summary fields, dropping raw ActivityWatch metadata", () => {
  const result = normalizeSchoolWorkActivity({
    ...base,
    appName: "private application",
    windowTitle: "private window title",
    url: "https://example.invalid/private",
    screenshot: "not accepted",
  });
  assert.deepEqual(Object.keys(result).sort(), ["activeSeconds", "sessionId", "workItemId", "workType"]);
  assert.equal("windowTitle" in result, false);
  assert.equal("url" in result, false);
  assert.equal("screenshot" in result, false);
});
