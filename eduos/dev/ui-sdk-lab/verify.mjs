import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { setTimeout as sleep } from 'node:timers/promises';

const chromePath = process.env.CHROME_PATH;
assert.ok(chromePath, 'Set CHROME_PATH to a locally available Chrome for Testing headless shell.');
const bundle = await build({
  stdin: { contents: 'import "@ui-sdk/web/select";', resolveDir: fileURLToPath(new URL('.', import.meta.url)) },
  bundle: true, write: false, format: 'iife', platform: 'browser', minify: true
});
const sdk = bundle.outputFiles[0].text;
const fixture = await readFile(new URL('./fixture.html', import.meta.url), 'utf8');
const tokens = await readFile(new URL('../../public/app/eduos-tokens.css', import.meta.url), 'utf8');
const html = fixture.replace('<style>', '<style>' + tokens);
const axe = await readFile(new URL('./node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const chrome = spawn(chromePath, ['--headless', '--disable-gpu', '--remote-debugging-pipe', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
let buffer = '', id = 0, sessionId;
const pending = new Map();
const requests = [];
const browserErrors = [];
const failPending = err => { for (const p of pending.values()) p.reject(err); pending.clear(); };
chrome.on('error', failPending);
chrome.stdio[3].on('error', failPending);
chrome.on('exit', (code, signal) => failPending(new Error(`Chrome exited: ${code}/${signal}`)));
chrome.stdio[4].setEncoding('utf8');
chrome.stdio[4].on('data', chunk => {
  buffer += chunk;
  for (let end; (end = buffer.indexOf('\0')) >= 0;) {
    const msg = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    } else if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
    else if (msg.method === 'Runtime.exceptionThrown') browserErrors.push(msg.params.exceptionDetails.text);
  }
});
function send(method, params = {}, attached = true) {
  return new Promise((resolve, reject) => {
    const current = ++id;
    const timer = setTimeout(() => { pending.delete(current); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
    pending.set(current, {
      resolve: result => { clearTimeout(timer); resolve(result); },
      reject: err => { clearTimeout(timer); reject(err); }
    });
    chrome.stdio[3].write(JSON.stringify({ id: current, method, params, ...(attached ? { sessionId } : {}) }) + '\0');
  });
}
async function evaluate(expression) {
  const out = await send('Runtime.evaluate', { expression, returnByValue:true, awaitPromise:true });
  assert.equal(out.exceptionDetails, undefined, out.exceptionDetails?.exception?.description ?? 'script exception');
  return out.result.value;
}
async function key(key, code, windowsVirtualKeyCode) {
  const params = { key, code, windowsVirtualKeyCode };
  await send('Input.dispatchKeyEvent', { ...params, type:'keyDown', ...(key === "Enter" ? { text:"\r", unmodifiedText:"\r" } : {}) });
  await send('Input.dispatchKeyEvent', { ...params, type:'keyUp' });
  await sleep(60);
}
async function until(expression) {
  for (let i=0; i<80; i++) { if (await evaluate(expression)) return; await sleep(100); }
  throw new Error(`Condition not reached: ${expression}`);
}
const target = 'document.querySelector("#candidate")';
const trigger = 'document.querySelector("#candidate button")';
const selectValue = () => evaluate(`${target}.value`);
const expanded = () => evaluate(`${trigger}.getAttribute("aria-expanded")`);
const findFocus = () => evaluate('document.activeElement?.outerHTML.slice(0,300)');
try {
  const version = await send('Browser.getVersion', {}, false);
  console.log(version.product, 'bundle bytes', Buffer.byteLength(sdk));
  const { targetId } = await send('Target.createTarget', { url:'about:blank' }, false);
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten:true }, false));
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Page.navigate', { url:'data:text/html;base64,' + Buffer.from(html).toString('base64') });
  await until('document.readyState === "complete" && Boolean(document.querySelector("#candidate"))');
  await evaluate(sdk);
  await until(`Boolean(customElements.get("ui-select")) && ${trigger}.hasAttribute("aria-expanded")`);
  await evaluate(`${target}.addEventListener("valuechange", event => {
    document.querySelector("#result").textContent = "Selected " + event.detail.value + ".";
    for (const row of document.querySelectorAll("#sample-sources li")) row.hidden = event.detail.value !== "all" && row.dataset.subject !== event.detail.value;
  })`);
  await evaluate(axe);
  const scan = () => evaluate('axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22a","wcag22aa"]},resultTypes:["violations"]}).then(r=>r.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]))');
  const visibleSources = () => evaluate('[...document.querySelectorAll("#sample-sources li:not([hidden])")].map(row=>row.textContent)');
  assert.deepEqual(await visibleSources(), ['Fraction patterns','Plant growth']);
  for (const width of [320,390,1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width,height:900,deviceScaleFactor:1,mobile:false });
    for (const appearance of ['dark','light']) {
      await evaluate(`document.documentElement.dataset.appearance=${JSON.stringify(appearance)}; true`);
      const stats = await evaluate(`(() => {
        const b = ${trigger}.getBoundingClientRect();
        const st = getComputedStyle(${trigger});
        const luminance = color => {
          const channels = color.match(/[0-9.]+/g).slice(0,3).map(n=>Number(n)/255)
            .map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
          return .2126*channels[0]+.7152*channels[1]+.0722*channels[2];
        };
        const ratio = (a,b) => (Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
        const probe=document.createElement('span');
        probe.style.color='var(--ink)';
        document.body.append(probe);
        const focusColor=getComputedStyle(probe).color;
        probe.remove();
        return { scroll:document.documentElement.scrollWidth, width:innerWidth, target:[b.width,b.height],
          textRatio:ratio(st.color,st.backgroundColor), focusRatio:ratio(focusColor,st.backgroundColor), borderRatio:ratio(st.borderTopColor,st.backgroundColor) };
      })()`);
      assert.ok(stats.scroll <= stats.width, `${width}/${appearance} reflow`);
      assert.ok(stats.target.every(n => n >= 44), `${width}/${appearance} target`);
      assert.ok(stats.textRatio >= 4.5 && stats.focusRatio >= 3 && stats.borderRatio >= 3, `${width}/${appearance} colour contrast: ${JSON.stringify(stats)}`);
      const v = await scan();
      assert.deepEqual(v, [], `${width}/${appearance} axe`);
    }
  }
  await evaluate('Object.assign(document.documentElement.dataset,{contrast:"more",text:"larger",spacing:"more"});true');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:false});
  await send('Emulation.setEmulatedMedia', { features:[{name:'forced-colors',value:'active'},{name:'prefers-reduced-motion',value:'reduce'}] });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await key('Tab','Tab',9); assert.equal(await evaluate('document.activeElement.id'),'native',await findFocus());
  await key('Tab','Tab',9); assert.equal(await evaluate(`document.activeElement===${trigger}`),true,await findFocus());
  assert.equal(await evaluate(`getComputedStyle(${trigger}).outlineStyle`),'solid');
  assert.equal(await selectValue(),'all');
  await key('Enter','Enter',13); assert.equal(await expanded(),'true');
  const ax = await send('Accessibility.getFullAXTree');
  assert.ok(ax.nodes.some(node => node.role?.value === 'combobox' && node.name?.value === 'Subject'));
  assert.ok(ax.nodes.some(node => node.role?.value === 'listbox' && node.name?.value === 'Subject'));
  assert.ok(ax.nodes.some(node => node.role?.value === 'option' && node.name?.value === 'Unavailable subject' && node.properties?.some(prop => prop.name === 'disabled' && prop.value.value === true)));
  assert.deepEqual(await scan(), [], 'open popup axe');
  assert.equal(await evaluate(`[...document.querySelectorAll('#candidate ui-select-item')].every(item => item.getBoundingClientRect().width>=44 && item.getBoundingClientRect().height>=44)`), true);
  await key('ArrowDown','ArrowDown',40);
  await key('ArrowDown','ArrowDown',40);
  await key('Enter','Enter',13);
  assert.equal(await selectValue(),'science');
  assert.equal(await expanded(),'false');
  assert.equal(await evaluate('document.querySelector("#result").textContent'),'Selected science.');
  assert.deepEqual(await visibleSources(), ['Plant growth']);
  assert.equal(await evaluate(`document.activeElement===${trigger}`),true,await findFocus());
  await key('Enter','Enter',13); assert.equal(await expanded(),'true');
  await key('ArrowUp','ArrowUp',38);
  await key('Escape','Escape',27); assert.equal(await expanded(),'false');
  assert.deepEqual(await visibleSources(), ['Plant growth']);
  assert.equal(await selectValue(),'science');
  assert.equal(await evaluate(`document.activeElement===${trigger}`),true,await findFocus());
  await key('Tab','Tab',9); assert.equal(await evaluate('document.activeElement.id'),'after',await findFocus());
  assert.equal(requests.some(url=>/^https?:/i.test(url)),false,'No HTTP(S) requests allowed in fixture');
  assert.deepEqual(browserErrors, [], 'No uncaught browser errors');
  console.log('PASS: six viewport/theme axe/contrast/target/reflow checks; open popup axe and AX roles; keyboard source filtering, disabled option, Escape and focus restoration; no HTTP requests.');
} finally {
  chrome.kill();
}
