'use client';
import {personalizedDay,personalizedWeek,type PersonalPlan,type JourneyInput} from '@/lib/personalized-plan';
export function PersonalJourney({plan,input,ready,error,onPlan,onWords,onPractice,onSpeaking,onReview,oralOnly=false}:{plan:PersonalPlan|null;input:JourneyInput;ready:boolean;error:string;onPlan:()=>void;onWords:()=>void;onPractice:(ids:readonly string[],kind:'listening'|'reading')=>void;onSpeaking:(id:string)=>void;onReview:()=>void;oralOnly?:boolean}){
  let day:ReturnType<typeof personalizedDay>|null=null,week:ReturnType<typeof personalizedWeek>=[];let failure=error;
  try{if(plan&&ready){day=personalizedDay(plan,input);week=personalizedWeek(plan,input);}}catch{failure='个性化安排暂时无法生成；原有练习和记录保留。';}
  return <section className="panel" aria-label={oralOnly?'今日口语安排':'今日个性化安排'} style={{marginTop:20}}><h2>{oralOnly?'今日口语安排':'今日个性化安排'}</h2>
    {failure?<p role="alert">{failure}</p>:!ready?<p role="status">正在读取本机计划</p>:!day?<p>{oralOnly?'尚未确认口语目标，可以稍后设置。':'尚未确认个性化目标。听读和口语可分别设置，也可跳过摸底。'}</p>:<>
      {oralOnly?<p>口语沿用原目标与分配，本次预留 {day.allocation.speaking} 分钟；听读安排请查看听读计划。</p>:<p>今日可用 {day.budget} 分钟 · 已记录 {day.spent} 分钟 · 本次建议预留 {day.allocated} 分钟</p>}
      <ul style={{paddingLeft:20,lineHeight:1.9}}>
        {!oralOnly&&<>
        <li>复习优先：{input.dueWords} 词 / {input.dueIds.length} 题，预留 {day.allocation.review} 分钟；与在做组重合的题目计入下方时间。 <button type="button" className="text-button" onClick={onReview}>查看到期复习</button></li>
        <li>原未完成练习及组内待巩固：预留 {day.allocation.active} 分钟，仍从原断点继续。</li>
        <li>新词额度 {day.allocation.words} 词（每词约1分钟）；{input.newWords===null?'先确认词库计划':`原词库待学 ${input.newWords} 词`} <button type="button" className="text-button" onClick={onWords}>{input.newWords===null?'制定单词计划':'打开背词'}</button></li>
        <li>听力 {day.listeningIds.length} 题，预留 {day.allocation.listening} 分钟 <button type="button" className="text-button" disabled={!day.listeningIds.length} onClick={()=>onPractice(day!.listeningIds,'listening')}>开始今日听力</button></li>
        <li>阅读 {day.readingIds.length} 题，预留 {day.allocation.reading} 分钟 <button type="button" className="text-button" disabled={!day.readingIds.length} onClick={()=>onPractice(day!.readingIds,'reading')}>开始今日阅读</button></li>
        </>}
        <li>口语 {day.speakingIds.length} 项，预留 {day.allocation.speaking} 分钟 <button type="button" className="text-button" disabled={!day.speakingIds.length} onClick={()=>onSpeaking(day!.speakingIds[0])}>开始今日口语</button></li>
      </ul>
      {!oralOnly&&<>{(day.deferredReview>0||day.activeOverrun>0||day.wordOverrun>0)&&<p role="status">今日余量不足，未追加超额新任务；到期复习、原词库额度和未完成组全部保留，可在有时间时继续。</p>}<p className="lp-scope">{day.note} 背词仍沿用原词库队列，本建议不截短或改写已保存词组。</p></>}
      <details><summary>未来7天建议</summary><ul>{week.map(row=><li key={row.date}>{row.date} · {oralOnly?`口语 ${row.speakingIds.length} 项，预留 ${row.allocation.speaking} 分钟`:`${row.budget} 分钟 · 新词额度 ${row.allocation.words} · 听力 ${row.listeningIds.length} 题 / 阅读 ${row.readingIds.length} 题 / 口语 ${row.speakingIds.length} 项`}</li>)}</ul><p>未来为可调整建议；实际到期复习和在做组始终优先。</p></details>
    </>}
    <button type="button" className="text-button" onClick={onPlan}>{oralOnly?'调整原口语目标':'设置个性化目标'}</button>
  </section>;
}
