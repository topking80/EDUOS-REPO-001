import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {chromeArgs, waitForDevTools} from "./cdp.js";
const live=()=>({exitCode:null,signalCode:null});
test("DevTools port file alone is not readiness",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"eduos-cdp-test-"));
 const portFile=path.join(dir,"DevToolsActivePort");
 let requests=0;
 const server=http.createServer((req,res)=>{
  assert.equal(req.url,"/json/version");
  requests++;
  res.setHeader("content-type","application/json");
  res.statusCode=requests===1?503:200;
  res.end(JSON.stringify(requests===1?{}:{webSocketDebuggerUrl:"ws://127.0.0.1/devtools/browser/test"}));
 });
 t.after(()=>{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true});});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const port=server.address().port;
 fs.writeFileSync(portFile,String(port)+"\n");
 assert.equal(await waitForDevTools(portFile,live(),3000),port);
 assert.equal(requests,2);
});
test("DevTools readiness fails closed on timeout or exited process",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"eduos-cdp-test-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const portFile=path.join(dir,"DevToolsActivePort");
 await assert.rejects(waitForDevTools(portFile,live(),50),/not ready/);
 await assert.rejects(waitForDevTools(portFile,{exitCode:1,signalCode:null},1000),/exited/);
});
test("chromeArgs disables extensions and background networking for fresh profiles", () => {
  const args = chromeArgs("/tmp/profile");
  for (const flag of [
    "--headless=new", "--no-sandbox", "--disable-extensions",
    "--disable-component-extensions-with-background-pages", "--disable-background-networking",
    "--disable-default-apps", "--disable-sync", "--metrics-recording-only", "--mute-audio",
    "--remote-debugging-port=0", "--user-data-dir=/tmp/profile", "about:blank"
  ]) assert.ok(args.includes(flag), `missing ${flag}`);
});
