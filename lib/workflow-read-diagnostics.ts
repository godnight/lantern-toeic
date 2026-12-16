// Private-build observations only: no owner, storage key, word or record payload.
import type {DomainReadStage} from './learning-domain-repository';
declare const __LANTERN_WORKFLOW_DIAGNOSTICS__:boolean;
const enabled=typeof __LANTERN_WORKFLOW_DIAGNOSTICS__!=='undefined'&&__LANTERN_WORKFLOW_DIAGNOSTICS__;
const stages=new Set(['init','gate','create','created','projection','ready','discarded','error','waiting','cleanup',
 'open-start','open-ok','open-blocked','open-error','transaction-start','request-ok','transaction-ok','transaction-error']);
let messages=0;
type Flags={identityReady:boolean;legacyReady:boolean;legacyError:boolean};
export type WorkflowReadDiagnostic={mark:(stage:string,ready?:boolean)=>void;observe:(stage:DomainReadStage)=>void;close:()=>void};

/** One waiting observation, no retries or storage access. Formal builds omit the flag. */
export function startWorkflowReadDiagnostic(flags:Flags):WorkflowReadDiagnostic|undefined {
 if(!enabled)return;
 try {
 const start=performance.now(),seen=new Set<string>();let phase='gate',closed=false,timer:ReturnType<typeof setTimeout>|undefined;
 const mark=(stage:string,ready=false)=>{
  try{
   if(closed||messages>=192||!stages.has(stage)||seen.has(stage))return;
   if(stage==='create'||stage==='open-start')phase='open';
   if(stage==='projection')phase='projection';
   if(stage==='ready')phase='done';
   const elapsedMs=Math.max(0,Math.min(86400000,Math.floor(performance.now()-start)));
   if(!Number.isFinite(elapsedMs))return;
   seen.add(stage);messages++;
   console.info('Workflow read '+JSON.stringify({v:1,stage,phase,elapsedMs,
    identityReady:flags.identityReady===true,legacyReady:flags.legacyReady===true,
    legacyError:flags.legacyError===true,workflowReady:ready===true}));
   if(stage==='ready'||stage==='error'){
    if(timer!==undefined)clearTimeout(timer);timer=undefined;closed=true;
   }
  }catch{/* Observations never alter workflow results or leak an exception message. */}
 };
 const close=()=>{mark('cleanup');closed=true;try{if(timer!==undefined)clearTimeout(timer);}catch{/* Cleanup cannot interrupt the workflow's own cleanup. */}timer=undefined;};
 timer=setTimeout(()=>mark('waiting'),3000);
 mark('init');
 return {mark,observe:stage=>mark(stage),close};
 }catch{return;}
}
