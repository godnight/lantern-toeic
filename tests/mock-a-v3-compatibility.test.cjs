'use strict';
// Real repository/parser/stream storage against fake-indexeddb. With the
// supplied report this consumes both complete original 60 MB packages, not a
// tiny fake paper. No device, audio playback, network or personal storage.
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {IDBFactory}=require('fake-indexeddb');
const esbuild=require('esbuild');
const root=path.resolve(__dirname,'..'),reportPath=process.env.LANTERN_MOCK_V3_REPORT;
const plain=value=>JSON.parse(JSON.stringify(value)),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=value=>JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
function pinned(ref){const b=fs.readFileSync(ref.path);assert.equal(b.length,ref.bytes);assert.equal(hash(b),ref.sha256);return b;}
test('actual full A v2/v3 imports retain old answers, deadlines, results and owner boundaries',
 {skip:!reportPath,timeout:600000},async()=>{
 const report=JSON.parse(fs.readFileSync(reportPath,'utf8')),parentBytes=pinned(report.parent),childBytes=pinned(report.candidate);
 assert.equal(report.parent.sha256,'8789a873331add7e1dc2603736a161aba3017d85b203333112c32bf51aa6943e');
 assert.equal(report.questionPermutationCount,85);assert.equal(report.photographExplanationCount,6);
 assert.equal(report.formalAllowed,false);assert.equal(report.humanReviewed,false);
 const parent=JSON.parse(parentBytes),child=JSON.parse(childBytes);
 assert.equal(parent.questions.length,200);assert.equal(child.questions.length,200);
 assert.deepEqual(child.assets,parent.assets);assert.deepEqual(child.groups,parent.groups);
 assert.equal(child.listeningDurationMs,parent.listeningDurationMs);
 for(const row of report.questionMappings){
  const a=parent.questions[row.number-1],b=child.questions[row.number-1];
  assert.equal(hash(Buffer.from(canonical(a))),row.originalQuestionSha256);
  assert.equal(hash(Buffer.from(canonical(b))),row.revisedQuestionSha256);
  assert.deepEqual(b.choices,row.newToOld.map(i=>a.choices[i]));
  assert.equal(a.choices[a.answer],b.choices[b.answer]);
 }
 // One normal JS realm, as in the application. Per-module VM wrappers turn
 // a 60 MB byte-stream parser into a costly cross-context benchmark.
 const bundle=esbuild.buildSync({absWorkingDir:root,entryPoints:['lib/exam-storage.ts'],bundle:true,
  platform:'node',format:'cjs',write:false,metafile:true,tsconfig:'tsconfig.json'});
 const product={exports:{}};new Function('module','exports','require',bundle.outputFiles[0].text)(product,product.exports,require);
 const storage=product.exports;
 const factory=new IDBFactory(),name='mock-v3-isolated-compatibility',owner='synthetic-mock-v3-a';
 const start=Date.parse('2026-12-03T00:00:00Z');
 let a=await storage.openExamRepository(owner,{factory,name});
 const b=await storage.openExamRepository('synthetic-mock-v3-b',{factory,name});
 const evidence=[];
 try{
  const oldImport=await a.importPackageFile(new Blob([parentBytes]),start);
  console.log('full v2 package imported');
  assert.equal(oldImport.summary.key,'original-mock-a@2');
  let attempt=(await a.startAttempt(oldImport.summary.key,start,'old-v2-partial')).attempt;
  attempt=(await a.answer(attempt.id,32,parent.questions[31].answer,start+1000,attempt.revision)).attempt;
  attempt=(await a.answer(attempt.id,33,(parent.questions[32].answer+1)%4,start+2000,attempt.revision)).attempt;
  const saved=plain(await a.listAttempts());
  const newImport=await a.importPackageFile(new Blob([childBytes]),start+3000);
  console.log('full v3 package imported beside active v2');
  assert.equal(newImport.summary.key,'original-mock-a@3');
  assert.notEqual(newImport.summary.fingerprint,oldImport.summary.fingerprint);
  assert.deepEqual(plain(await a.listAttempts()),saved);
  assert.equal((await a.listPackages()).length,2);
  await assert.rejects(a.startAttempt(newImport.summary.key,start+3000,'overlap'),/进行中/);
  evidence.push('v3 import adds a separate version without rewriting the active v2 attempt');
  a.close();a=await storage.openExamRepository(owner,{factory,name});
  const resumed=plain((await a.resumeAttempt(attempt.id,start+2000)).attempt);
  assert.deepEqual(resumed,plain(attempt));
  const oldDef=await a.getDefinition(oldImport.summary.key),newDef=await a.getDefinition(newImport.summary.key);
  assert.deepEqual(plain(oldDef.questions),parent.questions);
  assert.deepEqual(plain(newDef.questions),child.questions);
  for(const asset of report.media){
   const oldBlob=await a.getAssetBlob(oldImport.summary.key,asset.id),newBlob=await a.getAssetBlob(newImport.summary.key,asset.id);
   assert.equal(hash(Buffer.from(await oldBlob.arrayBuffer())),asset.sha256);
   assert.equal(hash(Buffer.from(await newBlob.arrayBuffer())),asset.sha256);
  }
  evidence.push('repository reopen preserves both deadlines, original choices and all seven actual assets');
  console.log('old attempt and seven audio/image blobs verified');
  const submitted=await a.submit(attempt.id,attempt.listeningDeadline+1);
  assert.equal(submitted.result.correct,1);assert.equal(submitted.result.unanswered,198);
  const readOld=await a.readSubmittedSource(attempt.id);
  assert.equal(readOld.exam.version,2);assert.deepEqual(plain(readOld.exam.questions),parent.questions);
  assert.deepEqual(plain(readOld.attempt.answers),plain(attempt.answers));
  evidence.push('v2 submission/review grades the original indices, with old choices unchanged');
  const nextStart=submitted.attempt.submittedAt+1;
  let next=(await a.startAttempt(newImport.summary.key,nextStart,'new-v3-attempt')).attempt;
  assert.equal(next.examVersion,3);assert.equal(next.ordinal,2);
  for(const row of report.questionMappings.filter(r=>r.part===3))next=(await a.answer(next.id,row.number,row.newCorrectIndex,nextStart+row.number)).attempt;
  const readAt=next.listeningDeadline+1;
  for(const row of report.questionMappings.filter(r=>r.part!==3))next=(await a.answer(next.id,row.number,row.newCorrectIndex,readAt+row.number)).attempt;
  const graded=await a.submit(next.id,readAt+200);
  assert.equal(graded.result.correct,85);assert.equal(graded.result.unanswered,115);
  assert.equal(graded.result.parts[2].correct,39);assert.equal(graded.result.parts[4].correct,30);assert.equal(graded.result.parts[5].correct,16);
  evidence.push('v3 grades all 85 revised answers by their new indices; original correct content is preserved');
  console.log('all 85 v3 answer positions graded');
  const stableHistory=plain(await a.listAttempts());
  assert.equal((await a.importPackageFile(new Blob([childBytes]),readAt+300)).status,'unchanged');
  const bad=structuredClone(child);bad.questions[31].answer=(bad.questions[31].answer+1)%4;
  await assert.rejects(a.importPackage(bad,readAt+301),/冲突/);
  assert.deepEqual(plain(await a.listAttempts()),stableHistory);
  assert.deepEqual(plain((await a.getDefinition(newImport.summary.key)).questions),child.questions);
  evidence.push('identical reimport is idempotent and changed same-version content is rejected atomically');
  assert.deepEqual(plain(await b.listPackages()),[]);assert.deepEqual(plain(await b.listAttempts()),[]);
  await assert.rejects(b.getDefinition(oldImport.summary.key),/当前账号/);
  await assert.rejects(b.getDefinition(newImport.summary.key),/当前账号/);
  await assert.rejects(b.resumeAttempt(attempt.id,readAt+301),/当前账号/);
  evidence.push('other owner cannot list/read/resume either version or its attempts');
  const result={status:'PASS_REAL_REPOSITORY_FULL_V2_V3_PACKAGES',environment:'Node product repository and stream/parser with isolated fake-indexeddb; no browser or device',
   report:{path:reportPath,bytes:fs.statSync(reportPath).size,sha256:hash(fs.readFileSync(reportPath))},parent:report.parent,candidate:report.candidate,
   evidence,changedQuestions:85,photoExplanations:6,actualMediaChecked:report.media.length,
   originalVersionRetained:true,originalAttemptsRewritten:false,newGradeCorrect:85,externalRequests:0,
   humanReviewed:false,formalAllowed:false,publishAllowed:false,
   sourcePins:Object.keys(bundle.metafile.inputs).map(p=>{const bytes=fs.readFileSync(path.join(root,p));return {path:p,bytes:bytes.length,sha256:hash(bytes)};}),
   sourceExecution:'Actual TypeScript closure bundled by esbuild into one Node JS realm; only IndexedDB supplied by fake-indexeddb.'};
  if(process.env.LANTERN_MOCK_V3_COMPAT_OUT)fs.writeFileSync(process.env.LANTERN_MOCK_V3_COMPAT_OUT,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 }finally{a.close();b.close();}
});
