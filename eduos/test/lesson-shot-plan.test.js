import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planDraftShots } from '../scripts/plan-lesson-shots.js';

// These files are deliberately just synthetic byte fixtures, not valid rendered media.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'lesson-shot-plan-'));
after(() => rmSync(root, { recursive: true, force: true }));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const file = (id,path) => {
  const bytes = Buffer.from('Synthetic fixture only: ' + id);
  writeFileSync(join(root,path),bytes);
  return {id,path,sha256:digest(bytes),rights:'original',sourceUrl:null,
    attribution:'Synthetic byte fixture',reviewReference:'Not a render or approval'};
};
const manifest = {version:1,assets:[
  ...['gold','teal'].map(x=>file('asset-'+x,'asset-'+x+'.png')),
  ...['a','b','c','d','b2'].map(x=>file('take-'+x,'take-'+x+'.mp4'))
]};
const shot = (id,asset,dependsOn)=>({id,assets:[asset],dependsOn,scene:{
  title:'Original geometry '+id,narration:'Describe a shape.',
  caption:'Moving shape',cue:'PRIVATE TEACHER CUE — synthetic',seconds:'3'}});
const draft = {version:1,project:'fictional-geometry',rendererRevision:digest('example-local-render-settings'),fps:12,shots:[
  shot('a','asset-gold',[]),shot('b','asset-gold',['a']),shot('c','asset-gold',['b']),shot('d','asset-teal',[])
]};
const run=(d=draft,r=[],m=manifest,dir=root)=>planDraftShots(dir,m,d,r);
const receipt=(entry,id,attempts=1)=>({shotId:entry.id,inputKey:entry.inputKey,
  status:'rendered',attempts,outputId:id,outputSha256:manifest.assets.find(a=>a.id===id).sha256});
