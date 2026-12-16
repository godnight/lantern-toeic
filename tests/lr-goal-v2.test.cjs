'use strict';
// Synthetic, in-memory regression of the actual V2 source. No UI, network or user store.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const loader=require('./helpers/actual-source-loader.cjs').createSourceLoader({root:path.resolve(__dirname,'..')});
const {buildLrGoalV2,addLrTrialSlotV2,LR_MODEL_V2}=loader.load('lib/lr-goal-v2.ts');
const plain=x=>JSON.parse(JSON.stringify(x));
const today='2026-11-26',formHash='a'.repeat(64);
const goal=patch=>({target:600,startDate:today,examDate:'2027-02-18',slots:[1,2,3,4,5].map(weekday=>({id:'slot-'+weekday,weekday,minutes:30})),...patch});
const official=(listening=310,reading=270,patch={})=>({id:'official-near',assessedOn:'2026-11-24',kind:'official-report',reference:'synthetic-verified-report-1',verification:'verified',listening,reading,...patch});
const calibration=(patch={})=>({id:'synthetic-form-a',version:'cal-v1',formSha256:formHash,rightsRef:'synthetic-test-permission-only',validUntil:'2027-12-31',...patch});
const mock=(patch={})=>({id:'mock-a',assessedOn:'2026-11-25',kind:'calibrated-mock',reference:'synthetic-proctored-attempt-a',verification:'verified',listening:315,reading:290,mock:{calibrationId:'synthetic-form-a',calibrationVersion:'cal-v1',formSha256:formHash,listeningQuestions:100,readingQuestions:100,listeningSeconds:2700,readingSeconds:4500,independent:true,uninterrupted:true,firstAttempt:true},...patch});
const unit=(id,part=3,n=3,minutes=n*2,patch={})=>({id,part,questionIds:Array.from({length:n},(_,i)=>id+'-q'+(i+1)),minutes,skills:[part<=4?'details':'inference'],clearance:'approved',rightsRef:'synthetic-fixture-only',...patch});
const units=()=>Array.from({length:16},(_,i)=>[unit('l-'+String(i+1).padStart(2,'0'),i%2?4:3),unit('r-'+String(i+1).padStart(2,'0'),i%2?5:7,i%2?1:3)]).flat();
const context=patch=>({today,evidence:[official()],units:units(),...patch});
const tasks=result=>result.firstWeek.flatMap(s=>s.tasks);
const newTasks=result=>tasks(result).filter(t=>t.kind==='practice');
const sum=(a,key)=>a.reduce((n,row)=>n+row[key],0);
const freeze=x=>{if(x&&typeof x==='object'){Object.freeze(x);Object.values(x).forEach(freeze);}return x;};

test('600 / 84 days / five 30-minute slots distinguishes near, large and unknown baselines',()=>{
  const near=buildLrGoalV2(goal(),context()),large=buildLrGoalV2(goal(),context({evidence:[official(225,175)]})),unknown=buildLrGoalV2(goal(),context({evidence:[]}));
  assert.equal(near.assessment.observedTotal,580);assert.equal(near.assessment.band,'near');assert.equal(near.recommendation.min,150);assert.equal(near.recommendation.max,210);assert.equal(near.recommendation.extraMinutesToLowerBound,0);
  assert.equal(large.assessment.observedTotal,400);assert.equal(large.assessment.band,'large');assert.equal(large.recommendation.min,300);assert.equal(large.recommendation.max,420);assert.equal(large.recommendation.extraMinutesToLowerBound,150);assert.equal(large.recommendation.extra30MinuteSessions,5);
  assert.equal(unknown.assessment.baselineStatus,'pending-baseline');assert.equal(unknown.assessment.gap,null);assert.equal(unknown.assessment.observedTotal,null);assert.equal(unknown.recommendation.risk,'unknown-baseline');assert.match(unknown.recommendation.explanation,/暂不能估算达标时间/);
  for(const result of [near,large,unknown]){assert.equal(result.recommendation.availableMinutes,150);assert.equal(result.roadmap.length,12);assert.equal(result.recommendation.kind,'trial-not-attainment-estimate');assert.match(result.model.notice,/不是ETS课时要求/);}
});

