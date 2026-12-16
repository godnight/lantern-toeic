'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto');
const {IDBFactory}=require('fake-indexeddb');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const fixture=require('./fixtures/synthetic-exam.cjs');
const root=path.resolve(__dirname,'..'),plain=value=>JSON.parse(JSON.stringify(value));
const stamp=Date.parse('2026-10-11T00:00:00Z');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function setup(){
 const examSources=new Map(),wordSources=new Map(),questionSources=new Map();
 let canonical;
 const identity=summary=>summary.id+'@'+summary.version+':'+summary.fingerprint;
 const source={getExamAiSource:summary=>examSources.get(identity(summary)),getWordAiSource:word=>wordSources.get(canonical.canonicalJson(word)),getQuestionAiSource:q=>questionSources.get(canonical.canonicalJson(q))};
 // Only source-registry data is synthetic; repositories, streaming parser,
 // canonical identity, binary spools and actual export implementation execute.
 const loader=createSourceLoader({root,imports:{'./ai-content-provenance':source}});
 const model=loader.load('lib/exam-model.ts'),exam=loader.load('lib/exam-storage.ts'),workflow=loader.load('lib/learning-domain-repository.ts');
 canonical=loader.load('lib/domain-command.ts');
 const record=(tag,extra={})=>({text:true,audio:false,image:false,label:'AI 辅助生成',textLabel:'AI 辅助',sourceSha256:sha(tag),AIGC:{Label:'1',ContentProducer:'微光英语',ProduceID:tag,ReservedCode1:'',ContentPropagator:'微光英语',PropagateID:tag,ReservedCode2:''},...extra});
 const allowWord=(word)=>{wordSources.set(canonical.canonicalJson(word),record(canonical.canonicalJson(word)));};
 const allowExam=(summary,pack)=>{examSources.set(identity(summary),record(summary.fingerprint,{assets:Object.fromEntries(pack.assets.map(asset=>[asset.id,record(asset.id,{sourceSha256:sha(Buffer.from(asset.base64,'base64')),text:false,audio:asset.mime.startsWith('audio/'),image:asset.mime.startsWith('image/'),label:'AI 生成'})]))}));};
 const openExam=()=>exam.openExamRepository('alice',{factory:new IDBFactory(),name:'ai-export-exam'});
 const openWorkflow=()=>workflow.openLearningDomainRepository({kind:'web-owner',ownerId:'alice'},{factory:new IDBFactory(),name:'ai-export-workflow'});
 return {examSources,wordSources,questionSources,record,allowWord,allowExam,model,canonical,openExam,openWorkflow,loader};
}
const syntheticWord=()=>({id:'synthetic-ai-word',word:'report',pos:'noun',meaning:'报告',category:'office',example:'The report is ready.',translation:'报告已准备好。',collocation:''});
async function writeWord(repo,word){
 return repo.commit({commandId:'candidate-1',occurredAt:new Date(stamp).toISOString(),payload:{intent:'add-word',word,note:'This personal note is not AI.'},expected:[{collection:'candidates',id:'word-1',revision:null}],writes:[{collection:'candidates',id:'word-1',revision:1,value:{word,note:'My learning record'}}]});
}

