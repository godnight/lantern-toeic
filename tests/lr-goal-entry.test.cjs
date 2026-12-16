'use strict';
// Actual source component events + actual local IDB and workflow services.
// No browser, ArkWeb, native bridge, production account or learning-effect claim.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {IDBFactory}=require('fake-indexeddb');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const {root,plain,tick,nodes,text,deferred,questions,entryHarness,workspaceDeclarations,rows,hookRenderer}=require('./helpers/lr-entry-harness.cjs');
const today='2026-11-26',date='2027-02-18',DB='lantern-lr-goal-v2',V1='lantern-personal-plan-v1';
const goal=(target=600)=>({target,examDate:date});
const fill=(h,target=600)=>{h.change('听读目标分',String(target));h.change('固定考试日',date);};
test('a retained save callback cannot write through the new owner or a renewed same-owner lease',async t=>{
 for(const owner of ['synthetic-B','synthetic-A']){const h=entryHarness();t.after(()=>h.unmount());await h.ready();const staleSave=h.getController().save;
  h.switchOwner(owner);await h.ready();assert.equal((await staleSave(goal(650))).status,'blocked');assert.deepEqual(await rows(h.factory,DB,'plans'),[]);assert.deepEqual(await rows(h.factory,DB,'receipts'),[]);assert.equal(h.getController().value,null);
 }
});
function pureLoader(){return createSourceLoader({root});}
function v1Plan(loader){return loader.load('lib/personalized-plan.ts').preparePersonalPlan(null,{lr:{enabled:true,target:650,deadline:{kind:'date',date:'2027-03-01'}},speaking:{enabled:true,target:130,deadline:{kind:'cycle',weeks:6,startDate:today}},minutes:90,weekdays:[1,2,3,4,5,6,7],diagnostic:'skipped'},today);}

test('actual entry + useLrGoalV2 save only target/date durably and restore after component/store close and reopen',async t=>{
 const factory=new IDBFactory(),h=entryHarness({factory});t.after(()=>h.unmount());await h.ready();
 assert.equal(h.field('听读目标分').props.value,0);assert.equal(h.field('固定考试日').props.value,'');
 const required=nodes(h.tree,node=>node.type==='input'&&node.props.required===true).map(node=>node.props['aria-label']);assert.deepEqual(required,['听读目标分','固定考试日']);
 fill(h);const saving=h.submit();assert.equal(h.calls.practice.length,0);await saving;await h.until(()=>h.getController().value?.goal.target===600);
 assert.match(h.text,/听读计划已保存/);assert.match(h.text,/待摸底/);assert.match(h.text,/完整校准测评暂未开放/);
 const stored=await rows(factory,DB,'plans');assert.equal(stored.length,1);assert.equal(stored[0].scope,'web:synthetic-A');assert.deepEqual(stored[0].value.goal,{...goal(),startDate:today});assert.deepEqual(stored[0].value.selfReports,[]);
 assert.equal((await rows(factory,DB,'receipts')).length,1);assert(h.events.some(event=>event.kind==='save-durable'&&event.status==='committed'));
 h.unmount();await tick();const reopened=entryHarness({factory});t.after(()=>reopened.unmount());await reopened.ready();
 assert.equal(reopened.field('听读目标分').props.value,600);assert.equal(reopened.field('固定考试日').props.value,date);assert.equal(reopened.getController().value.revision,1);assert.equal(reopened.events.length,0,'Reopening reads without issuing a save');assert.equal(reopened.calls.practice.length,0);
});

