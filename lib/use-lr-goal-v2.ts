'use client';
import {useContext,useEffect,useRef,useState} from 'react';
import {LearningAccessContext} from './learning-access';
import {createLrGoalController,type LrGoalAck} from './lr-goal-v2-controller';
import type {LrGoalDocument} from './lr-goal-v2-store';
import type {LrEvidenceV2,LrGoalV2} from './lr-goal-v2';
export type LrGoalControllerView={scopeKey:string;value:LrGoalDocument|null;ready:boolean;busy:boolean;error:string;refresh:()=>Promise<void>;save:(goal:LrGoalV2,selfReports?:readonly LrEvidenceV2[])=>Promise<LrGoalAck>};
export function useLrGoalV2(owner:string|null,access:()=>boolean,today:string,platform='web'):LrGoalControllerView{
  const proof=useContext(LearningAccessContext),scope=platform+':'+(owner??'guest-device'),epoch=proof?.epoch,signal=proof?.sessionSignal;
  const latest=useRef({scope,epoch,signal,access,today});latest.current={scope,epoch,signal,access,today};
  const holder=useRef<ReturnType<typeof createLrGoalController>|null>(null);
  const [view,setView]=useState<{scope:string;epoch:number|undefined;value:LrGoalDocument|null;ready:boolean;busy:boolean;error:string}>({scope,epoch,value:null,ready:false,busy:false,error:''});
  useEffect(()=>{const abort=new AbortController();const invalidate=()=>abort.abort();signal?.addEventListener('abort',invalidate,{once:true});if(signal?.aborted)invalidate();
    let controller:ReturnType<typeof createLrGoalController>;
    const current=()=>holder.current===controller&&!abort.signal.aborted&&latest.current.scope===scope&&latest.current.epoch===epoch&&latest.current.signal===signal&&latest.current.access();
    controller=createLrGoalController({scope,current,today:()=>latest.current.today,signal:abort.signal});holder.current=controller;
    const notify=()=>{if(current())setView({scope,epoch,...controller.getSnapshot()});};const unsubscribe=controller.subscribe(notify);notify();void controller.refresh();
    return()=>{abort.abort();signal?.removeEventListener('abort',invalidate);unsubscribe();if(holder.current===controller)holder.current=null;void controller.close().catch(()=>{});};
  },[scope,epoch,signal]);
  const visible=view.scope===scope&&view.epoch===epoch&&access();
  const sameLease=()=>latest.current.scope===scope&&latest.current.epoch===epoch&&latest.current.signal===signal&&!signal?.aborted&&latest.current.access();
  return {scopeKey:scope,value:visible?view.value:null,ready:visible&&view.ready,busy:visible&&view.busy,error:visible?view.error:'',refresh:async()=>{if(sameLease())await holder.current?.refresh();},save:async(goal,reports)=>{if(!visible||!sameLease())return {status:'blocked',message:'账号已变化或计划未就绪'};return await holder.current?.save(goal,reports)??{status:'blocked',message:'计划未就绪'};}};
}
