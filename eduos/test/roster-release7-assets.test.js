import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('eduos/artwork/rive-roster/release-7/manifest.json', root)));
const keys = ['anna','aurora','bia','castle','christie','david','eden','edison','elizabeth','helios','help_desk','juan','leo','plato','rue','vulcan'];
const actions = ['Idle','Greet','Listen','Think','Work','Present','ReviewReady','Blocked','Complete'];
const clips = [...actions.flatMap(a => [a, a + '_Static']), 'Ambient_Natural_Breath_Blink', 'Ambient_Reduced_Motion'];
const sourceRoot = 'eduos/artwork/rive-roster/release-7/';
const runtimeRoot = 'eduos/mobile/flutter/assets/branding/';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function checkBytes(record, expectedPath, read = p => readFileSync(new URL(p, root))) {
  assert.equal(record.path, expectedPath, 'wrong asset path');
  const bytes = read(record.path);
  assert.equal(bytes.length, record.bytes, 'asset length differs');
  assert.equal(digest(bytes), record.sha256, 'asset digest differs');
  return bytes;
}

test('Release 7 contains exactly 16 runtime exports and matching original sources', () => {
  assert.equal(manifest.release, 7);
  assert.deepEqual(manifest.exports.map(row => row.key).sort(), keys);
  const actual = readdirSync(new URL(runtimeRoot, root)).filter(f => /^eduos_roster_.*\.riv$/.test(f)).sort();
  assert.deepEqual(actual, keys.map(key => 'eduos_roster_' + key + '.riv').sort());
  for (const row of manifest.exports) {
    assert.deepEqual(row.clips, clips);
    assert.ok(Number.isInteger(row.editorRevision) && row.editorRevision > 0);
    const runtime = checkBytes(row, runtimeRoot + 'eduos_roster_' + row.key + '.riv');
    assert.equal(runtime.subarray(0,4).toString(), 'RIVE');
    for (const label of [row.artboard,'Agent_Action_Controller','Watermark']) {
      assert.ok(runtime.includes(Buffer.from(label)), 'missing ' + label + ' for ' + row.key);
    }
    const names = ['scene.rml','character.png','original-full.png','portrait-fallback.jpg','rive.yaml'];
    assert.deepEqual(row.sourceFiles.map(f => f.path).sort(), names.map(n => sourceRoot + row.key + '/' + n).sort());
    for (const name of names) {
      const path = sourceRoot + row.key + '/' + name;
      const file = row.sourceFiles.find(f => f.path === path);
      checkBytes(file, path);
    }
    const yaml = readFileSync(new URL(sourceRoot + row.key + '/rive.yaml', root),'utf8');
    assert.doesNotMatch(yaml, /^(workspace|push):/m, 'source must not automatically target a remote editor file');
  }
});

test('source scene contracts retain ordered static/motion clips and local image references', () => {
  execFileSync('python3', ['-c', `
import json, sys, pathlib, xml.etree.ElementTree as ET
root = pathlib.Path(sys.argv[1])
m = json.loads((root / 'eduos/artwork/rive-roster/release-7/manifest.json').read_text())
for row in m['exports']:
    folder = root / 'eduos/artwork/rive-roster/release-7' / row['key']
    tree = ET.parse(folder / 'scene.rml').getroot()
    ab = next(a for a in tree.iter('Artboard') if a.get('name') == row['artboard'])
    assert [a.get('name') for a in ab.findall('LinearAnimation')] == row['clips'], row['key']
    files = {a.get('file') for a in tree.iter('ImageAsset')}
    assert files == {'character.png','original-full.png','portrait-fallback.jpg'}, (row['key'], files)
    assert all((folder / f).is_file() for f in files)
    assert any(s.get('name') == 'Agent_Action_Controller' for s in ab.iter('StateMachine'))
    assert not any('script' in x.tag.lower() for x in tree.iter()), row['key']
`, new URL('../../', import.meta.url).pathname], { stdio: 'inherit' });
});

test('wrong paths, mutated bytes and missing assets fail the integrity check', () => {
  const bytes = Buffer.from('fixture');
  const record = {path:'expected.riv', bytes:bytes.length, sha256:digest(bytes)};
  assert.deepEqual(checkBytes(record,'expected.riv', () => bytes), bytes);
  assert.throws(() => checkBytes({...record,path:'foreign.riv'},'expected.riv', () => bytes), /wrong asset path/);
  assert.throws(() => checkBytes(record,'expected.riv', () => Buffer.from('Fixture')), /digest differs/);
  assert.throws(() => checkBytes(record,'expected.riv', () => { throw Error('missing'); }), /missing/);
});
