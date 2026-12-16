import {ONLINE_LEARNING_ASSISTANT_ENABLED} from './build-capabilities';
export type AssistantConfig = {provider:'deepseek'|'custom'; baseUrl:string; model:string; hasKey:boolean};
export type AssistantReply = {version:1; id:string; ok:boolean; code?:string; config?:AssistantConfig; answer?:string;partial?:boolean};
export type AssistantAction = 'status'|'save'|'clear'|'test'|'ask';
export type AssistantPayload = {config?:Omit<AssistantConfig,'hasKey'>; apiKey?:string; question?:string; attachment?:string};
export const DEFAULT_ASSISTANT:AssistantConfig={provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',hasKey:false};

declare global {
 interface Window {
  LanternAssistantHost?:{request:(message:string)=>void;cancel:(id:string)=>void};
  __LANTERN_ASSISTANT_REPLY__?:(message:AssistantReply)=>void;
 }
}
type Pending={resolve:(value:AssistantReply)=>void;reject:(reason:Error)=>void;cleanup:()=>void;onPartial?:(answer:string)=>void};
const pending=new Map<string,Pending>();
function receive(message:AssistantReply) {
 if(!message||message.version!==1||typeof message.id!=='string'||typeof message.ok!=='boolean')return;
 const item=pending.get(message.id);
 if(!item)return;
 if(message.partial===true){if(message.ok&&typeof message.answer==='string'&&message.answer.length<=65536)item.onPartial?.(message.answer);return;}
 pending.delete(message.id);item.cleanup();item.resolve(message);
}
export async function assistantRequest(owner:string,action:AssistantAction,payload:AssistantPayload={},signal?:AbortSignal,onPartial?:(answer:string)=>void):Promise<AssistantReply>{
 if(!ONLINE_LEARNING_ASSISTANT_ENABLED)throw new Error('unavailable');
 if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
 const host=window.LanternAssistantHost;
 if(!host||window.location.origin!=='https://lantern.local')throw new Error('unavailable');
 window.__LANTERN_ASSISTANT_REPLY__=receive;
 const id='assistant-'+crypto.randomUUID();
 return new Promise((resolve,reject)=>{
  const cancel=()=>{pending.delete(id);cleanup();try{host.cancel(id);}catch{}reject(new DOMException('Cancelled','AbortError'));};
  const timer=setTimeout(()=>{pending.delete(id);cleanup();try{host.cancel(id);}catch{}reject(new Error('timeout'));},65000);
  const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);};
  pending.set(id,{resolve,reject,cleanup,onPartial});signal?.addEventListener('abort',cancel,{once:true});
  try{host.request(JSON.stringify({version:1,id,owner,action,...payload}));}
  catch{pending.delete(id);cleanup();reject(new Error('unavailable'));}
 });
}
export function assistantError(code:string|undefined){
 return ({unauthorized:'请先登录，再使用学习助手。',unavailable:'学习助手暂不可用，请稍后再试。',invalid:'请检查接口地址、模型和 API Key。',unconfigured:'请先配置模型。',auth:'API Key 无效，请检查。',balance:'服务商余额不足。',rate:'请求较多，稍后重试。',timeout:'等待超时，可以重试。',network:'连接失败，请检查网络或接口地址。',response:'模型返回异常，请稍后重试。',storage:'配置未能保存，请重试。',busy:'上个操作尚未结束，请稍候。'} as Record<string,string>)[code??'']??'连接失败，请稍后重试。';
}
