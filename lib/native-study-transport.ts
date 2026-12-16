// Candidate-only ArkWeb adapter; credentials and URL stay in native code.
type WireResponse={status:number;body:unknown};
type Pending={wordRating:boolean;resolve:(reply:WireResponse)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>;cleanup:()=>void};
type NativeStudyError=Error & {code?:'NATIVE_BUSY'|'NATIVE_REQUEST_LIMIT'|'NATIVE_AUTH'|'NATIVE_CONFLICT'|'NATIVE_EVENT_CONFLICT'|'NATIVE_ATTEMPT_WAITING'|'NATIVE_TRANSIENT'};
type Target={location:{origin:string};top?:unknown;self?:unknown;crypto:{randomUUID:()=>string};
  LanternStudySyncHost?:{request?:(raw:string)=>void;requestCheckin?:(raw:string)=>void;requestPractice?:(raw:string)=>void;requestWordRating?:(raw:string)=>void;cancel:(id:string)=>void};__lanternStudySyncReceive?:(payload:unknown)=>void};
type Payload={owner:string;wire?:unknown;checkpoint?:string|null;continuation?:string|null;signal:AbortSignal};
export function createNativeStudyTransport(target:Target=window as unknown as Target,mode:'study'|'checkin'|'practice'='study'){
 const requestMethod=mode==='practice'?'requestPractice':mode==='checkin'?'requestCheckin':'request';
 const pending=new Map<string,Pending>();let disposed=false;
 const trusted=()=>target.location.origin==='https://lantern.local'&&(target.top===undefined||target.top===target.self);
 const previous=target.__lanternStudySyncReceive;
 function finish(id:string,body?:unknown,error?:Error,status=200){const item=pending.get(id);if(!item)return;pending.delete(id);clearTimeout(item.timer);item.cleanup();if(error)item.reject(error);else item.resolve({status,body});}
 const receive=(input:unknown)=>{
  if(disposed||!trusted()||!input||typeof input!=='object'||Array.isArray(input))return;
  const value=input as {id?:unknown;status?:unknown;body?:unknown};if(typeof value.id!=='string'||!pending.has(value.id))return;
  if(pending.get(value.id)?.wordRating&&Object.keys(input).sort().join(',')==='body,id,status'&&
    value.body&&typeof value.body==='object'&&!Array.isArray(value.body)&&Object.keys(value.body).join(',')==='code'){
   const code=(value.body as {code?:unknown}).code;
   if(value.status===401&&code==='unauthenticated'||
      value.status===409&&(code==='owner-mismatch'||code==='review-required'||code==='event-payload-conflict')||
      value.status===422&&code==='invalid-word-fact')return finish(value.id,value.body,undefined,value.status);
  }
  if(Object.keys(input).sort().join(',')==='body,id,status'&&value.status===503&&value.body&&typeof value.body==='object'&&!Array.isArray(value.body)&&Object.keys(value.body).join(',')==='code'){
   const code=(value.body as {code?:unknown}).code;
   if(code==='busy'||code==='request_limit'||code==='unavailable'){const error:NativeStudyError=Error('study sync unavailable');error.code=code==='busy'?'NATIVE_BUSY':code==='request_limit'?'NATIVE_REQUEST_LIMIT':'NATIVE_TRANSIENT';return finish(value.id,undefined,error);}
  }
  if(Object.keys(input).sort().join(',')==='body,id,status'&&(value.status===401||value.status===409)&&value.body&&typeof value.body==='object'&&!Array.isArray(value.body)&&Object.keys(value.body).join(',')==='code'){
   const code=(value.body as {code?:unknown}).code;
   if(mode==='practice'&&value.status===409&&code==='attempt_waiting'){
    const error:NativeStudyError=Error('first attempt pending');error.code='NATIVE_ATTEMPT_WAITING';return finish(value.id,undefined,error);
   }
   if((value.status===401&&code==='unauthenticated')||(value.status===409&&(code==='conflict'||code==='event_conflict'))){const error:NativeStudyError=Error('study sync unavailable');error.code=value.status===401?'NATIVE_AUTH':code==='event_conflict'?'NATIVE_EVENT_CONFLICT':'NATIVE_CONFLICT';return finish(value.id,undefined,error);}
  }
  if(Object.keys(input).sort().join(',')!=='body,id,status'||value.status!==200||!value.body||typeof value.body!=='object'||Array.isArray(value.body))return finish(value.id,undefined,Error('study sync unavailable'));
  finish(value.id,value.body);
 };
 if(trusted())target.__lanternStudySyncReceive=receive;
 function request(action:'upload'|'pull',payload:Payload,wordRating=false):Promise<WireResponse>{
  const method=wordRating?'requestWordRating':requestMethod;
  if(disposed||!trusted()||typeof target.LanternStudySyncHost?.[method]!=='function'||typeof target.crypto?.randomUUID!=='function'||payload.signal.aborted)return Promise.reject(Error('study sync unavailable'));
  const id=target.crypto.randomUUID();if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)||pending.has(id))return Promise.reject(Error('study sync unavailable'));
  const fields=wordRating?(action==='upload'?{owner:payload.owner,fact:payload.wire}:{owner:payload.owner,cursor:payload.continuation??null}):
    action==='upload'?{owner:payload.owner,wire:payload.wire}:{owner:payload.owner,checkpoint:payload.checkpoint??null,continuation:payload.continuation??null};
  return new Promise((resolve,reject)=>{
   const abort=()=>{try{target.LanternStudySyncHost?.cancel(id);}catch{}finish(id,undefined,Error('study sync cancelled'));};
   const timer=setTimeout(()=>{try{target.LanternStudySyncHost?.cancel(id);}catch{}const error:NativeStudyError=Error('study sync timeout');error.code='NATIVE_TRANSIENT';finish(id,undefined,error);},15000);pending.set(id,{wordRating,resolve,reject,timer,cleanup:()=>payload.signal.removeEventListener('abort',abort)});
   payload.signal.addEventListener('abort',abort,{once:true});
   try{target.LanternStudySyncHost![method]!(JSON.stringify({id,action,...fields}));}catch{finish(id,undefined,Error('study sync unavailable'));}
  });
 }
 const ratings=mode==='practice'&&trusted()&&typeof target.LanternStudySyncHost?.requestWordRating==='function';
 return {upload:(payload:Payload)=>request('upload',payload),
  pull:async(payload:Payload)=>(await request('pull',payload)).body,
  wordRatingPull:ratings?(owner:string,cursor:string|null,signal:AbortSignal)=>request('pull',{owner,continuation:cursor,signal},true):undefined,
  wordRatingUpload:ratings?(owner:string,fact:unknown,signal:AbortSignal)=>request('upload',{owner,wire:fact,signal},true):undefined,
  dispose(){disposed=true;for(const id of [...pending.keys()]){try{target.LanternStudySyncHost?.cancel(id);}catch{}finish(id,undefined,Error('study sync cancelled'));}
   if(target.__lanternStudySyncReceive===receive){if(previous)target.__lanternStudySyncReceive=previous;else delete target.__lanternStudySyncReceive;}}
 };
}