test('exact approved package exports an outer index and reversible PNG; storage, attempt and legacy import stay intact',async()=>{
 const h=setup(),a=await h.openExam(),b=await h.openExam(),legacyTarget=await h.openExam();
 try{
  const pack=fixture('approved-exam');
  // The structural placeholder has no valid IDAT CRC. Use a CRC-correct copy
  // for byte comparison against the release encoder.
  pack.assets.find(a=>a.mime==='image/png').base64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const {summary}=await a.importPackage(pack,stamp),before=plain(await a.getPackage(summary.key));
  h.allowExam(summary,before);await a.startAttempt(summary.key,stamp,'first');
  const backup=plain(await a.exportBackup());
  assert.equal(backup.metadata.AIGC.scope,'identified-members-only');
  assert.equal(backup.metadata.AIGC.members.length,1+pack.assets.length);
  assert(backup.metadata.AIGC.members.every(item=>item.paths.every(p=>p.startsWith('/packages/0'))));
  const expected=plain(before),{labelAiMedia}=await import('../scripts/aigc-media-metadata.mjs');
  const image=expected.assets.find(a=>a.mime==='image/png');
  const label=backup.metadata.AIGC.members.find(row=>row.kind==='image').AIGC;
  image.base64=labelAiMedia(Buffer.from(image.base64,'base64'),image.mime,label).bytes.toString('base64');
  assert.deepEqual(backup.packages[0],expected);
  assert.deepEqual(plain(await a.getPackage(summary.key)),before);
  const after=await b.importBackup(backup,stamp);
  assert.deepEqual(plain(after),{packagesAdded:1,attemptsAdded:1});
  assert.equal((await b.listPackages())[0].fingerprint,summary.fingerprint);
  assert.deepEqual(plain((await b.exportBackup()).attempts),backup.attempts);
  assert.deepEqual(plain((await b.exportBackup()).metadata),backup.metadata);
  assert.deepEqual(plain(await b.getPackage(summary.key)),before);
  assert.deepEqual(plain(await b.exportBackup()),backup);
  const old={...backup,packages:[before]};delete old.metadata;
  assert.deepEqual(plain(await legacyTarget.importBackup(old,stamp)),{packagesAdded:1,attemptsAdded:1});
  assert.equal((await legacyTarget.listPackages())[0].fingerprint,summary.fingerprint);
 }finally{a.close();b.close();legacyTarget.close();}
});

test('a PNG export rejects a forged index, packet, source digest or payload before activation',async()=>{
 const h=setup(),a=await h.openExam(),b=await h.openExam();
 try{
  const pack=fixture('png-integrity'),{summary}=await a.importPackage(pack,stamp);
  h.allowExam(summary,pack);
  await a.startAttempt(summary.key,stamp,'png-history');
  const backup=plain(await a.exportBackup());
  for(const mode of ['index','digest','packet','pixels','truncated']){
   const bad=plain(backup);
   const member=bad.metadata.AIGC.members.find(m=>m.kind==='image');
   const asset=bad.packages[0].assets.find(x=>x.mime==='image/png');
   const bytes=Buffer.from(asset.base64,'base64');
   if(mode==='index')member.AIGC.ProduceID='wrong-id';
   if(mode==='digest')member.sourceSha256='0'.repeat(64);
   if(mode==='packet')bytes[bytes.length-15]^=1;
   if(mode==='pixels')bytes[42]^=1;
   asset.base64=(mode==='truncated'?bytes.subarray(0,-3):bytes).toString('base64');
   await assert.rejects(b.importBackup(bad,stamp),/AIGC/);
   assert.equal((await b.listPackages()).length,0);
   assert.equal((await b.listAttempts()).length,0);
  }
  assert.deepEqual(plain(await b.importBackup(backup,stamp)),{packagesAdded:1,attemptsAdded:1});
  assert.deepEqual(plain(await b.importBackup(backup,stamp)),{packagesAdded:0,attemptsAdded:0});
 }finally{a.close();b.close();}
});

test('same package id/version with changed bytes and unrelated user packages are not labelled',async()=>{
 const h=setup(),a=await h.openExam(),b=await h.openExam();
 try{
  const pack=fixture('same-id'),{summary}=await a.importPackage(pack,stamp);h.allowExam(summary,pack);
  const modified=plain(pack);modified.questions[0].explanation='A user supplied explanation.';
  const {summary:other}=await b.importPackage(modified,stamp);assert.notEqual(summary.fingerprint,other.fingerprint);
  assert.equal((await b.exportBackup()).metadata,undefined);
  const custom=fixture('user-pack');await a.importPackage(custom,stamp);
  const backup=await a.exportBackup();
  const allowed=backup.packages.findIndex(p=>p.id==='same-id');
  assert(backup.metadata.AIGC.members.every(item=>item.paths.every(p=>p.startsWith('/packages/'+allowed))));
 }finally{a.close();b.close();}
});