test('same baseline with a 650 target re-evaluates workload and component aims instead of changing a title',()=>{
  for(const evidence of [[official()],[official(225,175)],[]]){
    const a=buildLrGoalV2(goal(),context({evidence})),b=buildLrGoalV2(goal({target:650}),context({evidence}));
    assert(b.recommendation.min>a.recommendation.min);assert(b.recommendation.max>a.recommendation.max);assert.notDeepEqual(plain(b.assessment.componentAims),plain(a.assessment.componentAims));
    assert.equal(a.recommendation.availableMinutes,b.recommendation.availableMinutes);
  }
});

test('self-report, unverified, stale, future and incomplete scores remain pending rather than inventing a baseline',()=>{
  const cases=[official(310,270,{kind:'self-report'}),official(310,270,{verification:'unverified'}),official(310,270,{assessedOn:'2026-01-01'}),official(310,270,{assessedOn:'2026-11-27'}),(()=>{const e=official();delete e.reading;return e;})()];
  for(const e of cases){const result=buildLrGoalV2(goal(),context({evidence:[e]}));assert.equal(result.baseline,null);assert.equal(result.assessment.observedTotal,null);assert.equal(result.baselineRejected.length,1);assert(result.firstWeek.length>0,'can still trial practice while pending');}
});

test('a compliant calibrated mock is accepted only with matching source, calibration and independent attempt',()=>{
  const valid=buildLrGoalV2(goal(),context({evidence:[mock()],calibrations:[calibration()]}));assert.equal(valid.baseline.id,'mock-a');assert.equal(valid.assessment.observedTotal,605);
  for(const patch of [{calibrationId:'wrong'},{calibrationVersion:'wrong'},{formSha256:'b'.repeat(64)},{independent:false},{uninterrupted:false},{firstAttempt:false}]){
    const e=mock();Object.assign(e.mock,patch);const result=buildLrGoalV2(goal(),context({evidence:[e],calibrations:[calibration()]}));assert.equal(result.baseline,null);
  }
  const noRegistry=buildLrGoalV2(goal(),context({evidence:[mock()]}));assert.equal(noRegistry.baseline,null);
  const expired=buildLrGoalV2(goal(),context({evidence:[mock()],calibrations:[calibration({validUntil:'2026-11-20'})]}));assert.equal(expired.baseline,null);
  const incomplete=mock();delete incomplete.mock;assert.equal(buildLrGoalV2(goal(),context({evidence:[incomplete],calibrations:[calibration()]})).baseline,null);
});

test('nonstandard mock time and score values fail closed, never converted into a scaled score',()=>{
  const e=mock();e.mock.readingSeconds=4200;assert.throws(()=>buildLrGoalV2(goal(),context({evidence:[e],calibrations:[calibration()]})));
  assert.throws(()=>buildLrGoalV2(goal(),context({evidence:[official(311,270)]})));
  assert.throws(()=>buildLrGoalV2(goal(),context({evidence:[{...official(),total:580}]})),'total is not accepted in place of L/R');
});

test('small first-attempt practice reports skill, pace and unanswered only, never official points',()=>{
  const diagnostic={id:'small-r',assessedOn:today,part:7,skill:'inference',total:8,correct:4,unanswered:2,seconds:700,firstAttempt:true,assisted:false};
  const result=buildLrGoalV2(goal(),context({evidence:[],diagnostics:[diagnostic]}));assert.equal(result.diagnostic.reading.scaledScore,null);assert.equal(result.diagnostic.reading.lowSample,true);assert.equal(result.diagnostic.reading.unanswered,2);assert.equal(result.diagnostic.reading.secondsPerAnswered,117);assert.equal(result.assessment.readingPaceRisk,true);assert.match(result.assessment.priorities[0],/阅读/);assert.equal(result.assessment.baselineStatus,'pending-baseline');
});

