'use client';
import {useContext,useEffect,useRef,useState} from 'react';
import {LearningAccessContext} from './learning-access';
import {createPersonalPlanStore} from './personal-plan-store';
import {preparePersonalPlan,type PersonalPlan,type PersonalPlanDraft} from './personalized-plan';
export type PersonalPlanController={value:PersonalPlan|null;ready:boolean;busy:boolean;error:string;save:(draft:PersonalPlanDraft,today:string)=>Promise<boolean>;refresh:()=>Promise<void>};
export function usePersonalPlan(owner:string|null,access:()=>boolean,platform='web'):PersonalPlanController{
  const proof=useContext(LearningAccessContext),scope=platform+':'+(owner??'guest-device'),lease=useRef({scope,access,generation:0}),abort=useRef(new AbortController());if(lease.current.scope!==scope){abort.current.abort();lease.current={scope,access,generation:lease.current.generation+1};}else lease.current.access=access;
  const store=useRef<ReturnType<typeof createPersonalPlanStore>|null>(null),busy=useRef(false),readGeneration=useRef(0);
  const [state,setState]=useState<{scope:string;value:PersonalPlan|null;ready:boolean;error:string}>({scope,value:null,ready:false,error:''}),[saving,setSaving]=useState(false);
  const current=()=>{const selected=lease.current,signal=abort.current.signal;return ()=>lease.current===selected&&!signal.aborted&&selected.access();};
  const refresh=async()=>{if(busy.current)return;const request=++readGeneration.current,valid=current();try{store.current??=createPersonalPlanStore();const value=await store.current.read(scope,valid,abort.current.signal);if(valid()&&request===readGeneration.current)setState({scope,value,ready:true,error:''});}catch(error){if(valid()&&request===readGeneration.current)setState({scope,value:null,ready:false,error:error instanceof Error?error.message:'计划读取失败'});}};
  useEffect(()=>{const controller=new AbortController();abort.current=controller;const cancel=()=>controller.abort();proof?.sessionSignal?.addEventListener('abort',cancel,{once:true});if(proof?.sessionSignal?.aborted)cancel();setSaving(false);void refresh();return()=>{controller.abort();proof?.sessionSignal?.removeEventListener('abort',cancel);lease.current={...lease.current,generation:lease.current.generation+1};busy.current=false;void store.current?.close().catch(()=>{});store.current=null;};},[scope,proof?.epoch,proof?.sessionSignal]); // Identity changes abort live IDB transactions, not only UI callbacks.
  const visible=state.scope===scope&&access();
  return {value:visible?state.value:null,ready:visible&&state.ready,busy:visible&&saving,error:visible?state.error:'',refresh,save:async(draft,today)=>{
    if(busy.current||!visible||!state.ready||!access())return false;busy.current=true;readGeneration.current++;setSaving(true);const valid=current();
    try{const value=preparePersonalPlan(state.value,draft,today);store.current??=createPersonalPlanStore();const result=await store.current.save(scope,value,state.value?.revision??0,valid,abort.current.signal);if(!valid())return false;if(result.status==='conflict'){busy.current=false;await refresh();throw Error('计划已在另一页面更新，请核对后再保存');}setState({scope,value:result.value,ready:true,error:''});return true;}
    catch(error){if(valid())setState(previous=>({...previous,error:error instanceof Error?error.message:'计划未保存'}));return false;}
    finally{if(valid()){busy.current=false;setSaving(false);}}
  }};
}
