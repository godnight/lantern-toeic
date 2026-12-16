import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import fixture from './fixtures/synthetic-exam.cjs';
import {describePublicExam,readPublicExamInputs} from '../scripts/select-public-exams.mjs';
import {publicCoursePlugin} from '../mobile/public-release/build.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const encoded=value=>Buffer.from(JSON.stringify(value));
async function prepared(change=()=>{}){
  const exam=fixture('original-mock-a');exam.version=3;change(exam);
  const bytes=encoded(exam),description=await describePublicExam(bytes),path='content/exams/public-packages/'+sha(bytes)+'.json';
  const review={schemaVersion:1,kind:'public-exam-publication',examId:exam.id,version:exam.version,packageSha256:sha(bytes),
    definitionSha256:description.definitionSha256,assets:description.assets,formalAllowed:true,publishAllowed:true,humanReviewed:true,humanListeningPerformed:true,
    displaySource:{title:'Synthetic exam',publisher:'Fixture',reference:'Test only',rightsStatement:'Synthetic test data'}};
  const reviewPath='docs/reviews/fixture-public-exam.json',reviewBytes=encoded(review),evidencePath='docs/reviews/fixture-evidence.md',evidence=Buffer.from('SYNTHETIC RIGHTS AND REVIEW: test only');
  const files=new Map([[path,bytes],[reviewPath,reviewBytes],[evidencePath,evidence]]);
  const proof={path:evidencePath,sha256:sha(evidence)};
  const records=[{path,sha256:sha(bytes)},{path:path+'#definition',sha256:description.definitionSha256},
    ...description.assets.map(asset=>({path:path+'#asset/'+asset.id,sha256:asset.sha256}))];
  const approvals=records.map(row=>({...row,scope:'public-distribution',rights:{status:'verified',source:'Synthetic test only',evidence:proof},
    review:{status:'approved',reviewer:'Fixture reviewer',reviewedAt:'2026-12-04T00:00:00Z',evidence:proof}}));
  const item={path,bytes:bytes.length,sha256:sha(bytes),examId:exam.id,version:exam.version,reviewPath,reviewSha256:sha(reviewBytes)};
  const selection={schemaVersion:1,packages:[item]},io={bytes:async file=>{assert(files.has(file),'Unexpected input '+file);return files.get(file);}};
  return {io,selection,approvals,files,bytes,description,review,item};
}

test('absent formal exam selection reads nothing and leaves the catalog empty',async()=>{
  const result=await readPublicExamInputs({bytes:()=>assert.fail('unselected input read')},undefined);
  assert.deepEqual(result.bundledExams,[]);assert.equal(result.assets.size,0);
});
test('one explicit original edition includes only its exact raw package and descriptor',async()=>{
  const p=await prepared(),result=await readPublicExamInputs(p.io,p.selection,{approvals:p.approvals});
  assert.equal(result.bundledExams.length,1);assert.equal(result.assets.size,1);
  assert.deepEqual(result.assets.get('resources/rawfile/web/exams/'+p.item.sha256+'.json'),p.bytes);
  assert.equal(result.bundledExams[0].fingerprint,p.description.fingerprint);
  assert.equal(result.bundledExams[0].decodedBytes,114);
});
test('every embedded media member and the definition need exact approval, including audition',async()=>{
  const p=await prepared();
  for(const row of p.approvals)for(const channel of ['public-release','isolated-build-test','audition-only'])
    await assert.rejects(readPublicExamInputs(p.io,p.selection,{channel,approvals:p.approvals.filter(a=>a!==row)}),/No exact public-rights/);
});
test('changed bytes, review members and evidence cannot borrow the previous approval',async()=>{
  for(const mode of ['bytes','review','evidence']){
    const p=await prepared();
    if(mode==='bytes')p.files.set(p.item.path,Buffer.concat([p.bytes,Buffer.from(' ')]));
    if(mode==='review'){
      p.review.assets[0].sha256='0'.repeat(64);const body=encoded(p.review);p.files.set(p.item.reviewPath,body);p.item.reviewSha256=sha(body);
    }
    if(mode==='evidence')p.files.set('docs/reviews/fixture-evidence.md',Buffer.from('changed'));
    await assert.rejects(readPublicExamInputs(p.io,p.selection,{approvals:p.approvals}),/changed|unreviewed|Evidence missing/);
  }
});
test('HOLD and private publication flags remain rejected despite complete new approval',async()=>{
  for(const gate of [{status:'HOLD'},{publishAllowed:false},{distribution:'private-practice'}]){
    const p=await prepared();Object.assign(p.review,gate);const body=encoded(p.review);
    p.files.set(p.item.reviewPath,body);p.item.reviewSha256=sha(body);
    for(const channel of ['public-release','audition-only'])
      await assert.rejects(readPublicExamInputs(p.io,p.selection,{channel,approvals:p.approvals}),/=false/);
  }
  await assert.rejects(prepared(exam=>exam.status='HOLD'),/不支持字段/);
});
test('duplicate, non-approved edition and unsafe review path cannot enter the directory',async()=>{
  const p=await prepared();
  for(const selection of [{...p.selection,packages:[p.item,p.item]},
    {...p.selection,packages:[{...p.item,version:2}]},{...p.selection,packages:[{...p.item,reviewPath:'docs/../private.json'}]}])
    await assert.rejects(readPublicExamInputs(p.io,selection,{approvals:p.approvals}),/identity|review path/);
  await assert.rejects(prepared(exam=>exam.source.classification='licensed'),/source|来源/);
});
test('the public compiler projects the explicit directory and defaults to an empty directory',async()=>{
  const p=await prepared(),selected=await readPublicExamInputs(p.io,p.selection,{approvals:p.approvals});
  const root=fileURLToPath(new URL('../',import.meta.url));
  for(const entries of [selected.bundledExams,undefined]){
    const out=await build({stdin:{contents:"export {BUNDLED_EXAMS} from '@/lib/bundled-exam-input';",resolveDir:root,loader:'ts'},
      bundle:true,platform:'node',format:'esm',write:false,alias:{'@':root},plugins:[publicCoursePlugin(root,{questions:[],words:[],clips:[],attributions:[],...(entries?{bundledExams:entries}:{})},{})]});
    const api=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].contents).toString('base64'));
    assert.deepEqual(api.BUNDLED_EXAMS,entries??[]);
  }
});