test('reading unanswered and slow answered pace change the first-side priority without changing reported scores',()=>{
  const e=official(220,340),base=buildLrGoalV2(goal(),context({evidence:[e]}));assert.match(base.assessment.priorities[0],/听力/);
  for(const patch of [{unanswered:2,seconds:500},{unanswered:0,seconds:1000}]){
    const d={id:'r-pace',assessedOn:today,part:7,skill:'pace',total:10,correct:5,unanswered:0,seconds:500,firstAttempt:true,assisted:false,...patch};
    const result=buildLrGoalV2(goal(),context({evidence:[e],diagnostics:[d]}));assert.equal(result.assessment.readingPaceRisk,true);assert.match(result.assessment.priorities[0],/阅读/);assert.equal(result.assessment.observedTotal,560);assert(newTasks(result)[0].questionIds.every(q=>q.startsWith('r-')));
  }
});

test('repeat, assisted, old or future practice does not inflate current diagnostic evidence',()=>{
  const sample={id:'sample',assessedOn:today,part:7,skill:'pace',total:20,correct:4,unanswered:10,seconds:1800,firstAttempt:true,assisted:false};
  for(const patch of [{firstAttempt:false},{assisted:true},{assessedOn:'2026-09-01'},{assessedOn:'2026-11-27'}]){
    const result=buildLrGoalV2(goal(),context({diagnostics:[{...sample,...patch}]}));assert.equal(result.diagnostic.reading.total,0);assert.equal(result.assessment.readingPaceRisk,false);
  }
});

test('12-week stages and independent checkpoints do not manufacture attainment or a continuous test slot',()=>{
  const result=buildLrGoalV2(goal(),context());assert.deepEqual(result.roadmap.map(w=>w.stage),['核基线与基础','核基线与基础','短板专项','短板专项','短板专项','短板专项','限时整合','限时整合','限时整合','独立校验','独立校验','复习与考前减量']);
  assert.deepEqual(result.roadmap.filter(w=>w.milestone).map(w=>w.week),[4,8,10,12]);assert.equal(result.recommendation.continuousMockGap,90);assert(result.roadmap.filter(w=>w.milestone).every(w=>w.milestone.status==='blocked-no-calibrated-form'));assert.equal(result.assessment.targetEvidence,'not-observed');
  const withForm=buildLrGoalV2(goal(),context({calibrations:[calibration()]}));assert(withForm.roadmap.filter(w=>w.milestone).every(w=>w.milestone.status==='needs-long-slot'));
  const long=buildLrGoalV2(goal({slots:[{id:'long',weekday:1,minutes:150}]}),context({calibrations:[calibration()]}));assert.equal(long.recommendation.continuousMockGap,0);assert(long.roadmap.filter(w=>w.milestone).every(w=>w.milestone.status==='pending-independent-result'));
  const unknown=buildLrGoalV2(goal(),context({evidence:[]}));assert.equal(unknown.roadmap[0].milestone.kind,'baseline');
});

test('time advances within the original fixed-date route rather than restarting week one',()=>{
  const result=buildLrGoalV2(goal(),context({today:'2026-12-10'}));assert.equal(result.roadmap.length,12);assert.equal(result.roadmap[0].start,today);assert.equal(result.roadmap[0].elapsed,true);assert.equal(result.roadmap[1].elapsed,true);assert.equal(result.roadmap[2].elapsed,false);assert.equal(result.roadmap[2].stage,'短板专项');assert.equal(result.goal.examDate,'2027-02-18');
});

test('integer envelopes include actual spent time, whole units and explicit analysis without duplicate new questions',()=>{
  const g=goal({slots:[{id:'thu',weekday:4,minutes:29},{id:'fri',weekday:5,minutes:31},{id:'mon',weekday:1,minutes:32},{id:'tue',weekday:2,minutes:17},{id:'wed',weekday:3,minutes:41}]}),c=context({spentMinutes:{'2026-11-26:thu':7}}),snapshot=JSON.stringify(c),result=buildLrGoalV2(g,c);
  assert.equal(JSON.stringify(c),snapshot);const seen=[];
  for(const slot of result.firstWeek){const actual=slot.tasks.reduce((n,t)=>n+t.minutes,0);assert.equal(slot.plannedMinutes,actual);assert(slot.plannedMinutes+slot.spent<=slot.minutes);assert.equal(slot.unallocatedMinutes,Math.max(0,slot.minutes-slot.spent)-actual);for(const t of slot.tasks){assert(Number.isInteger(t.minutes));assert(t.minutes>0);if(t.kind==='practice'){const u=c.units.find(u=>u.id===t.unitId);assert.deepEqual(plain(t.questionIds),u.questionIds);seen.push(...t.questionIds);assert(slot.tasks.some(a=>a.kind==='analysis'&&a.unitId===t.unitId));}}}
  assert.equal(new Set(seen).size,seen.length);assert(sum(result.firstWeek,'plannedMinutes')<=143);
});

