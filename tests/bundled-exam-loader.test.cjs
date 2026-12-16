const assert=require('node:assert/strict'),test=require('node:test'),path=require('node:path'),crypto=require('node:crypto');
const {IDBFactory,IDBObjectStore}=require('fake-indexeddb');
const fixture=require('./fixtures/synthetic-exam.cjs');
const source=require('./helpers/actual-source-loader.cjs').createSourceLoader({root:path.resolve(__dirname,'..')});
const model=source.load('lib/exam-model.ts'),storage=source.load('lib/exam-storage.ts'),{loadBundledExams,bundledExamTitle,bundledExamSource}=source.load('lib/bundled-exam-loader.ts');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function input(id='original-mock-a',version=3){
 const exam=fixture(id);exam.version=version;const bytes=Buffer.from(JSON.stringify(exam)),sha256=hash(bytes);
 return {exam,bytes,item:{examId:exam.id,version:exam.version,title:exam.title,displayTitle:'微光英语原创模拟卷 A',displaySource:{title:'Original',publisher:'Fixture',reference:'Test only',rightsStatement:'Synthetic data'},bytes:bytes.length,sha256,path:'/exams/'+sha256+'.json',fingerprint:await model.fingerprintExam(model.parseExamPackage(exam)),decodedBytes:114}};
}
function options(p,extra={}){return {ownerId:'alice',signal:new AbortController().signal,accountIsCurrent:()=>true,
 fetcher:async(url,init)=>{assert.equal(url,p.item.path);assert.equal(init.credentials,'omit');return new Response(p.bytes,{headers:{'content-type':'application/json','content-length':String(p.bytes.length)}});},...extra};}
const open=(factory=new IDBFactory(),owner='alice')=>storage.openExamRepository(owner,{factory,name:'bundled-exam-test'});

test('formal display name requires exact edition and fingerprint without changing stored titles',async()=>{
 const p=await input(),row={id:p.exam.id,version:p.exam.version,title:p.exam.title,fingerprint:p.item.fingerprint},before=JSON.stringify(row);
 assert.equal(bundledExamTitle(row,[p.item]),'微光英语原创模拟卷 A');assert.equal(JSON.stringify(row),before);
 for(const changed of [{...row,fingerprint:'sha256:'+'0'.repeat(64)},{...row,version:2},{...row,id:'personal-exam'}]){assert.equal(bundledExamTitle(changed,[p.item]),row.title);assert.equal(bundledExamSource(changed,[p.item]),undefined);}
 assert.deepEqual(bundledExamSource(row,[p.item]),p.item.displaySource);assert.equal(bundledExamSource(row),undefined);
 assert.equal(bundledExamTitle(row),row.title);assert.equal(bundledExamTitle(undefined,[p.item]),'');
});

test('duplicate bundled entries fail before any file transfer or import',async()=>{
 const repo=await open(new IDBFactory()),p=await input();
 let requests=0;
 try{
  await assert.rejects(loadBundledExams(repo,[p.item,p.item],options(p,{fetcher:async()=>{requests++;throw Error('unexpected fetch');}})),/内置题包目录无效/);
  assert.equal(requests,0);
  assert.equal((await repo.listPackages()).length,0);
 }finally{repo.close();}
});

