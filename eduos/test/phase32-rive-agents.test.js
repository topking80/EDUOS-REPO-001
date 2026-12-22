import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const dart = read('mobile/flutter/lib/branding/eduos_agent_avatar.dart');
const agents = read('docs/RIVE-AUTHORING-CHECKLIST-ELIZABETH-LEO.md');
const mascot = read('docs/RIVE-AUTHORING-CHECKLIST.md');
const layers = ['Orbit', 'Core_Pulse', 'Accent'];
const inputs = ['onActivate', 'onComplete', 'intensity', 'lookX', 'lookY'];

function includesAll(source, tokens) {
  for (const token of tokens) assert.ok(source.includes(token), `missing ${token}`);
}

for (const [name, color] of [['Elizabeth', '#20a4a8'], ['Leo', '#f1b15b']]) {
  test(`${name} has accessible, layered local artwork and matching exports`, () => {
    const stem = name.toLowerCase();
    const fallback = `${stem}-agent.svg`;
    const asset = `eduos_${stem}.riv`;
    const board = `EduOS_${name}`;
    const svg = read(`mobile/flutter/assets/branding/${fallback}`);
    // Node has no built-in XML parser. Use the Python standard library.
    execFileSync('python3', ['-c', `
import sys, xml.etree.ElementTree as ET
root = ET.fromstring(sys.argv[1])
ns = '{http://www.w3.org/2000/svg}'
assert root.tag == ns + 'svg' and root.get('role') == 'img'
for tag in ('title', 'desc'):
    assert root.findtext(ns + tag, '').strip()
for layer in sys.argv[2:]:
    assert root.find(f".//{ns}g[@id='{layer}']/*") is not None
`, svg, ...layers], { stdio: 'inherit' });
    assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ''),
      /clipPath|mix-blend-mode|feBlend|multiply|overlay|https?:|href=|url\(/i);
    includesAll(svg, [name, color, 'stroke-dasharray']);
    includesAll(dart, [
      `eduOs${name}RiveAsset = 'assets/branding/${asset}'`,
      `eduOs${name}Artboard = '${board}'`,
      `eduOs${name}FallbackSvg = 'assets/branding/${fallback}'`,
    ]);
    includesAll(agents, [name, color, fallback, asset, board]);
  });
}

test('Flutter binds local agent inputs and respects motion and semantics', () => {
  includesAll(dart, [
    "eduOsAgentStateMachine = 'Agent_Controller'", 'RiveFile.import(',
    'loadCdnAssets: false', 'SvgPicture.asset(', 'file.artboardByName(',
    'file.mainArtboard', 'StateMachineController.fromArtboard(',
    'MediaQuery.maybeOf(context)', 'disableAnimations', 'accessibleNavigation',
    'WidgetsBindingObserver', 'AppLifecycleState.resumed', '.pause()', '.play()',
    'Semantics(', 'image: true', 'excludeSemantics: true',
    ...inputs.map(input => `findSMI<${input.startsWith('on') ? 'SMITrigger' : 'SMINumber'}>('${input}')`),
  ]);
  assert.doesNotMatch(dart, /http|\.network\(/i);
});

test('authoring checklists preserve both controller contracts', () => {
  const rig = JSON.parse(read('mobile/flutter/assets/branding/eduos_mascot.rig.json'));
  includesAll(mascot, [rig.artboard, rig.stateMachine, ...rig.groups,
    ...Object.keys(rig.inputs), ...Object.keys(rig.layers), 'Look_Target',
    'eduos_mascot.svg', 'eduos_mascot.rig.json', 'eduos_mascot.riv',
    'lib/branding/eduos_mascot.dart', 'short mixes', 'rapid triggers', 'DESIGN.md', '0–2']);
  includesAll(agents, ['Agent_Controller', ...inputs, ...layers, '0–1',
    'autonomous grading', 'student records', 'color alone', 'mid-range devices']);
  for (const doc of [agents, mascot]) {
    includesAll(doc, ['−100…100', 'local assets only', 'clipping masks',
      'complex blend modes', 'interruptible', 'background', 'reduced-motion', 'fallback']);
  }
});