test('extra available time is not automatically filled to capacity',()=>{
  const result=buildLrGoalV2(goal({slots:[1,2,3,4,5].map(weekday=>({id:'slot-'+weekday,weekday,minutes:120}))}),context());assert.equal(result.recommendation.availableMinutes,600);assert.equal(result.recommendation.min,150);assert(sum(result.firstWeek,'plannedMinutes')<=150);assert(sum(result.firstWeek,'unallocatedMinutes')>=450);
});

test('due cards, due groups, active sessions and completed facts stay intact and precede new tasks',()=>{
  const all=units(),active={id:'saved-session-a',questionIds:all[1].questionIds,remainingMinutes:8};
  const c=context({units:all,dueCards:[{id:'card-a',minutes:2}],dueUnitIds:[all[0].id],activeSessions:[active],completedQuestionIds:[all[2].questionIds[0]],attemptedQuestionIds:[all[3].questionIds[0]]});const before=JSON.stringify(c);freeze(c);const result=buildLrGoalV2(goal(),c);
  assert.equal(JSON.stringify(c),before);assert.deepEqual(plain(result.preserved.completedQuestionIds),c.completedQuestionIds);assert.deepEqual(plain(result.preserved.activeSessions),c.activeSessions);assert.equal(result.firstWeek[0].tasks[0].kind,'due-card');assert(result.firstWeek[0].tasks.findIndex(t=>t.kind==='due-unit')<result.firstWeek[0].tasks.findIndex(t=>t.kind==='continue'));
  const forbidden=new Set([...all[0].questionIds,...all[1].questionIds,...all[2].questionIds,...all[3].questionIds]);assert(newTasks(result).every(t=>t.questionIds.every(id=>!forbidden.has(id))));
});

test('a due group already in an active session is reserved once, preserving that session instead of duplicating the question work',()=>{
  const u=unit('overlap',7,3,6);const result=buildLrGoalV2(goal(),context({units:[u],dueUnitIds:[u.id],activeSessions:[{id:'in-progress',questionIds:u.questionIds,remainingMinutes:6}]}));
  const relevant=tasks(result).filter(t=>(t.kind==='due-unit'||t.kind==='continue')&&t.questionIds.some(id=>u.questionIds.includes(id)));
  assert.equal(relevant.length,1,'the same whole group must not be assigned both due-unit and continue');assert.equal(relevant[0].kind,'continue');assert.equal(relevant[0].sessionId,'in-progress');
});

test('an unfit whole active session or unknown due group prevents new practice without clearing any record',()=>{
  const active={id:'long-saved',questionIds:['saved-1','saved-2'],remainingMinutes:40};const result=buildLrGoalV2(goal(),context({activeSessions:[active]}));assert.equal(newTasks(result).length,0);assert.deepEqual(plain(result.remainingPriorities.activeSessionIds),['long-saved']);assert.deepEqual(plain(result.preserved.activeSessions),[active]);
  assert.throws(()=>buildLrGoalV2(goal(),context({dueUnitIds:['missing']})),/无法核对/);
});

test('held, unknown and missing-rights units are excluded rather than silently filling the available time',()=>{
  const rows=[unit('hold',3,3,6,{clearance:'hold'}),unit('unknown',7,3,6,{clearance:'unknown'}),unit('no-rights',5,1,2,{rightsRef:undefined})],result=buildLrGoalV2(goal(),context({units:rows}));assert.equal(newTasks(result).length,0);assert.deepEqual(plain(result.heldUnitIds),rows.map(u=>u.id));assert(sum(result.firstWeek,'unallocatedMinutes')>0);assert(result.firstWeek.every(s=>/留白/.test(s.note)));
});

