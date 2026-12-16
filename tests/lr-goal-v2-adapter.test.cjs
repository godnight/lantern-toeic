const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {IDBFactory}=require('fake-indexeddb');
const loader=require('./helpers/actual-source-loader.cjs').createSourceLoader({root:path.resolve(__dirname,'..')});
const {buildLrGoalV2,addLrTrialSlotV2}=loader.load('lib/lr-goal-v2.ts'),{admitLrUnitsV2,currentLrTaskV2,installedLrUnitsV2}=loader.load('lib/lr-goal-v2-adapter.ts');
const {practiceCatalogIdentity}=loader.load('lib/practice-catalog-identity.ts');
const {createPracticeWorkflow}=loader.load('lib/practice-workflow.ts');
const plain=x=>JSON.parse(JSON.stringify(x));
const question=(id,part,groupId)=>({id,part,...(groupId?{groupId}:{}),title:id,prompt:'Synthetic internally authored fixture.',options:['A','B','C','D'],correctIndex:0,explanation:'A',evidence:'A',skill:'details',difficulty:'basic'});
const questions=Array.from({length:12},(_,i)=>[question(`q${i}a`,i%2?7:3,'group'+i),question(`q${i}b`,i%2?7:3,'group'+i)]).flat();
const ledger=()=>Array.from({length:12},(_,i)=>({unitId:`${i%2?7:3}:group${i}`,catalogIdentity:practiceCatalogIdentity(questions),questionIds:[`q${i}a`,`q${i}b`],rightsRef:'synthetic-fixture-only',humanReviewed:true,publishAllowed:true}));
const goal={target:600,startDate:'2026-11-26',examDate:'2027-02-18',slots:[1,2,3,4,5].map(weekday=>({id:'s'+weekday,weekday,minutes:30}))};
const context=()=>({today:'2026-11-26',units:admitLrUnitsV2(questions,ledger())});
test('installed practice identity is opt-in and never upgrades public or human clearance',()=>{
 const installed=installedLrUnitsV2(questions,[questions]);assert(installed.units.every(u=>u.clearance==='unknown'&&!u.rightsRef));
 const publicPlan=buildLrGoalV2(goal,{today:'2026-11-26',units:installed.units});assert.equal(publicPlan.firstWeek.flatMap(row=>row.tasks).filter(t=>t.kind==='practice').length,0);
 const localPlan=buildLrGoalV2(goal,{today:'2026-11-26',units:installed.units,usage:'installed-candidate',installedCatalogIdentity:installed.identity});assert(localPlan.firstWeek.flatMap(row=>row.tasks).some(t=>t.kind==='practice'));
 const changed=plain(questions);changed[0].prompt+=' changed';assert.throws(()=>installedLrUnitsV2(changed,[questions]));
 const mismatch=buildLrGoalV2(goal,{today:'2026-11-26',units:installed.units,usage:'installed-candidate',installedCatalogIdentity:'practice-v1:'+'a'.repeat(64)});assert.equal(mismatch.firstWeek.flatMap(row=>row.tasks).filter(t=>t.kind==='practice').length,0);
});
test('today remaining words do not erase future original learning-day quotas or populate rest days',()=>{
 const slots=[1,2,3,4,5,6,7].map(weekday=>({id:'s'+weekday,weekday,minutes:30}));
 const c={...context(),existingWordPlan:{dailyNew:12,weekdays:[1,3,5],todayRemaining:0}},snapshot=JSON.stringify(c);
 const plan=buildLrGoalV2({...goal,slots},c),words=Object.fromEntries(plan.firstWeek.map(row=>[row.date,row.tasks.filter(t=>t.kind==='words').reduce((n,t)=>n+t.count,0)]));
 assert.equal(words['2026-11-26'],0);assert.equal(words['2026-11-27'],12);assert.equal(words['2026-11-28'],0);assert.equal(words['2026-11-29'],0);assert.equal(words['2026-11-30'],12);assert.equal(JSON.stringify(c),snapshot);
});
test('whole catalogue clearance binds content and full ordered queues; empty ledger never becomes approved',()=>{
 assert.equal(admitLrUnitsV2(questions,[]).filter(u=>u.clearance==='approved').length,0);
 assert.throws(()=>admitLrUnitsV2(questions,[{...ledger()[0],questionIds:['q0a']}]));
 const changed=plain(questions);changed[0].prompt+=' changed';assert.throws(()=>admitLrUnitsV2(changed,ledger()));
 const notReviewed=ledger();notReviewed[0].humanReviewed=false;assert.equal(admitLrUnitsV2(questions,notReviewed)[0].clearance,'unknown');
});
test('actual click boundary recomputes completed records and refuses a stale preview task',()=>{
 const c=context(),plan=buildLrGoalV2(goal,c),row=plan.firstWeek.find(row=>row.tasks.some(t=>t.kind==='practice')),task=row.tasks.find(t=>t.kind==='practice');
 assert(currentLrTaskV2(goal,c,task.id,row.date,row.id));
 assert.equal(currentLrTaskV2(goal,{...c,completedQuestionIds:task.questionIds},task.id,row.date,row.id),null);
});
test('fixed date urgency changes risk; advancing the date does not restart the 12-week route',()=>{
 const c={...context(),evidence:[{id:'score',assessedOn:'2026-11-25',kind:'official-report',reference:'checked-synthetic',verification:'verified',listening:225,reading:175}]};
 assert.equal(buildLrGoalV2({...goal,examDate:'2026-12-05'},c).recommendation.risk,'fixed-deadline-tight');
 const later=buildLrGoalV2(goal,{...c,today:'2026-12-10'});assert.equal(later.roadmap.length,12);assert.equal(later.roadmap[0].elapsed,true);assert.equal(later.roadmap[0].start,goal.startDate);
});
test('explicit extra time increases executable work when material exists, never doubles same-day words, and expires after two weeks',()=>{
 const c={today:'2026-11-26',units:Array.from({length:40},(_,i)=>({id:'extra-unit-'+i,part:i%2?7:3,questionIds:['extra-'+i+'a','extra-'+i+'b'],minutes:4,skills:[],clearance:'approved',rightsRef:'synthetic-fixture-only'}))};
 const snapshot=JSON.stringify(c),before=buildLrGoalV2(goal,c),extra=addLrTrialSlotV2(goal,c,30),after=buildLrGoalV2(extra,c);
 assert(after.firstWeek.reduce((n,r)=>n+r.plannedMinutes,0)>before.firstWeek.reduce((n,r)=>n+r.plannedMinutes,0));
 assert.equal(after.recommendation.min,before.recommendation.min,'no efficacy claim or automatic change to the base recommendation');
 const wordsByDate={};for(const row of after.firstWeek)wordsByDate[row.date]=(wordsByDate[row.date]||0)+row.tasks.filter(t=>t.kind==='words').reduce((n,t)=>n+t.count,0);
 assert(Object.values(wordsByDate).every(n=>n<=5));assert.equal(extra.examDate,goal.examDate);assert.equal(extra.target,goal.target);assert.equal(JSON.stringify(c),snapshot);
 assert.equal(buildLrGoalV2(extra,{...c,today:'2026-12-10'}).recommendation.explicitTrialExtra,0);
});
test('generated queue enters real practice service; stable retry/reopen preserve old answer and another owner stays empty',async t=>{
 const factory=new IDBFactory(),attempts=new Map(),checkins=new Map(),scope={kind:'web-owner',ownerId:'synthetic-plan-A'};
 const legacy={addAttempt:a=>{attempts.set(a.id,plain(a));return true;},addCheckin:c=>{checkins.set(c.id,plain(c));return true;},readAttempt:id=>attempts.get(id),readCheckin:id=>checkins.get(id)};
 const open=scope=>createPracticeWorkflow({scope,questions,timezone:'Asia/Shanghai',factory,name:'lr-v2-isolated',legacy,now:()=>new Date('2026-11-26T12:00:00Z')});
 let service=await open(scope);t.after(()=>service.close());
 const old=await service.start(questions.slice(0,2),{unitIds:['group:3:group0'],mode:'new',requestId:randomUUID()});
 assert.equal((await service.submit(old.sessionId,0,17,0)).status,'applied');assert.equal((await service.next(old.sessionId,0)).status,'applied');
 const before=plain(await service.readProjection()),oldRow=before.sessions.find(s=>s.id===old.sessionId);
 const c={...context(),activeSessions:[{id:old.sessionId,questionIds:oldRow.questionIds,remainingMinutes:2}],completedQuestionIds:['q0a'],dueUnitIds:['3:group0'],dueCards:[{id:'due-card-a',minutes:1}]};
 const plan=buildLrGoalV2(goal,c);assert.deepEqual(plain(await service.readProjection()),before,'planning is read-only');
 const task=plan.firstWeek.flatMap(r=>r.tasks).find(t=>t.kind==='practice'),queue=questions.filter(q=>task.questionIds.includes(q.id));assert.equal(queue.length,task.questionIds.length);
 const requestId=randomUUID(),options={unitIds:[...new Set(queue.map(q=>`group:${q.part}:${q.groupId}`))],mode:'new',requestId};
 const first=await service.start(queue,options),retry=await service.start(queue,options);assert.equal(first.sessionId,retry.sessionId);
 service.close();service=await open(scope);const reopened=plain(await service.readProjection());assert.equal(reopened.sessions.length,2);
 assert.deepEqual(reopened.sessions.find(s=>s.id===oldRow.id),oldRow);assert.equal(attempts.size,1);assert.equal(checkins.size,0);
 const other=await open({kind:'web-owner',ownerId:'synthetic-plan-B'});try{assert.equal((await other.readProjection()).sessions.length,0);}finally{other.close();}
});
