'use strict';
// Explicit local qualification, not part of the unit suite. Uses selected exact
// public files, the real repository/stream importer, Node hashing and fake IDB.
const assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {Readable}=require('node:stream');const {IDBFactory}=require('fake-indexeddb');
const root=path.resolve(__dirname,'..'),fixture=require('./fixtures/synthetic-exam.cjs');
const {load}=require('./helpers/actual-source-loader.cjs').createSourceLoader({root});
const model=load('lib/exam-model.ts'),{openExamRepository}=load('lib/exam-storage.ts'),{loadBundledExams}=load('lib/bundled-exam-loader.ts');
const hashes=['2cb00b208ebcacb49964b47523c2ea4b256dc9335c0d8d84d29c77bf6a5abc09','e17ec68314a557c45e081e00563be1a3bb78139138fe1bc1590c46aaeb2d35eb','da380d4fbc783e727e755d60ca0662d70dccebe7bd7ee6dee4f9904dc97e0958'];
const ids=['original-mock-a','lantern-original-mock-b','lantern-original-mock-c'];
const hashFactory=()=>{const h=crypto.createHash('sha256');return {update:b=>h.update(b),hex:()=>h.digest('hex')};};
const inputFile=file=>({size:fs.statSync(file).size,stream:()=>Readable.toWeb(fs.createReadStream(file,{highWaterMark:64*1024}))});
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
async function setBudget(factory,key,bytes){const db=await request(factory.open('real-exam-qualification'));try{
 const tx=db.transaction('catalog','readwrite'),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
 const store=tx.objectStore('catalog'),row=await request(store.get(['alice',key]));row.bytes=bytes;await request(store.put(row));await done;
}finally{db.close();}}
async function shaFile(file){const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest('hex');}
async function main(){
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'lantern-formal-exams-')),factory=new IDBFactory(),options={factory,name:'real-exam-qualification',hashFactory};
 const repo=await openExamRepository('alice',options);let restored;
 try{
  const old=await repo.importPackage(fixture('existing-private-package'));await repo.startAttempt(old.summary.key,Date.parse('2026-12-04T00:00:00Z'),'existing-attempt');
  const originalHistory=JSON.stringify(await repo.listAttempts()),originalOld=JSON.stringify(await repo.getPackage(old.summary.key));
  await setBudget(factory,old.summary.key,192*1024*1024);
  const inputs=[];
  for(let i=0;i<hashes.length;i++){
   const file=path.join(root,'content/exams/public-packages',hashes[i]+'.json');assert.equal(await shaFile(file),hashes[i]);
   const result=await repo.importPackageFile(inputFile(file),Date.now(),{accountIsCurrent:()=>true});assert.equal(result.summary.id,ids[i]);
   inputs.push({file:path.relative(root,file).replaceAll('\\','/'),rawBytes:fs.statSync(file).size,rawSha256:hashes[i],...result.summary});
   console.log('Imported '+result.summary.id+': '+result.summary.bytes+' canonical bytes');
  }
  const currentBytes=inputs.reduce((n,x)=>n+x.bytes,0),occupiedBytes=192*1024*1024+currentBytes;
  assert(occupiedBytes<=model.EXAM_LIMITS.ownerBytes);assert.equal(JSON.stringify(await repo.listAttempts()),originalHistory);assert.equal(JSON.stringify(await repo.getPackage(old.summary.key)),originalOld);
  await loadBundledExams(repo,inputs.map(x=>({examId:x.id,version:x.version,title:x.title,displayTitle:x.title,bytes:x.rawBytes,sha256:x.rawSha256,path:'/exams/'+x.rawSha256+'.json',fingerprint:x.fingerprint,decodedBytes:1})),
   {ownerId:'alice',signal:new AbortController().signal,accountIsCurrent:()=>true,fetcher:()=>assert.fail('imported editions downloaded again')});
  await setBudget(factory,old.summary.key,model.EXAM_LIMITS.ownerBytes-currentBytes);
  const fullCatalog=JSON.stringify(await repo.listPackages());await assert.rejects(repo.importPackage(fixture('over-owner-limit')),/容量达到限额/);
  assert.equal(JSON.stringify(await repo.listPackages()),fullCatalog);assert.equal(JSON.stringify(await repo.listAttempts()),originalHistory);
  // Restore accurate accounting before exercising the real complete backup.
  await setBudget(factory,old.summary.key,old.summary.bytes);
  const backup=path.join(dir,'full-backup.json'),file=await fsp.open(backup,'wx');let backupBytes=0;
  try{await repo.writeBackup({write:async chunk=>{await file.write(chunk);backupBytes+=chunk.length;}});}finally{await file.close();}
  console.log('Exported complete backup: '+backupBytes+' bytes');
  assert.equal(backupBytes,fs.statSync(backup).size);assert(backupBytes<=model.EXAM_LIMITS.backupBytes);
  restored=await openExamRepository('alice',{factory:new IDBFactory(),name:'restored-real-exams',hashFactory});
  const restoredResult=await restored.importBackupFile(inputFile(backup),Date.parse('2026-12-04T00:00:01Z'));
  assert.equal(restoredResult.packagesAdded,4);assert.equal(restoredResult.attemptsAdded,1);
  const identity=items=>items.map(x=>({id:x.id,version:x.version,fingerprint:x.fingerprint,bytes:x.bytes})).sort((a,b)=>a.id.localeCompare(b.id));
  assert.deepEqual(identity(await restored.listPackages()),identity(await repo.listPackages()));
  // Backup restoration reconciles an in-progress clock to the supplied time.
  // It must preserve original IDs, answers and deadlines, not freeze elapsed time.
  const reconciled=JSON.parse(originalHistory).map(row=>({...row,attempt:model.advanceAttempt(row.attempt,Date.parse('2026-12-04T00:00:01Z'))}));
  assert.equal(JSON.stringify(await restored.listAttempts()),JSON.stringify(reconciled));
  const report={status:'PASS_REAL_PACK_STREAM_IMPORT_AND_BACKUP',scope:'Node crypto, real repository/importer, fake IndexedDB; no browser/phone storage claim',inputs,
   ownerLimit:model.EXAM_LIMITS.ownerBytes,backupLimit:model.EXAM_LIMITS.backupBytes,simulatedExistingBytes:192*1024*1024,currentCanonicalBytes:currentBytes,combinedBudgetBytes:occupiedBytes,
   fullLimitRejectPreserved:true,existingAttemptsUnchangedDuringPackageImport:true,restoreUsesExistingClockReconciliation:true,noAutomaticAttempt:true,reentryFetches:0,backupBytes,backupSha256:await shaFile(backup),restoredPackages:4,restoredAttempts:1};
  await fsp.writeFile(path.join(dir,'report.json'),JSON.stringify(report,null,2));console.log('PASS '+path.join(dir,'report.json'));
 }finally{repo.close();restored?.close();}
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
