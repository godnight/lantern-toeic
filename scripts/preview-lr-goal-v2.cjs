// Frozen internal rehearsals. No user storage, network, score conversion or release build.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),loader=require('../tests/helpers/actual-source-loader.cjs').createSourceLoader({root});
const {buildLrGoalV2,lrDateOffset,addLrTrialSlotV2}=loader.load('lib/lr-goal-v2.ts');
const fixtures=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/lr-goal-v2.json'),'utf8'));
const frozen=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/lr-goal-v2-expectations.json'),'utf8'));
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
const report={status:'SYNTHETIC_SOURCE_REHEARSAL_NOT_EFFECTIVENESS_VALIDATED',model:'lr-goal-v2.2',sourceSha256:sha('lib/lr-goal-v2.ts'),frozenExpectationsSha256:sha('tests/fixtures/lr-goal-v2-expectations.json'),fixtureNotice:fixtures.note,cases:{}};
const summarize=p=>({assessment:p.assessment,recommendation:p.recommendation,adaptation:p.adaptation,firstWeek:p.firstWeek,roadmap:p.roadmap,totals:p.firstWeek.reduce((sum,row)=>({plannedMinutes:sum.plannedMinutes+row.plannedMinutes,unusedMinutes:sum.unusedMinutes+row.unallocatedMinutes,newWordSuggestions:sum.newWordSuggestions+row.tasks.filter(t=>t.kind==='words').reduce((n,t)=>n+t.count,0),newQuestions:sum.newQuestions+row.tasks.filter(t=>t.kind==='practice').reduce((n,t)=>n+t.questionIds.length,0)}),{plannedMinutes:0,unusedMinutes:0,newWordSuggestions:0,newQuestions:0})});
for(const scenario of frozen.scenarios.filter(s=>Object.hasOwn(s,'baseline'))){
 const context={...fixtures.cases.unknown,evidence:scenario.baseline?[{id:scenario.id,assessedOn:'2026-11-20',kind:'official-report',reference:'synthetic-reviewed-report-'+scenario.id,verification:'verified',listening:scenario.baseline[0],reading:scenario.baseline[1]}]:[]};
 const goal={...fixtures.goal,target:scenario.target,examDate:lrDateOffset(context.today,scenario.days)};
 report.cases[scenario.id]=summarize(buildLrGoalV2(goal,context));
}
const context=fixtures.cases.large,goal=fixtures.goal;
report.explicitExtraTime={before:buildLrGoalV2(goal,context).recommendation,after:buildLrGoalV2(addLrTrialSlotV2(goal,context,30),context).recommendation,dateUnchanged:addLrTrialSlotV2(goal,context,30).examDate===goal.examDate};
report.optionalOnly=summarize(buildLrGoalV2({target:600,examDate:goal.examDate},fixtures.cases.unknown));
const calibration=(id,h)=>({id,version:'synthetic-comparable-v1',formSha256:h.repeat(64),rightsRef:'synthetic-proof-only',validUntil:'2027-12-31'});
const mock=(id,day,h)=>({id,assessedOn:day,kind:'calibrated-mock',reference:'synthetic-attempt-'+id,verification:'verified',listening:300,reading:200,mock:{calibrationId:id,calibrationVersion:'synthetic-comparable-v1',formSha256:h.repeat(64),listeningQuestions:100,readingQuestions:100,listeningSeconds:2700,readingSeconds:4500,independent:true,uninterrupted:true,firstAttempt:true}});
const before={...fixtures.cases.unknown,calibrations:[calibration('a','a'),calibration('b','b')],evidence:[mock('a','2026-11-10','a')]};
const first=buildLrGoalV2(goal,before),completed=first.firstWeek.flatMap(r=>r.tasks).find(t=>t.kind==='practice').questionIds;
const after={...before,evidence:[...before.evidence,mock('b','2026-11-24','b')],completedQuestionIds:completed,diagnostics:[{id:'new-reading-sample',assessedOn:'2026-11-25',part:7,skill:'pace',total:20,correct:7,unanswered:5,seconds:1800,firstAttempt:true,assisted:false}]};
const second=buildLrGoalV2(goal,after);
report.twoCheckReview={before:summarize(first),after:summarize(second),completedIdsPreserved:JSON.stringify(second.preserved.completedQuestionIds)===JSON.stringify(completed),newPreviewExcludesCompleted:second.firstWeek.flatMap(r=>r.tasks).filter(t=>t.kind==='practice').every(t=>!t.questionIds.some(id=>completed.includes(id))),subsequentTasksChanged:JSON.stringify(first.firstWeek)!==JSON.stringify(second.firstWeek)};
if(process.argv.includes('--write')){const out=path.join(root,'reports/lr-goal-v2');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'examples.json'),JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(Object.fromEntries(Object.entries(report.cases).map(([id,p])=>[id,{observedTotal:p.assessment.observedTotal,trial:[p.recommendation.min,p.recommendation.max],risk:p.recommendation.risk,priorities:p.assessment.priorities,deficit:p.recommendation.extraMinutesToLowerBound,firstDay:p.firstWeek[0]?.plannedMinutes,totals:p.totals}])),null,2));
