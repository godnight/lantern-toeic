'use client';
import {useEffect,useRef,useState} from 'react';
import type {LrGoalAck} from '@/lib/lr-goal-v2-controller';
import {buildLrGoalV2,addLrTrialSlotV2,lrContextV2Schema,type LrContextV2,type LrGoalV2,type LrEvidenceV2} from '@/lib/lr-goal-v2';
import {currentLrTaskV2} from '@/lib/lr-goal-v2-adapter';
import './lr-goal-v2.css';

export type Outcome={status:'applied'|'pending'|'blocked';message?:string};
export type LrGoalV2Props={initial:LrGoalV2;scopeKey:string;context:LrContextV2;current:()=>{scopeKey:string;canAccess:boolean;context:LrContextV2};onPractice:(ids:readonly string[],requestId:string)=>Promise<Outcome>;onContinue:(sessionId:string)=>Promise<Outcome>;onWords:(count:number)=>void;onReview:(ids:readonly string[])=>void;onGoal?:(goal:LrGoalV2,selfReports?:readonly LrEvidenceV2[])=>void|Promise<LrGoalAck>;selfReports?:readonly LrEvidenceV2[];persistBeforePractice?:boolean;saveLabel?:string;onEditorState?:(state:{dirty:boolean;busy:boolean})=>void};
const COPY:Record<string,string>={
  'reference-unverified':'有一条旧练习尚未核对完成，请先到练习记录中处理。',
  'catalog-mismatch':'这组题目暂不可用，请选择其他练习。',
  '核基线与基础':'摸底与基础',
  '独立校验':'阶段测评',
  '保留原到期词卡与复习事件，不重排间隔':'复习到期词卡。',
  '按原到期题组完整复习':'复习这组题。',
  '继续原会话及已保存答案；不新建、不重置':'从上次的位置继续。',
  '新词建议额度；需选择词库，不覆盖原词卡计划':'选择词库，开始学习。',
  '沿用原词库额度/队列，不改写原计划':'继续今天的单词计划。',
  '整组限时：分别记作答、未答和用时，不用小样换分':'限时完成这一组，再回看未答题。',
  '整组首答：先作答，再核主旨/细节及改写证据':'先完成这一组，再回看答案依据。',
  '复盘答案依据、错因及未答原因；不是追加新题':'回看答案依据、错因和未答题。',
  '更新可信L/R分项；小样仅诊断技能/速度，不替代成绩':'更新听力与阅读成绩，回顾薄弱项',
  '另安排连续120分钟（不能拼五个30分钟）及30分钟复盘，或提供外部可信结果':'安排连续120分钟模考和30分钟复盘，或补充已有成绩',
  '使用有许可和校准证据的独立完整试卷；无卷先保留待摸底':'使用未做过的完整校准卷；暂缺试卷时先做练习',
};
function planCopy(value:string){return COPY[value]??value.replace(/^至少两次独立可信L\/R总分达到(\d+)，并核未答与时限；不据此承诺考试结果$/,'争取两次独立测评达到$1分，回顾未答题和用时');}

