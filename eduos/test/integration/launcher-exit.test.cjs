const { test } = require('node:test');
const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

test('parent exits and child remains', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-test-'));
  const childScript = path.join(tmpDir, 'child.js');
  const wrapperScript = path.join(tmpDir, 'wrapper.js');
  const pidFile = path.join(tmpDir, 'child.pid');

  // Child: loops for 5s
  fs.writeFileSync(childScript, `
    const fs = require('fs');
    fs.writeFileSync('${pidFile}', String(process.pid));
    setTimeout(() => {}, 5000);
  `);

  // Wrapper: spawns child, unrefs it, exits
  // This mimics the behavior in control-eduos.mjs
  fs.writeFileSync(wrapperScript, `
    const { spawn } = require('child_process');
    const p = spawn(process.execPath, ['${childScript}'], {
      detached: true,
      stdio: 'ignore'
    });
    p.unref();
    process.exit(0);
  `);

  // Run wrapper with a timeout to detect hang (old behavior)
  const result = spawnSync(process.execPath, [wrapperScript], { timeout: 2000 });
  
  assert.strictEqual(result.status, 0, 'Wrapper should exit promptly with code 0');

  // Wait for pid file
  let pid;
  for(let i=0; i<10; i++) {
    if (fs.existsSync(pidFile)) {
      pid = parseInt(fs.readFileSync(pidFile, 'utf8'));
      break;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(pid, 'Child should have started');

  // Verify child still alive
  process.kill(pid, 0); // Should throw if not alive

  // Cleanup
  try { process.kill(pid, 'SIGTERM'); } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
