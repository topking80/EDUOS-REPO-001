// Real Lesson Studio HTML and modules, with a synthetic local static fixture.
// Role authorization remains covered by the existing integration test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { CHROME, startChrome, Page, sleep } from "./cdp.js";

const studio = "/api/learning/lesson-studio";
const assets = ["lesson-studio.css", "lesson-studio.js", "lesson-export.js", "lesson-activities.js",
  "lesson-practice.js", "lesson-storyboard.js", "lesson-media.js",
  "lesson-media/harmonics-data.js", "lesson-media/quarters.js"];
const files = new Map(assets.map(name => ["/app/" + name, new URL("../../public/app/" + name, import.meta.url)]));
files.set(studio, new URL("../../src/lesson-studio.html", import.meta.url));
test("editable exports use the current teacher draft, reviewed student snapshot and source-only collection", {
  skip: !CHROME && process.env.EDUOS_REQUIRE_BROWSER !== "1" && "Chrome not installed", timeout: 30000,
}, async t => {
  const server = http.createServer((req, res) => {
    const file = files.get(req.url);
    if (!file) { res.writeHead(404); return res.end(); }
    res.setHeader("Content-Type", file.pathname.endsWith(".js") ? "text/javascript" :
      file.pathname.endsWith(".css") ? "text/css" : "text/html");
    res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + studio });
  for (let i = 0; i < 100 && !await page.eval("Boolean(document.querySelector('#catalog button'))"); i++) await sleep(50);
  assert.equal(await page.eval("location.pathname"), studio);
  for (const width of [390, 1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    assert.equal(await page.eval("document.documentElement.scrollWidth"), await page.eval("document.documentElement.clientWidth"));
    assert.ok(await page.eval("document.querySelector('#exportTeacherEditable').getBoundingClientRect().height >= 44"));
  }
  const result = await page.eval(`(async () => {
    const q = s => document.querySelector(s);
    let blob, filename, count = 0;
    URL.createObjectURL = b => { blob = b; return "blob:" + location.origin + "/test"; };
    HTMLAnchorElement.prototype.click = function () { filename = this.download; count++; };
    const get = async id => { q(id).click(); return { filename, mime: blob.type, text: await blob.text() }; };
    q('#exportStudentEditable').click();
    q('#exportSources').click();
    const denied = { count, feedback: q('#feedback').textContent };
    q('#catalog button').click();
    q('#example').click();
    q('[name=key]').value = 'PRIVATE ANSWER';
    q('[name=student]').value = 'Reviewed directions';
    const teacher = await get('#exportTeacherEditable');
    const collection = await get('#exportSources');
    q('#showPreview').click();
    q('[name=student]').value = 'Unreviewed change';
    const student = await get('#exportStudentEditable');
    const plain = await get('#exportStudent');
    q('#back').click();
    q('#exportStudentEditable').click();
    return { denied, teacher, collection, student, plain, count };
  })()`);
  assert.equal(result.denied.count, 0);
  assert.match(result.denied.feedback, /Attach at least one source/);
  assert.equal(result.count, 4);
  for (const [copy, filename] of [[result.teacher, "EduOS-teacher-copy.rtf"],
    [result.student, "EduOS-student-handout.rtf"], [result.collection, "EduOS-source-collection.rtf"]]) {
    assert.equal(copy.filename, filename);
    assert.equal(copy.mime, "application/rtf");
    assert.match(copy.text, /^\{\\rtf1/);
    assert.match(copy.text, /https:\/\/www\.gutenberg\.org\/ebooks\/7256/);
  }
  assert.match(result.teacher.text, /PRIVATE ANSWER/);
  assert.match(result.student.text, /Reviewed directions/);
  assert.doesNotMatch(result.student.text, /PRIVATE ANSWER|Unreviewed change/);
  assert.doesNotMatch(result.collection.text, /PRIVATE ANSWER|Reviewed directions/);
  assert.equal(result.plain.filename, "EduOS-student-handout.txt");
  assert.match(result.plain.text, /Reviewed directions/);
  assert.doesNotMatch(result.plain.text, /PRIVATE ANSWER|Unreviewed change/);
  assert.deepEqual(page.errors, []);
});
