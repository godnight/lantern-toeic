'use client';
import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {AccountClosure} from './account-closure';
import type {PhoneAccountActions} from './account-panel';
import type {ConfirmClosure} from '@/lib/account-closure-client';
import {PhoneLoginConsent,useLoginConsent} from './login-consent';
import {PublicInfoLinks} from '../learn/legal-pages';
import {validateProductCredentials} from '@/lib/product-identity';
import type {NativeAccountState} from '@/lib/native-account-controller';

type Field='username'|'password'|'confirmation';
type Errors=Partial<Record<Field,string>>;
export type HuaweiAccountActions={login:boolean;binding:boolean;onLogin:()=>void;onBind:()=>void};
export function accountNotice(state:NativeAccountState,mode:'register'|'login'){
 if(state.status==='checking')return state.message==='华为账号授权进行中，旧学习分区已暂停。'?'请在华为账号窗口完成授权。':'正在确认账号，请稍候。';
 if(state.status==='blocked'){
  if(/到期|有效期/.test(state.message))return '登录已过期，学习记录仍保存在本机。';
  if(/账号操作|结果未知|结果尚未确认|结果未确认/.test(state.message))return '操作结果尚未确认，学习记录已暂时保护。';
  return '暂时无法确认账号，学习记录已暂时保护。';
 }
 if(!state.message)return '';
 if(['手机号已绑定，学习记录仍属于当前账号。','华为账号已绑定，学习记录仍属于当前账号。','华为账号授权已取消。','该华为账号已绑定其他微光账号，请使用原账号登录。','华为账号操作未获确认，请稍后重试。'].includes(state.message))return state.message;
 if(/这不确认原账号操作结果/.test(state.message))return state.user?'已确认当前账号；之前操作的结果仍未确认。':'当前尚未登录。之前操作的结果仍未确认，可尝试登录同一账号。';
 if(/已退出本机/.test(state.message))return '已退出本机。';
 if(/退出/.test(state.message))return '退出结果仍未确认，请核对当前账号。';
 if(/频繁/.test(state.message))return '尝试过于频繁，请稍后再试。';
 if(/账号操作未获确认/.test(state.message))return mode==='register'?'注册未被接受。请检查输入，或尝试登录。':'登录未被接受。请检查输入，或稍后再试。';
 return '请核对当前账号后继续。';
}
export function LegacyAccountPanel({state,initialMode='register',onSubmit,onRecheck,onLogout,onEnter,onBack,onLegacy,huawei,phone,waitNotice,onConfirmClosure,nativeLogin=false}:{nativeLogin?:boolean;state:NativeAccountState;initialMode?:'register'|'login';onSubmit:(mode:'register'|'login',credentials:{username:string;password:string})=>Promise<void>|false;onRecheck:()=>void;onLogout:()=>void;onEnter:()=>void;onBack?:()=>void;onLegacy?:()=>void;huawei?:HuaweiAccountActions;phone?:PhoneAccountActions;waitNotice?:string;onConfirmClosure?:ConfirmClosure}){
 const [mode,setMode]=useState(initialMode),[username,setUsername]=useState(''),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[visible,setVisible]=useState(false),[switching,setSwitching]=useState(false),[errors,setErrors]=useState<Errors>({});
 const prefix=useId(),inputs=useRef<Partial<Record<Field,HTMLInputElement|null>>>({}),lastSubmit=useRef(initialMode);
 const clear=()=>{setPassword('');setConfirmation('');setVisible(false);setErrors({});};
 useEffect(()=>{if(state.status!=='ready')clear();},[state.status]);
 useEffect(()=>{const hide=()=>clear();window.addEventListener('pagehide',hide);document.addEventListener('visibilitychange',hide);return()=>{window.removeEventListener('pagehide',hide);document.removeEventListener('visibilitychange',hide);};},[]);
 const available=state.status==='ready'&&!state.unavailable&&state.capabilities.passwordLogin;
 const choosingLogin=state.status==='ready'&&!state.unavailable&&(!state.user||switching)&&!!(available||phone?.login||huawei?.login);
 const consent=useLoginConsent(nativeLogin&&choosingLogin);
 const formOpen=!phone?.form&&available&&(!state.user||switching),notice=waitNotice||accountNotice(state,lastSubmit.current),resultUnknown=state.status==='blocked'&&/账号操作|结果未知|结果尚未确认|结果未确认/.test(state.message);
 const change=(field:Field,value:string)=>{if(field==='username')setUsername(value);else if(field==='password')setPassword(value);else setConfirmation(value);setErrors(previous=>{const next={...previous};delete next[field];if(field==='password')delete next.confirmation;return next;});};
 const submit=async(event:FormEvent)=>{event.preventDefault();if(!available||!formOpen)return;const validation=validateProductCredentials(username,password,mode==='register'?confirmation:undefined);if(!validation.ok){setErrors({[validation.field]:validation.message});requestAnimationFrame(()=>{const input=inputs.current[validation.field];input?.focus({preventScroll:true});(input?.closest('label')??input)?.scrollIntoView({block:'start',behavior:'auto'});});return;}if(nativeLogin&&!consent.confirm())return;lastSubmit.current=mode;const submission=onSubmit(mode,validation.credentials);if(submission===false)return;clear();await submission;setSwitching(false);};
 const field=(name:Field,label:string,value:string)=>{
  const hint=name==='username'?'3–32 个英文字母、数字或下划线':name==='password'?'8–128 个字符':undefined;
  return <div style={{display:'grid',gap:6,minWidth:0}}><label className="field" style={{fontSize:'1rem',scrollMarginTop:16}} htmlFor={prefix+'-'+name}>{label}<input id={prefix+'-'+name} ref={element=>{inputs.current[name]=element;}} name={name} required style={{scrollMarginTop:16,fontSize:'1rem'}} autoComplete={name==='username'?'username':mode==='register'?'new-password':'current-password'} autoCapitalize={name==='username'?'none':undefined} autoCorrect={name==='username'?'off':undefined} spellCheck={name==='username'?false:undefined} type={name==='username'||visible?'text':'password'} value={value} aria-invalid={errors[name]?true:undefined} aria-describedby={errors[name]?prefix+'-'+name+'-error':hint?prefix+'-'+name+'-hint':undefined} onChange={event=>change(name,event.target.value)}/></label>{errors[name]?<p id={prefix+'-'+name+'-error'} role="alert" style={{margin:0,overflowWrap:'anywhere'}}>{errors[name]}</p>:hint&&<p id={prefix+'-'+name+'-hint'} style={{margin:0,fontSize:'0.875rem',color:'var(--muted-foreground)',overflowWrap:'anywhere'}}>{hint}</p>}</div>;
 };
 return <main className="workspace-account"><section className="panel" style={{display:'grid',gap:16,padding:24,maxWidth:620,minWidth:0,margin:'20px auto',fontSize:'1rem',lineHeight:1.6,overflowWrap:'anywhere'}} aria-busy={state.status==='checking'}>
  <h1 style={{fontSize:'1.5rem',margin:0}}>{state.status==='blocked'?'账号需要核对':formOpen?(mode==='register'?'注册微光账号':'登录微光账号'):'微光账号'}</h1>
  {notice&&<p role="status" aria-live="polite" style={{margin:0}}>{notice}</p>}
  {state.status==='ready'&&state.user&&<><p style={{margin:0}}>当前账号：<strong>{state.user.username}</strong></p><div className="button-row"><button style={{fontSize:'1rem'}} className="button primary" type="button" onClick={onBack??onEnter}>{onBack?'返回学习':'进入本机学习'}</button><button style={{fontSize:'1rem'}} className="button secondary" type="button" onClick={()=>{clear();phone?.onClose();setSwitching(true);setMode('login');}}>切换账号</button><button style={{fontSize:'1rem'}} className="button secondary" type="button" onClick={()=>{clear();onLogout();}}>退出本机</button></div></>}
  {state.status==='ready'&&state.user&&!state.unavailable&&!switching&&!phone?.form&&onConfirmClosure&&<AccountClosure key={state.user.id+':'+state.access.epoch} onConfirm={onConfirmClosure}/>}
  {state.status==='ready'&&state.user&&!state.unavailable&&huawei?.binding&&!phone?.form&&!switching&&<div style={{display:'grid',gap:8}}><button style={{fontSize:'1rem'}} className="button secondary" type="button" onClick={()=>{clear();huawei.onBind();}}>绑定华为账号</button><p style={{margin:0,fontSize:'0.875rem',color:'var(--muted-foreground)'}}>绑定到当前微光账号，保留现有学习记录与登录方式，不会合并其他微光账号。</p></div>}
  {state.status==='ready'&&state.user&&!state.unavailable&&phone?.binding&&!switching&&!phone.form&&<button type="button" className="button secondary" onClick={()=>{clear();phone.onOpen('bind');}}>绑定手机号</button>}
  {!phone?.form&&consent.control}
  {state.status==='ready'&&!state.unavailable&&(!state.user||switching)&&huawei?.login&&!phone?.form&&<button style={{fontSize:'1rem'}} className="button primary" type="button" onClick={()=>{if(!nativeLogin||consent.confirm()){clear();huawei.onLogin();}}}>华为账号登录</button>}
  {state.status==='ready'&&!state.unavailable&&(!state.user||switching)&&phone?.login&&!phone.form&&<button type="button" className="button secondary" onClick={()=>{clear();phone.onOpen('login');}}>手机号验证码登录</button>}
  {phone?.form&&<><PhoneLoginConsent.Provider value={consent}>{phone.form}</PhoneLoginConsent.Provider><button type="button" className="text-button" onClick={phone.onClose}>返回账号选项</button></>}
  {state.status==='blocked'&&<><p style={{margin:0}}>{resultUnknown?'上次操作的结果还未确认，请重新核对账号后继续。':'请联网重新核对账号后继续。'}</p><button style={{fontSize:'1rem'}} className="button primary" type="button" onClick={()=>{clear();onRecheck();}}>重新核对账号</button></>}
  {state.status==='ready'&&state.unavailable&&<p role="alert">账号服务尚未启用或当前设备不支持，暂时不能注册、登录。</p>}
  {formOpen&&<form noValidate onSubmit={event=>void submit(event)} style={{display:'grid',gap:16,minWidth:0}}>
   {field('username','用户名',username)}{field('password','密码',password)}
   <button type="button" style={{fontSize:'1rem'}} className="text-button" aria-pressed={visible} onClick={()=>setVisible(!visible)}>{visible?'隐藏密码':'显示密码'}</button>
   {mode==='register'&&field('confirmation','再次输入密码',confirmation)}
   <div className="button-row"><button style={{fontSize:'1rem'}} className="button primary" type="submit">{mode==='register'?'注册':'登录'}</button><button style={{fontSize:'1rem'}} className="button secondary" type="button" onClick={()=>{clear();setMode(mode==='register'?'login':'register');}}>{mode==='register'?'已有账号，去登录':'注册新账号'}</button>{switching&&<button type="button" style={{fontSize:'1rem'}} className="text-button" onClick={()=>{clear();setSwitching(false);}}>取消切换</button>}</div>
  </form>}
  {onLegacy&&<button type="button" style={{fontSize:'1rem'}} className="text-button" onClick={()=>{clear();onLegacy();}}>查看旧本机数据与备份</button>}
  <details><summary>账号说明</summary><div style={{display:'grid',gap:10,paddingTop:12}}><p>用户名为3–32位英文字母、数字或下划线，不区分大小写，首尾空白会去除。</p><p>密码为8–128个有效字符，不含空字符；首尾空白属于密码。</p><p>暂不支持找回密码。登录后可在账号与安全中申请注销账号。</p></div></details><PublicInfoLinks compact kinds={nativeLogin&&choosingLogin?['support']:undefined}/>
 </section></main>;
}
