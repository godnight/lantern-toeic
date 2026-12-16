import {canonicalHash} from './domain-command';
import {readBoundedRequestBody} from './request-body';

export type PracticeGroupTransfer = {
 id:string; chainId:string; catalogVersion:string; questionIds:string[]; unitIds:string[];
 steps:{stepId:string;attemptId:string;commandId:string;initialSeen:boolean}[];
 cursor:number; answered:number; startedAt:string; timezone:string; checkinId:string;
 settlementCommandId:string; label:string;
};
type FirstAnchor={qid:string;firstAttemptId:string};
export type OfferedGroup = {revision:number;claimedBy:string|null;group:PracticeGroupTransfer;claimFirsts?:FirstAnchor[]};
export type TransferReceipt = {ok:true;owner:string;revision:number;groupId:string;claimedBy:string|null};
export type TransferRequest =
 | {action:'offer';device:string;baseRevision:number;group:PracticeGroupTransfer}
 | {action:'claim';device:string;baseRevision:number;groupId:string;groupHash?:string};
export type GroupChannel = {
 preflight?:()=>Promise<void>;
 list:()=>Promise<OfferedGroup[]>;
 write:(body:TransferRequest)=>Promise<TransferReceipt>;
};
const endpoint='/api/study?sync=practice-group-v1';
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const identifier=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=250;
const idList=(v:unknown):v is string[]=>Array.isArray(v)&&v.length>0&&v.length<=200&&v.every(identifier)&&new Set(v).size===v.length;
function validGroup(v:unknown): v is PracticeGroupTransfer {
 if(!record(v)||!identifier(v.id)||!identifier(v.chainId)||!identifier(v.checkinId)||!identifier(v.settlementCommandId)||
    !identifier(v.label)||!identifier(v.timezone)||!identifier(v.startedAt)||!Number.isFinite(Date.parse(v.startedAt))||
    !identifier(v.catalogVersion)||!/^practice-v1:[0-9a-f]{64}$/.test(v.catalogVersion)||!idList(v.questionIds)||!idList(v.unitIds)||
    !Number.isSafeInteger(v.cursor)||Number(v.cursor)<0||Number(v.cursor)>v.questionIds.length||Number(v.answered)>v.questionIds.length||
    (Number(v.answered)===v.questionIds.length&&v.cursor!==v.answered)||
    !(v.answered===v.cursor||v.answered===Number(v.cursor)+1)||!Array.isArray(v.steps)||v.steps.length!==v.questionIds.length)return false;
 return v.steps.every(s=>record(s)&&identifier(s.stepId)&&identifier(s.attemptId)&&identifier(s.commandId)&&typeof s.initialSeen==='boolean');
}
type Offer=Extract<TransferRequest,{action:'offer'}>;
export type GroupFirstConflict={code:'group-offer-first-conflict';owner:string;groupId:string;device:string;baseRevision:number;groupHash:string;conflicts:FirstAnchor[]};
function validAnchors(raw:unknown,group:PracticeGroupTransfer):raw is FirstAnchor[] {
 if(!Array.isArray(raw)||!raw.length||raw.length>group.steps.length-group.answered)return false;
 let previous=group.answered-1;
 const usedIds=new Set(group.steps.map(s=>s.attemptId));
 for(const conflict of raw){
  if(!record(conflict)||Object.keys(conflict).length!==2||typeof conflict.qid!=='string'||typeof conflict.firstAttemptId!=='string'||
     !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(conflict.firstAttemptId))return false;
  const i=group.questionIds.indexOf(conflict.qid);
  if(i<=previous||group.steps[i].initialSeen||usedIds.has(conflict.firstAttemptId))return false;
  previous=i;usedIds.add(conflict.firstAttemptId);
 }
 return true;
}
export function practiceGroupHash(group:PracticeGroupTransfer):string {
 const {id,chainId,catalogVersion,questionIds,unitIds,steps,cursor,answered,startedAt,timezone,checkinId,settlementCommandId,label}=group;
 const orderedSteps=steps.map(({stepId,attemptId,commandId,initialSeen})=>({stepId,attemptId,commandId,initialSeen}));
 const bytes=JSON.stringify({id,chainId,catalogVersion,questionIds,unitIds,steps:orderedSteps,cursor,answered,startedAt,timezone,checkinId,settlementCommandId,label});
 return canonicalHash(bytes);
}
export function confirmedFirstConflict(raw:unknown,owner:string,offer:Offer):GroupFirstConflict|null {
 if(!record(raw)||Object.keys(raw).length!==7||raw.code!=='group-offer-first-conflict'||raw.owner!==owner||raw.groupId!==offer.group.id||
    raw.device!==offer.device||raw.baseRevision!==offer.baseRevision||!validAnchors(raw.conflicts,offer.group))return null;
 return raw.groupHash===practiceGroupHash(offer.group)?raw as GroupFirstConflict:null;
}
export function createPracticeGroupChannel(owner:string,current:()=>boolean,signal:AbortSignal):GroupChannel{
 async function request(body?:TransferRequest,after?:string){
  if(!current()||signal.aborted)throw Error('账号已切换');
  const res=await fetch(after?endpoint+'&after='+encodeURIComponent(after):endpoint,{method:body?'POST':'GET',credentials:'same-origin',redirect:'error',cache:'no-store',
    headers:{Accept:'application/json','X-Lantern-Owner':owner,...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify({...body,owner})}:{}),signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
  if(res.status===409){
   if(body?.action==='offer'&&res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()==='application/json'){
    const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRequestBody(res,256*1024)));
    if(!current()||signal.aborted)throw Error('账号已切换');
    const proof=confirmedFirstConflict(raw,owner,body);
    if(proof)throw Object.assign(Error('同账号的另一组已保存这题的首答。'),{code:proof.code,proof});
   }
   throw Object.assign(Error('进度尚未同步，或这组练习已在另一设备领取。请刷新后重试。'),{code:'group-conflict'});
  }
  if(!res.ok)throw Error('无法连接练习同步服务，请稍后再试。');
  const result:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRequestBody(res,1024*1024)));
  if(!current()||signal.aborted||!record(result)||result.owner!==owner)throw Error('账号已变化，请重新打开练习记录。');
  return result;
 }
 return createPracticeGroupChannelFromRequest(request);
}
export function createPracticeGroupChannelFromRequest(request:(body?:TransferRequest,after?:string)=>Promise<Record<string,unknown>>):GroupChannel{
 return {
  async preflight(){const data=await request();if(!Array.isArray(data.groups)||(data.next!==null&&typeof data.next!=='string'))throw Error('本机已保存，服务暂未支持练习接续。');},
  async list(){const rows:OfferedGroup[]=[],seen=new Set<string>();let after:string|undefined;
   do{const data=await request(undefined,after);const values=data.groups;
   if(!Array.isArray(values)||!values.every(v=>record(v)&&Number.isSafeInteger(v.revision)&&Number(v.revision)>0&&(v.claimedBy===null||identifier(v.claimedBy))&&validGroup(v.group)&&
      (!Object.hasOwn(v,'claimFirsts')||v.claimedBy===null&&validAnchors(v.claimFirsts,v.group))))throw Error('无法核对设备间的练习记录。');
   for(const row of values as OfferedGroup[]){if(seen.has(row.group.id))throw Error('练习列表已变化，请刷新。');seen.add(row.group.id);rows.push(row);}
   if(data.next!==null&&(typeof data.next!=='string'||!values.length||data.next!==values.at(-1).group.id))throw Error('练习分页无效。');
   after=data.next??undefined;
   }while(after);return rows;},
  async write(body){const r=await request(body),id=body.action==='offer'?body.group.id:body.groupId;
   if(r.ok!==true||r.groupId!==id||r.revision!==body.baseRevision+1||r.claimedBy!==(body.action==='offer'?null:body.device))throw Error('移交结果尚未确认，请重新读取。');
   return r as TransferReceipt;}
 };
}
