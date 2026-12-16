'use client';

import {useEffect,useRef,useState} from 'react';
import {goalDate,preparePersonalPlan,type PersonalGoal,type PersonalPlan,type PersonalPlanDraft} from '@/lib/personalized-plan';
import type {PersonalPlanController} from '@/lib/use-personal-plan';
import {PLAN_SAVE_WAIT_MS,PlanEditorActions,PlanExitPrompt,usePlanEditorExit,type PlanBackRef} from './plan-editor-state';
import './learning-plan.css';
import './personalized-plan.css';

type GoalFields={enabled:boolean;target:string;kind:'date'|'cycle';date:string;weeks:string;cycleStart:string};
type EditorFields={lr:GoalFields;speaking:GoalFields;minutes:string;weekdays:number[];diagnostic:PersonalPlanDraft['diagnostic']};
const DAYS=['周一','周二','周三','周四','周五','周六','周日'];
const LOCAL_SCOPE='本机保存；现有学习记录 JSON 备份和云同步暂不包含此计划。';
function goalFields(goal?:PersonalGoal):GoalFields{
  return {enabled:goal?.enabled??false,target:goal?.target===null||goal?.target===undefined?'':String(goal.target),kind:goal?.deadline?.kind??'date',date:goal?.deadline?.kind==='date'?goal.deadline.date:'',weeks:goal?.deadline?.kind==='cycle'?String(goal.deadline.weeks):'',cycleStart:goal?.deadline?.kind==='cycle'?goal.deadline.startDate:''};
}
function editorFields(plan:PersonalPlan|null):EditorFields{
  return {lr:goalFields(plan?.lr),speaking:goalFields(plan?.speaking),minutes:String(plan?.minutes??25),weekdays:[...(plan?.weekdays??[1,2,3,4,5])],diagnostic:plan?.diagnostic??'not-taken'};
}
const copyFields=(value:EditorFields):EditorFields=>({...value,lr:{...value.lr},speaking:{...value.speaking},weekdays:[...value.weekdays]});
function goalDraft(value:GoalFields,today:string):PersonalGoal{
  let target=value.target.trim()===''?null:Number(value.target);
  let deadline:PersonalGoal['deadline']=value.kind==='date'?(value.date?{kind:'date',date:value.date}:null):(value.weeks.trim()?{kind:'cycle',weeks:Number(value.weeks),startDate:value.enabled?today:value.cycleStart||today}:null);
  // Unfinished fields of an unchecked goal must not activate or block another goal.
  if(!value.enabled){
    if(!Number.isInteger(target))target=null;
    if(deadline?.kind==='cycle'&&(!Number.isInteger(deadline.weeks)||deadline.weeks<1||deadline.weeks>104))deadline=null;
    if(deadline?.kind==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(deadline.date))deadline=null;
  }
  return {enabled:value.enabled,target,deadline};
}
function draftFor(value:EditorFields,today:string):PersonalPlanDraft{
  return {lr:goalDraft(value.lr,today),speaking:goalDraft(value.speaking,today),minutes:Number(value.minutes),weekdays:[...value.weekdays].sort((a,b)=>a-b),diagnostic:value.diagnostic};
}
function errorMessage(error:unknown){
  const issues=(error as {issues?:{message?:unknown}[]}|null)?.issues;
  return Array.isArray(issues)&&typeof issues[0]?.message==='string'?issues[0].message:error instanceof Error?error.message:'请检查目标分数、日期或周期、每日时间和学习日。';
}
function goalSummary(name:string,goal:PersonalGoal){
  if(!goal.enabled)return `${name}：未开启`;
  const period=goal.deadline?.kind==='cycle'?`${goal.deadline.weeks} 周 · 至 ${goalDate(goal)}`:goal.deadline?.kind==='date'?goal.deadline.date:'未填写日期或周期';
  return `${name}：目标 ${goal.target??'未填写'} 分 · ${period}`;
}

export function PersonalPlanSummary({plan,onEdit}:{plan:PersonalPlan|null;onEdit?:()=>void}){
  return <section className="lp-overview-card" aria-label="个性化计划摘要"><h3>个性化计划</h3>
    {plan?<><p>{goalSummary('听读',plan.lr)}</p><p>{goalSummary('口语',plan.speaking)}</p><p>共享每天 {plan.minutes} 分钟 · {plan.weekdays.map(day=>DAYS[day-1]).join('、')} · 每周共 {plan.minutes*plan.weekdays.length} 分钟</p><p>{plan.diagnostic==='skipped'?'已跳过摸底，未生成能力分数。':'未进行摸底，可直接制定计划。'}</p></>:<p>尚未制定个性化计划，目标分数和日期均待填写。</p>}
    <p className="lp-scope">{LOCAL_SCOPE}</p><p className="muted">按可用时间安排练习，不承诺达到目标分数。</p>
    {onEdit&&<button type="button" className="text-button" onClick={onEdit}>{plan?'调整个性化计划':'制定个性化计划'}</button>}
  </section>;
}

