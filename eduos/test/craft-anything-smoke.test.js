import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../tools/software-inspector/craft-anything-smoke.py", import.meta.url));

test("INF-18: optional Craft Anything evaluation refuses an unpinned archive", () => {
  const result = spawnSync("python3", [script, script], { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 1, result.error?.message || result.stdout + result.stderr);
  assert.match(result.stderr, /pinned SHA-256 and size/);
  assert.equal(result.stdout, "");
});

test("INF-18: comparison evidence rejects incomplete and wrong synthetic results", () => {
  const unit = `import copy, runpy, sys
verify = runpy.run_path(sys.argv[1])["verify_comparison"]
record = {"operation": "core_archives_compare", "environment": {"engine_version": "0.7.0", "clean_room": False},
          "result": {"identical": False, "rows_capped": False,
                     "added": [{"path": "extra.txt"}], "removed": [{"path": "styles.css"}],
                     "changed": [{"path": "app.js"}], "moved": [],
                     "counts": {"added": 1, "removed": 1, "changed": 1, "moved": 0, "unchanged": 1}}}
verify(record, False)
for field, value in [("rows_capped", True), ("changed", []), ("identical", True), ("counts", {})]:
    bad = copy.deepcopy(record)
    bad["result"][field] = value
    try:
        verify(bad, False)
    except ValueError:
        continue
    raise AssertionError("unsafe evidence accepted: " + field)
`;
  const result = spawnSync("python3", ["-c", unit, script], { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
});
