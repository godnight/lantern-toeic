import {ONLINE_LEARNING_ASSISTANT_ENABLED} from './build-capabilities';
export type SpeechState='preparing'|'listening'|'finishing';
type SpeechReply={version:1;id:string;ok:boolean;state?:'listening'|'finishing'|'done';text?:string;code?:string};
declare global {
 interface Window {
  LanternAssistantSpeechHost?:{start:(message:string)=>void;finish:(id:string)=>void;cancel:(id:string)=>void};
  __LANTERN_ASSISTANT_SPEECH__?:(message:SpeechReply)=>void;
 }
}
type Pending={receive:(reply:SpeechReply)=>void};
const pending=new Map<string,Pending>();
export function startAssistantSpeech(owner:string,signal:AbortSignal,onState:(state:SpeechState)=>void){
 if(!ONLINE_LEARNING_ASSISTANT_ENABLED)return {result:Promise.reject<string>(new Error('unavailable')),finish:()=>{}};
 const host=window.LanternAssistantSpeechHost,id='speech-'+crypto.randomUUID();
 let finish=()=>{};
 const result=new Promise<string>((resolve,reject)=>{
  if(signal.aborted){reject(new DOMException('Cancelled','AbortError'));return;}
  if(!host||window.location.origin!=='https://lantern.local'){reject(new Error('unsupported'));return;}
  window.__LANTERN_ASSISTANT_SPEECH__=value=>{if(value?.version===1&&typeof value.id==='string'&&typeof value.ok==='boolean')pending.get(value.id)?.receive(value);};
  const cleanup=()=>{clearTimeout(timer);pending.delete(id);signal.removeEventListener('abort',cancel);};
  const cancel=()=>{cleanup();try{host.cancel(id);}catch{}reject(new DOMException('Cancelled','AbortError'));};
  const timer=setTimeout(()=>{cleanup();try{host.cancel(id);}catch{}reject(new Error('timeout'));},50000);
  finish=()=>{if(pending.has(id)){try{host.finish(id);}catch{cancel();}}};
  pending.set(id,{receive:value=>{
   if(!value.ok){cleanup();reject(new Error(value.code??'recognition'));return;}
   if(value.state==='listening'||value.state==='finishing'){onState(value.state);return;}
   if(value.state==='done'&&typeof value.text==='string'&&value.text.length<=16000){cleanup();resolve(value.text);}
  }});
  signal.addEventListener('abort',cancel,{once:true});
  try{onState('preparing');host.start(JSON.stringify({version:1,id,owner}));}
  catch{cleanup();reject(new Error('unavailable'));}
 });
 return {result,finish:()=>finish()};
}
export function speechError(code:string){
 return ({permission:'未开启麦克风权限，可以继续打字。',unsupported:'此设备暂不支持语音输入，可以使用系统键盘或打字。',unauthorized:'请先登录，再使用语音输入。',busy:'麦克风正在使用，请稍后再试。',empty:'没有听清，请再说一次。',timeout:'语音输入已超时，可以重试。',unavailable:'语音输入暂不可用，可以继续打字。',recognition:'没有识别成功，请重试或打字。'} as Record<string,string>)[code]??'没有识别成功，请重试或打字。';
}
