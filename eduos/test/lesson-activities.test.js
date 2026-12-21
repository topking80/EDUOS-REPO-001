import assert from "node:assert/strict";
import test from "node:test";
import { activities, activityText } from "../public/app/lesson-activities.js";

test("each fixed lesson choice has directions and a paper alternative", () => {
  for (const [id, template] of Object.entries(activities)) {
    for (const key of Object.keys(template.choices)) {
      const lesson = activityText(id, key);
      assert.equal(lesson.title, template.title);
      assert.ok(lesson.directions.trim() && lesson.print.trim());
      if (id === "fractions") {
        const [a, b] = lesson.data.slice(0, 2).map(f => f.split("/").map(Number));
        assert.equal(a[0] * b[1], b[0] * a[1]);
      }
    }
  }
});
test("activity selection rejects unknown choices rather than rendering arbitrary input", () => {
  for (const [id, choice] of [["constructor","x"], ["fractions","__proto__"], ["fractions","<script>"], [undefined,undefined], ["seasons","high"]]) {
    assert.equal(activityText(id, choice), null);
  }
});