test('imported index never grants AI provenance; malformed metadata and inner package metadata are rejected atomically',async()=>{
 const h=setup(),a=await h.openExam(),b=await h.openExam();
 try{
  const pack=fixture('test-provenance'),{summary}=await a.importPackage(pack,stamp);h.allowExam(summary,pack);
  const backup=plain(await a.exportBackup());h.examSources.clear();
  await assert.rejects(b.importBackup(backup,stamp),/无法核验该题包图片来源/);
  assert.equal((await b.listPackages()).length,0);
  // Legacy index over unmodified inventory bytes is only descriptive.
  backup.packages[0]=plain(await a.getPackage(summary.key));
  await b.importBackup(backup,stamp);assert.equal((await b.exportBackup()).metadata,undefined);
  for(const bad of [{},null,{AIGC:{format:'other'}},{...backup.metadata,extra:'not supported'}]){
   const target=await h.openExam();try{await assert.rejects(target.importBackup({...backup,metadata:bad},stamp));assert.equal((await target.listPackages()).length,0);}finally{target.close();}
  }
  const inner=plain(backup);inner.packages[0].metadata=backup.metadata;
  const target=await h.openExam();try{await assert.rejects(target.importBackup(inner,stamp),/Unsupported schema field/);assert.equal((await target.listPackages()).length,0);}finally{target.close();}
 }finally{a.close();b.close();}
});

test('workflow labels exact teaching snapshots outside records/commands, preserving payload bytes and restored facts',async()=>{
 const h=setup(),a=await h.openWorkflow(),b=await h.openWorkflow(),word=syntheticWord();h.allowWord(word);
 try{
  assert.equal((await writeWord(a,word)).status,'committed');
  const before=plain(await a.readCommand('candidate-1')),backup=plain(await a.exportBackup());
  assert(backup.metadata.AIGC.members.length===1);
  const paths=backup.metadata.AIGC.members[0].paths;
  assert(paths.includes('/records/candidates/0/value/word'));
  assert(paths.includes('/commands/0/command/payload/word'));
  assert(paths.every(p=>p.endsWith('/word')));
  assert.equal(backup.commands[0].canonicalPayload,before.canonicalPayload);
  assert.equal(backup.commands[0].payloadHash,before.payloadHash);
  assert.deepEqual(backup.records.candidates[0].value,{word,note:'My learning record'});
  const restored=await b.restoreBackup(backup);assert.equal(restored.status,'committed');
  assert.equal((await b.readCommand('candidate-1')).canonicalPayload,before.canonicalPayload);
  assert.deepEqual(plain((await b.read('candidates','word-1')).value),backup.records.candidates[0].value);
  assert.deepEqual(plain((await b.exportBackup()).metadata),backup.metadata);
  assert.equal((await b.restoreBackup(backup)).status,'replayed');
 }finally{a.close();b.close();}
});

test('workflow unknown or same-id edited word is unlabelled, stale imported metadata is discarded, and old format is readable',async()=>{
 const h=setup(),a=await h.openWorkflow(),b=await h.openWorkflow(),word=syntheticWord();h.allowWord(word);
 try{
  const edited={...word,example:'A user-authored replacement.'};await writeWord(a,edited);
  const old=plain(await a.exportBackup());assert.equal(old.metadata,undefined);
  assert.equal((await b.restoreBackup(old)).status,'committed');
  const annotation=h.loader.load('lib/ai-export-metadata.ts').workflowBackupAiMetadata({records:{word},commands:[]});
  const injected={...old,metadata:plain(annotation)},c=await h.openWorkflow();
  try{assert.equal((await c.restoreBackup(injected)).status,'committed');assert.equal((await c.exportBackup()).metadata,undefined);}finally{c.close();}
  const bad={...old,metadata:{AIGC:{format:'wrong'}}},d=await h.openWorkflow();
  try{assert.equal((await d.restoreBackup(bad)).status,'blocked');assert.equal((await d.list('candidates')).length,0);}finally{d.close();}
 }finally{a.close();b.close();}
});

test('a TTS-only source does not label text-only workflow backups; approved question text has its own exact member',()=>{
 const h=setup(),word=syntheticWord(),q={id:'synthetic-question',prompt:'Select an answer.',options:['A','B','C','D']};
 h.wordSources.set(h.canonical.canonicalJson(word),h.record('audio-only',{text:false,audio:true}));
 h.questionSources.set(h.canonical.canonicalJson(q),h.record('question-text'));
 const exported=h.loader.load('lib/ai-export-metadata.ts').workflowBackupAiMetadata({records:{word,q},commands:[]});
 assert.equal(exported.AIGC.members.length,1);assert.equal(exported.AIGC.members[0].kind,'question');
 assert.deepEqual(plain(exported.AIGC.members[0].paths),['/records/q']);
});
