'use strict';
// Explicit qualification with approved A3/B3/C1 and a separately generated,
// exact selected-content registry. No personal database or device is accessed.
const assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {Readable}=require('node:stream'),{IDBFactory}=require('fake-indexeddb');
const root=path.resolve(__dirname,'..'),tablePath=process.env.LANTERN_AI_PROVENANCE_TABLE;
assert(tablePath,'Set LANTERN_AI_PROVENANCE_TABLE to the actual selected-content registry');
const tableBytes=fs.readFileSync(tablePath),table=JSON.parse(tableBytes);
const loader=require('./helpers/actual-source-loader.cjs').createSourceLoader({root,imports:{'./ai-content-provenance-data':{AI_CONTENT_PROVENANCE:table}}});
const {openExamRepository}=loader.load('lib/exam-storage.ts'),{getExamAiSource}=loader.load('lib/ai-content-provenance.ts');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const hashFactory=()=>{const h=crypto.createHash('sha256');return {update:b=>h.update(b),hex:()=>h.digest('hex')};};
const inputFile=file=>({size:fs.statSync(file).size,stream:()=>Readable.toWeb(fs.createReadStream(file,{highWaterMark:64*1024}))});
const identity=items=>items.map(({id,version,fingerprint,bytes})=>({id,version,fingerprint,bytes})).sort((a,b)=>a.id.localeCompare(b.id));
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-ai-export-real-'));
 const open=name=>openExamRepository('synthetic-ai-export',{factory:new IDBFactory(),name,hashFactory});
 const a=await open('original'),b=await open('restored');
 try{
  const sources=[];
  for(const letter of ['a','b','c']){
   const publication=JSON.parse(fs.readFileSync(path.join(root,'content/formal-release-20261204','exam-'+letter+'.json'),'utf8'));
   const input=path.join(root,'content/exams/public-packages',publication.packageSha256+'.json');
   assert.equal(sha(fs.readFileSync(input)),publication.packageSha256);
   const {summary}=await a.importPackageFile(inputFile(input));
   assert(getExamAiSource(summary),'Actual normalized package fingerprint must match registry');
   sources.push({publication,summary});console.log('Imported '+summary.id+' with an exact provenance match');
  }
  const backup=path.join(dir,'backup.json'),writer=await fsp.open(backup,'wx');
  try{await a.writeBackup({write:bytes=>writer.write(bytes)});}finally{await writer.close();}
  const size=fs.statSync(backup).size,fd=await fsp.open(backup,'r'),tail=Buffer.alloc(Math.min(size,256*1024));
  try{await fd.read(tail,0,tail.length,size-tail.length);}finally{await fd.close();}
  const ending=tail.toString('utf8'),marker=',"metadata":',at=ending.lastIndexOf(marker);assert(at>=0);
  const metadata=JSON.parse(ending.slice(at+marker.length,-1));
  assert.equal(metadata.AIGC.scope,'identified-members-only');
  assert.equal(metadata.AIGC.members.filter(x=>x.kind==='exam').length,3);
  assert.equal(metadata.AIGC.members.filter(x=>x.kind==='image').length,18);
  assert.equal(metadata.AIGC.members.filter(x=>x.kind==='audio').length,3);
  console.log('Exported actual three-package backup with 24 source-index members');
  const restored=await b.importBackupFile(inputFile(backup));
  assert.deepEqual(JSON.parse(JSON.stringify(restored)),{packagesAdded:3,attemptsAdded:0});
  assert.deepEqual(identity(await a.listPackages()),identity(await b.listPackages()));
  const checked=[];
  for(const {publication,summary} of sources)for(const asset of publication.assets){
   const blob=await b.getAssetBlob(summary.key,asset.id),actual=sha(Buffer.from(await blob.arrayBuffer()));
   assert.equal(actual,asset.sha256);assert.equal(blob.size,asset.bytes);
   checked.push({package:summary.id,id:asset.id,sha256:actual,bytes:blob.size});
  }
  const report={status:'PASS_REAL_APPROVED_PACKAGES_AI_EXPORT',scope:'Node + actual repositories/stream parser + fake IndexedDB; no phone/public server',registry:{path:tablePath,sha256:sha(tableBytes)},
   sourcePackages:sources.map(({publication,summary})=>({id:summary.id,version:summary.version,rawSha256:publication.packageSha256,fingerprint:summary.fingerprint})),
   assertions:{sourceIndexMembers:metadata.AIGC.members.length,examTextMembers:3,syntheticAudioMembers:3,generatedPhotoMembers:18,unprovenDiagramMembers:0,
    originalMediaAssetsVerified:checked.length,packageFingerprintPreserved:true,noAttemptCreated:true,noPersonalData:true},
   metadata,assets:checked,backupBytes:size};
  fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));
  console.log('PASS '+path.join(dir,'report.json'));
 }finally{a.close();b.close();}
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
