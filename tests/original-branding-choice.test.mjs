import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {selectPublicInputs} from '../scripts/select-public-release-inputs.mjs';
import {ORIGINAL_BRANDING_DECISION,ORIGINAL_BRANDING_FILES,readOriginalBrandingChoice,originalBrandingReview,validateOriginalBrandingReview} from '../scripts/original-branding-choice.mjs';
import {verifyPublicStage,exportNativeResourceOverlay} from '../scripts/build-public-release.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),hash=b=>createHash('sha256').update(b).digest('hex');
const selected=JSON.parse(await readFile(path.join(root,'content/public-release-selection.json')));
const ledger=JSON.parse(await readFile(path.join(root,'content/formal-materials-approvals.json')));
const question=selected.questions.find(q=>q.id==='v040-b03-p5-01');
const approval=ledger.assets.find(row=>row.path==='content/questions-v040-b03-r2.json#'+question.id);
assert(approval,'approved original question fixture');
// This suite intentionally retains the original review contract when the
// current formal selection adopts a later, separately approved app icon.
const selection={schemaVersion:1,questions:[question],words:[],clips:[],
  images:ORIGINAL_BRANDING_FILES.filter(row=>row.path==='resources/rawfile/web/icons/login-approved.png').map(row=>({role:'login-brand',sha256:row.sha256})),
  icons:ORIGINAL_BRANDING_FILES.filter(row=>row.path.startsWith('resources/base/media/')).map(row=>({name:path.basename(row.path),sha256:row.sha256})),
  brandingChoice:{...ORIGINAL_BRANDING_DECISION}};
const read=async(change={},approvals=[approval])=>selectPublicInputs({root,selection:{...selection,...change},approvals});

test('the fixed user decision is exact and explicitly does not verify rights',async()=>{
  const io={bytes:p=>readFile(path.join(root,p))},review=await readOriginalBrandingChoice(io,ORIGINAL_BRANDING_DECISION);
  assert.deepEqual(review,originalBrandingReview());assert.equal(review.allMaterialsRightsVerified,false);assert.equal(review.branding.rightsVerified,false);
  assert.equal(await readOriginalBrandingChoice({bytes:()=>assert.fail()},undefined),undefined);
  for(const pin of [{...ORIGINAL_BRANDING_DECISION,sha256:'0'.repeat(64)},{...ORIGINAL_BRANDING_DECISION,path:'docs/another.json'},{...ORIGINAL_BRANDING_DECISION,skip:true}])await assert.rejects(readOriginalBrandingChoice(io,pin));
  await assert.rejects(readOriginalBrandingChoice({bytes:async()=>Buffer.from('changed')},ORIGINAL_BRANDING_DECISION),/changed/);
});

test('approved content and only the three chosen original images pass with separate truthful statuses',async()=>{
  const data=await read();assert.deepEqual(data.materialReview,originalBrandingReview());
  assert.equal(data.audit.decisions.filter(row=>row.status==='APPROVED_EVIDENCE_MATCHED').length,1);
  assert.deepEqual(data.audit.decisions.filter(row=>row.status==='EVIDENCE_MISSING').map(row=>row.path),ORIGINAL_BRANDING_FILES.map(row=>row.path));
  assert.equal(data.audit.materialsGate,'BLOCKED','the combined rights audit must not be relabelled verified');
  assert(!data.attributions.some(text=>text.includes('user-selected-original')),'no new product copy');
});

test('missing content evidence, missing decision, changed/extra branding, and other channels still reject',async()=>{
  await assert.rejects(read({},[]),/No exact public-rights/);
  const {brandingChoice,...withoutChoice}=selection;
  await assert.rejects(selectPublicInputs({root,selection:withoutChoice,approvals:[approval]}),/No exact public-rights/);
  await assert.rejects(read({images:[]}),/missing or changed exact branding/);
  await assert.rejects(read({icons:[...selection.icons,{name:'other.png',sha256:'0'.repeat(64)}]}),/both native icons/);
  await assert.rejects(read({icons:[{...selection.icons[0],sha256:'0'.repeat(64)},selection.icons[1]]}),/digest mismatch/);
  await assert.rejects(read({images:[...selection.images,{role:'unapproved-other-image',sha256:'0'.repeat(64)}]}),/no admitted image mapping/);
  for(const mode of [{qualification:true},{inspectionOnly:true}])await assert.rejects(selectPublicInputs({root,selection,approvals:[approval],...mode}),/specific release selection/);
});

async function stage(review=originalBrandingReview(),embeddedReview=review){
  const directory=path.join(await mkdtemp(path.join(tmpdir(),'lantern-branding-stage-')),'stage'),files=new Map();
  files.set('resources/rawfile/web/index.html',Buffer.from('<!doctype html><title>Fixture</title>'));
  for(const row of ORIGINAL_BRANDING_FILES){const source=row.path.startsWith('resources/rawfile/web/')?'public/'+row.path.slice('resources/rawfile/web/'.length):'harmony/AppScope/'+row.path;files.set(row.path,await readFile(path.join(root,source)));}
  files.set('resources/rawfile/web/bundle-manifest.json',Buffer.from(JSON.stringify({materialReview:embeddedReview})));
  const manifest={schemaVersion:1,channel:'public-release',readyForRelease:false,materialReview:review,files:[...files].map(([path,b])=>({path,bytes:b.length,sha256:hash(b)})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)};
  for(const[name,b]of files){const file=path.join(directory,name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,b);}
  const bytes=Buffer.from(JSON.stringify(manifest));await writeFile(path.join(directory,'material-manifest.json'),bytes);return {directory,pin:hash(bytes),manifest};
}

test('stage and native overlay retain the review split and refuse a forged rights claim or omitted embedded status',async()=>{
  const value=await stage(),manifest=await verifyPublicStage(value.directory,value.pin);assert.deepEqual(manifest.materialReview,originalBrandingReview());
  const overlay=await exportNativeResourceOverlay(value.directory,value.pin,path.join(path.dirname(value.directory),'overlay'));
  assert.deepEqual(overlay.materialReview,originalBrandingReview());
  for(const change of [r=>{r.allMaterialsRightsVerified=true;},r=>{r.branding.rightsVerified=true;},r=>{r.branding.files.push({...r.branding.files[0],path:'resources/base/media/other.png'});},r=>{r.branding.files[0].sha256='0'.repeat(64);}]){
    const review=originalBrandingReview();change(review);const bad=await stage(review);await assert.rejects(verifyPublicStage(bad.directory,bad.pin),/review status or scope/);
  }
  const omitted=await stage(originalBrandingReview(),null);await assert.rejects(verifyPublicStage(omitted.directory,omitted.pin),/Embedded material review differs/);
  assert.throws(()=>validateOriginalBrandingReview(originalBrandingReview(),ORIGINAL_BRANDING_FILES.slice(1),'public-release'),/missing or changed/);
  assert.throws(()=>validateOriginalBrandingReview(originalBrandingReview(),ORIGINAL_BRANDING_FILES,'isolated-build-test'),/scope/);
});