/** Isolated opt-in shared view. Only target and fixed date are required. */
export function LrGoalPlannerV2(props:LrGoalV2Props){
  const [goal,setGoal]=useState(props.initial),[owner,setOwner]=useState(props.scopeKey),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [scoreDraft,setScoreDraft]=useState({listening:'',reading:'',date:props.context.today}),[selfScore,setSelfScore]=useState<LrEvidenceV2|null>(null);
  const active=useRef(false),intent=useRef<{key:string;requestId:string}|null>(null),mounted=useRef(true),generation=useRef(0);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const reports=()=>[...(props.selfReports??[]).filter(row=>row.id!==selfScore?.id),...(selfScore?[selfScore]:[])].slice(-8);
  const draftKey=JSON.stringify({...goal,startDate:undefined}),savedKey=JSON.stringify({...props.initial,startDate:undefined}),scoreKey=JSON.stringify(reports()),savedScoreKey=JSON.stringify(props.selfReports??[]);
  const editorState=useRef(props.onEditorState);editorState.current=props.onEditorState;
  useEffect(()=>{editorState.current?.({dirty:draftKey!==savedKey||scoreKey!==savedScoreKey,busy});},[draftKey,savedKey,scoreKey,savedScoreKey,busy]);
  if(owner!==props.scopeKey){generation.current++;active.current=false;setBusy(false);setOwner(props.scopeKey);setGoal(props.initial);setMessage('');setScoreDraft({listening:'',reading:'',date:props.context.today});setSelfScore(null);intent.current=null;return <p role="status">正在读取你的计划</p>;}
  const contextWithScore=(context:LrContextV2)=>reports().length?({...context,evidence:[...(context.evidence??[]).filter(row=>!reports().some(saved=>saved.id===row.id)),...reports()]}):context;
  let plan:ReturnType<typeof buildLrGoalV2>|null=null,error='';try{plan=buildLrGoalV2(goal,contextWithScore(props.context));}catch(e){error=(e as Error).message;}
  const access=()=>{const now=props.current();return mounted.current&&now.scopeKey===props.scopeKey&&now.canAccess;};
  const persist=async()=>{const next=buildLrGoalV2(goal,contextWithScore(props.current().context));if(!props.onGoal)return {status:'replayed'} as LrGoalAck;let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([Promise.resolve(props.onGoal({...goal,startDate:next.goal.startDate},reports())),new Promise<LrGoalAck>(resolve=>{timer=setTimeout(()=>resolve({status:'pending',message:'保存尚未确认，请稍后重试。草稿已保留。'}),15000);})]);}finally{if(timer)clearTimeout(timer);}};
  const save=async(event:React.FormEvent)=>{event.preventDefault();if(active.current||busy)return;if(!access()){setMessage('账号已切换，请重新打开计划。');return;}const operation=generation.current;active.current=true;setBusy(true);try{const result=await persist();if(!access()||operation!==generation.current)return;setMessage(!props.onGoal?'计划预览已更新':result?.status==='committed'||result?.status==='replayed'?'听读计划已保存，可在今日学习继续':result?.message??'正在保存，请稍后查看。');}catch(e){if(access()&&operation===generation.current)setMessage('保存尚未确认，草稿已保留，请重试。');}finally{if(operation===generation.current){active.current=false;if(mounted.current)setBusy(false);}}};
  const useScore=()=>{if(!access()){setMessage('账号已切换，请重新打开计划。');return;}if(!scoreDraft.listening&&!scoreDraft.reading){setSelfScore(null);setMessage('已跳过成绩，可以直接开始');return;}
    try{const evidence:LrEvidenceV2={id:'self-'+crypto.randomUUID(),kind:'self-report',reference:'local-optional-draft',verification:'unverified',assessedOn:scoreDraft.date,listening:Number(scoreDraft.listening),reading:Number(scoreDraft.reading)};lrContextV2Schema.parse({...props.context,evidence:[evidence]});setSelfScore(evidence);setMessage('成绩已记下，核实后用于调整计划。现在也可以开始练习。');}catch{setMessage('请检查听力、阅读分数和成绩日期，也可以留空。');}
  };
  const addTime=(minutes:30|60)=>{if(!access()||busy)return;try{setGoal(addLrTrialSlotV2(goal,props.current().context,minutes));setMessage('已增加每周学习时间，请保存计划。');}catch(e){setMessage((e as Error).message);}};
  const run=async(date:string,slotId:string,taskId:string)=>{
    if(active.current)return;const snapshot=props.current();if(!snapshot.canAccess||snapshot.scopeKey!==props.scopeKey){setMessage('账号已切换，请重新打开计划。');return;}
    let task;try{task=currentLrTaskV2(goal,contextWithScore(snapshot.context),taskId,date,slotId);}catch(e){setMessage((e as Error).message);return;}
    if(!task){setMessage('记录或计划已更新，请选择当前练习。');return;}
    if(task.kind==='analysis'){setMessage(planCopy(task.instruction));return;}
    const key=props.scopeKey+':'+date+':'+slotId+':'+task.id;
    if(intent.current&&intent.current.key!==key){setMessage('上一组尚未打开，请重试这一组。');return;}
    if(!intent.current)intent.current={key,requestId:crypto.randomUUID()};
    const operation=generation.current;active.current=true;setBusy(true);setMessage('正在打开练习…');
    try{if(props.persistBeforePractice){const saved=await persist();if(!access())return;if(!saved||!['committed','replayed'].includes(saved.status)){setMessage(saved?.message??'计划尚未保存，请重试。');return;}}
      const refreshed=props.current();if(!access())return;
      const eligible=currentLrTaskV2(goal,contextWithScore(refreshed.context),taskId,date,slotId);
      if(!eligible||JSON.stringify(eligible.questionIds)!==JSON.stringify(task.questionIds)||eligible.kind!==task.kind||eligible.sessionId!==task.sessionId){intent.current=null;setMessage('保存期间记录已更新，请选择当前练习。');return;}
      task=eligible;
      if(task.kind==='words'){intent.current=null;props.onWords(task.count??0);return;}
      if(task.kind==='due-card'||task.kind==='due-unit'){intent.current=null;props.onReview(task.questionIds.length?task.questionIds:[task.id]);return;}
      const result=task.kind==='continue'?await props.onContinue(task.sessionId!):await props.onPractice(task.questionIds,intent.current.requestId);
      const now=props.current();if(now.scopeKey!==props.scopeKey||!now.canAccess)return;
      if(result.status!=='pending')intent.current=null;
      setMessage(result.status==='applied'?'已进入练习':result.message??(result.status==='pending'?'尚未打开，请重试这一组。':'暂时无法打开，请稍后重试。'));
    }catch{if(access())setMessage('尚未打开，请重试这一组。');}
    finally{if(operation===generation.current){active.current=false;if(mounted.current)setBusy(false);}}
  };
  const slots=goal.slots??plan?.goal.slots??[];
  const quick=plan?.firstWeek.flatMap(row=>row.tasks.map(task=>({row,task}))).find(x=>x.task.kind==='practice');
  return <section aria-label="听读目标计划V2" className="panel lr-goal-v2">
    <h2>听读目标计划</h2><p>设定目标分数和考试日期，安排接下来的学习。成绩和可用时间可以稍后补充。</p>
    <form onSubmit={save}><fieldset disabled={busy}><div className="lr-goal-fields"><label>听读目标分<input aria-label="听读目标分" type="number" min="10" max="990" step="5" required value={goal.target} onChange={e=>setGoal({...goal,target:Number(e.target.value)})}/></label> <label>固定考试日<input aria-label="固定考试日" type="date" required value={goal.examDate} onChange={e=>setGoal({...goal,examDate:e.target.value})}/></label></div>
      <details className="lr-goal-more"><summary>每周学习时间（可选）</summary><p>暂时按建议时间安排，可随时调整。</p>{slots.map((s,i)=><div className="lr-goal-slot" key={s.id}><label>星期<select aria-label={`时段${s.id}星期`} value={s.weekday} onChange={e=>setGoal({...goal,slots:slots.map((row,j)=>i===j?{...row,weekday:Number(e.target.value)}:row)})}>{[1,2,3,4,5,6,7].map(d=><option key={d} value={d}>周{'一二三四五六日'[d-1]}</option>)}</select></label><label>时段分钟<input aria-label={`时段${s.id}分钟`} type="number" min="5" max="240" value={s.minutes} onChange={e=>setGoal({...goal,slots:slots.map((row,j)=>i===j?{...row,minutes:Number(e.target.value)}:row)})}/></label></div>)}<button type="button" className="button secondary" onClick={()=>{if(access())setGoal({...goal,slots:undefined});}}>改回建议时段</button></details>
      <details className="lr-goal-more"><summary>成绩与摸底（可选）</summary><p>可以填写已有成绩，或先练一组了解强弱项。练习表现仅用于训练建议。</p><label>听力分数<input aria-label="听力分数" type="number" min={5} max={495} step={5} value={scoreDraft.listening} onChange={e=>setScoreDraft({...scoreDraft,listening:e.target.value})}/></label><label>阅读分数<input aria-label="阅读分数" type="number" min={5} max={495} step={5} value={scoreDraft.reading} onChange={e=>setScoreDraft({...scoreDraft,reading:e.target.value})}/></label><label>成绩日期<input aria-label="成绩日期" type="date" value={scoreDraft.date} onChange={e=>setScoreDraft({...scoreDraft,date:e.target.value})}/></label><button type="button" className="button secondary" onClick={useScore}>记下成绩</button><button type="button" className="button secondary" disabled={!quick} onClick={()=>{if(quick)void run(quick.row.date,quick.row.id,quick.task.id);}}>先练一组</button></details>
      <button type="submit" className="button primary lr-goal-save">{props.saveLabel??'更新计划'}</button></fieldset></form>
    <div className="lr-goal-feedback">{(error||message)&&<p role={error?'alert':'status'}>{error?'请检查目标分数、考试日期和学习时段。':planCopy(message)}</p>}</div>
    {plan&&<><p><strong>{plan.baseline?`已核成绩：听力 ${plan.baseline.listening} / 阅读 ${plan.baseline.reading}`:'待摸底'}</strong> · 目标{goal.target} · 考试日{goal.examDate}</p>
      <p>{plan.baseline?`距目标还差 ${plan.assessment.gap} 分，可参考下面的练习安排。`:'先按建议开始练习，完成摸底后再调整重点。暂不能估算达标时间。'}</p>
      <p>建议每周 {plan.recommendation.min}–{plan.recommendation.max} 分钟；{plan.recommendation.availabilityProvided?`你已安排 ${plan.recommendation.availableMinutes} 分钟`:`暂按 ${plan.recommendation.availableMinutes} 分钟安排，可按自己的时间调整`}。{plan.recommendation.extraMinutesToLowerBound>0&&`比建议时间少 ${plan.recommendation.extraMinutesToLowerBound} 分钟，可增加 ${plan.recommendation.extra30MinuteSessions} 次30分钟。`}</p>
      <div className="lr-goal-time-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>addTime(30)}>每周增加30分钟</button><button type="button" className="button secondary" disabled={busy} onClick={()=>addTime(60)}>每周增加60分钟</button></div>
      {plan.recommendation.explicitTrialExtra>0&&<p>每周增加{plan.recommendation.explicitTrialExtra}分钟，至{plan.goal.trialExtra?.until}恢复原安排。</p>}
      <p>练习重点：{plan.assessment.priorities.join('；')}。{plan.diagnostic.reading.lowSample&&'阅读记录较少，建议会随练习逐步调整。'}</p>
      {(plan.diagnostic.listening.total>0||plan.diagnostic.reading.total>0)&&<p>近28天首答：听力 {plan.diagnostic.listening.total} 题，答对 {plan.diagnostic.listening.correct} 题，未答 {plan.diagnostic.listening.unanswered} 题。阅读 {plan.diagnostic.reading.total} 题，答对 {plan.diagnostic.reading.correct} 题，未答 {plan.diagnostic.reading.unanswered} 题。用于调整训练重点。</p>}
      <p>距考试{plan.recommendation.daysToExam}天。{plan.recommendation.deadlinePressure!=='standard'&&'时间较紧，优先完成复习和薄弱题组。'}{plan.assessment.targetEvidence==='observed-twice-not-guaranteed'?'已有两次独立成绩达到目标，继续保持练习。':plan.assessment.targetEvidence==='observed-once-needs-independent-check'?'已有一次成绩达到目标，再做一次独立测评确认。':'达标情况待后续测评。'}</p>
      {plan.adaptation.status==='review-inconclusive'&&<><p>两次测评变化不明显，建议复盘练习方法后再评估。</p><ul><li>核对两次测评的题目、时限和作答条件。</li><li>回看错题与未答题，调整专项练习。</li><li>有余力时，可每周增加{plan.adaptation.extraTrialMinutes}分钟，先试两周。</li><li>用一份未做过的可比试卷再次测评。</li></ul></>}
      <p role="status">{plan.recommendation.calibratedFormAvailable?'可用完整校准卷做阶段测评。':'完整校准测评暂未开放，可以先做练习。'}{plan.recommendation.continuousMockGap>0?'完整模考需要连续120分钟，另留30分钟复盘。':''}</p>
      <h3>学习阶段</h3><ol>{plan.roadmap.map(w=><li key={w.week}>第{w.week}周 · {planCopy(w.stage)}{w.elapsed?'（已过）':''} · {w.focus.join(' / ')}{w.milestone&&<span> · 测评：{planCopy(w.milestone.criterion)}；{planCopy(w.milestone.action)}</span>}</li>)}</ol>
      <h3>未来7天</h3>{plan.firstWeek.map(row=><article className="lr-goal-day" key={row.date+row.id}><h4>{row.date} · 周{'一二三四五六日'[row.weekday-1]} · {row.minutes}分钟</h4><ul>{row.tasks.map(task=><li key={task.id}>{task.kind==='words'?`${task.count}个新词`:task.kind==='continue'?'继续题组':task.kind==='analysis'?'错题复盘':`${task.questionIds.length||1}题${task.kind.startsWith('due')?'到期复习':'整组练习'}`} · {task.minutes}分钟 · {planCopy(task.instruction)} <button type="button" className="button secondary" disabled={busy} onClick={()=>void run(row.date,row.id,task.id)}>{task.kind==='continue'?'继续练习':task.kind==='analysis'?'查看复盘建议':task.kind==='words'?'学习单词':task.kind.startsWith('due')?'开始复习':'开始此组'}</button></li>)}</ul><p>已安排{row.plannedMinutes}分钟，剩余{row.unallocatedMinutes}分钟。{row.unallocatedMinutes>0?'余下时间可休息或回顾。':'已包含练习和复盘时间。'}</p></article>)}
      <p>待复习词卡{plan.remainingPriorities.dueCards.length}项、题组{plan.remainingPriorities.dueUnitIds.length}组；待继续练习{plan.remainingPriorities.activeSessionIds.length}组。</p>
    </>}
  </section>;
}