test('V1 configuration requires explicit adoption as a draft and V2 never opens a V1 write or overwrites oral settings',async t=>{
 const factory=new IDBFactory(),loader=pureLoader(),original=v1Plan(loader),legacyStore=loader.load('lib/personal-plan-store.ts').createPersonalPlanStore(factory);
 await legacyStore.save('web:synthetic-A',original,0,()=>true);await legacyStore.close();const before=await rows(factory,V1,'plans');
 const h=entryHarness({factory,legacy:plain(original)});t.after(()=>h.unmount());await h.ready();
 assert.equal(h.field('听读目标分').props.value,0,'V1 is not silently converted into the V2 user goal');assert.equal(h.field('固定考试日').props.value,'');assert.equal((await rows(factory,DB,'plans')).length,0);
 h.click('沿用原听读目标');assert.equal(h.field('听读目标分').props.value,650);assert.equal(h.field('固定考试日').props.value,'2027-03-01');assert.equal((await rows(factory,DB,'plans')).length,0,'Adopting a draft is not a save');
 h.change('听读目标分','600');h.change('固定考试日',date);await h.submit();await h.until(()=>h.getController().value!==null);
 assert.deepEqual(await rows(factory,V1,'plans'),before);assert.deepEqual(h.live.legacy,plain(original));assert.equal(h.live.legacy.speaking.target,130);assert.equal(h.live.legacy.minutes,90);assert.equal(h.calls.practice.length,0);
});

test('oralOnly hides old LR rows while retaining the same actual V1 oral allocation, queue and action',()=>{
 const renderer=hookRenderer(),loader=createSourceLoader({root,imports:{'react/jsx-runtime':{jsx:renderer.jsx,jsxs:renderer.jsx,Fragment:'fragment'}}});
 const {PersonalJourney}=loader.load('app/learn/personalized-journey.tsx'),{personalizedDay}=loader.load('lib/personalized-plan.ts'),plan=v1Plan(loader),input={today,questions:questions(),attemptedIds:[],doneTodayIds:[],dueIds:[],activeIds:[],activeRemaining:0,dueWords:0,newWords:10,spentMinutes:0,promptIds:['synthetic-oral-1','synthetic-oral-2']},snapshot=plain({plan,input}),spoken=[];
 const props={plan,input,ready:true,error:'',onPlan(){},onWords(){},onReview(){},onPractice(){},onSpeaking:id=>spoken.push(id)},normal=PersonalJourney(props),oral=PersonalJourney({...props,oralOnly:true});
 const button=(tree,label)=>nodes(tree,node=>node.type==='button'&&text(node)===label)[0],day=personalizedDay(plan,input);
 for(const label of ['开始今日听力','开始今日阅读','打开背词','查看到期复习'])assert.equal(button(oral,label),undefined);
 assert.equal(button(oral,'开始今日口语').props.disabled,button(normal,'开始今日口语').props.disabled);assert.equal(button(oral,'开始今日口语').props.disabled,false);button(oral,'开始今日口语').props.onClick();assert.deepEqual(spoken,[day.speakingIds[0]]);
 assert.match(text(oral),new RegExp('本次预留 '+day.allocation.speaking+' 分钟'));assert.deepEqual(plain({plan,input}),snapshot);assert.deepEqual(plain(personalizedDay(plan,input)),plain(day));
});

test('practice waits for the actual durable save, carries a complete installed group and never starts on an in-flight save',async t=>{
 const gate=deferred(),h=entryHarness({beforeSave:()=>gate.promise});t.after(()=>h.unmount());await h.ready();fill(h);
 h.click('开始此组');await h.until(()=>h.events.some(event=>event.kind==='save-enter'));
 assert.equal(h.getController().busy,true);assert.equal(h.calls.practice.length,0);assert.equal((await rows(h.factory,DB,'plans')).length,0);assert.equal(h.button('开始此组').props.disabled,true);
 gate.resolve();await h.until(()=>h.calls.practice.length===1);const call=h.calls.practice[0];assert.equal(call.ids.length,3);assert.match(call.requestId,/^[a-f0-9-]{36}$/);
 const {practiceUnits}=h.loader.load('lib/practice-selection.ts');assert(practiceUnits(h.sourceQuestions).some(unit=>JSON.stringify(unit.questions.map(question=>question.id))===JSON.stringify(call.ids)));
 assert(h.events.findIndex(event=>event.kind==='save-durable')<h.events.findIndex(event=>event.kind==='practice'));assert.equal((await rows(h.factory,DB,'plans'))[0].value.goal.target,600);
});

