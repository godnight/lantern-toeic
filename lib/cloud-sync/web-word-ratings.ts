import {canonicalJson} from '../domain-command';
import {readBoundedRequestBody} from '../request-body';
import {monotonicNow,readSessionProof,SESSION_PROOF_HEADER,type AccountAccess} from '../session-proof';
import {parseWordRatingFact,projectWordRatings,vocabularyKey,type WordRatingFact} from '../vocabulary-model';

const endpoint='/api/vocabulary?sync=word-card-v1';
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);

type WordRatingReply={status:number;body:unknown};
export type NativeWordRatingPort={
 readonly access:AccountAccess;
 readonly signal:AbortSignal;
 wordRatingPull:(owner:string,cursor:string|null,signal:AbortSignal)=>Promise<WordRatingReply>;
 wordRatingUpload:(owner:string,fact:WordRatingFact,signal:AbortSignal)=>Promise<WordRatingReply>;
};

/** Local applied commands remain the upload queue. A complete authenticated
 * snapshot or an exact reply acknowledges the immutable event and its rating. */
export function startWordRatingSync(access:AccountAccess,readLocal:()=>Promise<WordRatingFact[]>,
  onRejected:(lease:AccountAccess)=>void,onResult:(ok:boolean)=>void,native?:NativeWordRatingPort) {
 const owner=access.owner,lease=access.sessionSignal;
 if(!owner||!lease||access.scope!=='remote'||!access.canAccess()||native&&native.access!==access)return;
 const key=vocabularyKey(owner),cancel=new AbortController();
 let running=false,dirty=false;
 function current(){return !cancel.signal.aborted&&!lease!.aborted&&!native?.signal.aborted&&access.canAccess();}
 function guard(){if(!current())throw Error('词卡账号已切换');}
 function reject():never {onRejected(access);throw Error('请重新核对账号');}
 function signal(){return AbortSignal.any([cancel.signal,lease!,AbortSignal.timeout(15000),...(native?[native.signal]:[])]);}
 function checked(reply:WordRatingReply){
  guard();
  if(reply.status===401||reply.status===403||reply.status===409&&record(reply.body)&&reply.body.code==='owner-mismatch')reject();
  return reply;
 }
 // Ordinary practice and word cards share one native request slot. A busy
 // response means the host did not dispatch this request.
 async function nativeRequest(send:(requestSignal:AbortSignal)=>Promise<WordRatingReply>){
  const requestSignal=signal();
  for(const delay of [0,100,350,1000]){
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   guard();
   if(requestSignal.aborted)throw Error('词卡请求已结束');
   try{return checked(await send(requestSignal));}
   catch(error){if(!record(error)||error.code!=='NATIVE_BUSY'||delay===1000)throw error;}
  }
  throw Error('词卡同步暂时不可用');
 }
 async function request(url:string,init:RequestInit={}) {
  guard();
  const res=await fetch(url,{...init,credentials:'same-origin',cache:'no-store',redirect:'error',
   signal:signal(),
   headers:{Accept:'application/json',...init.headers}});
  guard();
  if(res.status===401||res.status===403)reject();
  if(![200,409,422].includes(res.status))throw Error('词卡同步暂时不可用');
  const body:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRequestBody(res,1024*1024)));
  return checked({status:res.status,body});
 }
 async function synchronize(){
  if(!native){
   const start=monotonicNow();
   const session=await request('/api/auth/session',{headers:{[SESSION_PROOF_HEADER]:'2'}});
   if(session.status!==200||readSessionProof(session.body,'http',monotonicNow()-start)?.user.id!==owner)reject();
  }
  const remote=new Map<string,WordRatingFact>(),seenCursors=new Set<string>();
  let cursor='';
  do {
   guard();
   const page=native?await nativeRequest(requestSignal=>native.wordRatingPull(owner!,cursor||null,requestSignal)):
    await request(endpoint+(cursor?'&cursor='+encodeURIComponent(cursor):''),{headers:{'X-Lantern-Owner':owner!}});
   if(page.status!==200||!record(page.body))throw Error('词卡记录读取失败');
   if(page.body.owner!==owner)reject();
   const {facts,nextCursor}=page.body;
   if(!Array.isArray(facts)||remote.size+facts.length>100000||
      !(nextCursor===null||typeof nextCursor==='string'&&nextCursor.length>0&&nextCursor.length<=4096&&facts.length&&!seenCursors.has(nextCursor)))throw Error('词卡分页数据无法核实');
   for(const row of facts){
    const f=parseWordRatingFact(row);
    if(remote.has(f.event.id))throw Error('词卡分页包含重复记录');
    remote.set(f.event.id,f);
   }
   cursor=typeof nextCursor==='string'?nextCursor:'';
   if(cursor)seenCursors.add(cursor);
  }while(cursor);
  const local=await readLocal();guard();
  let complete=true;
  // Snapshot matches are also the readback after a lost upload response.
  for(const f of local){
   const existing=remote.get(f.event.id);
   if(existing){if(canonicalJson(existing)!==canonicalJson(f))throw Error('原词卡评级与云端记录冲突');continue;}
   guard();
   const reply=native?await nativeRequest(requestSignal=>native.wordRatingUpload(owner!,f,requestSignal)):await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Lantern-Owner':owner!},
    body:JSON.stringify({owner,fact:f})});
   if(reply.status!==200){complete=false;continue;}
   if(!record(reply.body)||reply.body.ok!==true||reply.body.owner!==owner||
      canonicalJson(parseWordRatingFact(reply.body.fact))!==canonicalJson(f))throw Error('词卡保存回执与原记录不符');
   remote.set(f.event.id,f);
  }
  guard();
  if(projectWordRatings(localStorage,key,[...remote.values()]))window.dispatchEvent(new CustomEvent('lantern-vocabulary-changed',{detail:key}));
  return complete;
 }
 async function run(){
  if(!current())return;
  if(running){dirty=true;return;}
  running=true;
  try{
   do{
    dirty=false;
    try{const ok=await synchronize();if(current())onResult(ok);}
    catch{if(current())onResult(false);}
   }while(dirty&&current());
  }finally{running=false;}
 }
 const wake=()=>void run(),hint=(event:Event)=>{if((event as CustomEvent).detail===owner)wake();};
 window.addEventListener('online',wake);
 window.addEventListener('focus',wake);
 window.addEventListener('lantern-word-rating-committed',hint);
 const timer=setInterval(wake,60000);
 wake();
 return ()=>{cancel.abort();clearInterval(timer);window.removeEventListener('online',wake);window.removeEventListener('focus',wake);window.removeEventListener('lantern-word-rating-committed',hint);};
}
