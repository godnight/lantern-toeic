import {z} from 'zod';
import {canonicalHash,canonicalJson} from './domain-command';
import {lrGoalV2Schema,type LrGoalV2,type LrEvidenceV2} from './lr-goal-v2';
const date=z.string().refine(s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s);
const score=z.number().int().min(5).max(495).multipleOf(5);
const selfReport=z.object({id:z.string().min(1).max(240),assessedOn:date,kind:z.literal('self-report'),reference:z.string().min(1).max(240),verification:z.literal('unverified'),listening:score.optional(),reading:score.optional()}).strict();
export const lrGoalDocumentSchema=z.object({schemaVersion:z.literal(2),revision:z.number().int().min(1),updatedOn:date,goal:lrGoalV2Schema,selfReports:z.array(selfReport).max(8)}).strict();
export type LrGoalDocument=z.infer<typeof lrGoalDocumentSchema>;
export type LrGoalDraft={goal:LrGoalV2;selfReports:readonly LrEvidenceV2[]};
export type LrGoalSaveResult={status:'committed'|'replayed';value:LrGoalDocument}|{status:'conflict'};
const receiptSchema=z.object({scope:z.string(),requestId:z.string().uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/),value:lrGoalDocumentSchema}).strict();
/** Additive namespace. Never opens, upgrades, deletes or rewrites the V1 database. */
export function createLrGoalStore(factory:IDBFactory=globalThis.indexedDB){
  let connection:Promise<IDBDatabase>|null=null;
  const open=()=>{if(connection)return connection;const pending=new Promise<IDBDatabase>((resolve,reject)=>{let abandoned=false;const r=factory.open('lantern-lr-goal-v2',1);r.onupgradeneeded=()=>{r.result.createObjectStore('plans',{keyPath:'scope'});r.result.createObjectStore('receipts',{keyPath:['scope','requestId']});};r.onsuccess=()=>{if(abandoned){r.result.close();return;}r.result.onversionchange=()=>{r.result.close();connection=null;};resolve(r.result);};r.onerror=()=>reject(r.error);r.onblocked=()=>{abandoned=true;reject(Error('听读计划存储被占用，原数据保留'));};});connection=pending;void pending.catch(()=>{if(connection===pending)connection=null;});return pending;};
  const run=async(scope:string,current:()=>boolean,signal?:AbortSignal,save?:{draft:LrGoalDraft;expected:number;requestId:string;today:string}):Promise<LrGoalDocument|null|LrGoalSaveResult>=>{
    if(!scope||!current()||signal?.aborted)throw Error('账号已变化，未读取或保存计划');
    const db=await open();if(!current()||signal?.aborted)throw Error('账号已变化，未读取或保存计划');
    const payload=save?JSON.parse(JSON.stringify({goal:lrGoalV2Schema.parse(save.draft.goal),selfReports:z.array(selfReport).max(8).parse(save.draft.selfReports)})) as {goal:LrGoalV2;selfReports:z.infer<typeof selfReport>[]}:null;
    if(save){z.string().uuid().parse(save.requestId);z.number().int().nonnegative().parse(save.expected);date.parse(save.today);}
    const digest=payload?canonicalHash(canonicalJson(payload)):'';
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['plans','receipts'],save?'readwrite':'readonly'),plans=tx.objectStore('plans'),receipts=tx.objectStore('receipts');
      let result:LrGoalDocument|null|LrGoalSaveResult=null,failure:unknown=null;
      const stop=(error:unknown)=>{failure=error;try{tx.abort();}catch{}};
      const valid=()=>{if(!current()||signal?.aborted){stop(Error('账号已变化，事务已取消'));return false;}return true;};
      const cancel=()=>stop(Error('账号已变化，事务已取消'));signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
      const request=plans.get(scope);request.onsuccess=()=>{try{
        if(!valid())return;const row=request.result;
        if(row&&(row.scope!==scope||Object.keys(row).sort().join(',')!=='scope,value'))throw Error('听读计划记录损坏，禁止覆盖');
        const previous=row?lrGoalDocumentSchema.parse(row.value):null;if(!save){result=previous;return;}
        const receipt=receipts.get([scope,save.requestId]);receipt.onsuccess=()=>{try{
          if(!valid())return;
          if(receipt.result){const old=receiptSchema.parse(receipt.result);if(old.scope!==scope||old.requestId!==save.requestId||old.digest!==digest)throw Error('保存意图不一致，原记录保留');if(!previous||canonicalJson(previous)!==canonicalJson(old.value)){result={status:'conflict'};return;}result={status:'replayed',value:old.value};return;}
          if((previous?.revision??0)!==save.expected){result={status:'conflict'};return;}
          const value=lrGoalDocumentSchema.parse({schemaVersion:2,revision:save.expected+1,updatedOn:save.today,...payload});
          if(!valid())return;const put=plans.put({scope,value});put.onsuccess=()=>{if(!valid())return;const ack=receipts.put({scope,requestId:save.requestId,digest,value});ack.onsuccess=()=>{valid();};};result={status:'committed',value};
        }catch(e){stop(e);}};
      }catch(e){stop(e);}};
      const clean=()=>signal?.removeEventListener('abort',cancel);
      tx.oncomplete=()=>{clean();current()&&!signal?.aborted?resolve(result):reject(Error('账号已变化，保存回执不可用于当前分区'));};
      tx.onabort=()=>{clean();reject(failure??tx.error??Error('听读计划事务未完成'));};tx.onerror=()=>{failure=tx.error??Error('听读计划存储不可用');};
    });
  };
  return {read:(scope:string,current:()=>boolean,signal?:AbortSignal)=>run(scope,current,signal) as Promise<LrGoalDocument|null>,save:(scope:string,draft:LrGoalDraft,expected:number,requestId:string,today:string,current:()=>boolean,signal?:AbortSignal)=>run(scope,current,signal,{draft,expected,requestId,today}) as Promise<LrGoalSaveResult>,async close(){try{(await connection)?.close();}finally{connection=null;}}};
}