test('a storage result left pending does not start practice; explicit retry uses the same durable-save intent',async t=>{
 let attempts=0;const h=entryHarness({beforeSave:()=>{if(++attempts===1)throw Error('Synthetic write availability failure');}});t.after(()=>h.unmount());await h.ready();fill(h);
 h.click('开始此组');await h.until(()=>!h.getController().busy&&h.events.some(event=>event.kind==='save-enter'));await h.flush();
 assert.equal(h.calls.practice.length,0);assert.equal((await rows(h.factory,DB,'plans')).length,0);assert.match(h.text,/尚未确认|Synthetic write availability failure/);
 h.click('开始此组');await h.until(()=>h.calls.practice.length===1);
 const writes=h.events.filter(event=>event.kind==='save-enter');assert.equal(writes.length,2);assert.equal(writes[0].requestId,writes[1].requestId);assert.equal((await rows(h.factory,DB,'receipts')).length,1);assert.equal(h.getController().value.revision,1);
});

test('actual hook owner switch invalidates old callbacks and aborts a pending A save before B can receive state',async t=>{
 const gate=deferred(),h=entryHarness({beforeSave:()=>gate.promise});t.after(()=>h.unmount());await h.ready();fill(h);
 const stale=h.button('开始此组');stale.props.onClick();h.render();await h.until(()=>h.events.some(event=>event.kind==='save-enter'));
 h.switchOwner('synthetic-B');gate.resolve();await h.ready();await h.flush();stale.props.onClick();await h.flush();
 assert.equal(h.calls.practice.length,0);assert.equal(h.getController().scopeKey,'web:synthetic-B');assert.equal(h.getController().value,null);assert.equal(h.field('听读目标分').props.value,0);assert.equal(h.field('固定考试日').props.value,'');assert.deepEqual(await rows(h.factory,DB,'plans'),[]);assert.deepEqual(await rows(h.factory,DB,'receipts'),[]);
});

test('A, B and native hook scopes restore only their own saved targets and revocation blocks entry events',async t=>{
 const factory=new IDBFactory(),h=entryHarness({factory});t.after(()=>h.unmount());await h.ready();fill(h);await h.submit();await h.until(()=>!!h.getController().value);
 h.switchOwner('synthetic-B');await h.ready();assert.equal(h.getController().value,null);fill(h,650);await h.submit();await h.until(()=>h.getController().value?.goal.target===650);
 h.switchOwner('synthetic-A');await h.ready();assert.equal(h.getController().value.goal.target,600);const stale=h.button('开始此组');h.revoke();stale.props.onClick();await h.flush();assert.equal(h.calls.practice.length,0);assert.equal(h.getController().ready,false);
 const native=entryHarness({factory,live:{platform:'native'}});t.after(()=>native.unmount());await native.ready();assert.equal(native.getController().value,null);assert.equal(native.field('听读目标分').props.value,0);assert.equal((await rows(factory,DB,'plans')).length,2);
});

async function practiceSetup(factory,sourceQuestions,options={}){
 const loader=pureLoader(),facts={attempts:new Map(),checkins:new Map()},scope={kind:'web-owner',ownerId:'synthetic-A'},name='lr-entry-synthetic-practice';
 const legacy={addAttempt:value=>{facts.attempts.set(value.id,plain(value));return true;},readAttempt:id=>facts.attempts.get(id),addCheckin:value=>{facts.checkins.set(value.id,plain(value));return true;},readCheckin:id=>facts.checkins.get(id)};
 const create=()=>loader.load('lib/practice-workflow.ts').createPracticeWorkflow({scope,questions:sourceQuestions,timezone:'UTC',factory,name,legacy,now:()=>new Date(today+'T12:00:00Z'),...options});
 return {loader,facts,legacy,create,value:await create(),scopeKey:loader.load('lib/learning-domain-repository.ts').workflowScopeKey(scope)};
}

