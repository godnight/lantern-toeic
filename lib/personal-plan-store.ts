import {personalPlanSchema,type PersonalPlan} from './personalized-plan';
type Row={scope:string;value:PersonalPlan};
export type PlanSaveResult={status:'committed';value:PersonalPlan}|{status:'conflict'};
export function createPersonalPlanStore(factory:IDBFactory=globalThis.indexedDB){
  let connection:Promise<IDBDatabase>|null=null;
  const open=()=>{if(connection)return connection;const pending=new Promise<IDBDatabase>((resolve,reject)=>{let abandoned=false;const r=factory.open('lantern-personal-plan-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('plans',{keyPath:'scope'});r.onsuccess=()=>{const db=r.result;if(abandoned){db.close();return;}db.onversionchange=()=>{db.close();connection=null;};resolve(db);};r.onerror=()=>reject(r.error);r.onblocked=()=>{abandoned=true;reject(Error('计划存储被占用'));};});connection=pending;void pending.catch(()=>{if(connection===pending)connection=null;});return pending;};
  const run=async(scope:string,current:()=>boolean,value?:PersonalPlan,expected=0,signal?:AbortSignal):Promise<PersonalPlan|null|PlanSaveResult>=>{
    if(!scope||!current()||signal?.aborted)throw Error('账号已变化，请重新打开计划');const db=await open();if(!current()||signal?.aborted)throw Error('账号已变化，请重新打开计划');
    return new Promise((resolve,reject)=>{let result:PersonalPlan|null|PlanSaveResult=null;const tx=db.transaction('plans',value?'readwrite':'readonly'),store=tx.objectStore('plans'),request=store.get(scope);let failure:Error|null=null;
      const stop=(error:Error)=>{failure=error;try{tx.abort();}catch{}};
      const cancelled=()=>stop(Error('账号已变化，请重新打开计划'));signal?.addEventListener('abort',cancelled,{once:true});if(signal?.aborted)cancelled();
      request.onsuccess=()=>{try{if(!current()||signal?.aborted)return cancelled();const row=request.result as Row|undefined;if(row&&(row.scope!==scope||Object.keys(row).sort().join(',')!=='scope,value'))throw Error('计划记录损坏，请保留数据');const previous=row?personalPlanSchema.parse(row.value):null;
        if(!value){result=previous;return;}
        if((previous?.revision??0)!==expected){result={status:'conflict'};return;}
        const parsed=personalPlanSchema.parse(value);if(parsed.revision!==expected+1)throw Error('计划版本不一致');const put=store.put({scope,value:parsed});put.onsuccess=()=>{if(!current()||signal?.aborted)cancelled();};result={status:'committed',value:parsed};
      }catch(error){stop(error instanceof Error?error:Error('计划无法读取'));}};
      const clean=()=>signal?.removeEventListener('abort',cancelled);
      tx.oncomplete=()=>{clean();current()&&!signal?.aborted?resolve(result):reject(Error('账号已变化，请重新打开计划'));};tx.onabort=()=>{clean();reject(failure??tx.error??Error('计划未保存'));};tx.onerror=()=>{failure=tx.error??Error('计划存储不可用');};
    });
  };
  return {read:(scope:string,current:()=>boolean,signal?:AbortSignal)=>run(scope,current,undefined,0,signal) as Promise<PersonalPlan|null>,save:(scope:string,value:PersonalPlan,expected:number,current:()=>boolean,signal?:AbortSignal)=>run(scope,current,value,expected,signal) as Promise<PlanSaveResult>,async close(){try{const db=await connection;db?.close();}finally{connection=null;}}};
}