test('new verified scores, practice diagnostics and completed IDs dynamically change recommendations and queues',()=>{
  const c=context({evidence:[official(225,175,{id:'older',assessedOn:'2026-11-10'})]}),a=buildLrGoalV2(goal(),c),newer=official(320,285,{id:'newer',assessedOn:'2026-11-25',reference:'verified-new-report'}),b=buildLrGoalV2(goal(),{...c,evidence:[...c.evidence,newer]});assert.equal(b.baseline.id,'newer');assert(b.recommendation.min<a.recommendation.min);assert.equal(b.assessment.band,'observed');
  const first=newTasks(b)[0],updated=buildLrGoalV2(goal(),{...c,evidence:[newer],completedQuestionIds:[...first.questionIds]});assert(newTasks(updated).every(t=>t.unitId!==first.unitId));assert.equal(updated.goal.examDate,a.goal.examDate);
});

test('two independent qualified results observe a target, while repeated form evidence cannot count twice',()=>{
  const first=mock(),repeat=mock({id:'repeat',reference:'same-form-second-attempt',assessedOn:'2026-11-26'}),same=buildLrGoalV2(goal(),context({evidence:[first,repeat],calibrations:[calibration()]}));assert.equal(same.assessment.targetEvidence,'observed-once-needs-independent-check');
  const cal2=calibration({id:'synthetic-form-b',formSha256:'b'.repeat(64)}),second=mock({id:'independent-b',reference:'synthetic-attempt-b',assessedOn:'2026-11-26'});second.mock={...second.mock,calibrationId:cal2.id,formSha256:cal2.formSha256};const distinct=buildLrGoalV2(goal(),context({evidence:[first,second],calibrations:[calibration(),cal2]}));assert.equal(distinct.assessment.targetEvidence,'observed-twice-not-guaranteed');assert.match(distinct.model.notice,/达标承诺/);
});

test('malformed dates, duplicate identities and corrupt counts fail closed without creating a zero-state plan',()=>{
  assert.throws(()=>buildLrGoalV2(goal({examDate:'2026-02-30'}),context()));assert.throws(()=>buildLrGoalV2(goal({examDate:today}),context()));assert.throws(()=>buildLrGoalV2(goal({startDate:'2026-11-27'}),context()));
  assert.throws(()=>buildLrGoalV2(goal({target:601}),context()));assert.throws(()=>buildLrGoalV2(goal({slots:[{id:'x',weekday:1,minutes:30},{id:'x',weekday:2,minutes:30}]}),context()),/身份重复/);
  assert.throws(()=>buildLrGoalV2(goal(),context({units:[unit('a'),unit('a')]})),/身份重复/);assert.throws(()=>buildLrGoalV2(goal(),context({diagnostics:[{id:'bad',assessedOn:today,part:7,skill:'pace',total:5,correct:4,unanswered:3,seconds:30,firstAttempt:true,assisted:false}]})));
  assert.equal(LR_MODEL_V2.version,'lr-goal-v2.2');assert(LR_MODEL_V2.assumptions.some(s=>/未校准提分效度/.test(s)));
});

// Superseded follow-up cases were retired at the user's scope reset; prior
// runs remain in the parent/tool receipts. Current acceptance is personal-only.
function independentPair(priorScores=[300,270],latestScores=[305,270],options={}){
  const prior=mock({id:'earlier-independent',reference:'synthetic-earlier-independent',assessedOn:options.priorOn??'2026-11-17',listening:priorScores[0],reading:priorScores[1]});
  const later=mock({id:'later-independent',reference:'synthetic-later-independent',assessedOn:options.latestOn??'2026-11-25',listening:latestScores[0],reading:latestScores[1]});
  const calB=calibration({id:'synthetic-form-b',formSha256:'b'.repeat(64)});
  later.mock={...later.mock,calibrationId:calB.id,formSha256:calB.formSha256};
  if(options.sameForm)later.mock={...prior.mock};
  if(options.retake)later.mock.firstAttempt=false;
  if(options.notIndependent)later.mock.independent=false;
  if(options.differentCalibration){calB.version='cal-v2';later.mock.calibrationVersion='cal-v2';}
  return {evidence:[prior,later],calibrations:[calibration(),calB]};
}

