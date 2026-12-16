const assert=require('node:assert/strict');
const test=require('node:test');
const path=require('node:path');
const {IDBFactory}=require('fake-indexeddb');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const root=path.resolve(__dirname,'..');
const {canonicalHash,canonicalJson}=createSourceLoader({root}).load('lib/domain-command.ts');
const fingerprint='sha256:'+'a'.repeat(64);
const group={id:'notice',part:7,questionNumbers:[147,148,149,150],passages:['First notice.','Second notice.'],imageIds:[]};
const questions=group.questionNumbers.map(number=>({number,part:7,groupId:'notice',prompt:'Question '+number,choices:['One','Two','Three','Four'],answer:1,explanation:'See the second notice.'}));
const exam={id:'library',version:1,groups:[group],questions};
const attempt={id:'original',ownerId:'alice',examId:'library',examVersion:1,fingerprint,status:'submitted',answers:{147:{choice:0},148:{choice:2},150:{choice:1}}};
const grant={examId:'library',version:1,fingerprint,groups:{notice:canonicalHash(canonicalJson({group,questions}))}};
function fixture(enabled){
 const imports={'../content/exam-remedy/internal-reading-grants.json':{__esModule:true,default:[grant]},'./exam-storage':{
  openExamRepository:async owner=>({readSubmittedSource:async id=>owner==='alice'&&id==='original'?{exam,attempt}:null,close(){}}),
 }};
 return createSourceLoader({root,imports,globals:{__LANTERN_INTERNAL_EXAM_REMEDY__:enabled}});
}
const plain=value=>JSON.parse(JSON.stringify(value));
test('the submitted edition and complete licensed text determine the available target groups',()=>{
 const {previewExamRemedy}=fixture(true).load('lib/exam-remedy.ts');
 const plan=previewExamRemedy(exam,attempt,'all');
 assert.deepEqual(plain(plan.link.wrong),[147,148]);assert.deepEqual(plain(plan.link.missed),[149]);
 assert.equal(plan.groupCount,1);assert.equal(plan.queue.length,4);
 assert.equal(plan.queue[0].passage,'First notice.\n\nSecond notice.');
 assert.deepEqual(plain(plan.queue[0].options),questions[0].choices);
 assert.equal(previewExamRemedy(exam,attempt,'wrong').link.missed.length,0);
 assert.equal(previewExamRemedy(exam,attempt,'unanswered').link.wrong.length,0);
 for(const input of [{...exam,version:2},{...exam,questions:questions.slice(1)},{...exam,groups:[{...group,passages:['Changed.']}]}]){
  assert.equal(previewExamRemedy(input,attempt,'all').queue.length,0);
 }
 assert.equal(previewExamRemedy(exam,{...attempt,status:'reading'},'all').queue.length,0);
 assert.equal(fixture(false).load('lib/exam-remedy.ts').previewExamRemedy(exam,attempt,'all').queue.length,0);
 const mixed=previewExamRemedy({...exam,groups:[...exam.groups,{...group,id:'other',questionNumbers:[151]}],questions:[...questions,{...questions[0],number:151,groupId:'other'}]},attempt,'all');
 assert.deepEqual(plain(mixed.unavailable),[{id:'other',numbers:[151]}]);assert.equal(mixed.queue.length,4);
});
test('original facts, time, active pointer and owner survive retries, reload and a separate explicit round',async()=>{
 const api=fixture(true),{previewExamRemedy,remedyRequestId}=api.load('lib/exam-remedy.ts');
 const wf=api.load('lib/practice-workflow.ts'),factory=new IDBFactory(),facts=new Map();
 const open=(owner='alice',loader=api)=>loader.load('lib/practice-workflow.ts').createPracticeWorkflow({
  factory,name:'exam-remedy-test',scope:{kind:'web-owner',ownerId:owner},timezone:'UTC',questions:[ordinary],
  legacy:{readAttempt:id=>facts.get(id),addAttempt:a=>{facts.set(a.id,a);return true;},readCheckin(){},addCheckin(){return true;}},
 });
 const p=previewExamRemedy(exam,attempt,'all'),ordinary={...plain(p.queue[0]),id:'ordinary',groupId:'original'};
 const options={unitIds:[...new Set(p.queue.map(q=>'group:7:'+q.groupId))],requestId:remedyRequestId(p.link),task:{origin:{kind:'exam-remedy',exam:p.link},label:'阅读补练'}};
 let a=await open();
 const old=await a.start([ordinary],{unitIds:['group:7:original']});
 const pointer=await a.repository.read('sessions','practice:active');
 const [one,two]=await Promise.all([a.start(p.queue,options),a.start(p.queue,options)]);
 assert.ok([one,two].every(x=>['started','restored','replayed'].includes(x.status)),JSON.stringify([one,two]));
 assert.equal(one.sessionId,two.sessionId);
 const id=one.sessionId;
 assert.equal((await a.submit(id,1,13,0)).status,'applied');assert.equal((await a.submit(id,1,13,0)).status,'replayed');
 await a.next(id,0);a.close();
 a=await open();assert.equal((await a.start(p.queue,options)).sessionId,id);
 for(let i=1;i<4;i++){assert.equal((await a.submit(id,1,7,i)).status,'applied');await a.next(id,i);}
 const projection=await a.readProjection(),completed=projection.sessions.find(s=>s.id===id);
 assert.equal(completed.status,'completed');assert.equal(projection.activeSessionId,old.sessionId);
 assert.deepEqual(await a.repository.read('sessions','practice:active'),pointer);
 assert.equal(facts.size,4);assert.equal([...facts.values()].reduce((s,x)=>s+x.seconds,0),34);
 assert.ok([...facts.values()].every(x=>x.mode==='review'));assert.equal(api.load('lib/study-model.ts').firstAttempts([...facts.values()]).length,0);
 const next=await a.restart(id,{requestId:require('node:crypto').randomUUID(),expectedRevision:completed.revision});
 assert.equal(next.status,'started');assert.notEqual(next.sessionId,id);
 assert.equal((await a.readProjection()).activeSessionId,old.sessionId);
 wf.validatePracticeWorkflowBackup(await a.repository.exportBackup(),[ordinary],a.scopeKey);
 a.close();
 const b=await open('bob');assert.equal((await b.readProjection()).sessions.length,0);assert.equal((await b.start(p.queue,options)).status,'blocked');b.close();
 const revoked=await open('alice',fixture(false));assert.equal((await revoked.resume(id)).status,'blocked');
 assert.equal((await revoked.resume(old.sessionId)).status,'restored');
 const ordinaryStart=()=>revoked.start([ordinary],{mode:'new',unitIds:['group:7:original']});
 assert.equal((await ordinaryStart()).status,'started');
 assert.equal(facts.size,4);
 const firstFact=[...facts.values()][0];facts.delete(firstFact.id);
 assert.equal((await ordinaryStart()).reason,'reference-unverified');
 revoked.close();
});
