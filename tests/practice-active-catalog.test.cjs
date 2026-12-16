const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {IDBFactory}=require('fake-indexeddb');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const root=path.resolve(__dirname,'..'),loader=createSourceLoader({root});
const {activePracticeQuestions,practicePoolForIntent,activePlanUnits}=loader.load('lib/practice-active-catalog.ts');
const {practiceUnits,selectPractice}=loader.load('lib/practice-selection.ts');
const {installedLrUnitsV2}=loader.load('lib/lr-goal-v2-adapter.ts');
const workflow=loader.load('lib/practice-workflow.ts');
const plain=value=>JSON.parse(JSON.stringify(value));
const originals=JSON.parse(fs.readFileSync(path.join(root,'content/candidates/cap01-listening-12w/questions.json')));
const first=originals.find(q=>q.part===4),old=originals.filter(q=>q.groupId===first.groupId);
const reading=JSON.parse(fs.readFileSync(path.join(root,'content/candidates/cap01-reading-12w/questions.json')))[0];
const revised=old.map(q=>({...q,id:q.id+'-test-r2',groupId:q.groupId+'-test-r2',options:[...q.options].reverse(),correctIndex:q.options.length-1-q.correctIndex}));
const before=[reading,...old],all=[...before,...revised],ids=[reading.id,...revised.map(q=>q.id)];

test('new work selects only complete active editions without changing the installed history',()=>{
 const bytes=JSON.stringify(all),active=activePracticeQuestions(all,ids);
 assert.equal(active.length,before.length);assert.equal(JSON.stringify(all),bytes);
 assert.deepEqual(plain(activePracticeQuestions(before)),before);
 for(const intent of ['custom','continue']){
  const pool=practicePoolForIntent(all,active,intent);
  const result=selectPractice(pool,[],{intent,part:4,targetCount:1});
  assert.equal(result.kind,'queue');assert.deepEqual(plain(result.questions),revised);
 }
 assert.throws(()=>activePracticeQuestions(all,[reading.id,revised[0].id]),/splits/);
 assert.throws(()=>activePracticeQuestions(all,[reading.id,reading.id]),/duplicate/);
 assert.throws(()=>activePracticeQuestions(all,['unknown']),/Unknown/);
});

test('existing due review and an active plan queue retain the old complete group',()=>{
 const active=activePracticeQuestions(all,ids),installed=installedLrUnitsV2(all,[before,all]),activeIds=new Set(ids);
 const clean=activePlanUnits(installed.units,activeIds,new Set());
 assert(clean.every(unit=>unit.questionIds.every(id=>ids.includes(id))));
 const retained=activePlanUnits(installed.units,activeIds,new Set([old[0].id]));
 assert(retained.some(unit=>JSON.stringify(unit.questionIds)===JSON.stringify(old.map(q=>q.id))));
 const attempts=[{id:'historical-first',qid:old[0].id,selected:(old[0].correctIndex+1)%old[0].options.length,correct:false,seconds:7,createdAt:'2026-12-01T00:00:00.000Z'}];
 for(const intent of ['wrong','review']){
  const result=selectPractice(practicePoolForIntent(all,active,intent),attempts,{intent,part:4,targetCount:1},Date.parse('2026-12-03T00:00:00Z'));
  assert.equal(result.kind,'queue');assert.deepEqual(plain(result.questions),old);
 }
});

test('real saved workflow reopens the old answer byte-for-byte and grades a new edition independently',async()=>{
 const facts=new Map(),versions=[],factory=new IDBFactory();
 const options={scope:{kind:'web-owner',ownerId:'active-edition-test'},timezone:'Asia/Shanghai',factory,name:'active-edition',
  now:()=>new Date('2026-12-03T00:00:00Z'),legacy:{addAttempt(value,version){facts.set(value.id,plain(value));versions.push(version);return true;},
  readAttempt:id=>facts.get(id),addCheckin(){assert.fail('no settlement');},readCheckin:()=>undefined}};
 let current=await workflow.createPracticeWorkflow({...options,questions:before});
 const started=await current.start(old,{unitIds:practiceUnits(old).map(unit=>unit.id)});assert.equal(started.status,'started');
 assert.equal((await current.submit(started.sessionId,old[0].correctIndex,7,0)).status,'applied');
 const saved=(await current.readProjection()).sessions[0],factBytes=JSON.stringify([...facts]);current.close();
 current=await workflow.createPracticeWorkflow({...options,questions:all,compatibleQuestionCatalogs:[before,all]});
 const restored=(await current.readProjection()).sessions[0];assert.equal(restored.integrityError,null);
 assert.equal(restored.catalogVersion,saved.catalogVersion);assert.deepEqual(plain(restored.queue),plain(saved.queue));
 assert.deepEqual(plain(restored.steps),plain(saved.steps));assert.equal(JSON.stringify([...facts]),factBytes);
 assert.equal((await current.resume(started.sessionId)).status,'restored');
 const active=activePracticeQuestions(all,ids),selection=selectPractice(active,[],{intent:'custom',part:4,targetCount:1});
 const next=await current.start(selection.questions,{unitIds:selection.unitIds,mode:'new'});assert.equal(next.status,'started');
 assert.equal((await current.submit(next.sessionId,revised[0].correctIndex,9,0)).status,'applied');
 assert.equal(facts.size,2);assert.equal(JSON.stringify([...facts].slice(0,1)),factBytes);assert.notEqual(versions[0],versions[1]);
 assert.deepEqual([...facts.values()].map(f=>f.correct),[true,true]);current.close();
});
