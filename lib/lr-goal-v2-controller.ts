import {canonicalJson} from './domain-command';
import {buildLrGoalV2,type LrGoalV2,type LrEvidenceV2} from './lr-goal-v2';
import {createLrGoalStore,type LrGoalDocument} from './lr-goal-v2-store';
export type LrGoalAck={status:'committed'|'replayed'|'pending'|'conflict'|'blocked';message?:string};
export function createLrGoalController(options:{scope:string;current:()=>boolean;today:()=>string;store?:ReturnType<typeof createLrGoalStore>;signal?:AbortSignal;id?:()=>string}){
  const store=options.store??createLrGoalStore(),listeners=new Set<()=>void>();
  let state:{value:LrGoalDocument|null;ready:boolean;busy:boolean;error:string}={value:null,ready:false,busy:false,error:''},disposed=false,reading=0;
  let intent:{key:string;id:string;goal:LrGoalV2;selfReports:readonly LrEvidenceV2[];expected:number;today:string}|null=null;
  const current=()=>!disposed&&!options.signal?.aborted&&options.current();
  const update=(patch:Partial<typeof state>)=>{if(!current())return;state={...state,...patch};listeners.forEach(fn=>fn());};
  const refresh=async()=>{if(state.busy||!current())return;const generation=++reading;try{const value=await store.read(options.scope,current,options.signal);if(current()&&generation===reading){intent=null;update({value,ready:true,error:''});}}catch(e){if(current()&&generation===reading)update({ready:false,error:(e as Error).message});}};
  return {getSnapshot:()=>state,subscribe:(fn:()=>void)=>{listeners.add(fn);return()=>listeners.delete(fn);},refresh,
    save:async(goal:LrGoalV2,selfReports:readonly LrEvidenceV2[]=[]):Promise<LrGoalAck>=>{
      if(!current()||!state.ready||state.busy)return {status:'blocked',message:'计划尚未可读或正在保存'};
      const entered=JSON.parse(JSON.stringify({...goal,startDate:state.value?.goal.startDate??goal.startDate??options.today()})) as LrGoalV2;
      try{buildLrGoalV2(entered,{today:options.today()});}catch(e){return {status:'blocked',message:(e as Error).message};}
      const key=canonicalJson(JSON.parse(JSON.stringify({goal:entered,selfReports})));
      if(!intent&&state.value&&key===canonicalJson({goal:state.value.goal,selfReports:state.value.selfReports}))return {status:'replayed'};
      if(intent&&intent.key!==key)return {status:'pending',message:'上一保存结果未知，请先重读或重试同一份草稿'};
      intent??={key,id:(options.id??(()=>crypto.randomUUID()))(),goal:entered,selfReports,expected:state.value?.revision??0,today:options.today()};
      const request=intent;reading++;update({busy:true,error:''});
      try{const result=await store.save(options.scope,{goal:request.goal,selfReports:request.selfReports},request.expected,request.id,request.today,current,options.signal);
        if(!current())return {status:'blocked',message:'账号已变化，未向当前页面确认保存'};
        if(result.status==='conflict'){intent=null;update({busy:false,error:'计划已在另一页面更新，请重新读取后核对'});return {status:'conflict',message:state.error};}
        intent=null;update({value:result.value,ready:true,busy:false,error:''});return {status:result.status};
      }catch(e){if(current())update({busy:false,error:'保存结果未确认，请保留草稿并重读或重试'});return {status:'pending',message:(e as Error).message};}
    },async close(){disposed=true;reading++;listeners.clear();await store.close();}
  };
}