test('selected new edition imports into current owner without starting an exam, preserves old version and is idempotent',async()=>{
 const factory=new IDBFactory(),r=await open(factory),b=await open(factory,'bob'),p=await input();
 try{
  const old=structuredClone(p.exam);old.version=2;const before=await r.importPackage(old);
  await r.startAttempt(before.summary.key,Date.parse('2026-12-04T00:00:00Z'),'old-attempt');
  const history=JSON.stringify(await r.listAttempts());
  await loadBundledExams(r,[p.item],options(p));
  assert.deepEqual((await r.listPackages()).map(x=>x.version).sort(),[2,3]);assert.equal(JSON.stringify(await r.listAttempts()),history);
  assert.equal((await b.listPackages()).length,0);assert.equal((await b.listAttempts()).length,0);
  const complete=JSON.stringify(await r.exportBackup());
  await loadBundledExams(r,[p.item],options(p,{fetcher:()=>assert.fail('already imported package fetched')}));
  assert.equal(JSON.stringify(await r.exportBackup()),complete);
 }finally{r.close();b.close();}
});
test('same ID/version conflict preserves the existing package bytes and history',async()=>{
 const r=await open(),p=await input();
 try{const changed=structuredClone(p.exam);changed.questions[0].answer=2;await r.importPackage(changed);const before=JSON.stringify(await r.exportBackup());
  await assert.rejects(loadBundledExams(r,[p.item],options(p,{fetcher:()=>assert.fail('conflict fetched')})),/冲突/);
  assert.equal(JSON.stringify(await r.exportBackup()),before);
 }finally{r.close();}
});
test('A-v2 and B-v2 remain alongside new editions while installed C-v1 is reused without download',async()=>{
 const r=await open(),a=await input(),b=await input('lantern-original-mock-b'),c=await input('lantern-original-mock-c',1);
 try{
  for(const p of [a,b]){const old=structuredClone(p.exam);old.version=2;await r.importPackage(old);}
  const originalC=await r.importPackage(c.exam),beforeC=JSON.stringify(await r.getPackage(originalC.summary.key));let downloads=0;
  await loadBundledExams(r,[a.item,b.item,c.item],options(a,{fetcher:async(url,init)=>{
    const p=[a,b].find(row=>row.item.path===url);assert(p,'existing C should not be fetched');downloads++;return options(p).fetcher(url,init);
  }}));
  assert.equal(downloads,2);assert.equal((await r.listPackages()).length,5);assert.equal((await r.listAttempts()).length,0);
  assert.equal(JSON.stringify(await r.getPackage(originalC.summary.key)),beforeC);
 }finally{r.close();}
});
test('owner expiry at the final IndexedDB write rolls back all visible package writes',async()=>{
 const r=await open(),p=await input();let active=true,observed=0;const add=IDBObjectStore.prototype.add;
 IDBObjectStore.prototype.add=function(value,...rest){if(this.name==='catalog'){active=false;observed++;}return add.call(this,value,...rest);};
 try{
  await assert.rejects(loadBundledExams(r,[p.item],options(p,{accountIsCurrent:()=>active})),/账号范围已关闭/);
  assert.equal(observed,1);assert.equal((await r.listPackages()).length,0);assert.equal((await r.listAttempts()).length,0);
 }finally{IDBObjectStore.prototype.add=add;r.close();}
});
test('aborted or wrong owner scope never fetches, and stale scope after fetch does not import',async()=>{
 const r=await open(),p=await input();
 try{
  const controller=new AbortController();controller.abort();
  for(const extra of [{signal:controller.signal},{ownerId:'bob'},{accountIsCurrent:()=>false}])
   await assert.rejects(loadBundledExams(r,[p.item],options(p,{...extra,fetcher:()=>assert.fail('inactive owner fetched')})),/账号范围已关闭/);
  let active=true;await assert.rejects(loadBundledExams(r,[p.item],options(p,{accountIsCurrent:()=>active,fetcher:async()=>{active=false;return new Response(p.bytes,{headers:{'content-type':'application/json'}});}})),/账号范围已关闭/);
  assert.equal((await r.listPackages()).length,0);
 }finally{r.close();}
});
test('explicit cancellation at directory read or after commit keeps the reason only for the current owner',async()=>{
 const p=await input();
 for(const afterCommit of [false,true])for(const switchOwner of [false,true]){
  const r=await open(),controller=new AbortController(),reason=new Error('explicit cancellation');let active=true;
  const stage=afterCommit?'importPackageFile':'listPackages',run=r[stage].bind(r);
  r[stage]=async(...args)=>{const result=await run(...args);active=!switchOwner;controller.abort(reason);return result;};
  try{
   await assert.rejects(loadBundledExams(r,[p.item],options(p,{signal:controller.signal,accountIsCurrent:()=>active})),
    error=>switchOwner?/账号范围已关闭/.test(error.message):error===reason);
   r[stage]=run;
   assert.equal((await r.listPackages()).length,afterCommit?1:0);
   assert.equal((await r.listAttempts()).length,0);
  }finally{r.close();}
 }
});
test('missing or corrupted bundled media does not activate a package',async()=>{
 const r=await open(),p=await input();
 try{
  for(const response of [new Response('',{status:404}),new Response(Buffer.concat([p.bytes,Buffer.from(' ')]),{headers:{'content-type':'application/json'}})])
   await assert.rejects(loadBundledExams(r,[p.item],options(p,{fetcher:async()=>response})));
  assert.equal((await r.listPackages()).length,0);assert.equal((await r.listAttempts()).length,0);
 }finally{r.close();}
});
test('only total catalog and backup limits increase; oversize backup refuses before reading or writing',async()=>{
 assert.equal(model.EXAM_LIMITS.ownerBytes,384*1024*1024);assert.equal(model.EXAM_LIMITS.backupBytes,416*1024*1024);
 assert.equal(model.EXAM_LIMITS.importBytes,96*1024*1024);assert.equal(model.EXAM_LIMITS.decodedBytes,64*1024*1024);
 assert.equal(model.EXAM_LIMITS.assetBytes,50*1024*1024);assert.equal(model.EXAM_LIMITS.imageBytes,6*1024*1024);
 assert.equal(model.EXAM_LIMITS.packages,20);assert.equal(model.EXAM_LIMITS.attempts,1000);
 const r=await open();try{
  await r.importPackage(fixture());const before=JSON.stringify(await r.exportBackup());
  await assert.rejects(r.importBackupFile({size:model.EXAM_LIMITS.backupBytes+1,stream:()=>assert.fail('oversize file read')}));
  assert.equal(JSON.stringify(await r.exportBackup()),before);
 }finally{r.close();}
});
