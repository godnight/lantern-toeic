import {z} from 'zod';

const date=z.string().refine(s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s,'日期无效');
const id=z.string().min(1).max(240),integer=z.number().int().nonnegative(),score=z.number().int().min(5).max(495).multipleOf(5);
const hash=z.string().regex(/^[a-f0-9]{64}$/);
export const lrGoalV2Schema=z.object({target:z.number().int().min(10).max(990).multipleOf(5),startDate:date.optional(),examDate:date,trialExtra:z.object({minutes:z.number().int().min(30).max(180).multipleOf(30),until:date}).strict().optional(),slots:z.array(z.object({id,weekday:z.number().int().min(1).max(7),minutes:z.number().int().min(5).max(240)}).strict()).min(1).max(21).optional()}).strict();
export type LrGoalV2=z.infer<typeof lrGoalV2Schema>;
const calibrationSchema=z.object({id,version:id,formSha256:hash,rightsRef:id,validUntil:date}).strict();
const evidenceSchema=z.object({id,assessedOn:date,kind:z.enum(['official-report','calibrated-mock','self-report']),reference:id,verification:z.enum(['verified','unverified']),officialForm:id.optional(),listening:score.optional(),reading:score.optional(),mock:z.object({calibrationId:id,calibrationVersion:id,formSha256:hash,listeningQuestions:z.literal(100),readingQuestions:z.literal(100),listeningSeconds:z.literal(2700),readingSeconds:z.literal(4500),independent:z.boolean(),uninterrupted:z.boolean(),firstAttempt:z.boolean()}).strict().optional()}).strict();
const skillSchema=z.enum(['details','paraphrase','grammar','vocabulary','inference','pace']);
const existingWordPlanSchema=z.object({dailyNew:integer.max(1000),weekdays:z.array(z.number().int().min(1).max(7)).max(7),todayRemaining:integer.max(1000)}).strict();
const diagnosticCounts=z.object({id,assessedOn:date,part:z.number().int().min(1).max(7),total:z.number().int().min(1).max(1000),correct:integer,unanswered:integer,seconds:integer});
const diagnosticSchema=z.union([
  diagnosticCounts.extend({skill:skillSchema,firstAttempt:z.boolean(),assisted:z.boolean()}).strict(),
  diagnosticCounts.extend({source:z.literal('local-exam'),firstAttempt:z.literal(true)}).strict()
]).refine(s=>s.correct+s.unanswered<=s.total,'诊断计数不一致');
export const lrUnitV2Schema=z.object({id,part:z.number().int().min(1).max(7),questionIds:z.array(id).min(1).max(100),minutes:z.number().int().min(1).max(120),skills:z.array(skillSchema).default([]),clearance:z.enum(['approved','hold','unknown']),rightsRef:id.optional(),installedCatalogIdentity:z.string().regex(/^practice-v1:[a-f0-9]{64}$/).optional()}).strict();
// Input is a verified snapshot supplied by the caller, never a credential or a scoring authority.
export const lrContextV2Schema=z.object({today:date,usage:z.enum(['public','installed-candidate']).default('public'),installedCatalogIdentity:z.string().regex(/^practice-v1:[a-f0-9]{64}$/).optional(),evidence:z.array(evidenceSchema).default([]),calibrations:z.array(calibrationSchema).default([]),diagnostics:z.array(diagnosticSchema).default([]),units:z.array(lrUnitV2Schema).default([]),dueCards:z.array(z.object({id,minutes:z.number().int().min(1).max(30)}).strict()).default([]),dueUnitIds:z.array(id).default([]),activeSessions:z.array(z.object({id,questionIds:z.array(id).min(1),remainingMinutes:z.number().int().min(1).max(240)}).strict()).default([]),completedQuestionIds:z.array(id).default([]),attemptedQuestionIds:z.array(id).default([]),spentMinutes:z.record(integer).default({}),existingWordQuota:integer.max(1000).optional(),existingWordPlan:existingWordPlanSchema.optional()}).strict();
export type LrContextV2=z.input<typeof lrContextV2Schema>;
export type LrUnitV2=z.infer<typeof lrUnitV2Schema>;
export type LrEvidenceV2=z.infer<typeof evidenceSchema>;
export const LR_MODEL_V2=Object.freeze({version:'lr-goal-v2.2',recentDays:180,practiceWindowDays:28,minimumDiagnosticItems:20,
  notice:'初始产品经验给出的试行练习预算，可按实际完成情况调整；不是ETS课时要求、提分预测或达标承诺。',
  assumptions:['H1:近期180天、练习28天是产品取证窗口，不是ETS成绩有效期。','H2:按差距类别给试行分钟区间，未校准提分效度，不按每分换课时。','H3:每个新词约1分钟；整组练习时长由经核的材料提供，另预留至少2分钟/约一半时长复盘；单时段最多4/6/8组新材料，是试行负荷上限。','H4:阅读未答或平均作答超过90秒提示速度风险；小样不换算官方分。','H5:连续120分钟整卷另加30分钟复盘；firstAttempt声明须包含整卷及其题目此前未练过；两次独立可信结果达到目标也只标观察到，不预测考试。','H6:相隔至少7天、卷型及校准版本可比的两份不同未练整卷，仍未达目标且未观察到总分增长时，提示复核策略并可选试加30/60分钟。变化仍不确定，不自动加时或判进步/退步；不把官方同分项误差移用到练习或总分。']});
