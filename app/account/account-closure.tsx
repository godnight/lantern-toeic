'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {SupportMailActions} from '../learn/legal-pages';
import {validClosureInput,type ConfirmClosure,type ClosureResult} from '@/lib/account-closure-client';

const messages:Record<ClosureResult,string>={
  confirmed:'已确认此申请对应当前账号。客服办理后会通过邮件告知结果。',
  refused:'核身未通过。请核对客服回复中的申请编号和核身码；如已使用或过期，请联系原受理人。',
  unauthenticated:'当前会话已失效，请重新核对账号。',
  unavailable:'在线核身暂未开放。请通过原申请邮件联系受理人。',
  unknown:'尚未确认核身结果。请联系原受理人查核。'
};

export function AccountClosure({onConfirm}:{onConfirm:ConfirmClosure}){
  const [open,setOpen]=useState(false);
  return open?<ClosureApplication onConfirm={onConfirm} onBack={()=>setOpen(false)}/>:
    <button className="button secondary" type="button" onClick={()=>setOpen(true)}>申请注销账号</button>;
}

function ClosureApplication({onConfirm,onBack}:{onConfirm:ConfirmClosure;onBack:()=>void}){
  const [caseId,setCaseId]=useState(''),[challenge,setChallenge]=useState(''),[result,setResult]=useState<ClosureResult|null>(null);
  const [pending,setPending]=useState(false),busy=useRef(false),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  async function submit(event:FormEvent){
    event.preventDefault();
    const input={caseId:caseId.trim(),challenge:challenge.trim()};
    if(busy.current||result==='confirmed'||!validClosureInput(input))return;
    busy.current=true;setPending(true);setChallenge('');setResult(null);
    try{
      const reply=await onConfirm(input);
      if(alive.current)setResult(reply);
    }catch{if(alive.current)setResult('unknown');}
    finally{busy.current=false;if(alive.current)setPending(false);}
  }
  return <section style={{display:'grid',gap:12,minWidth:0}} aria-label="申请注销账号">
    <h2>申请注销账号</h2>
    <p>请发送注销申请邮件。我们从收到申请之日起 15 个工作日内办理并回复。打开草稿后，请在邮件应用中确认发送；受理情况以客服回复为准。</p>
    <p>注销完成后，你将无法再登录这个微光账号。账号的登录凭据和绑定关系将被删除，注销办理及必要的安全记录会保留。本机学习记录、录音和已导出的文件需由你自行管理。</p>
    <SupportMailActions closure/>
    <p>收到客服的申请编号和核身码后，请在要注销的账号内确认。请勿在邮件中发送密码、登录验证码或会话凭据。</p>
    {result!=='confirmed'&&<form onSubmit={event=>void submit(event)} style={{display:'grid',gap:10,minWidth:0}}>
      <label className="field">申请编号<input required autoComplete="off" spellCheck={false} autoCapitalize="none" value={caseId} disabled={pending} onChange={event=>{setCaseId(event.target.value);setResult(null);}}/></label>
      <label className="field">核身码<input required type="password" autoComplete="off" spellCheck={false} autoCapitalize="none" value={challenge} disabled={pending} onChange={event=>{setChallenge(event.target.value);setResult(null);}}/></label>
      <button className="button secondary" type="submit" disabled={pending||!validClosureInput({caseId:caseId.trim(),challenge:challenge.trim()})}>{pending?'正在核对…':'确认申请注销当前账号'}</button>
    </form>}
    {result&&<p role="status">{messages[result]}</p>}
    <button className="text-button" type="button" onClick={onBack}>返回账号选项</button>
  </section>;
}
