import {isNativeForeground} from './native-host';

export type AppUpdateResult='available'|'current'|'dialog'|'unavailable';
declare global {
  interface Window { LanternUpdateHost?:{request:(id:string,action:string)=>string;cancel:(id:string)=>string}; }
}

/** Native independently verifies the caller and owns all store interaction. */
export function requestAppUpdate(action:'check'|'show',signal:AbortSignal):Promise<AppUpdateResult> {
  return new Promise(resolve=>{
    if(typeof window==='undefined'||window.top!==window||window.location.origin!=='https://lantern.local'||
      window.location.pathname!=='/'||!isNativeForeground()||signal.aborted){resolve('unavailable');return;}
    const host=window.LanternUpdateHost;
    if(!host){resolve('unavailable');return;}
    const id=crypto.randomUUID();let finished=false;
    const finish=(result:AppUpdateResult)=>{
      if(finished)return;finished=true;
      clearTimeout(timer);window.removeEventListener('lantern-app-update',response);signal.removeEventListener('abort',cancel);
      resolve(result);
    };
    const cancel=()=>{try{host.cancel(id);}catch{/* Native may already be detached. */}finish('unavailable');};
    const response=(event:Event)=>{
      const value=(event as CustomEvent<unknown>).detail;
      if(!value||typeof value!=='object')return;
      const result=value as {id?:unknown;status?:unknown};
      if(result.id!==id||!['available','current','dialog','unavailable'].includes(String(result.status)))return;
      if((action==='check'&&result.status==='dialog')||(action==='show'&&result.status!=='dialog'&&result.status!=='unavailable'))return;
      finish(result.status as AppUpdateResult);
    };
    const timer=setTimeout(cancel,30000);
    window.addEventListener('lantern-app-update',response);signal.addEventListener('abort',cancel,{once:true});
    try {if(host.request(id,action)!=='ACCEPTED')finish('unavailable');}catch{finish('unavailable');}
  });
}