test('actual PersistentEntry enters the authored Workspace port and real durable complete-group workflow; saved answers resume intact',async t=>{
 const factory=new IDBFactory(),sourceQuestions=questions(),service=await practiceSetup(factory,sourceQuestions),gate=deferred();let running=service.value,closes=0,remembered=0;const calls=[];
 t.after(()=>running.close());const workflow={scopeKey:service.scopeKey,busy:false,sessions:[],start:async(queue,options)=>{calls.push({queue:plain(queue),options:plain(options)});await gate.promise;const result=await running.start(queue,options);workflow.sessions=(await running.readProjection()).sessions;return result;},resume:async id=>running.resume(id)};
 let h;const lrCurrent={current:{scopeKey:'web:synthetic-A',practiceScopeKey:workflow.scopeKey,canAccess:()=>true,ready:true,context:{today},attemptedIds:['l10a']}};
 const ports=workspaceDeclarations(['lrOutcome','startLrPractice','continueLrPractice'],{lrPlan:{scopeKey:'web:synthetic-A'},practiceWorkflow:workflow,lrCurrent,questions:sourceQuestions,questionById:new Map(sourceQuestions.map(question=>[question.id,question])),practiceUnits:service.loader.load('lib/practice-selection.ts').practiceUnits,rememberPracticeOrigin:()=>remembered++,planReturnFocus:{current:{element:null}},setPlanRoute:value=>{assert.equal(value,null);closes++;}});
 h=entryHarness({factory,questions:sourceQuestions,onPractice:ports.startLrPractice});t.after(()=>h.unmount());await h.ready();fill(h);h.click('开始此组');await h.until(()=>calls.length===1);
 assert.equal(closes,0,'Workspace waits for actual original start rather than void-launching');assert.equal((await running.readProjection()).sessions.length,0);assert.equal(remembered,1);assert.equal(calls[0].options.requestId,h.calls.practice[0].requestId);assert.deepEqual(calls[0].options.initialSeenQids,['l10a']);assert.equal(calls[0].options.mode,'new');assert.equal(calls[0].options.task.origin.kind,'daily');assert.equal(calls[0].options.task.origin.collection,'lr-goal-v2');
 gate.resolve();await h.until(()=>closes===1);let projection=await running.readProjection(),session=projection.sessions[0];assert.equal(projection.sessions.length,1);assert.deepEqual(plain(session.questionIds),h.calls.practice[0].ids);assert.equal(session.questionIds.length,3);assert.equal(session.unitIds.length,1);assert.equal(service.facts.attempts.size,0,'Start does not synthesize completed answers');
 assert.equal((await running.submit(session.id,0,17,0)).status,'applied');assert.equal((await running.next(session.id,0)).status,'applied');const savedAttempt=plain([...service.facts.attempts.values()][0]);running.close();running=await service.create();workflow.sessions=(await running.readProjection()).sessions;
 const result=await ports.continueLrPractice(session.id);assert.equal(result.status,'applied');assert.equal(closes,2);session=(await running.readProjection()).sessions[0];assert.equal(session.cursor,1);assert.equal(session.steps[0].choice,0);assert.deepEqual(plain(session.steps[0].attempt),savedAttempt);assert.equal(service.facts.attempts.size,1);
 const previous=calls.length;assert.equal((await ports.startLrPractice([session.questionIds[0]],'00000000-0000-4000-8000-000000000099')).status,'blocked');assert.equal(calls.length,previous,'Incomplete authored group never reaches original workflow');
 lrCurrent.current.scopeKey='web:synthetic-B';assert.equal((await ports.continueLrPractice(session.id)).status,'blocked');assert.equal((await ports.startLrPractice(session.questionIds,'00000000-0000-4000-8000-000000000098')).status,'blocked');assert.equal(calls.length,previous);assert.equal(closes,2);
});