export type PersonalGoalEditorProps={controller:PersonalPlanController;today:string;onLeave:()=>void;onSaved:()=>void;backRef?:PlanBackRef;onPendingChange?:(pending:boolean)=>void};
/** Mount with the account's key so a new owner never inherits another owner's draft. */
export function PersonalGoalEditor({controller,today,onLeave,onSaved,backRef,onPendingChange}:PersonalGoalEditorProps){
  const initial=useRef(editorFields(controller.value)),hydrated=useRef(controller.ready);
  const [fields,setFields]=useState<EditorFields>(()=>copyFields(initial.current));
  const [phase,setPhase]=useState<'idle'|'waiting'|'review'>('idle'),[message,setMessage]=useState(''),[attempted,setAttempted]=useState(false),[readback,setReadback]=useState(false);
  const alive=useRef(true),generation=useRef(0),inFlight=useRef(false),successful=useRef(false),timer=useRef<ReturnType<typeof setTimeout>|null>(null),latest=useRef(controller);
  latest.current=controller;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;inFlight.current=false;if(timer.current!==null)clearTimeout(timer.current);};},[]);
  useEffect(()=>{if(!hydrated.current&&controller.ready){hydrated.current=true;initial.current=editorFields(controller.value);setFields(copyFields(initial.current));}},[controller.ready,controller.value]);
  useEffect(()=>{if(controller.ready||!inFlight.current)return;generation.current++;inFlight.current=false;if(timer.current!==null)clearTimeout(timer.current);timer.current=null;setPhase('review');setReadback(false);setMessage('当前计划分区已不可读，保存结果尚未确认。请重新读取核对。');},[controller.ready]);
  useEffect(()=>{onPendingChange?.(phase==='waiting');return()=>onPendingChange?.(false);},[phase,onPendingChange]);
  const waiting=phase==='waiting',ready=controller.ready&&!controller.error;
  const exit=usePlanEditorExit({dirty:JSON.stringify(fields)!==JSON.stringify(initial.current),attempted,pending:waiting,onLeave,backRef});
  const locked=!ready||controller.busy||waiting||exit.confirm||successful.current;
  const begin=()=>{
    const id=++generation.current;inFlight.current=true;setPhase('waiting');setReadback(false);
    timer.current=setTimeout(()=>{if(!alive.current||generation.current!==id)return;generation.current++;inFlight.current=false;timer.current=null;setPhase('review');setMessage('等待已超过15秒，保存结果尚未确认。请重新读取核对；离开不会撤销已发操作。');},PLAN_SAVE_WAIT_MS);
    return {valid:()=>alive.current&&generation.current===id,finish:()=>{if(timer.current!==null)clearTimeout(timer.current);timer.current=null;inFlight.current=false;}};
  };
  const submit=async()=>{
    if(locked||inFlight.current||phase==='review')return;
    const draft=draftFor(fields,today);
    try{preparePersonalPlan(controller.value,draft,today);}catch(error){setMessage(errorMessage(error));return;}
    setAttempted(true);setMessage('');const request=begin();
    try{
      const saved=await controller.save(draft,today);if(!request.valid())return;request.finish();
      if(saved===true&&latest.current.ready&&!latest.current.error){successful.current=true;setPhase('idle');onSaved();return;}
      setPhase('review');setMessage('保存结果尚未确认，草稿已保留。请重新读取核对；离开不会撤销已发操作。');
    }catch(error){if(request.valid()){request.finish();setPhase('review');setMessage(error instanceof Error?error.message:'保存结果尚未确认，请重新读取核对。');}}
  };
  const refresh=async()=>{
    if(inFlight.current||controller.busy||exit.confirm||successful.current)return;
    setMessage('正在重新读取计划…');const request=begin();
    try{await controller.refresh();if(!request.valid())return;request.finish();setPhase('review');setReadback(true);setMessage('请核对读回的计划。重新读取不代表上一笔保存已确认。');}
    catch(error){if(request.valid()){request.finish();setPhase('review');setReadback(false);setMessage(error instanceof Error?error.message:'计划仍无法读取，草稿已保留，可再次尝试。');}}
  };
  const updateGoal=(key:'lr'|'speaking',change:Partial<GoalFields>)=>setFields(value=>({...value,[key]:{...value[key],...change}}));
  const goalEditor=(key:'lr'|'speaking',name:string)=>{const value=fields[key];return <fieldset style={{margin:0,padding:'12px 0',border:0}}><legend>{name}</legend>
    <label className="field"><span><input type="checkbox" aria-label={`开启${name}目标`} checked={value.enabled} onChange={event=>updateGoal(key,{enabled:event.target.checked})}/> 开启{name}目标</span></label>
    <div className="form-grid"><label className="field">{name}目标分数<input type="number" aria-label={`${name}目标分数`} disabled={!value.enabled} required={value.enabled} min={key==='lr'?10:0} max={key==='lr'?990:200} step={key==='lr'?5:10} value={value.target} onChange={event=>updateGoal(key,{target:event.target.value})}/></label>
      <label className="field">{name}安排方式<select aria-label={`${name}安排方式`} disabled={!value.enabled} value={value.kind} onChange={event=>updateGoal(key,{kind:event.target.value as 'date'|'cycle'})}><option value="date">考试日期</option><option value="cycle">学习周期</option></select></label></div>
    {value.kind==='date'?<label className="field">{name}考试日期<input type="date" aria-label={`${name}考试日期`} disabled={!value.enabled} required={value.enabled} value={value.date} onChange={event=>updateGoal(key,{date:event.target.value})}/></label>:<label className="field">{name}周期（周）<input type="number" aria-label={`${name}周期周数`} disabled={!value.enabled} required={value.enabled} min={1} max={104} step={1} value={value.weeks} onChange={event=>updateGoal(key,{weeks:event.target.value})}/></label>}
  </fieldset>;};
  return <section className="lp-editor pp-editor" aria-label="个性化目标编辑器"><h2>个性化目标</h2><p>听读和口语分别设置，共享每天可用时间。调整口语周期不会修改听读考试日期。</p>
    <p className="lp-scope">{LOCAL_SCOPE}</p>{!controller.ready&&<p role="status">计划尚未可读，请先重新读取。</p>}
    <form noValidate onSubmit={event=>{event.preventDefault();void submit();}}>
      <fieldset disabled={locked} style={{margin:0,padding:0,border:0}}>{goalEditor('lr','听读')}{goalEditor('speaking','口语')}
        <label className="field">每天共享可用时间（分钟）<input type="number" aria-label="每天共享可用分钟" required min={5} max={120} step={1} value={fields.minutes} onChange={event=>setFields(value=>({...value,minutes:event.target.value}))}/></label>
        <fieldset style={{margin:'12px 0',padding:0,border:0}}><legend>每周学习日</legend><div className="button-row">{DAYS.map((day,index)=><label key={day}><input type="checkbox" aria-label={day} checked={fields.weekdays.includes(index+1)} onChange={event=>{const checked=event.target.checked;setFields(value=>({...value,weekdays:checked?[...value.weekdays,index+1].sort((a,b)=>a-b):value.weekdays.filter(item=>item!==index+1)}));}}/> {day}</label>)}</div></fieldset>
        <p>两项目标共享每周 {Number.isFinite(Number(fields.minutes))?Number(fields.minutes)*fields.weekdays.length:'—'} 分钟，不各分一份。</p><p>{fields.diagnostic==='skipped'?'已跳过摸底，未生成能力分数。':'未进行摸底，可直接制定计划。'}</p><button type="button" className="text-button" disabled={fields.diagnostic==='skipped'} onClick={()=>setFields(value=>({...value,diagnostic:'skipped'}))}>跳过摸底</button>
      </fieldset>
      {(message||controller.error)&&<div role="alert">{message&&<p>{message}</p>}{controller.error&&<p>{controller.error}</p>}</div>}
      {(phase==='review'||controller.error||!controller.ready)&&<div className="lp-save-notice"><button type="button" className="text-button" disabled={waiting||controller.busy||exit.confirm} onClick={()=>void refresh()}>重新读取计划</button>
        {readback&&ready&&<><p>{controller.value?`读回第 ${controller.value.revision} 版计划。`:'读回结果：尚无已保存计划。'}</p><PersonalPlanSummary plan={controller.value}/><div className="button-row"><button type="button" className="button secondary" disabled={locked} onClick={()=>{setPhase('idle');setReadback(false);setMessage('草稿已保留，请核对后再保存。');}}>保留草稿继续修改</button><button type="button" className="button secondary" disabled={locked} onClick={()=>{initial.current=editorFields(controller.value);setFields(copyFields(initial.current));setPhase('idle');setReadback(false);setMessage('已采用读回计划，尚未再次提交。');}}>采用读回计划</button></div></>}
      </div>}
      <PlanEditorActions onBack={exit.request} backDisabled={waiting||exit.confirm} saveDisabled={locked||phase==='review'} saveLabel={waiting?'保存中…':'保存个性化计划'}/>
    </form><PlanExitPrompt exit={exit}/>
  </section>;
}
