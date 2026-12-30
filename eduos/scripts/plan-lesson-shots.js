// Original EdOS authoring-only companion. Plans bounded local drafts; never invokes a renderer or publishes.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TextDecoder } from 'node:util';
import { verifyLessonAssetManifest } from './verify-lesson-asset-manifest.js';
import { validateStoryboard } from '../public/app/lesson-storyboard.js';

const sha = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const isHash = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const isId = x => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(x);
const fail = message => { throw new Error(message); };
const fields = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value,k));
const uniqueIds = (value, max) => Array.isArray(value) && value.length <= max
  && value.every(isId) && new Set(value).size === value.length;
const MAX_ATTEMPTS = 2;

// Accept only materialized local original assets. The existing verifier checks bytes and paths.
// Receipts are unsigned local hints, not proof of rendering, rights, review or permission.
export function planDraftShots(root, manifest, draft, receipts = []) {
  if (!fields(draft, ['version','project','rendererRevision','fps','shots']) || draft.version !== 1 ||
      !isId(draft.project) || !isHash(draft.rendererRevision) ||
      ![12,24,30].includes(draft.fps) || !Array.isArray(draft.shots) ||
      draft.shots.length < 1 || draft.shots.length > 8) fail('Invalid bounded draft');
  if (!Array.isArray(receipts) || receipts.length > draft.shots.length) fail('Invalid receipt list');
  const verified = verifyLessonAssetManifest(root, manifest);
  if (manifest.assets.some(x => x.rights !== 'original')) fail('Prototype accepts original local assets only');
  const assets = new Map(verified.checked.map(x => [x.id, x]));
  const metadata = new Map(manifest.assets.map(x => [x.id, x]));
  const shotIds = new Set();
  const usedInputs = new Set();
  for (const shot of draft.shots) {
    if (!fields(shot,['id','scene','assets','dependsOn']) || !isId(shot.id) || shotIds.has(shot.id) ||
        !fields(shot.scene,['title','cue','narration','caption','seconds']) ||
        !uniqueIds(shot.assets,16) || !shot.assets.length ||
        !uniqueIds(shot.dependsOn,7) || !shot.dependsOn.every(id => shotIds.has(id)) ||
        !shot.assets.every(id => assets.has(id))) fail('Invalid shot, asset or forward dependency');
    shotIds.add(shot.id);
    shot.assets.forEach(id => usedInputs.add(id));
  }
  const scenes = validateStoryboard(draft.shots.map(x=>x.scene));
  if (!scenes) fail('Invalid storyboard scene or duration');
  const previous = new Map();
  const usedOutputs = new Set();
  for (const receipt of receipts) {
    const rendered = receipt?.status === 'rendered';
    const common = ['shotId','inputKey','status','attempts'];
    if (!fields(receipt, rendered ? [...common,'outputId','outputSha256'] : common) ||
        !shotIds.has(receipt.shotId) || previous.has(receipt.shotId) || !isHash(receipt.inputKey) ||
        !['rendered','failed'].includes(receipt.status) ||
        !Number.isInteger(receipt.attempts) || receipt.attempts < 1 || receipt.attempts > MAX_ATTEMPTS)
      fail('Invalid or duplicate receipt');
    if (rendered) {
      if (!isId(receipt.outputId) || !isHash(receipt.outputSha256) ||
          usedInputs.has(receipt.outputId) || usedOutputs.has(receipt.outputId))
        fail('Output cannot be shared or reused as an input asset');
      usedOutputs.add(receipt.outputId);
    }
    previous.set(receipt.shotId,receipt);
  }

  let cursor = 0;
  const done = new Map();
  for (const [index,shot] of draft.shots.entries()) {
    const scene = scenes[index];
    const frames = Number(scene.seconds) * draft.fps;
    const upstream = shot.dependsOn.map(id => done.get(id));
    const ready = upstream.every(x=>x.status === 'reuse-candidate');
    const entry = { id:shot.id, startFrame:cursor, endFrame:cursor+frames,
      status:'blocked-by-dependency', inputKey:null, attempts:0, outputSha256:null };
    cursor += frames;
    if (ready) {
      // Include verified upstream artifact bytes, not merely the upstream task ID.
      // Ordered asset/dependency lists are intentional, as composition order can matter.
      const refs = shot.assets.map(id=> {
        const a = metadata.get(id);
        return [id,assets.get(id).sha256,a.path,a.rights,a.sourceUrl,a.attribution,a.reviewReference];
      });
      entry.inputKey = sha([1,draft.project,draft.rendererRevision,draft.fps,shot.id,scene,refs,
        upstream.map(x=>[x.id,x.inputKey,x.outputSha256])]);
      entry.status = 'render-required';
      const prior = previous.get(shot.id);
      if (prior?.inputKey === entry.inputKey) {
        entry.attempts = prior.attempts;
        if (prior.status === 'failed') entry.status = prior.attempts < MAX_ATTEMPTS ? 'retry-required' : 'manual-review';
        else {
          const output = assets.get(prior.outputId);
          const outputMeta = metadata.get(prior.outputId);
          if (output?.sha256 === prior.outputSha256 && outputMeta?.path.toLowerCase().endsWith('.mp4')) {
            entry.status = 'reuse-candidate';
            entry.outputSha256 = output.sha256;
          } else {
            entry.status = 'manual-review';
          }
        }
      }
    }
    done.set(shot.id,entry);
  }
  return {version:1, project:draft.project, fps:draft.fps, totalFrames:cursor,
    shots:[...done.values()], byteIntegrityChecked:true, renderingVerified:false,
    visualReviewVerified:false, rightsVerified:false, publicationAuthorized:false};
}

// Local operator input only: bound stdin and never print input contents on failure.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Invalid arguments');
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 128 * 1024) throw new Error('Draft input is too large');
      chunks.push(chunk);
    }
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!fields(input, ['manifest','draft','receipts'])) throw new Error('Invalid draft input');
    console.log(JSON.stringify(planDraftShots(process.argv[2],input.manifest,input.draft,input.receipts)));
  } catch {
    console.error('Lesson shot plan refused; check the bounded local draft, manifest and receipts.');
    process.exitCode = 1;
  }
}