test('authored Workspace context retains all active IDs, avoids overlapping new tasks and preserves due whole groups',()=>{
 const loader=pureLoader(),sourceQuestions=questions(),installed=loader.load('lib/lr-goal-v2-adapter.ts').installedLrUnitsV2(sourceQuestions,[sourceQuestions]),group=installed.units.find(unit=>unit.part===3),other=installed.units.filter(unit=>unit.part===3)[1];
 const active=(id,ids)=>({id,questionIds:ids,steps:ids.map(()=>({status:'unanswered'})),integrityError:null,status:'active'}),pendingPractice=[active('synthetic-existing-1',group.questionIds),active('synthetic-existing-overlap',group.questionIds),active('synthetic-existing-2',other.questionIds)],due=[{qid:'r9a'}],data={attempts:[{qid:'r10a'}]},before=plain({pendingPractice,due,data});
 const extracted=workspaceDeclarations(['lrDueIds','lrActiveIds','lrSelectedActiveIds','lrActiveSessions','lrContext'],{lrExamRows:[],pendingPractice,due,data,today,installedLrCatalog:installed,lrSpentMinutes:{},vocabularyWorkflow:{projection:null},practiceWorkflow:{sessions:pendingPractice}}),context=extracted.lrContext;
 assert.equal(context.activeSessions.length,2);assert.deepEqual([...new Set(context.activeSessions.flatMap(session=>session.questionIds))].sort(),[...group.questionIds,...other.questionIds].sort());for(const id of [...group.questionIds,...other.questionIds])assert(context.attemptedQuestionIds.includes(id));assert(context.dueUnitIds.includes(installed.units.find(unit=>unit.questionIds.includes('r9a')).id));
 const plan=loader.load('lib/lr-goal-v2.ts').buildLrGoalV2(goal(),context),newIds=plan.firstWeek.flatMap(row=>row.tasks.filter(task=>task.kind==='practice').flatMap(task=>task.questionIds));
 assert(newIds.length>0);assert.equal(new Set(newIds).size,newIds.length);assert(newIds.every(id=>!context.attemptedQuestionIds.includes(id)));assert.deepEqual(plain({pendingPractice,due,data}),before);assert.deepEqual(plain(context.evidence),[]);assert.deepEqual(plain(context.calibrations),[]);assert.deepEqual(plain(context.diagnostics),[]);
});

