import {confirmedFirstConflict,createPracticeGroupChannelFromRequest,type GroupChannel,type TransferRequest} from './practice-group-transfer';

type Bridge = {requestPractice:(raw:string)=>void;requestGroup:(raw:string)=>void;cancel:(id:string)=>void;drain:(id:string)=>void};
type GroupWindow = Window & {LanternStudySyncHost?:Bridge;__lanternPracticeGroupReceive?:(event:unknown)=>void};
const pending = new Map<string,(status:number,body:unknown)=>void>();
const record = (v:unknown):v is Record<string,unknown> => typeof v==='object' && v!==null && !Array.isArray(v);

function nativeWindow():GroupWindow|null {
  if(typeof window==='undefined' || window.top!==window || window.location.origin!=='https://lantern.local')return null;
  const target=window as GroupWindow, bridge=target.LanternStudySyncHost;
  return bridge && [bridge.requestPractice,bridge.requestGroup,bridge.cancel,bridge.drain].every(fn=>typeof fn==='function') &&
    typeof target.crypto?.randomUUID==='function' ? target : null;
}

export function nativePracticeGroupAvailable():boolean { return nativeWindow()!==null; }

function receive(event:unknown) {
  if(!record(event) || typeof event.id!=='string' || !Number.isSafeInteger(event.status) ||
    Object.keys(event).sort().join(',')!=='body,id,status')return;
  pending.get(event.id)?.(Number(event.status),event.body);
}

export function createNativePracticeGroupChannel(owner:string,current:()=>boolean,signal:AbortSignal):GroupChannel|null {
  const target=nativeWindow();
  if(!target)return null;
  const bridge=target.LanternStudySyncHost!;
  const currentOwner=()=>!signal.aborted && current() && nativeWindow()?.LanternStudySyncHost===bridge;
  async function requestOnce(body?:TransferRequest,after?:string):Promise<Record<string,unknown>> {
    if(!target || !currentOwner())throw Error('账号已变化，请重新打开练习记录。');
    if(target.__lanternPracticeGroupReceive && target.__lanternPracticeGroupReceive!==receive)throw Error('练习移交通道暂不可用。');
    const id=target.crypto.randomUUID();
    if(pending.has(id))throw Error('练习移交通道暂不可用。');
    const message=body?{id,owner,action:'group-write',transfer:{...body,owner}}:{id,owner,action:'group-list',after:after??null};
    return new Promise((resolve,reject)=>{
      const cleanup=()=>{
        clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
        pending.delete(id);
        if(!pending.size && target.__lanternPracticeGroupReceive===receive)delete target.__lanternPracticeGroupReceive;
      };
      const cancel=()=>{
        cleanup();
        try{bridge.cancel(id);}catch{}
        reject(Error('尚未确认移交结果，请重新读取。'));
      };
      const timer=setTimeout(cancel,15000);
      target.__lanternPracticeGroupReceive=receive;
      pending.set(id,(status,result)=>{
        cleanup();
        if(!currentOwner())return reject(Error('账号已变化，请重新打开练习记录。'));
        if(status===503 && record(result) && Object.keys(result).length===1 && result.code==='busy')
          return reject(Object.assign(Error('同步正在进行。'),{code:'native-group-busy'}));
        if(status===409 && body?.action==='offer'){
          const proof=confirmedFirstConflict(result,owner,body);
          if(proof)return reject(Object.assign(Error('本账号已在另一组完成部分题目的首次作答。'),{code:proof.code,proof}));
        }
        if(status===409)return reject(Object.assign(Error('进度尚未同步，或这组练习已在另一设备领取。请刷新后重试。'),{code:'group-conflict'}));
        if(status!==200 || !record(result) || result.owner!==owner)return reject(Error('尚未确认移交结果，请重新读取。'));
        resolve(result);
      });
      signal.addEventListener('abort',cancel,{once:true});
      try{bridge.requestGroup(JSON.stringify(message));}catch{cancel();}
    });
  }
  return createPracticeGroupChannelFromRequest(async(body,after)=>{
    // "busy" is produced by the host before it starts HTTP. Leave time for
    // the preceding page or practice upload to release the shared lane.
    for(let n=0;;n++){
      try{return await requestOnce(body,after);}
      catch(error){
        if(n>=3 || !record(error) || error.code!=='native-group-busy' || !currentOwner())throw error;
        await new Promise<void>(resolve=>setTimeout(resolve,100*(n+1)));
      }
    }
  });
}
