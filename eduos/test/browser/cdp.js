// Headless Chrome over the DevTools protocol (Node's own WebSocket, no extra
// dependencies), shared by the browser tests. Not a test file itself.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

export { sleep };
export const CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]
  .find(p => p && fs.existsSync(p));

// fresh profiles otherwise boot component-extension service workers and background networking that race with test page fetches.
export function chromeArgs(dir) {
  return [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-component-extensions-with-background-pages", "--disable-background-networking",
    "--disable-default-apps", "--disable-sync", "--metrics-recording-only", "--mute-audio",
    "--remote-debugging-port=0", `--user-data-dir=${dir}`, "about:blank"
  ];
}

// Chrome is always killed, even when it starts slowly or the test fails early:
// a live child process would keep `node --test` (and the CI job) running forever.
export async function startChrome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eduos-smoke-"));
  const proc = spawn(CHROME, chromeArgs(dir), { stdio: "ignore" });
  proc.unref();
  // Removing the profile is best effort: Chrome's helper processes can still
  // be writing into it for a moment after the kill, and a failed cleanup
  // (ENOTEMPTY) must not fail the test that used the browser. The test-end
  // hook waits for the browser to exit and retries; the process-exit hook
  // can only be synchronous.
  const kill = () => { try { proc.kill("SIGKILL"); } catch {} };
  const remove = () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} };
  t.after(async () => {
    kill();
    // A referenced timer keeps the event loop alive while we wait (the child
    // itself is unref'd), so the hook can't be cut short.
    if (proc.exitCode === null && proc.signalCode === null) await new Promise(r => { const t = setTimeout(r, 5000); proc.once("exit", () => { clearTimeout(t); r(); }); });
    remove();
  });
  process.once("exit", () => { kill(); remove(); });
  const portFile = path.join(dir, "DevToolsActivePort");
  // The port file can precede HTTP readiness. Require a live DevTools endpoint
  // before handing the port to Page.open; never retry application assertions.
  return { port: await waitForDevTools(portFile, proc) };
}

// Exported for deterministic tests using a local HTTP server and fake port file.
export async function waitForDevTools(portFile, proc, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  let lastError = "DevToolsActivePort not available";
  while (Date.now() < end) {
    if (proc.exitCode !== null || proc.signalCode !== null)
      throw new Error(`Chrome exited before DevTools became ready (code ${proc.exitCode}, signal ${proc.signalCode})`);
    try {
      const port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid DevTools port");
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(Math.max(1, Math.min(1000, end - Date.now()))) });
      if (!response.ok) throw new Error(`DevTools HTTP ${response.status}`);
      const version = await response.json();
      if (typeof version.webSocketDebuggerUrl !== "string" || !version.webSocketDebuggerUrl.startsWith("ws://"))
        throw new Error("DevTools debugger URL missing");
      return port;
    } catch (error) { lastError = error.cause?.code || error.message; }
    await sleep(Math.min(100, Math.max(0, end - Date.now())));
  }
  throw new Error(`Chrome DevTools not ready within ${timeoutMs} ms: ${lastError}`);
}

export const withTimeout = (promise, ms, what) => Promise.race([promise, sleep(ms, undefined, { ref: false }).then(() => { throw new Error(`timed out: ${what}`); })]);

function evaluationResult(r) {
  if (r.error) throw new Error(r.error.message);
  const details = r.result?.exceptionDetails;
  if (details) throw new Error(details.exception?.description || details.text);
  return r.result.result;
}

export class Page {
  static async open(chromePort) {
    const target = await withTimeout(fetch(`http://127.0.0.1:${chromePort}/json/new?about:blank`, { method: "PUT", signal: AbortSignal.timeout(15000) }).then(async r => {
      if (!r.ok) throw new Error(`DevTools tab creation HTTP ${r.status}`);
      const target = await r.json();
      if (typeof target.webSocketDebuggerUrl !== "string") throw new Error("DevTools tab debugger URL missing");
      return target;
    }).catch(error => { throw new Error(`Chrome tab creation failed: ${error.cause?.code || error.message}`, { cause: error }); }), 15000, "open a tab");
    const page = new Page(new WebSocket(target.webSocketDebuggerUrl));
    await withTimeout(new Promise((resolve, reject) => { page.ws.onopen = resolve; page.ws.onerror = reject; }), 15000, "connect to the tab");
    await page.send("Runtime.enable");
    await page.send("Page.enable");
    return page;
  }
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.errors = [];
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); }
      if (msg.method === "Runtime.exceptionThrown") this.errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return withTimeout(new Promise(resolve => { this.pending.set(id, resolve); this.ws.send(JSON.stringify({ id, method, params })); }), 15000, method);
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    return evaluationResult(r).value;
  }
  async callFunction(functionDeclaration, ...args) {
    const target = await this.send("Runtime.evaluate", { expression: "window" });
    const r = await this.send("Runtime.callFunctionOn", { objectId: evaluationResult(target).objectId,
      functionDeclaration, arguments: args.map(value => ({ value })), returnByValue: true, awaitPromise: true });
    return evaluationResult(r).value;
  }
  async mainText({ timeout = 10000 } = {}) {
    const end = Date.now() + timeout;
    let text = "";
    while (Date.now() < end) {
      text = (await this.eval(`document.getElementById("main")?.innerText || ""`)) || "";
      if (this.errors.length || (text.trim() && !/^Loading/.test(text.trim()))) return text;
      await sleep(100);
    }
    return text;
  }
  close() {
    if (this.ws.readyState === WebSocket.OPEN) {
      // Release the tab as well as the debugging connection during multi-page scans.
      this.ws.send(JSON.stringify({ id: ++this.id, method: "Page.close" }));
    }
    this.ws.close();
  }
}

