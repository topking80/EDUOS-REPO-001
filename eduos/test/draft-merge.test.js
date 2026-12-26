// TEACH-03: merging co-writers' edits (src/draft-merge.js).
import test from "node:test";
import assert from "node:assert/strict";
import { mergeDraft, cleanDraftBody, missingForCourse } from "../src/draft-merge.js";

const L = (o = {}) => ({ title: "Strips", objective: "Show halves", content: "Fold.", standards: [], sources: [], ...o });

test("lesson: different fields merge; the same field changed twice is a conflict", () => {
  const base = L();
  assert.deepEqual(mergeDraft("lesson", base, L({ title: "Fraction strips" }), L({ content: "Fold twice." })),
    { body: L({ title: "Fraction strips", content: "Fold twice." }), conflicts: [] });
  assert.deepEqual(mergeDraft("lesson", base, L({ content: "A" }), L({ content: "A" })).conflicts, [], "same change on both sides");
  const c = mergeDraft("lesson", base, L({ content: "Mine" }), L({ content: "Theirs" }));
  assert.deepEqual(c.conflicts, ["content"]);
});

test("unit: lessons merge one by one; adding lessons on one side only is fine; on both is a conflict", () => {
  const base = { title: "Fractions", summary: null, lessons: [L(), L({ title: "Lines" })] };
  const mine = { ...base, lessons: [L({ content: "Mine" }), base.lessons[1]] };
  const theirs = { ...base, summary: "Models first", lessons: [base.lessons[0], L({ title: "Number lines" })] };
  const m = mergeDraft("unit", base, mine, theirs);
  assert.deepEqual(m.conflicts, []);
  assert.deepEqual([m.body.summary, m.body.lessons[0].content, m.body.lessons[1].title], ["Models first", "Mine", "Number lines"]);
  const added = { ...base, lessons: [...base.lessons, L({ title: "Decimals" })] };
  assert.equal(mergeDraft("unit", base, added, theirs).conflicts.length, 1, "the list changed on one side, a lesson on the other");
  assert.deepEqual(mergeDraft("unit", base, added, base).body.lessons.length, 3, "only my side touched the list");
  assert.deepEqual(mergeDraft("unit", base, base, added).body.lessons.length, 3, "only their side touched the list");
  assert.deepEqual(mergeDraft("unit", base, mine, { ...base, lessons: [L({ content: "Theirs" }), base.lessons[1]] }).conflicts, ["lessons[0].content"]);
});

test("draft bodies are validated and normalised; empty text is allowed while writing", () => {
  assert.deepEqual(cleanDraftBody("lesson", { title: "", objective: "", content: "", extra: 1 }), { title: "", objective: "", content: "", standards: [], sources: [] });
  assert.equal(cleanDraftBody("lesson", { title: "x".repeat(121) }), null);
  assert.equal(cleanDraftBody("lesson", { title: "t", standards: [{ id: "nope" }] }), null);
  assert.equal(cleanDraftBody("unit", { title: "U", lessons: [] }), null, "a unit has at least one lesson");
  assert.ok(cleanDraftBody("unit", { title: "U", lessons: [{ title: "a" }] }));
  assert.deepEqual(missingForCourse("unit", cleanDraftBody("unit", { title: "U", lessons: [{ title: "a", objective: "b" }] })), ["lessons[0].content"]);
});

for (const [name, changeList] of [
  ["reorders", lessons => [lessons[1], lessons[0]]],
  ["removes and replaces at the same length", lessons => [lessons[1], L({ title: "Decimals" })]],
]) {
  test("unit: concurrent list " + name + " cannot move another editor's content to a different lesson", () => {
    const base = { title: "Fractions", summary: null, lessons: [L(), L({ title: "Lines" })] };
    const changed = { ...base, lessons: changeList(base.lessons) };
    const edited = { ...base, lessons: [L({ content: "Fold into quarters." }), base.lessons[1]] };
    for (const [mine, theirs] of [[changed, edited], [edited, changed]]) {
      const result = mergeDraft("unit", base, mine, theirs);
      assert.deepEqual(result.conflicts, ["lessons"]);
      assert.deepEqual(result.body.lessons, theirs.lessons);
    }
  });
}

test("unit: key order from stored JSON does not turn an unchanged list into an edit", () => {
  const reverseKeys = o => Object.fromEntries(Object.entries(o).reverse());
  const base = { title: "Fractions", summary: null, lessons: [reverseKeys(L())] };
  const mine = { ...base, summary: "Use paper strips.", lessons: [L()] };
  const theirs = { ...base, lessons: [base.lessons[0], reverseKeys(L({ title: "Lines" }))] };
  const result = mergeDraft("unit", base, mine, theirs);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.body, { title: "Fractions", summary: mine.summary, lessons: theirs.lessons });
});

test("unit: a one-sided or matching reorder still merges without mixing lessons", () => {
  const base = { title: "Fractions", summary: null, lessons: [L(), L({ title: "Lines" })] };
  const reordered = { ...base, lessons: [...base.lessons].reverse() };
  const summarized = { ...base, summary: "Models first" };
  for (const [mine, theirs] of [[reordered, summarized], [summarized, reordered]]) {
    assert.deepEqual(mergeDraft("unit", base, mine, theirs),
      { body: { ...reordered, summary: summarized.summary }, conflicts: [] });
  }
  assert.deepEqual(mergeDraft("unit", base, reordered, reordered), { body: reordered, conflicts: [] });
});
