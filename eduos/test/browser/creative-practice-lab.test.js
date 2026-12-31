import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { CHROME, startChrome, Page, sleep } from "./cdp.js";

const required = process.env.EDUOS_REQUIRE_BROWSER === "1";
const files = new Set(["creative-practice-lab.html", "creative-practice-lab.css",
  "creative-practice-lab.js", "creative-practice-model.js", "creative-effects-model.js", "lesson-studio.css"]);
test("creative practice labs set up independently, work with keyboard and reset without network writes",
  { skip: !CHROME && !required && "Chrome not installed", timeout: 60000 }, async t => {
    const requests = [];
    const server = http.createServer((req, res) => {
      const path = new URL(req.url, "http://127.0.0.1").pathname;
      requests.push([req.method, path]);
      const name = path.replace(/^\/app\//, "");
      if (!files.has(name)) { res.writeHead(404); return res.end(); }
      res.setHeader("Content-Type", name.endsWith(".html") ? "text/html" :
        name.endsWith(".css") ? "text/css" : "text/javascript");
      res.end(fs.readFileSync(new URL("../../public/app/" + name, import.meta.url)));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const chrome = await startChrome(t);
    const url = "http://127.0.0.1:" + server.address().port + "/app/creative-practice-lab.html?lab=";
    async function open(lab) {
      const page = await Page.open(chrome.port);
      t.after(() => page.close());
      await page.send("Page.navigate", { url: url + lab });
      for (let i = 0; i < 100 && !await page.eval("document.querySelector('#lab-title')?.textContent"); i++) await sleep(50);
      assert.equal(await page.eval("document.querySelector('#workspace').hidden"), true);
      await page.eval("document.querySelector('#start').focus()");
      assert.equal(await page.eval("document.activeElement.id"), "start");
      // Enter activates a native button through its keypress default action.
      const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
      await page.send("Input.dispatchKeyEvent", { ...enter, type: "keyDown", text: "\r", unmodifiedText: "\r" });
      await page.send("Input.dispatchKeyEvent", { ...enter, type: "keyUp" });
      assert.equal(await page.eval("document.querySelector('#workspace').hidden"), false);
      assert.equal(await page.eval("document.activeElement.tagName"), "SELECT");
      return page;
    }
    const rive = await open("rive");
    const other = await open("rive");
    await rive.eval(`(() => {
      const q = s => document.querySelector(s), select = [...document.querySelectorAll('#workspace select')];
      ['Greet','Explain','Idle'].forEach((v,i) => { select[i].value = v; select[i].dispatchEvent(new Event('change')); });
      const click = label => [...q('#workspace').querySelectorAll('button')].find(b => b.textContent === label).click();
      click('Build graph'); click('Ask'); click('Wave'); click('Ask'); click('Finish'); click('Check graph');
    })()`);
    assert.match(await rive.eval("document.querySelector('#feedback').textContent"), /Correct graph/);
    assert.match(await rive.eval("document.querySelector('#workspace').textContent"), /Idle → Idle → Greet → Explain → Idle/);
    assert.equal(await other.eval("document.querySelector('#workspace select').value"), "Idle");
    assert.equal(await other.eval("[...document.querySelectorAll('#workspace button')].find(b => b.textContent === 'Wave').disabled"), true);
    await rive.eval("document.querySelector('#start').click()");
    assert.equal(await rive.eval("document.querySelector('#workspace select').value"), "Idle");

    const unity = await open("unity");
    const click = label => `[...document.querySelectorAll('#workspace button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`;
    await unity.eval(`(() => {
      const select = [...document.querySelectorAll('#workspace select')];
      ['2','1','-1','90','2','1','1'].forEach((v,i) => { select[i].value = v; select[i].dispatchEvent(new Event('change')); });
    })()`);
    await unity.eval(click("Check target"));
    assert.match(await unity.eval("document.querySelector('#feedback').textContent"), /Target matched/);
    await unity.eval("document.querySelector('#start').click()");
    await unity.eval(click("Check target"));
    assert.match(await unity.eval("document.querySelector('#feedback').textContent"), /Not yet/);

    const timeline = await open("timeline");
    await timeline.eval(`(() => {
      const select = [...document.querySelectorAll('#workspace select')];
      ['2','5','3','24'].forEach((v,i) => { select[i].value = v; select[i].dispatchEvent(new Event('change')); });
    })()`);
    await timeline.eval(click("Build timeline"));
    await timeline.eval(click("Check timing"));
    assert.match(await timeline.eval("document.querySelector('#feedback').textContent"), /Correct: 240 frames/);
    for (const [frame, title] of [[47,"Question"],[48,"Demonstrate"],[168,"Review"]]) {
      await timeline.eval(`(() => { const s=document.querySelector('input[type=range]'); s.value=${frame}; s.dispatchEvent(new Event('input')); })()`);
      assert.match(await timeline.eval("document.querySelector('#workspace').textContent"), new RegExp("Frame " + frame + " of 239 — " + title));
    }

    const fx = await open("effects");
    const fxOther = await open("effects");
    await fx.eval(click("Place pixel"));
    assert.match(await fx.eval("document.querySelector('#workspace').textContent"), /Painted pixels in this frame: 1/);
    assert.match(await fxOther.eval("document.querySelector('#workspace').textContent"), /Painted pixels in this frame: 0/);
    await fx.send("Page.bringToFront");
    await fx.eval(`(() => { const slider=document.querySelector('input[type=range]'); slider.focus(); })()`);
    const right = {key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39};
    await fx.send("Input.dispatchKeyEvent",{...right,type:"keyDown"});
    await fx.send("Input.dispatchKeyEvent",{...right,type:"keyUp"});
    assert.match(await fx.eval("document.querySelector('#workspace').textContent"),/Frame 2 of 4/);
    assert.match(await fx.eval("document.querySelector('#workspace').textContent"),/Painted pixels in this frame: 0/);
    await fx.eval(`(() => {
      window.captured = []; window.downloadNames = [];
      const make = URL.createObjectURL;
      URL.createObjectURL = blob => { window.captured.push(blob); return make.call(URL,blob); };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function(){ if(this.download) window.downloadNames.push(this.download); else click.call(this); };
    })()`);
    await fx.eval(click("Download PNG strip"));
    await fx.eval(click("Download frame JSON"));
    for(let i=0;i<100 && await fx.eval("window.captured.length")<2;i++) await sleep(30);
    const capture = () => fx.eval(`(async()=>{
      const json=JSON.parse(await window.captured.find(b=>b.type==="application/json").text());
      const bitmap=await createImageBitmap(window.captured.find(b=>b.type==="image/png"));
      const canvas=document.createElement("canvas");canvas.width=bitmap.width;canvas.height=bitmap.height;
      const ctx=canvas.getContext("2d");ctx.drawImage(bitmap,0,0);
      return {rgba:[...ctx.getImageData(0,0,32,8).data],json,width:bitmap.width,height:bitmap.height,gold:[...ctx.getImageData(3,3,1,1).data],empty:[...ctx.getImageData(11,3,1,1).data]};
    })()`);
    const exports = await capture();
    assert.deepEqual([exports.width,exports.height],[32,8]);
    assert.deepEqual(exports.gold,[255,200,87,255]);assert.deepEqual(exports.empty,[0,0,0,0]);
    assert.deepEqual(exports.json.frames.map(f=>f.x),[0,8,16,24]);
    assert.deepEqual((await fx.eval("window.downloadNames")).sort(),["EduOS-effects.json","EduOS-effects.png"]);
    await fx.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    const choose = (label,value) => fx.eval(`(() => {
      const input = [...document.querySelectorAll('#workspace select')].find(s=>s.labels[0].firstChild.textContent===${JSON.stringify(label)});
      if (!input || !input.getClientRects().length) throw Error("Missing visible labeled control");
      input.value=${JSON.stringify(value)};
      input.dispatchEvent(new Event("change"));
    })()`);
    await choose("Starting drawing","Sparkle ring");
    await choose("Ring color","Violet");
    await choose("Ring spread","Tight");
    const workspaceText = () => fx.eval("document.querySelector('#workspace').textContent");
    assert.match(await workspaceText(),/Frame 2 of 4.*Painted pixels in this frame: 0/s);
    const replace = click("Load starting drawing and replace all four frames");
    await fx.eval(replace);
    assert.match(await workspaceText(),/Frame 1 of 4.*Painted pixels in this frame: 4/s);
    await fx.eval(click("Place pixel"));
    await choose("Ring spread","Wide");
    await choose("Ring color","invalid");
    await fx.eval(replace);
    assert.match(await workspaceText(),/Pixel \(3, 3\): Gold/);
    await choose("Ring color","Violet");
    assert.match(await workspaceText(),/Pixel \(3, 3\): Gold/);
    await fx.eval("window.captured=[]");
    await fx.eval(click("Download PNG strip"));
    await fx.eval(click("Download frame JSON"));
    for(let i=0;i<100 && await fx.eval("window.captured.length")<2;i++) await sleep(30);
    const ring = await capture();
    assert.deepEqual(ring.json,exports.json);
    const expected = [];
    for(let y=0;y<8;y++) for(const offset of [0,1,1,2]) for(let x=0;x<8;x++){
      const edge=[3-offset,4+offset], center=[3,4];
      const lit=edge.includes(x)&&center.includes(y)||edge.includes(y)&&center.includes(x);
      expected.push(...(offset===0 && x===3 && y===3 ? [255,200,87,255] : lit ? [127,94,210,255] : [0,0,0,0]));
    }
    assert.deepEqual(ring.rgba,expected);
    await fx.eval("document.querySelector('#start').click()");
    assert.match(await fx.eval("document.querySelector('#workspace').textContent"),/Painted pixels in this frame: 0/);
    const studio = await open("studio");
    await studio.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await studio.eval(`(() => {
      const caption = document.querySelector("fieldset input");
      caption.value = ""; caption.dispatchEvent(new Event("input"));
    })()`);
    assert.equal(await studio.eval("document.querySelector('#workspace button').disabled"), true);
    await studio.eval(`(() => {
      const caption = document.querySelector("fieldset input");
      caption.value = "Across"; caption.dispatchEvent(new Event("input"));
      const slider = document.querySelector("input[type=range]");
      slider.value = 47; slider.focus();
      URL.createObjectURL = blob => { window.project = blob; return "blob:local"; };
      HTMLAnchorElement.prototype.click = function () { window.filename = this.download; };
    })()`);
    await studio.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await studio.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    assert.match(await studio.eval("document.querySelector('.lab-visual p').textContent"), /Frame 48 .*Wait a moment/);
    await studio.eval(click("Download project JSON"));
    assert.equal(await studio.eval("window.filename"), "EduOS-scenes.json");
    assert.deepEqual(await studio.eval("window.project.text().then(JSON.parse)"), { version: 1, fps: 24, scenes: [
      { startFrame: 0, endFrame: 48, from: 40, to: 120, caption: "Across" },
      { startFrame: 48, endFrame: 72, from: 120, to: 120, caption: "Wait a moment" },
      { startFrame: 72, endFrame: 120, from: 120, to: 200, caption: "Roll to the right" }
    ] });
    const fresh = await open("studio");
    const firstCaption = "document.querySelector('fieldset input').value";
    assert.equal(await fresh.eval(firstCaption), "Roll to the middle");
    assert.equal(await studio.eval(firstCaption), "Across");
    await studio.eval("document.querySelector('#start').click()");
    assert.equal(await studio.eval(firstCaption), "Roll to the middle");
    for (const page of [rive, other, unity, timeline, fx, fxOther, studio]) {
      for (const width of [390, 1280]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
        for (const features of [[{ name: "prefers-color-scheme", value: "light" }],
          [{ name: "prefers-color-scheme", value: "dark" }, {name: "prefers-reduced-motion", value: "reduce"}],
          [{name: "forced-colors", value: "active"}]]) {
          await page.send("Emulation.setEmulatedMedia", { features });
          assert.equal(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true);
        }
      }
      if (process.env.EDUOS_AXE_PATH) {
        await page.send("Runtime.evaluate", { expression: fs.readFileSync(process.env.EDUOS_AXE_PATH, "utf8") });
        assert.deepEqual(await page.eval("axe.run(document.querySelector('main')).then(r => r.violations.map(v => v.id))"), []);
      }
      assert.deepEqual(page.errors, []);
    }
    const invalid = await Page.open(chrome.port);
    t.after(() => invalid.close());
    await invalid.send("Page.navigate", { url: url + "constructor" });
    for (let i = 0; i < 100 && !await invalid.eval("document.querySelector('#lab-intro') && document.readyState === 'complete'"); i++) await sleep(50);
    assert.equal(await invalid.eval("document.querySelector('#lab').hidden"), true);
    assert.equal(await invalid.eval("document.querySelector('#workspace').hidden"), true);
    assert.deepEqual(invalid.errors, []);
    assert.ok(requests.every(([method,path]) => method === "GET" && (files.has(path.replace(/^\/app\//,"")) || path === "/favicon.ico")));
  });
