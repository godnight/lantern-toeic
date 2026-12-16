'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowLeft,ArrowUp,Eye,EyeOff,Mic,Plus,Settings2,Square,X} from 'lucide-react';
import {Dialog,DialogContent,DialogTitle} from '@/components/ui/dialog';
import {assistantRequest,assistantError,DEFAULT_ASSISTANT,type AssistantConfig,type AssistantPayload} from '@/lib/learning-assistant';
import {registerNativeBack,subscribeNativeState} from '@/lib/native-host';
import {startAssistantSpeech,speechError,type SpeechState} from '@/lib/assistant-speech';
import {stopLessonAudio} from '@/lib/lesson-audio';
import './learning-assistant.css';

type Turn={id:string;question:string;answer:string;attachmentName?:string};
type Attachment={name:string;text:string};
type Props={owner:string;visible:boolean;access:()=>boolean;settingsRequest?:number};

export function LearningAssistant({owner,visible,access,settingsRequest=0}:Props){
 const [chat,setChat]=useState(false),[settings,setSettings]=useState(false);
 const [draft,setDraft]=useState(''),[attachment,setAttachment]=useState<Attachment|null>(null);
 const [turns,setTurns]=useState<Turn[]>([]),[waiting,setWaiting]=useState('');
 const [config,setConfig]=useState<AssistantConfig>(DEFAULT_ASSISTANT),[form,setForm]=useState<AssistantConfig>(DEFAULT_ASSISTANT);
 const [key,setKey]=useState(''),[showKey,setShowKey]=useState(false),[changed,setChanged]=useState(false);
 const [status,setStatus]=useState('未配置'),[notice,setNotice]=useState(''),[formNotice,setFormNotice]=useState('');
 const [busy,setBusy]=useState(false),[partial,setPartial]=useState('');
 const [speech,setSpeech]=useState<SpeechState|null>(null);
 const speechPending=useRef<AbortController|null>(null),speechFinish=useRef<()=>void>(()=>{}),speechVersion=useRef(0);
 const pending=useRef<AbortController|null>(null),version=useRef(0),alive=useRef(true);
 const input=useRef<HTMLTextAreaElement>(null),picker=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null);
 const fileVersion=useRef(0),seenSettingsRequest=useRef(settingsRequest);
 const canAccess=useRef(access);canAccess.current=access;

 function cancelSpeech(){speechVersion.current++;speechPending.current?.abort();speechPending.current=null;setSpeech(null);}
 function cancel(){cancelSpeech();version.current++;pending.current?.abort();pending.current=null;setBusy(false);setWaiting('');setPartial('');}
 async function dictate(){
  if(busy||speechPending.current||!canAccess.current())return;
  stopLessonAudio();setNotice('');
  const abort=new AbortController(),sequence=++speechVersion.current;speechPending.current=abort;
  const operation=startAssistantSpeech(owner,abort.signal,state=>{if(alive.current&&speechVersion.current===sequence)setSpeech(state);});
  speechFinish.current=operation.finish;
  try{
   const text=await operation.result;
   if(alive.current&&speechVersion.current===sequence&&canAccess.current()){
    setDraft(value=>(value+(value.trim()?'\n':'')+text).slice(0,16000));
    setNotice('已转为文字，确认后再发送。');
   }
  }catch(error){if(alive.current&&speechVersion.current===sequence&&(error as Error).name!=='AbortError')setNotice(speechError((error as Error).message));}
  finally{if(speechPending.current===abort){speechPending.current=null;if(alive.current)setSpeech(null);}}
 }
 async function operation(action:'status'|'save'|'clear'|'test'|'ask',payload:AssistantPayload={}){
  if(pending.current||speechPending.current||!canAccess.current())return null;
  const abort=new AbortController(),sequence=++version.current;pending.current=abort;setBusy(true);
  try{
   const reply=await assistantRequest(owner,action,payload,abort.signal,answer=>{if(alive.current&&version.current===sequence&&canAccess.current())setPartial(answer);});
   if(!alive.current||version.current!==sequence||!canAccess.current())return null;
   if(!reply.ok)throw new Error(reply.code);
   return reply;
  }catch(error){
   if(alive.current&&version.current===sequence&&(error as Error).name!=='AbortError'){
    const message=assistantError((error as Error).message);
    if(action==='ask')setNotice(message);else setFormNotice(message);
   }
   return null;
  }finally{
   if(pending.current===abort){pending.current=null;if(alive.current)setBusy(false);}
  }
 }
 useEffect(()=>{
  alive.current=true;
  void operation('status').then(reply=>{if(reply?.config){setConfig(reply.config);setForm(reply.config);setStatus(reply.config.hasKey?'已保存，未验证':'未配置');}});
  const off=subscribeNativeState(foreground=>{if(!foreground)cancel();});
  return()=>{alive.current=false;fileVersion.current++;version.current++;speechVersion.current++;speechPending.current?.abort();speechPending.current=null;pending.current?.abort();pending.current=null;off();};
 },[owner]); // Parent remounts this component with the verified account as its key.
 useEffect(()=>registerNativeBack(()=>{
  if(speechPending.current){cancelSpeech();return true;}
  if(settings){cancel();setSettings(false);setKey('');setShowKey(false);return true;}
  if(chat){setChat(false);return true;}
  return false;
 },70),[settings,chat]);
 useEffect(()=>{if(!visible&&!chat)cancelSpeech();},[visible,chat]);
 useEffect(()=>{if(settingsRequest!==seenSettingsRequest.current){seenSettingsRequest.current=settingsRequest;openSettings();}},[settingsRequest]);
 useEffect(()=>{if(list.current)list.current.scrollTop=list.current.scrollHeight;},[turns,waiting,notice]);
 function openSettings(){
  cancelSpeech();
  setForm(config);setKey('');setShowKey(false);setChanged(false);setFormNotice('');setSettings(true);
  void operation('status').then(reply=>{if(reply?.config){setConfig(reply.config);setForm(reply.config);setStatus(previous=>!reply.config!.hasKey?'未配置':previous==='未配置'?'已保存，未验证':previous);}});
 }
 function change(next:Partial<AssistantConfig>){setForm(value=>({...value,...next}));setChanged(true);setFormNotice('');}
 async function save(event:FormEvent){
  event.preventDefault();
  const target=form.baseUrl.trim().replace(/\/$/,'');
  const retain=config.hasKey&&form.provider===config.provider&&target===config.baseUrl;
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(form.model.trim())||!/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[a-zA-Z0-9._~-]+)*$/.test(target)||(!key.trim()&&!retain)||! /^[\x21-\x7e]{0,256}$/.test(key.trim())){setFormNotice('请填写 HTTPS 接口地址、模型和 API Key。');return;}
  setFormNotice('');
  const reply=await operation('save',{config:{provider:form.provider,baseUrl:form.baseUrl.trim().replace(/\/$/,''),model:form.model.trim()},apiKey:key.trim()});
  if(reply?.config){setConfig(reply.config);setForm(reply.config);setKey('');setShowKey(false);setChanged(false);setStatus('已保存，未验证');setFormNotice('配置已保存');}
 }
 async function testConnection(){
  if(changed){setFormNotice('请先保存当前配置。');return;}
  if(!config.hasKey){setFormNotice('请先保存模型配置。');return;}
  setFormNotice('正在测试连接…');
  const reply=await operation('test');
  if(reply){setStatus('连接成功');setFormNotice('连接成功');}
 }
 async function clear(){
  setFormNotice('');const reply=await operation('clear');
  if(reply?.config){setConfig(reply.config);setForm(reply.config);setKey('');setShowKey(false);setChanged(false);setStatus('未配置');setFormNotice('配置已清除');}
 }
 async function send(){
  if(!draft.trim()||busy||speechPending.current||!canAccess.current())return;
  setChat(true);setNotice('');
  if(!config.hasKey){openSettings();return;}
  const question=draft.trim(),selected=attachment;
  setWaiting(question);setPartial('');
  const reply=await operation('ask',{question,attachment:selected?.text??''});
  setWaiting('');setPartial('');
  if(reply?.answer){setTurns(previous=>[...previous,{id:crypto.randomUUID(),question,answer:reply.answer!,attachmentName:selected?.name}]);setDraft('');setAttachment(null);setStatus('连接成功');}
 }
 async function attach(file:File|undefined){
  const sequence=++fileVersion.current;
  if(!file)return;
  if(!/\.(txt|md|markdown)$/i.test(file.name)||file.size>32768){setNotice('请选择不超过 32 KB 的 TXT 或 Markdown 文件。');return;}
  try{
   const value=await file.arrayBuffer();
   const text=new TextDecoder('utf-8',{fatal:true}).decode(value);
   if(text.includes('\0'))throw new Error();
   if(sequence===fileVersion.current&&alive.current&&canAccess.current()){setAttachment({name:file.name,text});setNotice('');}
  }catch{if(alive.current)setNotice('文件无法读取，请选择 UTF-8 文本。');}
 }
 const editor=<div className="assistant-editor">
  {attachment&&<div className="assistant-file"><span>{attachment.name}</span><button type="button" aria-label="移除附件" onClick={()=>{fileVersion.current++;setAttachment(null);}} disabled={busy}><X size={18}/></button></div>}
  <div className="assistant-input-row">
   <button type="button" aria-label="添加文本文件" onClick={()=>picker.current?.click()} disabled={busy||!!speech}><Plus size={21}/></button>
   <textarea ref={input} rows={1} value={draft} maxLength={16000} placeholder="问学习助手…" aria-label="输入学习问题" disabled={busy||!!speech}
    onChange={event=>{setDraft(event.target.value);event.target.style.height='40px';event.target.style.height=Math.min(116,event.target.scrollHeight)+'px';}} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void send();}}}/>
   <button type="button" className={speech?'assistant-mic is-listening':'assistant-mic'} aria-label={speech==='listening'?'结束语音输入':'语音输入'} title="中文语音输入" disabled={busy||speech==='preparing'||speech==='finishing'} onClick={()=>speech==='listening'?speechFinish.current():void dictate()}>{speech?<Square size={18}/>:<Mic size={21}/>}</button>
   <button type="button" className="assistant-send" aria-label={busy?'取消请求':'发送问题'} disabled={!!speech||(!busy&&!draft.trim())} onClick={()=>busy?cancel():void send()}>{busy?<Square size={18}/>:<ArrowUp size={21}/>}</button>
  </div>
  {speech&&<div className="assistant-speech-status"><span role="status">{speech==='preparing'?'正在准备麦克风…':speech==='listening'?'请说中文，最长 20 秒…':'正在转为文字…'}</span><button type="button" onClick={cancelSpeech}>取消</button></div>}
  <input ref={picker} type="file" accept=".txt,.md,.markdown" hidden onChange={event=>{void attach(event.target.files?.[0]);event.target.value='';}}/>
 </div>;
 return <>
  {visible&&!chat&&!settings&&<div className="learning-assistant-home" aria-label="学习助手输入栏">{editor}{notice&&<p role="status">{notice}</p>}</div>}
  <Dialog open={chat&&!settings} onOpenChange={open=>{if(!settings){if(!open)cancelSpeech();setChat(open);}}}><DialogContent className="assistant-dialog assistant-chat" showCloseButton={false} aria-describedby={undefined}>
   <header><button type="button" aria-label="返回首页" onClick={()=>{cancelSpeech();setChat(false);}}><ArrowLeft size={22}/></button><DialogTitle>学习助手</DialogTitle><button type="button" aria-label="模型设置" onClick={openSettings} disabled={busy}><Settings2 size={22}/></button></header>
   <div className="assistant-messages" ref={list} role="log" aria-label="对话记录">
    {!turns.length&&!waiting&&<p className="assistant-empty">想问哪道题，或哪句英语？</p>}
    {turns.map(turn=><div key={turn.id} className="assistant-turn"><p className="assistant-question">{turn.question}{turn.attachmentName&&<small>{turn.attachmentName}</small>}</p><p className="assistant-answer"><span className="assistant-ai-label">AI 生成</span>{turn.answer}</p></div>)}
    {waiting&&<><p className="assistant-question">{waiting}</p><p className="assistant-answer" role="status">{partial&&<span className="assistant-ai-label">AI 生成</span>}{partial||'正在等待模型回复…'}</p></>}
    {notice&&<p role="status">{notice}</p>}
   </div>
   <footer>{editor}</footer>
  </DialogContent></Dialog>
  <Dialog open={settings} onOpenChange={open=>{setSettings(open);if(!open){cancel();setKey('');setShowKey(false);}}}><DialogContent className="assistant-dialog assistant-settings" showCloseButton={false} aria-describedby="assistant-privacy-note">
   <header><button type="button" aria-label="关闭模型设置" onClick={()=>{cancel();setSettings(false);setKey('');setShowKey(false);}}><ArrowLeft size={22}/></button><DialogTitle>模型设置</DialogTitle><span/></header>
   <div className="assistant-settings-body"><p className="assistant-connection"><strong>学习助手</strong><span>{changed?'未保存':status}</span></p>
    <form id="assistant-config" onSubmit={save} autoComplete="off">
     <label>服务商<select aria-label="服务商" value={form.provider} disabled={busy} onChange={event=>{const provider=event.target.value as AssistantConfig['provider'];change({provider,baseUrl:provider==='deepseek'?DEFAULT_ASSISTANT.baseUrl:'',model:provider==='deepseek'?DEFAULT_ASSISTANT.model:''});setKey('');}}><option value="deepseek">DeepSeek</option><option value="custom">自定义接口</option></select></label>
     <label>API Key<div className="assistant-key"><input aria-label="API Key" type={showKey?'text':'password'} value={key} disabled={busy} maxLength={256} autoComplete="off" spellCheck={false} placeholder={config.hasKey?'已保存，留空继续使用':'粘贴你的 API Key'} onChange={event=>{setKey(event.target.value);setChanged(true);setFormNotice('');}}/><button type="button" disabled={busy} aria-label={showKey?'隐藏 API Key':'显示 API Key'} onClick={()=>setShowKey(value=>!value)}>{showKey?<EyeOff size={19}/>:<Eye size={19}/>}</button></div></label>
     <label>模型{form.provider==='deepseek'?<select aria-label="模型" value={form.model} disabled={busy} onChange={event=>change({model:event.target.value})}><option value="deepseek-flash">DeepSeek Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option></select>:<input aria-label="模型" value={form.model} disabled={busy} maxLength={128} spellCheck={false} placeholder="填写模型 ID" onChange={event=>change({model:event.target.value})}/>}</label>
     <details open={form.provider==='custom'||undefined}><summary>高级设置</summary><label>接口地址<input aria-label="接口地址" type="url" value={form.baseUrl} disabled={busy||form.provider==='deepseek'} maxLength={256} spellCheck={false} placeholder="https://你的服务地址/v1" onChange={event=>change({baseUrl:event.target.value})}/></label><p>兼容 Chat Completions 的 HTTPS 接口。</p></details>
     <p id="assistant-privacy-note" className="assistant-note">密钥保存在本机。发送时，你输入的问题与所选文本会交给配置的服务商。</p>
     <p role="status" className="assistant-form-notice">{formNotice}</p>
     <button type="button" className="assistant-clear" disabled={busy||!config.hasKey} onClick={()=>void clear()}>清除配置</button>
    </form>
   </div>
   <footer className="assistant-config-actions"><button type="button" onClick={()=>busy?cancel():void testConnection()}>{busy?'取消请求':'测试连接'}</button><button type="submit" form="assistant-config" className="assistant-save" disabled={busy}>保存</button></footer>
  </DialogContent></Dialog>
 </>;
}
