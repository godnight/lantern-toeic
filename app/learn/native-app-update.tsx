'use client';

import {useEffect,useRef,useState} from 'react';
import {requestAppUpdate,type AppUpdateResult} from '@/lib/native-app-update';
import {subscribeNativeState} from '@/lib/native-host';

export function NativeAppUpdate(){
  const [status,setStatus]=useState<AppUpdateResult|'idle'|'checking'>('idle');
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{
    const unsubscribe=subscribeNativeState(foreground=>{
      if(!foreground){pending.current?.abort();pending.current=null;setStatus('idle');}
    });
    return ()=>{pending.current?.abort();pending.current=null;unsubscribe();};
  },[]);
  const run=async()=>{
    if(pending.current)return;
    const controller=new AbortController();pending.current=controller;
    const action=status==='available'?'show':'check';setStatus('checking');
    const result=await requestAppUpdate(action,controller.signal);
    if(pending.current===controller&&!controller.signal.aborted){pending.current=null;setStatus(result);}
  };
  const message=status==='available'?'发现新版本':status==='current'?'已是最新版本':status==='unavailable'?'暂时无法检查，请稍后重试':status==='dialog'?'请按华为应用市场提示操作':'';
  return <div className="v040-native-update">
    <button type="button" onClick={()=>void run()} disabled={status==='checking'}>{status==='checking'?'正在检查…':status==='available'?'查看更新':'检查更新'}</button>
    {message&&<p role="status">{message}</p>}
  </div>;
}
