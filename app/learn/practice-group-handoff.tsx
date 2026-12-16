'use client';
import {useContext,useEffect,useMemo,useState,useRef} from 'react';
import {createNativePracticeGroupChannel} from '@/lib/native-practice-group-channel';
import {LearningAccessContext} from '@/lib/learning-access';
import {createPracticeGroupChannel,type OfferedGroup,type GroupChannel} from '@/lib/practice-group-transfer';
import type {PracticeWorkflowController} from '@/lib/use-practice-workflow';

import {groupInstallationId} from '@/lib/practice-group-installation';
export function usePracticeGroupChannel(enabled:boolean,owner:string|null,nativeMode:boolean){
 const access=useContext(LearningAccessContext);
 return useMemo(()=>enabled&&owner&&access?.scope==='remote'&&access.owner===owner&&access.sessionSignal?
  (nativeMode?createNativePracticeGroupChannel:createPracticeGroupChannel)(owner,access.canAccess,access.sessionSignal):null,[enabled,owner,access,nativeMode]);
}
export function useSavedGroupSync(channel:GroupChannel|null,workflow:PracticeWorkflowController){
 const access=useContext(LearningAccessContext),latest=useRef(workflow);latest.current=workflow;
 const pending=workflow.sessions.filter(s=>s.offerPending).map(s=>s.id).sort().join('|');
 useEffect(()=>{
  if(!channel||!access||!pending)return;
  const activeChannel=channel;
  let inactive=false,running=false,timer:ReturnType<typeof setTimeout>|undefined,delay=800;
  async function send(){if(inactive||running||!access?.canAccess()||!navigator.onLine)return;
   running=true;
   try{
    const device=await groupInstallationId();
    for(const id of pending.split('|')){
     if(inactive||!access.canAccess())return;
     await latest.current.offerGroup?.(id,device,activeChannel);
    }
   }catch{/* Local progress is still queued. Retry from the original frozen row. */}
   finally{running=false;if(!inactive){clearTimeout(timer);timer=setTimeout(()=>void send(),delay);delay=Math.min(delay*2,60000);}}
  }
  const wake=()=>{if(document.visibilityState==='visible'){clearTimeout(timer);delay=800;void send();}};
  void send();window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake);
  return()=>{inactive=true;clearTimeout(timer);window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake);};
 },[channel,access,pending]);
}
export function PracticeGroupHandoff({channel,workflow}:{channel:GroupChannel;workflow:PracticeWorkflowController}){
 const access=useContext(LearningAccessContext);
 const reads=useRef(0);
 const [entries,setEntries]=useState<OfferedGroup[]>([]),[status,setStatus]=useState(''),[device,setDevice]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let current=true;
   async function update(){if(!channel||document.visibilityState==='hidden')return;
    const read=++reads.current;
    try{const [id,rows]=await Promise.all([groupInstallationId(),channel.list()]);if(current&&read===reads.current&&access?.canAccess()){setDevice(id);setEntries(rows);}}
    catch(e){if(current&&read===reads.current&&access?.canAccess())setStatus(e instanceof Error?e.message:'暂时无法读取。');}}
   void update();window.addEventListener('focus',update);window.addEventListener('online',update);
   return ()=>{current=false;window.removeEventListener('focus',update);window.removeEventListener('online',update);};
 },[channel,access]);
 if(!channel||!access?.canAccess())return null;
 const localGroups=workflow.sessions.filter(s=>s.status==='active'&&!s.integrityError&&s.task?.origin.kind==='reading'&&!s.restartOf);
 const remaining=entries.filter(e=>e.group.cursor<e.group.questionIds.length&&(e.claimedBy===null||e.claimedBy===device)&&
    !localGroups.some(s=>s.id===e.group.id&&(!s.offeredToDevice||Number(s.offerBaseRevision)>=e.revision)));
 async function act(which:'reload'|'offer'|'receive',id?:string,entry?:OfferedGroup){
  if(!channel||busy||!access?.assertAccess())return;
  setBusy(true);setStatus('');
  try{
   const installation=await groupInstallationId();if(!access.canAccess())return;setDevice(installation);
   const result=which==='offer'&&id?await workflow.offerGroup?.(id,installation,channel):
    which==='receive'&&entry?await workflow.receiveGroup?.(entry,installation,channel):null;
   if(!access.canAccess())return;
   if(result&&'reason'in result)throw Error(result.reason);
   const read=++reads.current,rows=await channel.list();if(!access.canAccess()||read!==reads.current)return;
   setEntries(rows);
   if(which==='offer'){
    const remote=rows.find(row=>row.group.id===id);
    if(!remote)setStatus('本组仍保存在当前设备。');
    else if(remote.group.cursor===remote.group.questionIds.length)setStatus('本组已完成。');
    else if(remote.claimedBy===null)setStatus('进度已移交，可以在另一台设备的练习记录中领取。');
    else setStatus(remote.claimedBy===installation?'本机已领取这组练习。':'另一台设备已领取这组练习。');
   }
  }catch(error){if(access.canAccess())setStatus(error instanceof Error?error.message:'暂时无法核对练习。');}
  finally{if(access.canAccess())setBusy(false);}
 }
 return <section aria-label="跨设备续练" className="practice-record-row">
  <div><h3>跨设备续练</h3><p>普通阅读保存后，可在同一账号的设备上继续。</p></div>
  <button type="button" className="text-button" disabled={busy} onClick={()=>void act('reload')}>刷新可领取练习</button>
  {localGroups.filter(s=>s.offerPending&&!entries.some(e=>e.group.id===s.id)).map(s=><div key={s.id}><span>{s.task?.label} · 第 {s.cursor+1} 题</span>{' '}
   <button type="button" className="button secondary" disabled={busy||workflow.busy} onClick={()=>void act('offer',s.id)}>重试同步</button></div>)}
  {entries.filter(e=>e.group.cursor===e.group.questionIds.length&&localGroups.some(s=>s.id===e.group.id)).map(e=><p key={e.group.id}>{e.group.label} · 另一设备已完成 {e.group.answered}/{e.group.questionIds.length} 题</p>)}
  {entries.filter(e=>e.group.cursor<e.group.questionIds.length&&e.claimedBy&&e.claimedBy!==device).map(e=><p key={e.group.id}>{e.group.label} · 已同步 {e.group.answered}/{e.group.questionIds.length} 题 · 另一设备正在继续</p>)}
  {remaining.map(e=><div key={e.group.id}><span>{e.group.label} · 已答 {e.group.answered}/{e.group.questionIds.length}</span>{' '}
    <button type="button" className="button secondary" disabled={busy||workflow.busy} onClick={()=>void act('receive',undefined,e)}>继续这组练习</button></div>)}
  {status&&<p role="status">{status}</p>}
 </section>;
}
