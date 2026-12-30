// Real Lesson Studio HTML and modules, with a synthetic local static fixture.
// Role authorization remains covered by the existing integration test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { CHROME, startChrome, Page, sleep } from "./cdp.js";

const studio = "/api/learning/lesson-studio";
const assets = ["lesson-studio.css", "lesson-studio.js", "lesson-book-discovery.js", "lesson-export.js", "lesson-activities.js",
  "lesson-practice.js", "lesson-storyboard.js", "lesson-media.js",
  "lesson-media/harmonics-data.js", "lesson-media/quarters.js"];
const files = new Map(assets.map(name => ["/app/" + name, new URL("../../public/app/" + name, import.meta.url)]));
files.set(studio, new URL("../../src/lesson-studio.html", import.meta.url));
test("editable exports and curriculum handoff use the reviewed lesson and keep teacher answers private", {
  skip: !CHROME && process.env.EDUOS_REQUIRE_BROWSER !== "1" && "Chrome not installed", timeout: 30000,
}, async t => {
  const posts = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/learning/courses") return res.end(JSON.stringify({ data: { courses: [{ id: "math", title: "Math" }] } }));
    if (req.url === "/api/csrf") return res.end(JSON.stringify({ csrfToken: "test-token" }));
    const create = req.method === "POST" && req.url === "/api/learning/courses/math/curriculum-units/from-lesson";
    const update = req.method === "PATCH" && req.url === "/api/learning/curriculum-units/unit-1/from-lesson";
    if (create || update) {
      let body = "";
      for await (const chunk of req) body += chunk;
      posts.push({ token: req.headers["x-csrf-token"], method: req.method, url: req.url, body: JSON.parse(body) });
      if (update && posts.length === 3) {
        res.writeHead(409);
        return res.end(JSON.stringify({ error: "stale_curriculum_unit" }));
      }
      res.writeHead(create ? 201 : 200);
      return res.end(JSON.stringify({ data: { id: "unit-1", course_id: "math", kind: "unit",
        revision: create ? "42" : "43", status: "draft", omitted: ["interactive practice checks"] } }));
    }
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
  assert.equal(await page.eval("document.querySelector('#handoff') === null"), true);
  // Exercise the real teacher entrypoint without opening any external service.
  const book = await page.eval(`(async () => {
    const q=s=>document.querySelector(s);
    q('#bookDiscovery').open=true;
    q('#bookQuery').value='Moby-Dick';
    q('#bookSearchForm').requestSubmit();
    const links=[...q('#bookLinks').querySelectorAll('a')].map(a=>({href:a.href,rel:a.rel,target:a.target}));
    q('#bookProvider').value='openlibrary'; q('#bookTitle').value='Example book';
    q('#bookUrl').value='https://openlibrary.org/books/OL123M/Example?tracking=ignored';
    q('#bookAttachForm').dispatchEvent(new Event('submit',{cancelable:true}));
    const rejected=q('#bookAttachStatus').textContent;
    q('#bookReview').checked=true;
    q('#bookTitle').dispatchEvent(new Event('input',{bubbles:true}));
    const invalidated=!q('#bookReview').checked;
    q('#bookReview').checked=true; q('#bookAttachForm').requestSubmit();
    const attached=q('#attached').textContent, cite=q('#attached a').href;
    let collectionBlob;
    const originalUrl=URL.createObjectURL, originalClick=HTMLAnchorElement.prototype.click;
    URL.createObjectURL=b=>{collectionBlob=b;return "blob:"+location.origin+"/book-test";};
    HTMLAnchorElement.prototype.click=function(){};
    q('#exportSources').click();
    const collection=await collectionBlob.text();
    URL.createObjectURL=originalUrl; HTMLAnchorElement.prototype.click=originalClick;
    q('#bookProvider').value='openlibrary';q('#bookTitle').value='Example book';
    q('#bookUrl').value='https://openlibrary.org/books/OL123M';q('#bookReview').checked=true;
    q('#bookAttachForm').requestSubmit();
    const duplicate=q('#bookAttachStatus').textContent;
    q('#attached button').click();
    q('#bookDiscovery').open=false;
    return {links,rejected,invalidated,attached,cite,duplicate,collection,remaining:q('#attached').textContent,
      localOnly:performance.getEntriesByType('resource').every(entry=>new URL(entry.name).origin===location.origin)};
  })()`);
  assert.equal(book.links.length,8);
  assert.ok(book.links.every(a=>a.target==="_blank" && a.rel.includes("noreferrer") && a.rel.includes("noopener")));
  assert.ok(book.links.some(a=>a.href==="https://openlibrary.org/search?q=Moby-Dick"));
  assert.match(book.rejected,/review access and rights/);
  assert.equal(book.invalidated,true);assert.match(book.attached,/Link only/);
  assert.equal(book.cite,"https://openlibrary.org/books/OL123M");
  assert.match(book.duplicate,/already attached/);assert.match(book.remaining,/No sources attached/);
  assert.match(book.collection,/https:\/\/openlibrary\.org\/books\/OL123M/);
  assert.match(book.collection,/Link only/);
  assert.doesNotMatch(book.collection,/tracking=ignored|Moby-Dick/);
  assert.equal(book.localOnly,true);
  assert.equal(posts.length,0);
  await page.eval("document.querySelector('#bookDiscovery').open=true");
  for (const width of [390,1280]) {
    await page.send("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width===390});
    for(const features of [[],[{name:"prefers-color-scheme",value:"dark"}],
      [{name:"forced-colors",value:"active"},{name:"prefers-reduced-motion",value:"reduce"}]]) {
      await page.send("Emulation.setEmulatedMedia",{features});
      assert.equal(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),true);
      assert.ok(await page.eval("document.querySelector('#bookReview').getBoundingClientRect().height >= 44"));
    }
  }
  if (process.env.EDUOS_AXE_PATH) {
    await page.send("Runtime.evaluate",{expression:fs.readFileSync(process.env.EDUOS_AXE_PATH,"utf8")});
    assert.deepEqual(await page.eval("axe.run(document.querySelector('#bookDiscovery')).then(r=>r.violations.map(v=>v.id))"),[]);
  }
  await page.send("Emulation.setEmulatedMedia",{features:[]});
  await page.eval("document.querySelector('#bookDiscovery').open=false");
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
  assert.equal(await page.eval("document.querySelector('#handoff') === null"), true);
  await page.eval(`(() => {
    const q = s => document.querySelector(s);
    q('#showPreview').click();
    q('[name=student]').dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await page.eval("document.querySelector('#handoff') === null"), true);
  await page.eval(`(() => {
    const q = s => document.querySelector(s);
    q('#practiceKind').value = 'compare';
    q('#practiceKind').dispatchEvent(new Event('change'));
    q('#practiceSample').click();
    q('#save').click();
    q('#showPreview').click();
  })()`);
  for (let i = 0; i < 100 && !await page.eval("document.querySelector('#draftCourse').length > 1"); i++) await sleep(30);
  assert.equal(await page.eval(`(() => {
    const course = document.querySelector('#draftCourse');
    course.value = 'math';
    course.dispatchEvent(new Event('change'));
    document.querySelector('#saveDraft').click();
    return document.querySelector('#saveDraft').disabled;
  })()`), true);
  assert.equal(posts.length, 0);
  assert.match(await page.eval("document.querySelector('#omissions').textContent"), /interactive practice checks.*session checkpoints/);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
  if (process.env.EDUOS_AXE_PATH) {
    await page.send("Runtime.evaluate", { expression: fs.readFileSync(process.env.EDUOS_AXE_PATH, "utf8") });
    for (const features of [[], [{ name: "prefers-color-scheme", value: "dark" }],
      [{ name: "forced-colors", value: "active" }, { name: "prefers-reduced-motion", value: "reduce" }]]) {
      await page.send("Emulation.setEmulatedMedia", { features });
      if (features.length > 1) await page.eval("Object.assign(document.body.style, {fontSize:'20px', letterSpacing:'0.12em', lineHeight:'1.8'})");
      assert.equal(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true);
      assert.deepEqual(await page.eval("axe.run(document.querySelector('#handoff')).then(r => r.violations.map(v => v.id))"), []);
    }
  }
  await page.send("Emulation.setEmulatedMedia", { media: "print", features: [] });
  assert.equal(await page.eval("getComputedStyle(document.querySelector('#handoff')).display"), "none");
  await page.send("Emulation.setEmulatedMedia", { media: "screen" });
  await page.eval("document.querySelector('#draftKind').focus()");
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, windowsVirtualKeyCode });
  };
  await key("Tab", 9);
  assert.equal(await page.eval("document.activeElement.id"), "reviewCheck");
  await key(" ", 32);
  await key("Tab", 9);
  assert.equal(await page.eval("document.activeElement.id"), "saveDraft");
  await key(" ", 32);
  for (let i = 0; i < 100 && !await page.eval("document.activeElement.id === 'draftStatus'"); i++) await sleep(30);
  assert.match(await page.eval("document.activeElement.textContent"), /Draft saved.*interactive practice checks.*session checkpoints/);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].token, "test-token");
  assert.equal(posts[0].body.confirm, true);
  assert.equal(posts[0].body.lesson.student, "Unreviewed change");
  assert.equal(posts[0].body.lesson.sources[0].id, undefined);
  async function previewAgain(text) {
    await page.eval(`document.querySelector('#back').click();
      document.querySelector('[name=student]').value = ${JSON.stringify(text)};
      document.querySelector('#showPreview').click();`);
    for (let i = 0; i < 100 && !await page.eval("document.querySelector('#draftCourse')?.value === 'math'"); i++) await sleep(30);
    assert.equal(await page.eval("document.querySelector('#draftCourse').disabled && document.querySelector('#draftKind').disabled"), true);
    assert.equal(await page.eval("document.querySelector('#saveDraft').textContent"), "Update draft");
    assert.equal(await page.eval("document.querySelector('#reviewCheck').checked"), false);
    assert.equal(await page.eval("document.querySelector('#saveDraft').disabled"), true);
  }
  const submit = () => page.eval("document.querySelector('#reviewCheck').click(); document.querySelector('#saveDraft').click()");
  await previewAgain("Revised directions");
  await page.eval("document.querySelector('#saveDraft').click()");
  assert.equal(posts.length, 1);
  await submit();
  for (let i = 0; i < 100 && !await page.eval("document.querySelector('#draftStatus').textContent.includes('Draft updated')"); i++) await sleep(30);
  assert.match(await page.eval("document.querySelector('#draftStatus').textContent"), /Draft updated/);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].method, "PATCH");
  assert.equal(posts[1].url, "/api/learning/curriculum-units/unit-1/from-lesson");
  assert.equal(posts[1].token, "test-token");
  assert.equal(posts[1].body.revision, "42");
  assert.equal(posts[1].body.lesson.student, "Revised directions");
  await previewAgain("Third version");
  await submit();
  for (let i = 0; i < 100 && !await page.eval("document.querySelector('#draftStatus').textContent.includes('did not overwrite')"); i++) await sleep(30);
  assert.equal(posts.length, 3);
  assert.equal(posts[2].body.revision, "43");
  assert.match(await page.eval("document.querySelector('#draftStatus').textContent"), /did not overwrite/);
  assert.equal(await page.eval("document.querySelector('#reviewCheck').disabled && document.querySelector('#saveDraft').disabled"), true);
  await page.eval("document.querySelector('#back').click(); document.querySelector('#bookDiscovery').open=true; document.querySelector('#bookQuery').value='Old search'; document.querySelector('#bookSearchForm').requestSubmit(); document.querySelector('#bookTitle').value='Old candidate'; document.querySelector('#bookReview').checked=true; document.querySelector('#fresh').click()");
  assert.equal(await page.eval("document.querySelector('#draftReview').open"), true);
  await page.eval("document.querySelector('#applyDraftChange').click()");
  assert.equal(await page.eval("document.querySelector('#draftReview').open"), false);
  assert.equal(await page.eval("!document.querySelector('#bookDiscovery').open && !document.querySelector('#bookQuery').value && !document.querySelector('#bookTitle').value && !document.querySelector('#bookReview').checked && !document.querySelector('#bookLinks').children.length && !document.querySelector('#bookSearchStatus').textContent && !document.querySelector('#bookAttachStatus').textContent"),true);
  await page.eval("document.querySelector('#editor [name=title]').value='Fresh'; document.querySelector('[name=student]').value='Fresh directions'; document.querySelector('#showPreview').click()");
  for (let i = 0; i < 100 && !await page.eval("document.querySelector('#draftCourse')?.options.length > 1"); i++) await sleep(30);
  assert.equal(await page.eval("document.querySelector('#saveDraft')?.textContent"), "Save draft");
  assert.equal(await page.eval("document.querySelector('#draftCourse').disabled"), false);
  assert.equal(posts.length, 3);
  assert.deepEqual(page.errors, []);
});
