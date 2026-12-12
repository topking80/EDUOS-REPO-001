import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const reportScript = new URL('../scripts/audit-dependencies.js', import.meta.url);

test('dependency audit distinguishes tool failure from advisory findings', { skip: process.platform === 'win32' }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eduos-audit-report-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  const script = path.join(root, 'scripts', 'audit-dependencies.js');
  fs.copyFileSync(reportScript, script);
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(root, 'npm'), '#!/bin/sh\nprintf "%s\\n" "$AUDIT_JSON"\nexit "$AUDIT_EXIT"\n', { mode: 0o700 });

  for (const [exit, low, high, expected, status] of [
    [0, 0, 0, 0, 'clean'],
    [1, 1, 0, 0, 'findings-or-error'],
    [1, 0, 1, 1, 'findings-or-error'],
    [1, 0, 0, 2, 'unavailable'],
    [2, 1, 0, 2, 'unavailable']
  ]) {
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: {
        ...process.env, PATH: root + path.delimiter + process.env.PATH,
        AUDIT_EXIT: String(exit),
        AUDIT_JSON: JSON.stringify({ metadata: { vulnerabilities: { low, high, total: low + high } } })
      }
    });
    assert.equal(result.status, expected, `npm exit ${exit}, low ${low}, high ${high}: ${result.stderr}`);
    const output = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'dependency-audit', 'npm-audit.json'), 'utf8'));
    assert.equal(output.summary.status, status);
  }
});
