import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Flutter starter pins the Rive legacy input contract', () => {
  const pubspec = read('mobile/flutter/pubspec.yaml');
  const mascot = read('mobile/flutter/lib/branding/eduos_mascot.dart');
  assert.match(pubspec, /rive:\s*\^0\.13\.20/);
  for (const input of ['onGreet', 'onSuccess', 'onError', 'mood', 'lookX', 'lookY']) {
    assert.ok(mascot.includes(`'${input}'`), `missing Rive input ${input}`);
  }
  assert.match(mascot, /rootBundle\.load\(eduOsMascotAsset\)/);
  assert.match(mascot, /RiveFile\.import\(bytes, loadCdnAssets: false\)/);
  assert.match(mascot, /actionSequence/);
  assert.match(mascot, /EduMascotAction\.help/);
  assert.match(mascot, /_artboard\?\.pause\(\)/);
  assert.match(mascot, /_artboard\?\.play\(\)/);
});

test('Flutter starter has a no-asset fallback and explicit rigging contract', () => {
  const mascot = read('mobile/flutter/lib/branding/eduos_mascot.dart');
  const guide = read('mobile/flutter/README.md');
  assert.match(mascot, /_MascotFallback/);
  for (const token of ['Root', 'Hip', 'Look_Target', 'Base_Body', 'Face_Expressions', 'Eye_Blink', 'Eye_Tracking']) {
    assert.ok(guide.includes(token), `missing rigging contract ${token}`);
  }
});

const agentInputs = ['onActivate', 'onComplete', 'intensity', 'lookX', 'lookY'];
for (const [file, artboard, machine, inputs] of [
  ['eduos_elizabeth.riv', 'EduOS_Elizabeth', 'Agent_Controller', agentInputs],
  ['eduos_leo.riv', 'EduOS_Leo', 'Agent_Controller', agentInputs],
  ['eduos_mascot.riv', 'EduOS_Mascot', 'Character_Controller',
    ['onGreet', 'onSuccess', 'onError', 'mood', 'lookX', 'lookY']],
]) {
  test(`${file} has the expected Rive header and legacy contract`, () => {
    const bytes = readFileSync(new URL(`../mobile/flutter/assets/branding/${file}`, import.meta.url));
    assert.deepEqual(bytes.subarray(0, 4), Buffer.from('RIVE'));
    for (const name of [artboard, machine, ...inputs]) {
      // These short ASCII names have a one-byte length prefix in Rive.
      assert.ok(bytes.includes(String.fromCharCode(name.length) + name), `missing ${name}`);
    }
  });
}
