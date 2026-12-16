'use client';
import {useLayoutEffect,useRef,useState} from 'react';
import {useLearningAccess} from '@/lib/learning-access';
import {checkRecordingFile,recordingRestoreMessage,type RestoreOriginalResult} from '@/lib/recording-file-restore';
import type {Recording} from '@/lib/study-model';

export type RestoreRecordingFile=(recording:Recording,file:Blob,signal:AbortSignal)=>Promise<RestoreOriginalResult>;
type Selection={file:Blob;name:string;url:string;controller:AbortController};

/** Mounted only on the missing entry. An in-flight file picker, preview or
 * transaction belongs to this mount and this recording. */
export function RestoreRecordingFile({recording,onRestore,onDone}:{recording:Recording;onRestore:RestoreRecordingFile;onDone:(result:RestoreOriginalResult)=>void}){
 const access=useLearningAccess();
 const attempt=useRef<AbortController|null>(null);
 const audioUrl=useRef('');
 const [selection,setSelection]=useState<Selection|null>(null);
 const [ready,setReady]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const release=()=>{
  attempt.current?.abort();attempt.current=null;
  if(audioUrl.current){URL.revokeObjectURL(audioUrl.current);audioUrl.current='';}
 };
 useLayoutEffect(()=>release,[recording.id,recording.createdAt,recording.mime]);
 const clear=()=>{release();setSelection(null);setReady(false);setBusy(false);setMessage('');};
 const live=(controller:AbortController)=>attempt.current===controller&&!controller.signal.aborted&&access();
 const pick=async(file:File)=>{
  clear();
  if(!access())return;
  const controller=new AbortController();attempt.current=controller;
  try{
   const checked=await checkRecordingFile(file,recording);
   if(!live(controller))return;
   const url=URL.createObjectURL(checked);audioUrl.current=url;
   setSelection({file:checked,name:file.name,url,controller});
  }catch(e){if(live(controller))setMessage(recordingRestoreMessage(e));}
 };
 const confirm=async()=>{
  if(!selection||!ready||busy||!live(selection.controller))return;
  setBusy(true);setMessage('');
  try{
   const result=await onRestore(recording,selection.file,selection.controller.signal);
   if(live(selection.controller)){clear();onDone(result);}
  }catch(e){
   if(live(selection.controller)){setBusy(false);setMessage(recordingRestoreMessage(e));}
  }
 };
 return <div className="recording-file-restore">
  <label className="speaking-text-file">选择原音频 <input type="file" accept=".m4a,.wav,.webm,.ogg,audio/*" disabled={busy} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void pick(file);}}/></label>
  {selection&&<><p>已选 {selection.name}。请试听，确认这是上方日期和标题对应的录音。</p>
   <audio key={selection.url} className="speaking-audio" controls preload="auto" aria-label="试听所选原音频" src={selection.url}
    onPlay={e=>{if(!live(selection.controller))e.currentTarget.pause();}}
    onCanPlay={e=>{if(live(selection.controller)&&!e.currentTarget.error&&e.currentTarget.duration!==0)setReady(true);}}
    onError={()=>{if(live(selection.controller)){setReady(false);setMessage('所选文件无法播放，请选择可试听的原音频');}}}/>
   <div className="button-row"><button type="button" className="button primary" disabled={!ready||busy} onClick={()=>void confirm()}>{busy?'正在恢复…':'确认恢复到这条录音'}</button>
   <button type="button" className="button secondary" onClick={clear}>取消</button></div></>}
  {message&&<p role="alert">{message}</p>}
 </div>;
}
