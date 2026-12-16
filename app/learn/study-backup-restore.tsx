'use client';
import {useLayoutEffect,useRef,useState} from 'react';
import {Upload} from 'lucide-react';
import {useLearningAccess,useVerifiedLearningAccount} from '@/lib/learning-access';
import {parseStudyBackup,StudyBackupConflictError} from '@/lib/study-backup';
import type {StudyData} from '@/lib/study-model';

type Props={
 owner:string|null;
 disabled:boolean;
 restore:(value:unknown,profile?:boolean,onError?:(message:string)=>void)=>boolean;
};

export function StudyBackupRestore({owner,disabled,restore}:Props){
 const account=useVerifiedLearningAccount(owner);
 const canWrite=useLearningAccess(owner);
 const input=useRef<HTMLInputElement>(null);
 const generation=useRef(0);
 const [preview,setPreview]=useState<{data:StudyData;ticket:number}|null>(null);
 const [profile,setProfile]=useState(false);
 const [message,setMessage]=useState('');
 const blocked=disabled||!account;
 useLayoutEffect(()=>{
  setPreview(null);setMessage('');setProfile(false);
  return ()=>{generation.current++;};
 },[owner,account?.epoch,blocked]);

 async function select(file?:File){
  const ticket=++generation.current;
  setPreview(null);setMessage('');setProfile(false);
  if(!file||blocked||!canWrite())return;
  try{
   const bytes=await file.text();
   if(ticket!==generation.current||!canWrite())return;
   const data=parseStudyBackup(bytes);
   setPreview({data,ticket});
  }catch(error){
   if(ticket===generation.current&&canWrite())setMessage(error instanceof StudyBackupConflictError?error.message:'无法读取这份学习记录备份，请重新选择导出的 JSON 文件。');
  }
 }
 async function confirm(){
  if(!preview||blocked||preview.ticket!==generation.current||!canWrite())return;
  const ticket=++generation.current;
  setPreview(null);setProfile(false);setMessage('正在合并学习记录…');
  let failure='恢复未完成，请保留备份重试。';
  const write=()=>ticket===generation.current&&canWrite()&&restore(preview.data,profile,reason=>{failure=reason;});
  try{
   const ok=navigator.locks?await navigator.locks.request('lantern-study-restore:'+owner,write):write();
   if(ticket===generation.current&&canWrite())setMessage(ok?'学习记录已合并到当前账号。'+(preview.data.recordings.length?'录音仅恢复了资料，音频文件需另行保存。':''):failure);
  }catch{
   if(ticket===generation.current&&canWrite())setMessage(failure);
  }
 }
 return <div>
  <button type="button" className="button secondary" disabled={blocked} onClick={()=>input.current?.click()}><Upload size={16}/>恢复学习记录</button>
  <input ref={input} type="file" accept="application/json,.json" hidden disabled={blocked} aria-label="选择学习记录备份"
    onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';void select(file);}}/>
  {preview&&account&&<div role="group" aria-label="确认学习记录归属">
    <p>当前账号：<strong>{account.user.username}</strong>。这份备份没有账号标识，请确认其中的记录属于此账号。</p>
    <p>作答 {preview.data.attempts.length} 条 · 打卡 {preview.data.checkins.length} 条 · 录音资料 {preview.data.recordings.length} 条</p>
    <label><input type="checkbox" checked={profile} onChange={e=>setProfile(e.currentTarget.checked)}/> 同时恢复个人目标与设置</label>
    <div className="button-row">
      <button type="button" className="button primary" onClick={confirm}>确认恢复到当前账号</button>
      <button type="button" className="button secondary" onClick={()=>{generation.current++;setPreview(null);setProfile(false);}}>取消</button>
    </div>
  </div>}
  {message&&<p role="status">{message}</p>}
 </div>;
}
