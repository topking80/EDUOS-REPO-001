// Guards against DOM-XSS sinks in the legacy web views: stored/localStorage-sourced
// fields interpolated into innerHTML must be escaped with esc().
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const files = [
  "public/legacy-app.js",
  "demo/eduos-district-edition-phase25.html",
  "demo/eduos-district-edition-phase31.1-standalone.html",
  "demo/eduos-district-edition-phase32.0.14-standalone.html",
  "demo/eduos-district-edition-phase32.0.15-standalone.html"
];

test("legacy web views escape stored numeric/string fields before HTML interpolation", () => {
  for (const p of files) {
    const s = read(p);
    // Attendance fields (school record from localStorage) must not be raw in HTML.
    assert.match(s, /\$\{esc\(s\.attendance\)\}%/, `${p}: attendance value escaped`);
    assert.match(s, /style="width:\$\{esc\(s\.attendance\)\}%"/, `${p}: attendance width escaped`);
    assert.doesNotMatch(s, /style="width:\$\{s\.attendance\}%"/, `${p}: raw attendance width`);
    assert.doesNotMatch(s, /<b>\$\{s\.attendance\}%<\/b>/, `${p}: raw attendance value`);

    // Planner profile fields (localStorage) must not be raw in HTML.
    assert.match(s, /esc\(p\.schools\)\+" schools/, `${p}: planner schools escaped`);
    assert.match(s, /esc\(fmt\(p\.schools\)\)/, `${p}: planner schools summary escaped`);
    assert.match(s, /esc\(fmt\(p\.students\)\)/, `${p}: planner students summary escaped`);
    assert.doesNotMatch(s, /p\.schools\+" schools · "\+fmt\(p\.students\)/, `${p}: raw planner schools/students`);

    // Room inventory fields (localStorage) must not be raw in HTML.
    assert.match(s, /<td>\$\{esc\(r\.capacity\)\}<\/td>/, `${p}: room capacity escaped`);
    assert.match(s, /<td>\$\{esc\(r\.devices\)\}<\/td>/, `${p}: room devices escaped`);
    assert.match(s, /<td>\$\{esc\(r\.aps\)\}<\/td>/, `${p}: room aps escaped`);
    assert.match(s, /<td>\$\{esc\(r\.ports\)\}<\/td>/, `${p}: room ports escaped`);
    assert.doesNotMatch(s, /<td>\$\{r\.capacity\}<\/td>/, `${p}: raw room capacity`);
    assert.doesNotMatch(s, /<td>\$\{r\.devices\}<\/td>/, `${p}: raw room devices`);
    assert.doesNotMatch(s, /<td>\$\{r\.aps\}<\/td>/, `${p}: raw room aps`);
    assert.doesNotMatch(s, /<td>\$\{r\.ports\}<\/td>/, `${p}: raw room ports`);

    // IDs interpolated into handler attributes must be escaped.
    assert.match(s, /exportBuildSpec\('\$\{esc\(sc\.id\)\}'\)/, `${p}: exportBuildSpec id escaped`);
    assert.match(s, /removeBuildRoom\('\$\{esc\(sc\.id\)\}'/, `${p}: removeBuildRoom id escaped`);
    assert.doesNotMatch(s, /exportBuildSpec\('\$\{sc\.id\}'\)/, `${p}: raw exportBuildSpec id`);
    assert.doesNotMatch(s, /removeBuildRoom\('\$\{sc\.id\}'/, `${p}: raw removeBuildRoom id`);

    // Remaining stored fields interpolated into legacy HTML must be escaped.
    assert.match(s, /kpi\("Region",esc\(x\.region\)/, `${p}: school KPI region escaped`);
    assert.match(s, /<td>\$\{esc\(x\.region\)\}<\/td>/, `${p}: school table region escaped`);
    assert.doesNotMatch(s, /<td>\$\{x\.region\}<\/td>/, `${p}: raw school table region`);
    assert.match(s, /kpi\("Attendance",esc\(x\.attendance\)\+"/, `${p}: school KPI attendance escaped`);
    assert.match(s, /kpi\("Attendance",esc\(student\.attendance\)\+"/, `${p}: family KPI attendance escaped`);
    assert.match(s, /kpi\("Attendance",esc\(st\.attendance\)\+"/, `${p}: seed profile KPI attendance escaped`);
    assert.match(s, /kpi\("Attendance",esc\(school\.attendance\)\+"/, `${p}: default school KPI attendance escaped`);
    assert.doesNotMatch(s, /kpi\("Attendance",(?:x|student|st|school)\.attendance\+"/, `${p}: raw KPI attendance`);
    assert.match(s, /data-record-id="\$\{esc\(a\.id\)\}"/, `${p}: assignment record id escaped`);
    assert.match(s, /id="submission-\$\{esc\(a\.id\)\}"/, `${p}: submission id escaped`);
    assert.doesNotMatch(s, /data-record-id="\$\{a\.id\}"/, `${p}: raw assignment record id`);
    assert.doesNotMatch(s, /id="submission-\$\{a\.id\}"/, `${p}: raw submission id`);
    assert.match(s, /data-record-open="\$\{esc\(r\.type\)\}"/, `${p}: record type escaped`);
    assert.doesNotMatch(s, /data-record-open="\$\{r\.type\}"/, `${p}: raw record type`);
    assert.match(s, /\$\{esc\(x\.years\)\}-year total cost of ownership/, `${p}: budget term escaped`);
    assert.doesNotMatch(s, /\$\{x\.years\}-year total cost of ownership/, `${p}: raw budget term`);
    assert.match(s, /value="\$\{esc\(value\)\}"/, `${p}: budget input value escaped`);
    assert.doesNotMatch(s, /value="\$\{value\}"/, `${p}: raw budget input value`);
  }
});

test("esc() neutralizes a markup-injection payload", () => {
  const s = read("public/legacy-app.js");
  assert.ok(s.includes('const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")'), "esc helper present");
  const esc = v => String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  const payload = '<img src=x onerror=alert(1)>';
  const out = esc(payload);
  assert.equal(out.includes("<"), false);
  assert.equal(out.includes(">"), false);
  assert.equal(out.includes('"'), false);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test("stored planner counts stay inside their quoted value attributes", () => {
  const source = read("public/legacy-app.js");
  const script = [
    source.match(/^const esc=.*$/m)[0],
    source.slice(source.indexOf("const districtProfiles="), source.indexOf("function plannerSummaryHTML(")),
    "planner()"
  ].join("\n");
  const empty = () => "";
  const render = (schools, students) => runInNewContext(script, {
    data: { selectedPlannerProfile: { schools, students } },
    districtTotal: () => 0, fmt: String, shellHead: empty, districtLookupHTML: empty,
    plannerSummaryHTML: empty, blueprintHTML: empty, projectArtwork: empty
  });

  const normal = render(7, 250);
  assert.match(normal, /<input id="pSchools"[^>]* value="7"/);
  assert.match(normal, /<input id="pStudents"[^>]* value="250"/);
  const expected = value => normal.replace('value="7"', `value="${value}"`)
    .replace('value="250"', `value="${value}"`);
  assert.equal(render(0, 0), expected("0"));
  const sample = '" title="&"><b>';
  // Comparing the whole form also rules out extra attributes and elements.
  assert.equal(render(sample, sample), expected("&quot; title=&quot;&amp;&quot;&gt;&lt;b&gt;"));
});