test('flat comparable independent forms prompt an inconclusive strategy review and optional time without automatically raising the trial range',()=>{
  for(const sample of [{prior:[300,270],later:[300,270],extra:30,trial:[150,210]},{prior:[225,175],later:[225,175],extra:60,trial:[300,420]}]){
    const c=context(independentPair(sample.prior,sample.later)),before=JSON.stringify(c),result=buildLrGoalV2(goal(),c);
    assert.equal(result.adaptation.status,'review-inconclusive');assert.equal(result.adaptation.daysBetween,8);assert.equal(result.adaptation.observedGain,0);assert.equal(result.adaptation.extraTrialMinutes,sample.extra);
    assert.deepEqual(plain(result.adaptation.evidenceIds),['earlier-independent','later-independent']);assert.match(result.adaptation.actions.join(' '),/复核/);assert.match(result.adaptation.actions.join(' '),/可选|若.*愿意|若时间允许/);
    assert.equal(result.recommendation.min,sample.trial[0]);assert.equal(result.recommendation.max,sample.trial[1]);assert.notEqual(result.recommendation.risk,'stalled-needs-strategy-change');assert.equal(JSON.stringify(c),before,'a review must not mutate prior scores or learning state');assert.equal(result.assessment.targetEvidence,'not-observed');
  }
});

test('small movements remain uncertain and same forms, retakes or short intervals do not justify a review conclusion',()=>{
  const scenarios=[
    independentPair([300,270],[305,270]), // +5 is not a certain learning gain
    independentPair([300,270],[310,270]), // +10 is still not efficacy evidence
    independentPair([300,300],[300,300]), // target observed, not review for no growth
    independentPair([300,270],[300,270],{sameForm:true}),
    independentPair([300,270],[300,270],{retake:true}),
    independentPair([300,270],[300,270],{notIndependent:true}),
    independentPair([300,270],[300,270],{differentCalibration:true}),
    independentPair([300,270],[300,270],{priorOn:'2026-11-19'}), // six days
  ];
  for(const sample of scenarios){const result=buildLrGoalV2(goal(),context(sample));assert.notEqual(result.adaptation.status,'review-inconclusive');assert.notEqual(result.adaptation.status,'plateau-adjust');assert.notEqual(result.adaptation.status,'progress-observed');assert.equal(result.adaptation.extraTrialMinutes,0);assert.equal(result.diagnostic.reading.scaledScore,null);}
  const negative=buildLrGoalV2(goal(),context(independentPair([300,270],[295,270])));assert.equal(negative.adaptation.status,'review-inconclusive');assert.equal(negative.adaptation.observedGain,-5);assert.equal(negative.recommendation.min,150);assert.notEqual(negative.recommendation.risk,'stalled-needs-strategy-change');
  const exactlySeven=buildLrGoalV2(goal(),context(independentPair([300,270],[300,270],{priorOn:'2026-11-18'})));assert.equal(exactlySeven.adaptation.status,'review-inconclusive');assert.equal(exactlySeven.adaptation.daysBetween,7);
});

test('completion IDs and recorded time cannot substitute for independent target score evidence',()=>{
  const c=context({evidence:[],completedQuestionIds:units().flatMap(u=>u.questionIds),attemptedQuestionIds:units().flatMap(u=>u.questionIds),spentMinutes:Object.fromEntries([['2026-11-26','slot-4'],['2026-11-27','slot-5'],['2026-11-30','slot-1'],['2026-12-01','slot-2'],['2026-12-02','slot-3']].map(([day,id])=>[day+':'+id,30]))});
  const result=buildLrGoalV2(goal(),c);assert.equal(result.assessment.baselineStatus,'pending-baseline');assert.equal(result.assessment.observedTotal,null);assert.equal(result.assessment.targetEvidence,'not-observed');assert.equal(result.adaptation.extraTrialMinutes,0);assert.equal(result.adaptation.status,'insufficient-independent-measures');
});

