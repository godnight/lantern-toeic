import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {selectPublicInputs} from '../scripts/select-public-release-inputs.mjs';
import {prepareAiReleaseMetadata,validateAiDerivations} from '../scripts/ai-release-metadata.mjs';
import {LIGHTHOUSE_DECISION,LIGHTHOUSE_SOURCE,lighthouseBrandingReview,selectLighthouseBranding,
  formalIconBrandingReview,selectedNativeBrandingSource,selectedLoginBrandingSource,
  readOriginalBrandingChoice,validateOriginalBrandingReview} from '../scripts/original-branding-choice.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const bytes=file=>readFile(path.join(root,file));
const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
const inventory=assets=>Array.from(assets,([path,data])=>({path,sha256:sha(data),bytes:data.length}));
const original=JSON.parse(await bytes('content/public-release-selection.json'));
const question=original.questions.find(q=>q.id==='v040-b03-p5-01');
const approval=JSON.parse(await bytes('content/formal-materials-approvals.json')).assets.find(row=>row.path==='content/questions-v040-b03-r2.json#'+question.id);
assert.ok(approval);
const oldSubset={schemaVersion:1,questions:[question],words:[],clips:[],images:original.images.filter(row=>row.role==='login-brand'),
  icons:original.icons,brandingChoice:original.brandingChoice};
const selection=selectLighthouseBranding(oldSubset);
const select=(overrides={})=>selectPublicInputs({root,selection,approvals:[approval],...overrides});
const expected='d4e88e32681dbcc6e3b2d900002c37aeb7b385e99dcb17132ba4f64c9db736b3';
const members=['resources/base/media/app_icon.png','resources/base/media/start_window_icon.png','resources/rawfile/web/icons/login-approved.png'];

test('the market selection replaces exactly three image mappings and their decision, retaining the prior selection',()=>{
  const before=structuredClone(original),market=selectLighthouseBranding(original);
  assert.deepEqual(original,before);
  const expectedSelection=structuredClone(before);
  expectedSelection.brandingChoice={...LIGHTHOUSE_DECISION};
  for(const icon of expectedSelection.icons)icon.sha256=expected;
  expectedSelection.images.find(row=>row.role==='login-brand').sha256=expected;
  assert.deepEqual(market,expectedSelection);
  for(const change of [s=>s.brandingChoice.sha256='0'.repeat(64),s=>s.icons[0].sha256=expected,s=>s.icons.pop(),
    s=>s.images[0].role='unknown',s=>s.images.push({...s.images[0]}),s=>s.images[0].extra=true]){
    const edited=structuredClone(oldSubset);change(edited);
    assert.throws(()=>selectLighthouseBranding(edited),/unexpected prior/);
  }
});

test('selection verifies the precise design record, editable source, layer archives and opaque composite',async()=>{
  const review=await readOriginalBrandingChoice({bytes},LIGHTHOUSE_DECISION);
  assert.deepEqual(review,lighthouseBrandingReview());
  assert.equal(review.branding.rightsVerified,false);
  assert.equal(review.allMaterialsRightsVerified,false);
  assert.deepEqual(review.branding.files,members.map(path=>({path,bytes:234488,sha256:expected})));
  const decision=JSON.parse(await bytes(LIGHTHOUSE_DECISION.path));
  assert.equal(decision.archives.length,4);
  assert.equal(decision.source.sha256,'5d3ae6c3e6e378577f96c5bf1a87e84fe1e4b95deac6b29dd577a7bcfdb9be42');
  for(const row of [LIGHTHOUSE_DECISION,decision.source,decision.render,...decision.archives]){
    await assert.rejects(readOriginalBrandingChoice({bytes:file=>file===row.path?Buffer.from('changed'):bytes(file)},LIGHTHOUSE_DECISION),/changed/);
  }
  const png=await bytes(LIGHTHOUSE_SOURCE);
  assert.equal(sha(png),expected);
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20),png[25]],[1024,1024,2]);
  for(let i=8;i<png.length;i+=12+png.readUInt32BE(i))assert.ok(['IHDR','pHYs','IDAT','IEND'].includes(png.toString('ascii',i+4,i+8)));
});

test('the real selector keeps old and private sources distinct and exposes only the composite to the market build',async()=>{
  const data=await select();
  assert.deepEqual(data.materialReview,lighthouseBrandingReview());
  assert.deepEqual(inventory(data.assets),data.materialReview.branding.files);
  assert.equal(selectedLoginBrandingSource(data.materialReview),LIGHTHOUSE_SOURCE);
  assert.equal(selectedLoginBrandingSource(undefined),'public/icons/login-approved.png');
  for(const member of members.slice(0,2)){
    assert.equal(selectedNativeBrandingSource(member,data.materialReview),LIGHTHOUSE_SOURCE);
    assert.equal(selectedNativeBrandingSource(member,undefined),'harmony/AppScope/'+member);
  }
  const legacy=await select({selection:oldSubset});
  assert.deepEqual(legacy.materialReview,formalIconBrandingReview());
  assert.deepEqual(inventory(legacy.assets),legacy.materialReview.branding.files);
});

test('other channels, missing evidence, mixed branding and a changed decision are refused',async()=>{
  for(const overrides of [{qualification:true},{inspectionOnly:true},{approvals:[]},
    {selection:{...selection,icons:oldSubset.icons}},{selection:{...selection,images:oldSubset.images}},
    {selection:{...selection,images:[]}},{selection:{...selection,brandingChoice:{...LIGHTHOUSE_DECISION,extra:true}}}]){
    await assert.rejects(select(overrides));
  }
});

test('identical branding paths do not reuse old image metadata, while actual AI coursework retains its labels',async()=>{
  const data=await select(),originalBytes=new Map(data.assets);
  const photo=JSON.parse(await bytes('content/ai-label-content-provenance.json')).images.find(row=>row.knownAi&&row.path.startsWith('resources/rawfile/web/listening12/'));
  const url=photo.path.slice('resources/rawfile/web'.length);
  data.assets.set(photo.path,await bytes('public'+url));
  const receipt=await prepareAiReleaseMetadata({root,data,channel:'public-release'});
  assert.deepEqual(receipt.derivations.map(row=>row.path),[photo.path]);
  assert.equal(data.aiProvenance.assets[url].image,true);
  assert.equal(data.aiProvenance.assets['/icons/login-approved.png'],undefined);
  assert.deepEqual(receipt.unresolved,[]);
  for(const member of members)assert.deepEqual(data.assets.get(member),originalBytes.get(member));
  const files=inventory(data.assets);
  validateAiDerivations(receipt,files);
  validateOriginalBrandingReview(data.materialReview,files,'public-release',receipt);
});

test('no substituted bytes, fabricated rights, derivation or unresolved tag can pass as the selected lighthouse',async()=>{
  const review=lighthouseBrandingReview(),files=review.branding.files;
  const forged=structuredClone(review);forged.branding.rightsVerified=true;
  assert.throws(()=>validateOriginalBrandingReview(forged,files,'public-release'),/scope/);
  for(const member of members){
    const data=await select();data.assets.set(member,Buffer.from('changed'));
    await assert.rejects(prepareAiReleaseMetadata({root,data,channel:'public-release'}),/changed exact lighthouse/);
    for(const kind of ['derivations','unresolved']){
      assert.throws(()=>validateOriginalBrandingReview(review,files,'public-release',{[kind]:[{path:member}]}),/unexpected lighthouse/);
    }
  }
});