test('static wire checks cover discoverable formal entries, saved-only Today summary and documented unconnected trusted remeasurement',()=>{
 const workspace=fs.readFileSync(path.join(root,'app/study-workspace.tsx'),'utf8'),dialog=fs.readFileSync(path.join(root,'app/learn/learning-plan.tsx'),'utf8'),entry=fs.readFileSync(path.join(root,'app/learn/lr-goal-persistent-entry.tsx'),'utf8');
 assert(workspace.indexOf('const today=')<workspace.indexOf('const lrPlan=useLrGoalV2('));assert.match(workspace,/useLrGoalV2\(owner,accountAccess,today,nativeMode\?'native':'web'\)/);assert.match(workspace,/onPractice=\{startLrPractice\} onContinue=\{continueLrPractice\}/);assert.match(workspace,/lrEntry=\{lrEntry\} lrPlan=\{lrPlan\}/);assert.match(workspace,/oralOnly=\{!!lrPlan.value\}/);assert.match(workspace,/openLearningPlan\('lr'\)/);assert.match(workspace,/usage:'installed-candidate'/);
 assert.match(dialog,/LearningPlanPage=.*\|'lr'/);assert.match(dialog,/onLr=\{\(\)=>openEditor\('lr'\)\}/);assert.match(dialog,/cloneElement\(lrEntry,\{backRef:editorBack,onLeave:leaveEditor,onPendingChange:setPending\}\)/);
 const panel=fs.readFileSync(path.join(root,'app/learn/lr-goal-v2.tsx'),'utf8');assert.match(panel,/完整校准测评暂未开放/);assert.match(panel,/成绩已记下，核实后用于调整计划/);assert.doesNotMatch(entry,/verification:\s*['"]verified['"]/);
});

test('actual entry Back preserves a dirty draft for continued editing and requires explicit abandonment without saving',async t=>{
 const h=entryHarness();t.after(()=>h.unmount());await h.ready();fill(h);h.backRef.current();h.render();
 assert.equal(h.calls.leave,0);assert.match(h.text,/尚未提交的修改将被放弃/);assert.equal((await rows(h.factory,DB,'plans')).length,0);
 h.click('继续编辑');assert.equal(h.field('听读目标分').props.value,600);assert.equal(h.field('固定考试日').props.value,date);assert.doesNotMatch(h.text,/尚未提交的修改将被放弃/);
 h.backRef.current();h.render();h.click('放弃修改');assert.equal(h.calls.leave,1);assert.equal(h.events.filter(event=>event.kind==='save-enter').length,0);assert.equal(h.calls.practice.length,0);
});

test('optional scores survive actual save/reopen only as unverified self-report and do not become a trusted remeasurement',async t=>{
 const factory=new IDBFactory(),h=entryHarness({factory});t.after(()=>h.unmount());await h.ready();fill(h);h.change('听力分数','320');h.change('阅读分数','280');h.change('成绩日期','2026-11-20');h.click('记下成绩');await h.submit();await h.until(()=>!!h.getController().value);
 let stored=(await rows(factory,DB,'plans'))[0].value;assert.equal(stored.selfReports.length,1);assert.equal(stored.selfReports[0].kind,'self-report');assert.equal(stored.selfReports[0].verification,'unverified');assert.equal(stored.selfReports[0].listening,320);assert.equal(stored.selfReports[0].reading,280);assert.match(h.text,/待摸底/);assert.doesNotMatch(h.text,/已核成绩：听力 320/);
 h.unmount();await tick();const reopened=entryHarness({factory});t.after(()=>reopened.unmount());await reopened.ready();stored=reopened.getController().value;assert.equal(stored.selfReports[0].verification,'unverified');assert.match(reopened.text,/待摸底/);assert.match(reopened.text,/完整校准测评暂未开放/);assert.doesNotMatch(reopened.text,/已核成绩：听力 320/);
});

test('15s component watchdog preserves the draft and unlocks explicit uncertain exit; late durability cannot close again',async t=>{
 const gate=deferred(),h=entryHarness({fakeTimers:true,beforeSave:()=>gate.promise});t.after(()=>h.unmount());await h.ready();fill(h);const saving=h.submit();await h.until(()=>h.events.some(event=>event.kind==='save-enter'));
 assert.equal(h.getController().busy,true);assert.equal(h.button('返回学习计划').props.disabled,true);assert.equal(h.calls.leave,0);
 assert.equal(h.fireTimers(15000),1,'Execute the actual 15s acknowledgement timer without wall-clock sleep');await saving;await h.flush();
 assert.equal(h.getController().busy,true,'Underlying store remains pending; timeout does not cancel a write');assert.equal(h.field('听读目标分').props.value,600);assert.equal(h.field('固定考试日').props.value,date);assert.match(h.text,/保存尚未确认/);assert.equal(h.button('返回学习计划').props.disabled,false);
 h.backRef.current();h.render();assert.match(h.text,/保存已尝试，结果可能尚未确认/);assert.match(h.text,/离开不会撤销已发操作/);h.click('继续核对');assert.equal(h.calls.leave,0);assert.equal(h.field('听读目标分').props.value,600);
 h.backRef.current();h.render();h.click('仍返回');assert.equal(h.calls.leave,1,'An explicit uncertain exit is available while controller.busy remains true');
 gate.resolve();await h.until(()=>h.getController().value?.goal.target===600);await h.flush();assert.equal(h.calls.leave,1,'A late successful write must not issue another leave/close event');assert.equal(h.calls.practice.length,0);assert.equal(h.getController().scopeKey,'web:synthetic-A');assert.equal(h.field('听读目标分').props.value,600);assert.equal((await rows(h.factory,DB,'plans'))[0].value.goal.target,600);
});

test('failed refresh leaves controller unreadable but retains the actual loaded planner draft and can recover without losing inputs',async t=>{
 let readFailure=false;const h=entryHarness({beforeRead:()=>{if(readFailure)throw Error('Synthetic isolated read failure');}});t.after(()=>h.unmount());await h.ready();fill(h,650);h.change('听力分数','300');h.change('阅读分数','250');
 readFailure=true;h.click('刷新已保存计划');await h.until(()=>h.getController().ready===false&&!!h.getController().error);assert.match(h.text,/Synthetic isolated read failure/);
 assert.equal(h.field('听读目标分').props.value,650);assert.equal(h.field('固定考试日').props.value,date);assert.equal(h.field('听力分数').props.value,'300');assert.equal(h.field('阅读分数').props.value,'250');
 h.click('开始此组');await h.flush();assert.equal(h.calls.practice.length,0,'Unreadable controller cannot confirm persistence and therefore cannot open practice');assert.equal((await rows(h.factory,DB,'plans')).length,0);
 readFailure=false;h.click('刷新已保存计划');await h.ready();assert.equal(h.field('听读目标分').props.value,650);assert.equal(h.field('固定考试日').props.value,date);assert.equal(h.field('听力分数').props.value,'300');assert.equal(h.field('阅读分数').props.value,'250');assert.equal(h.getController().value,null);assert.equal(h.calls.practice.length,0);
});