test('frozen personal-only examples preserve low, near, large and unknown targets and comparable weakness priorities',()=>{
  const frozen=require('./fixtures/lr-goal-v2-expectations.json');assert.equal(frozen.version,'personal-only-v2.2-frozen-20261126');
  for(const sample of frozen.scenarios.filter(s=>Object.hasOwn(s,'baseline'))){
    const examDate=new Date(Date.parse(today+'T12:00:00Z')+sample.days*86400000).toISOString().slice(0,10),result=buildLrGoalV2(goal({target:sample.target,examDate}),context({evidence:sample.baseline?[official(...sample.baseline)]:[]}));
    assert.equal(result.goal.target,sample.target,sample.id);assert.equal(result.goal.examDate,examDate,sample.id);
    if(sample.trial){assert.equal(result.recommendation.min,sample.trial[0],sample.id);assert.equal(result.recommendation.max,sample.trial[1],sample.id);}
    if(sample.priority){assert.match(result.assessment.priorities[0],sample.priority==='listening'?/听力/:/阅读/,sample.id);}
    if(sample.id==='compressed-date'){assert.equal(result.recommendation.risk,'fixed-deadline-tight');assert.equal(result.recommendation.daysToExam,14);}
    if(sample.weeklyAvailable){assert.equal(result.recommendation.availableMinutes,sample.weeklyAvailable);assert.equal(result.recommendation.extraMinutesToLowerBound,sample.deficit);assert.equal(result.recommendation.extra30MinuteSessions,sample.extra30MinuteSessions);}
    assert.equal(result.assessment.attainmentProbability,undefined);assert.equal(result.recommendation.successRate,undefined);
  }
});

test('target and fixed exam date alone produce a provisional route without requiring baseline or entered availability',()=>{
  const minimal={target:600,examDate:'2027-02-18'},c={today,units:units()},before=JSON.stringify({minimal,c}),result=buildLrGoalV2(minimal,c);
  assert.equal(result.goal.target,600);assert.equal(result.goal.examDate,minimal.examDate);assert.equal(result.goal.startDate,today);assert.equal(result.assessment.baselineStatus,'pending-baseline');assert.equal(result.assessment.observedTotal,null);assert.equal(result.recommendation.availabilityProvided,false);assert.equal(result.roadmap.length,12);assert(result.firstWeek.length>0);assert(newTasks(result).length>0,'approved complete groups permit provisional practice');
  assert.equal(JSON.stringify({minimal,c}),before,'missing optional inputs do not cause writes or fabricated personal data');assert(result.goal.slots.every(s=>s.id.startsWith('suggested-')),'generated time slots stay labelled as suggestions');assert.match(result.recommendation.explanation,/暂不能估算达标时间/);
});

test('explicit optional added slots reduce a known 150-minute shortfall without changing the target, date or saved records',()=>{
  const g=goal(),c=context({evidence:[official(225,175)],dueCards:[{id:'old-card',minutes:1}],activeSessions:[{id:'old-session',questionIds:['old-q1','old-q2'],remainingMinutes:4}],completedQuestionIds:['prior-answer']}),before=JSON.stringify({g,c}),initial=buildLrGoalV2(g,c);
  assert.equal(initial.recommendation.availableMinutes,150);assert.equal(initial.recommendation.extraMinutesToLowerBound,150);assert.equal(initial.recommendation.extra30MinuteSessions,5);assert.deepEqual(plain(initial.recommendation.addTimeOptions.map(o=>o.minutes)),[30,60]);
  for(const extra of [30,60]){const updatedGoal=addLrTrialSlotV2(g,c,extra),updated=buildLrGoalV2(updatedGoal,c);assert.equal(updated.goal.target,600);assert.equal(updated.goal.examDate,g.examDate);assert.equal(updated.recommendation.availableMinutes,150+extra);assert.equal(updated.recommendation.extraMinutesToLowerBound,150-extra);assert.equal(updated.recommendation.min,initial.recommendation.min);assert.deepEqual(plain(updated.preserved),plain(initial.preserved));assert.equal(updatedGoal.slots.length,g.slots.length+1);}
  const once=addLrTrialSlotV2(g,c,30),twice=addLrTrialSlotV2(once,c,30);assert.equal(new Set(twice.slots.map(s=>s.id)).size,twice.slots.length);assert.equal(JSON.stringify({g,c}),before,'extra time requires a returned explicit choice, not mutation of old plans or records');
});