export const lrDateOffset=(day:string,days:number)=>{const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
const daysBetween=(a:string,b:string)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/86400000);
function unique(values:readonly string[],label:string){if(new Set(values).size!==values.length)throw Error(label+'身份重复');}
function chooseBaseline(c:z.infer<typeof lrContextV2Schema>){
  const rejected:{id:string;reason:string}[]=[],accepted:LrEvidenceV2[]=[];
  for(const e of c.evidence){
    const age=daysBetween(e.assessedOn,c.today);let reason='';
    if(e.verification!=='verified'||e.kind==='self-report')reason='未核来源或仅自报';
    else if(age<0||age>LR_MODEL_V2.recentDays)reason='未来或超出近期窗口';
    else if(e.listening===undefined||e.reading===undefined)reason='缺少L/R分项，不由总分补造';
    else if(e.kind==='calibrated-mock'){
      const m=e.mock,cal=m&&c.calibrations.find(x=>x.id===m.calibrationId&&x.version===m.calibrationVersion&&x.formSha256===m.formSha256&&x.validUntil>=e.assessedOn);
      if(!m||!cal||!m.independent||!m.uninterrupted||!m.firstAttempt)reason='缺完整独立限时或合规校准卷证明';
    }
    if(reason)rejected.push({id:e.id,reason});else accepted.push(e);
  }
  accepted.sort((a,b)=>b.assessedOn.localeCompare(a.assessedOn)||a.id.localeCompare(b.id));
  return {baseline:accepted[0]??null,accepted,rejected};
}
function diagnose(c:z.infer<typeof lrContextV2Schema>){
  const rows=c.diagnostics.filter(x=>x.firstAttempt&&(!('assisted' in x)||!x.assisted)&&daysBetween(x.assessedOn,c.today)>=0&&daysBetween(x.assessedOn,c.today)<=LR_MODEL_V2.practiceWindowDays);
  const side=(listening:boolean)=>{const a=rows.filter(x=>(x.part<=4)===listening),total=a.reduce((n,x)=>n+x.total,0),correct=a.reduce((n,x)=>n+x.correct,0),unanswered=a.reduce((n,x)=>n+x.unanswered,0),seconds=a.reduce((n,x)=>n+x.seconds,0),answered=total-unanswered;
    const worst=a.filter(x=>'skill' in x).sort((x,y)=>(y.total-y.correct)/y.total-(x.total-x.correct)/x.total||x.id.localeCompare(y.id))[0];
    return {total,correct,unanswered,seconds,secondsPerAnswered:answered?Math.round(seconds/answered):null,lowSample:answered<LR_MODEL_V2.minimumDiagnosticItems,weakSkill:worst?.skill??null,scaledScore:null};};
  return {listening:side(true),reading:side(false),notice:'这里只描述首答技能、速度和未答；不换算或预测官方分。'};
}
type Task={id:string;kind:'due-card'|'due-unit'|'continue'|'words'|'practice'|'analysis';minutes:number;questionIds:string[];unitId?:string;sessionId?:string;count?:number;instruction:string};
export function buildLrGoalV2(rawGoal:LrGoalV2,rawContext:LrContextV2){
  const entered=lrGoalV2Schema.parse(rawGoal),c=lrContextV2Schema.parse(rawContext);
  let goal={...entered,startDate:entered.startDate??c.today,slots:entered.slots??[]};
  const days=daysBetween(c.today,goal.examDate);
  if(days<1||days>730||goal.startDate>c.today||daysBetween(goal.startDate,goal.examDate)>730)throw Error('固定考试日须在未来1至730天内，计划起日不能晚于今天，完整计划不超过730天');
  unique(goal.slots.map(x=>x.id),'时段');unique(c.evidence.map(x=>x.id),'成绩');unique(c.calibrations.map(x=>x.id),'校准');unique(c.diagnostics.map(x=>x.id),'诊断');unique(c.units.map(x=>x.id),'题组');unique(c.units.flatMap(x=>x.questionIds),'题目');unique(c.dueCards.map(x=>x.id),'到期词卡');unique(c.dueUnitIds,'到期题组');unique(c.activeSessions.map(x=>x.id),'在途会话');unique(c.activeSessions.flatMap(x=>x.questionIds),'在途题目');
  if(c.dueUnitIds.some(id=>!c.units.some(u=>u.id===id)))throw Error('到期题组无法核对；保留原记录，停止生成新题');
  const source=chooseBaseline(c),baseline=source.baseline,diagnostic=diagnose(c),total=baseline?baseline.listening!+baseline.reading!:null;
  const gap=total===null?null:Math.max(0,goal.target-total);
  const independent=source.accepted.filter(e=>e.kind==='calibrated-mock').filter((e,i,rows)=>rows.findIndex(x=>x.mock!.formSha256===e.mock!.formSha256)===i);
  const latest=independent[0],prior=independent[1],interval=latest&&prior?daysBetween(prior.assessedOn,latest.assessedOn):0;
  const gain=latest&&prior?latest.listening!+latest.reading!-prior.listening!-prior.reading!:null;
  const meets=(e:LrEvidenceV2)=>e.listening!+e.reading!>=goal.target;
  const comparable=!!latest&&!!prior&&latest.mock!.calibrationVersion===prior.mock!.calibrationVersion;
  // No validated change-error model exists for local mocks. Hold the preceding
  // comparable trial tier until review; do not turn a small score fluctuation
  // across a category edge into automatic extra workload or a difficulty verdict.
  const holdTier=comparable&&baseline?.id===latest.id;
  const tierGap=holdTier?Math.max(0,goal.target-prior.listening!-prior.reading!):gap;
  const band=tierGap===null?'unknown':tierGap===0?'observed':tierGap<=30?'near':tierGap<=100?'moderate':tierGap<=200?'large':tierGap<=300?'very-large':'extreme';
  const range:Record<typeof band,[number,number]>={unknown:goal.target>600?[180,240]:[150,210],observed:[120,180],near:[150,210],moderate:[210,300],large:[300,420],'very-large':[360,480],extreme:[420,540]};
  const stalled=comparable&&interval>=7&&latest.assessedOn>=(baseline?.assessedOn??latest.assessedOn)&&!meets(latest)&&gain!<=0;
  const adjustment=stalled?(gap!==null&&gap>100?60:30):0;
  const adaptation={status:stalled?'review-inconclusive':comparable&&interval>=7?'uncertain-two-measures':'insufficient-independent-measures',evidenceIds:latest&&prior?[prior.id,latest.id]:[],daysBetween:interval,observedGain:gain,componentChanges:latest&&prior?{listening:latest.listening!-prior.listening!,reading:latest.reading!-prior.reading!}:null,extraTrialMinutes:adjustment,actions:stalled?['两次测量未观察到明确进展，变化仍不确定；先核未练过、卷型、时限和可比条件','复核分项错因/未答及练习方法，可调整专项与复盘，不判确定退步或困难','若你愿意且有时间，未来两周可试加'+adjustment+'分钟/周；不自动加时或改考试日','再用不同且未练过的可比测量复核；打卡率不作为达标证据']:['继续收集独立限时证据；小样只改技能/速度建议，小幅波动不作确定性结论'],notice:'两次测量只提示复核和可选试行调整，不构成有效性、显著进步或达标概率验证。'};
  const [minimum,maximum]=range[band];
  if(!entered.slots)goal={...goal,slots:[1,2,3,4,5].map(weekday=>({id:'suggested-'+weekday,weekday,minutes:Math.ceil(minimum/5)}))};
  const available=goal.slots.reduce((n,s)=>n+s.minutes,0),deficit=entered.slots?Math.max(0,minimum-available):0;
  const l=baseline?.listening??null,r=baseline?.reading??null;
  // Proposed component aims are a negotiable training heuristic, not a decomposition of an observed total.
  let lAim=Math.floor(goal.target/10)*5,rAim=goal.target-lAim;
  if(l!==null&&r!==null&&total!<goal.target){if(l>lAim){lAim=l;rAim=goal.target-l;}else if(r>rAim){rAim=r;lAim=goal.target-r;}}
  if(l!==null&&r!==null&&gap===0){lAim=l;rAim=r;}
  lAim=Math.max(lAim,l??5);rAim=Math.max(rAim,r??5);
  const readingPaceRisk=diagnostic.reading.unanswered>0||(diagnostic.reading.secondsPerAnswered??0)>90;
  const lNeed=l===null?1:Math.max(0,lAim-l),rNeed=r===null?1:Math.max(0,rAim-r);
  const readingPriority=readingPaceRisk||rNeed>lNeed;
  const priorities=readingPriority?['阅读定位、未答与限时完成','听力细节及改写']:lNeed>rNeed?['听力细节、主旨和改写','阅读定位及限时完成']:['听读均衡采样与错因','阅读限时完成'];
  const fullDays=daysBetween(goal.startDate,goal.examDate),weeks=Math.ceil(fullDays/7),currentWeek=Math.floor(daysBetween(goal.startDate,c.today)/7)+1,hasLongSlot=goal.slots.some(s=>s.minutes>=120),hasForm=c.calibrations.some(x=>x.validUntil>=c.today);
  const checkWeeks=new Set([baseline?-1:1,Math.max(1,Math.ceil(weeks/3)),Math.max(1,Math.ceil(2*weeks/3)),Math.max(1,weeks-2),weeks]);checkWeeks.delete(-1);
  const stage=(week:number)=>{const progress=week/weeks;return progress<=1/6?'核基线与基础':progress<=1/2?'短板专项':progress<=3/4?'限时整合':week===weeks?'复习与考前减量':'独立校验';};
  const roadmap=Array.from({length:weeks},(_,i)=>{const week=i+1,start=lrDateOffset(goal.startDate,i*7),end=lrDateOffset(goal.startDate,Math.min(fullDays-1,i*7+6));
    return {week,start,end,elapsed:week<currentWeek,stage:stage(week),focus:priorities,weeklyTrialMinutes:{min:week===weeks?Math.min(minimum,150):minimum,max:week===weeks?Math.min(maximum,210):maximum},milestone:checkWeeks.has(week)?{kind:!baseline&&week===1?'baseline':'independent-checkpoint',requiredContinuousMinutes:120,reviewMinutes:30,status:!hasForm?'blocked-no-calibrated-form':!hasLongSlot?'needs-long-slot':'pending-independent-result',criterion:week>=weeks-2?`至少两次独立可信L/R总分达到${goal.target}，并核未答与时限；不据此承诺考试结果`:'更新可信L/R分项；小样仅诊断技能/速度，不替代成绩',action:!hasLongSlot?'另安排连续120分钟（不能拼五个30分钟）及30分钟复盘，或提供外部可信结果':'使用有许可和校准证据的独立完整试卷；无卷先保留待摸底'}:null};});
  const activeIds=new Set(c.activeSessions.flatMap(s=>s.questionIds)),completed=new Set([...c.completedQuestionIds,...c.attemptedQuestionIds]),selected=new Set<string>();
  const forbidden=new Set([...completed,...activeIds,...c.dueUnitIds.flatMap(id=>c.units.find(u=>u.id===id)!.questionIds)]);
  const approved=c.units.filter(u=>u.clearance==='approved'&&u.rightsRef||c.usage==='installed-candidate'&&!!c.installedCatalogIdentity&&u.installedCatalogIdentity===c.installedCatalogIdentity);
  const held=c.units.filter(u=>!approved.includes(u)).map(u=>u.id);
  const slots=Array.from({length:Math.min(days,7)},(_,offset)=>{const day=lrDateOffset(c.today,offset),weekday=new Date(day+'T12:00:00Z').getUTCDay()||7;return goal.slots.filter(s=>s.weekday===weekday).map(s=>({...s,date:day}));}).flat();
  const explicitExtra=goal.trialExtra&&goal.trialExtra.until>=c.today?goal.trialExtra.minutes:0;
  const currentTrialMinimum=(currentWeek===weeks?Math.min(minimum,150):minimum)+explicitExtra;
  let targetRemaining=Math.min(currentTrialMinimum,slots.reduce((n,s)=>n+Math.max(0,s.minutes-(c.spentMinutes[s.date+':'+s.id]??0)),0));
  // A due answered question inside an active group remains part of that original
  // group. It is not a second independently scheduled practice/review unit.
  const cards=[...c.dueCards],dues=c.dueUnitIds.filter(id=>!c.units.find(u=>u.id===id)!.questionIds.some(q=>activeIds.has(q))),active=[...c.activeSessions];let listeningMinutes=0,readingMinutes=0;
  const newWordQuota=c.existingWordQuota??(band==='unknown'?5:band==='near'||band==='observed'?6:band==='moderate'?8:10);
  const dailyWords=new Map<string,number>();
  const firstWeek=slots.map((slot,index)=>{
    const spent=c.spentMinutes[slot.date+':'+slot.id]??0,remaining=Math.max(0,slot.minutes-spent),suggested=Math.min(remaining,Math.ceil(targetRemaining/(slots.length-index)));targetRemaining-=suggested;
    let left=suggested;const tasks:Task[]=[];
    const wordQuota=c.existingWordPlan?(slot.date===c.today?c.existingWordPlan.todayRemaining:c.existingWordPlan.weekdays.includes(slot.weekday)?c.existingWordPlan.dailyNew:0):newWordQuota;
    const add=(task:Task)=>{tasks.push(task);left-=task.minutes;};
    while(cards.length&&cards[0].minutes<=left){const card=cards.shift()!;add({id:card.id,kind:'due-card',minutes:card.minutes,questionIds:[],instruction:'保留原到期词卡与复习事件，不重排间隔'});}
    while(dues.length){const u=approved.find(x=>x.id===dues[0]);if(!u||u.minutes>left)break;dues.shift();add({id:'due:'+u.id,kind:'due-unit',unitId:u.id,minutes:u.minutes,questionIds:[...u.questionIds],instruction:'按原到期题组完整复习'});}
    while(active.length&&active[0].remainingMinutes<=left){const s=active.shift()!;add({id:s.id,kind:'continue',sessionId:s.id,minutes:s.remainingMinutes,questionIds:[...s.questionIds],instruction:'继续原会话及已保存答案；不新建、不重置'});}
    if(!cards.length&&!dues.length&&!active.length){
      const words=Math.min(Math.max(0,wordQuota-(dailyWords.get(slot.date)??0)),left);if(words){dailyWords.set(slot.date,(dailyWords.get(slot.date)??0)+words);add({id:'words:'+slot.id,kind:'words',minutes:words,count:words,questionIds:[],instruction:c.existingWordQuota===undefined&&!c.existingWordPlan?'新词建议额度；需选择词库，不覆盖原词卡计划':'沿用原词库额度/队列，不改写原计划'});}
      const unitLimit=band==='near'||band==='observed'||band==='unknown'?4:band==='moderate'?6:8;
      for(let n=0;n<unitLimit;n++){
        const preferReading=readingPaceRisk?readingMinutes*3<=listeningMinutes*7:readingPriority?readingMinutes*2<=listeningMinutes*3:lNeed>rNeed?readingMinutes*3<listeningMinutes*2:readingMinutes<=listeningMinutes;
        const candidates=approved.filter(u=>!u.questionIds.some(id=>forbidden.has(id)||selected.has(id))&&u.minutes+Math.max(2,Math.ceil(u.minutes/2))<=left);
        candidates.sort((a,b)=>Number((b.part>4)===preferReading)-Number((a.part>4)===preferReading)||Number(readingPaceRisk&&b.part===7)-Number(readingPaceRisk&&a.part===7)||Number(b.skills.includes((b.part<=4?diagnostic.listening:diagnostic.reading).weakSkill??'details'))-Number(a.skills.includes((a.part<=4?diagnostic.listening:diagnostic.reading).weakSkill??'details'))||a.id.localeCompare(b.id));
        const u=candidates[0];if(!u)break;const review=Math.max(2,Math.ceil(u.minutes/2));
        add({id:'practice:'+u.id,kind:'practice',unitId:u.id,minutes:u.minutes,questionIds:[...u.questionIds],instruction:u.part>4&&readingPaceRisk?'整组限时：分别记作答、未答和用时，不用小样换分':'整组首答：先作答，再核主旨/细节及改写证据'});
        add({id:'analysis:'+u.id,kind:'analysis',unitId:u.id,minutes:review,questionIds:[...u.questionIds],instruction:'复盘答案依据、错因及未答原因；不是追加新题'});
        u.questionIds.forEach(id=>selected.add(id));if(u.part<=4)listeningMinutes+=u.minutes;else readingMinutes+=u.minutes;
      }
    }
    return {...slot,spent,recommendedEnvelope:suggested,tasks,plannedMinutes:suggested-left,unallocatedMinutes:remaining-(suggested-left),note:left||remaining>suggested?'余量明确留白；不为填满而增加未准材料、拆组或挪用口语时间':'包含练习与复盘，不是预计提分耗时'};
  });
  const qualifying=source.accepted.filter(meets),distinct=new Set(qualifying.map(e=>e.mock?.formSha256??'official:'+e.reference));
  return {
    model:LR_MODEL_V2,goal,baseline,baselineRejected:source.rejected,diagnostic,adaptation,
    assessment:{baselineStatus:baseline?'verified-recent-score':'pending-baseline',observedTotal:total,gap,band,trialTierBasis:holdTier?'previous-comparable-until-review':'current-trusted-snapshot',componentAims:{listening:lAim,reading:rAim,note:'内部训练参考，不是实际分项能力或官方阶段标准'},readingPaceRisk,priorities,targetEvidence:distinct.size>=2?'observed-twice-not-guaranteed':qualifying.length?'observed-once-needs-independent-check':'not-observed'},
    recommendation:{min:minimum,max:maximum,kind:'trial-not-attainment-estimate',availabilityProvided:!!entered.slots,availableMinutes:available,explicitTrialExtra:explicitExtra,extraMinutesToLowerBound:deficit,extra30MinuteSessions:Math.ceil(deficit/30),addTimeOptions:[{minutes:30,label:'可选每周试加30分钟'},{minutes:60,label:'可选每周试加60分钟'}],daysToExam:days,deadlinePressure:days<=14?'imminent':days<=42?'compressed':'standard',risk:!baseline?'unknown-baseline':stalled?'two-checks-review':days<=42&&gap!>30?'fixed-deadline-tight':deficit?'time-shortfall':gap!>100?'large-gap-without-attainment-model':'trial-and-reassess',explanation:baseline?`近期已核L${l}/R${r}，目标总分差${gap}；先用未验证的经验规则选择试行投入，不把微小分数波动解释为能力改变。`:'暂无可信分项基线：先给可调整的试行安排，可以直接开始；仍待摸底，暂不能估算达标时间。',continuousMockGap:hasLongSlot?0:Math.max(0,120-Math.max(...goal.slots.map(s=>s.minutes))),calibratedFormAvailable:hasForm},
    roadmap,firstWeek,remainingPriorities:{dueCards:cards.map(x=>x.id),dueUnitIds:dues,activeSessionIds:active.map(x=>x.id)},heldUnitIds:held,
    preserved:{completedQuestionIds:[...c.completedQuestionIds],attemptedQuestionIds:[...c.attemptedQuestionIds],activeSessions:c.activeSessions.map(s=>({...s,questionIds:[...s.questionIds]})),dueCardIds:c.dueCards.map(x=>x.id)},status:'ISOLATED_CANDIDATE_NOT_FIRST_RELEASE'
  };
}
export type LrPlanV2=ReturnType<typeof buildLrGoalV2>;
/** Explicit opt-in only: no missed-day debt, implicit date change or automatic extra time. */
export function addLrTrialSlotV2(goal:LrGoalV2,context:LrContextV2,minutes:30|60=30):LrGoalV2{
  const plan=buildLrGoalV2(goal,context);if(plan.goal.slots.length>=21)throw Error('时段已达上限，请编辑已有时段');
  const extra=(plan.recommendation.explicitTrialExtra??0)+minutes;if(extra>180)throw Error('本次增时已达试行上限，请先复核计划');
  let n=1;while(plan.goal.slots.some(s=>s.id==='trial-'+n))n++;
  return {...goal,startDate:plan.goal.startDate,trialExtra:{minutes:extra,until:lrDateOffset(context.today,13)},slots:[...plan.goal.slots,{id:'trial-'+n,weekday:plan.goal.slots[0].weekday,minutes}]};
}
