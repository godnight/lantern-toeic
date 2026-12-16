'use client';
import {useEffect,useRef,useState} from 'react';
import {LrGoalPlannerV2,type LrGoalV2Props} from './lr-goal-v2';
import {PlanExitPrompt,usePlanEditorExit,type PlanBackRef} from './plan-editor-state';
import type {LrGoalControllerView} from '@/lib/use-lr-goal-v2';
import {goalDate,type PersonalPlan} from '@/lib/personalized-plan';
import type {LrGoalV2} from '@/lib/lr-goal-v2';

export type LrGoalPersistentEntryProps=Omit<LrGoalV2Props,'initial'|'scopeKey'|'onGoal'|'selfReports'|'persistBeforePractice'|'saveLabel'> & {controller:LrGoalControllerView;legacy?:PersonalPlan|null;backRef?:PlanBackRef;onLeave?:()=>void;onPendingChange?:(pending:boolean)=>void};
/** Local opt-in V2 namespace. Existing V1 LR/oral data is never overwritten. */
export function LrGoalPersistentEntry(props:LrGoalPersistentEntryProps){
  const {controller}=props;
  const loaded=useRef({scope:controller.scopeKey,ready:controller.ready});if(loaded.current.scope!==controller.scopeKey)loaded.current={scope:controller.scopeKey,ready:false};if(controller.ready)loaded.current.ready=true;
  const [editor,setEditor]=useState({dirty:false,busy:false}),[attempted,setAttempted]=useState(false),[adopted,setAdopted]=useState<LrGoalV2|null>(null),[reload,setReload]=useState(0);
  // The editor's 15s watchdog permits an explicit uncertain exit; it never cancels
  // a durable write. Controller.busy may outlive the acknowledgement window.
  const pending=editor.busy;
  const exit=usePlanEditorExit({dirty:editor.dirty,attempted,pending,onLeave:props.onLeave??(()=>{}),backRef:props.backRef});
  useEffect(()=>{props.onPendingChange?.(pending);return()=>props.onPendingChange?.(false);},[pending,props.onPendingChange]);
  if(!loaded.current.ready)return <section aria-label="听读计划读取" className="lp-editor"><h2>听读目标计划</h2><p role={controller.error?'alert':'status'}>{controller.error||'正在读取计划…'}</p><button type="button" className="button secondary" disabled={controller.busy} onClick={()=>void controller.refresh()}>重新读取</button>{props.onLeave&&<button type="button" className="button secondary" onClick={props.onLeave}>返回</button>}</section>;
  const initial=adopted??controller.value?.goal??{target:0,examDate:''};
  return <div className="lp-editor lr-goal-entry">
    {!controller.value&&props.legacy?.lr.enabled&&<button type="button" className="button secondary" disabled={pending||exit.confirm} onClick={()=>{const old=props.legacy!;setAdopted({target:old.lr.target!,examDate:goalDate(old.lr)});setReload(n=>n+1);}}>沿用原听读目标</button>}
    {!controller.value&&props.legacy?.lr.enabled&&<p className="small muted">使用原目标分数和考试日期，听读学习时间可重新安排。</p>}
    <LrGoalPlannerV2 {...props} key={controller.scopeKey+':'+reload} initial={initial} scopeKey={controller.scopeKey} selfReports={controller.value?.selfReports??[]} persistBeforePractice saveLabel="保存听读计划" onEditorState={setEditor} onGoal={async(goal,reports)=>{setAttempted(true);const result=await controller.save(goal,reports);if(['committed','replayed'].includes(result.status))setAttempted(false);return result;}}/>
    {controller.error&&<p role="alert">{controller.error}</p>}
    <button type="button" className="button secondary" disabled={pending} onClick={()=>void controller.refresh()}>刷新已保存计划</button>
    {props.onLeave&&<button type="button" className="button secondary" disabled={pending} onClick={exit.request}>返回学习计划</button>}
    <PlanExitPrompt exit={exit}/>
  </div>;
}