function baseline(){
  const r=[];
  for (const id of ['a','b','c','d']) {
    const p=run(draft,r);
    r.push(receipt(p.shots.find(x=>x.id===id),'take-'+id));
  }
  return r;
}
const copy = structuredClone;
const states=p=>p.shots.map(x=>x.status);
const complete=baseline();
test('initial graph waits on verified upstream results; independent shots ready',()=>{
 assert.deepEqual(states(run()),['render-required','blocked-by-dependency','blocked-by-dependency','render-required']);
});
test('full prior exact inputs and checked output bytes are reuse candidates only',()=>{
 const p=run(draft,complete);
 assert.deepEqual(states(p),Array(4).fill('reuse-candidate'));
 assert.equal(p.totalFrames,144);
 assert.deepEqual(p.shots.map(s=>[s.startFrame,s.endFrame]),[[0,36],[36,72],[72,108],[108,144]]);
 assert.equal(p.publicationAuthorized,false);assert.equal(p.renderingVerified,false);
 assert.equal(p.visualReviewVerified,false);assert.equal(p.rightsVerified,false);
 assert.doesNotMatch(JSON.stringify(p),/PRIVATE TEACHER CUE/);
});
test('middle-shot edit invalidates only it and dependent shots; unrelated shots reused',()=>{
 const d=copy(draft);d.shots[1].scene.caption='Revised moving shape';
 assert.deepEqual(states(run(d,complete)),['reuse-candidate','render-required','blocked-by-dependency','reuse-candidate']);
});
test('new verified upstream output bytes require downstream rerender',()=>{
 const d=copy(draft);d.shots[1].scene.caption='Revised moving shape';
 const p=run(d,complete), r=complete.map(x=>x.shotId==='b'?receipt(p.shots[1],'take-b2'):x);
 assert.deepEqual(states(run(d,r)),['reuse-candidate','reuse-candidate','render-required','reuse-candidate']);
});
test('render output replacement with same scene still invalidates dependent receipt',()=>{
 const p=run(draft,complete),r=complete.map(x=>x.shotId==='b'?receipt(p.shots[1],'take-b2'):x);
 assert.equal(run(draft,r).shots[2].status,'render-required');
});
test('different renderer version invalidates even unchanged content',()=>{
 const d=copy(draft);d.rendererRevision=digest('new version');
 assert.deepEqual(states(run(d,complete)),states(run(d)));
});
test('different project cannot reuse receipt',()=>{
 const d=copy(draft);d.project='other-project';
 assert.deepEqual(states(run(d,complete)),states(run(d)));
});
test('failed render retries once then waits for manual review',()=>{
 const key=run().shots[0].inputKey;
 const failed={shotId:'a',inputKey:key,status:'failed',attempts:1};
 assert.equal(run(draft,[failed]).shots[0].status,'retry-required');
 assert.equal(run(draft,[{...failed,attempts:2}]).shots[0].status,'manual-review');
 assert.throws(()=>run(draft,[{...failed,attempts:3}]),/Invalid or duplicate receipt/);
});
test('wrong output digest blocks reuse and dependent shots',()=>{
 const r=copy(complete);r[0].outputSha256='0'.repeat(64);
 assert.deepEqual(states(run(draft,r)),['manual-review','blocked-by-dependency','blocked-by-dependency','reuse-candidate']);
});
test('missing output artifact receipt requires manual review',()=>{
 const r=copy(complete);r[0].outputId='not-present';
 assert.equal(run(draft,r).shots[0].status,'manual-review');
});
test('receipt cannot use same output for two shots or use a source asset',()=>{
 const r=copy(complete);r[1].outputId=r[0].outputId;
 assert.throws(()=>run(draft,r),/Output cannot/);
 r[1].outputId='asset-gold';assert.throws(()=>run(draft,r),/Output cannot/);
});
test('duplicate and unknown shot receipts rejected',()=>{
 assert.throws(()=>run(draft,[complete[0],complete[0]]),/Invalid or duplicate receipt/);
 assert.throws(()=>run(draft,[{...complete[0],shotId:'unknown'}]),/Invalid or duplicate receipt/);
});
test('cycle, forward and unknown dependencies rejected',()=>{
 for(const id of ['a','b','missing']){const d=copy(draft);d.shots[0].dependsOn=[id];assert.throws(()=>run(d),/forward dependency/);}
});
test('duplicate shots and unknown input assets rejected',()=>{
 let d=copy(draft);d.shots[1].id='a';assert.throws(()=>run(d),/Invalid shot/);
 d=copy(draft);d.shots[1].assets=['missing'];assert.throws(()=>run(d),/Invalid shot/);
});
test('unknown command, provider and approval fields rejected instead of interpreted',()=>{
 for(const key of ['command','provider','publish']){const d=copy(draft);d[key]=true;assert.throws(()=>run(d),/bounded draft/);}
 const r=copy(complete);r[0].approved=true;assert.throws(()=>run(draft,r),/Invalid or duplicate receipt/);
});
test('no nine-scene expansion or invalid timing/caption',()=>{
 let d=copy(draft);d.shots=Array(9).fill(d.shots[0]);assert.throws(()=>run(d),/bounded draft/);
 d=copy(draft);d.shots[0].scene.seconds='3.5';assert.throws(()=>run(d),/storyboard/);
 d=copy(draft);d.shots[0].scene.caption=' ';assert.throws(()=>run(d),/storyboard/);
});
test('changed local artifact bytes fail existing byte verification, not silently reused',()=>{
 const dir=mkdtempSync(join(tmpdir(),'draft-shot-test-'));
 try{
  cpSync(root,dir,{recursive:true});
  writeFileSync(join(dir,'take-a.mp4'),'tampered synthetic test bytes');
  assert.throws(()=>run(draft,complete,manifest,dir),/checksum/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('external licensed or link-only inputs cannot be introduced in original-only prototype',()=>{
 const m=copy(manifest);m.assets[0].rights='CC-BY-4.0';m.assets[0].sourceUrl='https://example.invalid/reference';
 assert.throws(()=>run(draft,[],m),/original local assets only/);
});
test('asset metadata changes invalidate referencing shots but not unrelated assets',()=>{
 const m=copy(manifest);m.assets[0].reviewReference='New local review reference';
 assert.deepEqual(states(run(draft,complete,m)),['render-required','blocked-by-dependency','blocked-by-dependency','reuse-candidate']);
});


test('CLI accepts a bounded local plan and returns only planning evidence',()=>{
  const cli=fileURLToPath(new URL('../scripts/plan-lesson-shots.js',import.meta.url));
  const input=JSON.stringify({manifest,draft,receipts:complete});
  const r=spawnSync(process.execPath,[cli,root],{input,encoding:'utf8',timeout:10000});
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).shots[0].status,'reuse-candidate');
  assert.doesNotMatch(r.stdout,/PRIVATE TEACHER CUE/);
  assert.equal(JSON.parse(r.stdout).publicationAuthorized,false);
});
test('CLI oversized malformed or unexpected inputs refuse without leaking payloads',()=>{
  const cli=fileURLToPath(new URL('../scripts/plan-lesson-shots.js',import.meta.url));
  for (const input of ['{"PRIVATE TEACHER CUE"', 'x'.repeat(128*1024+1), JSON.stringify({manifest,draft,receipts:[],publish:true})]) {
    const r=spawnSync(process.execPath,[cli,root],{input,encoding:'utf8',timeout:10000});
    assert.equal(r.status,1);
    assert.equal(r.stdout,'');
    assert.doesNotMatch(r.stderr,/PRIVATE TEACHER CUE/);
    assert.match(r.stderr,/Lesson shot plan refused/);
  }
});
