'use client';
import {useEffect,useState,type ReactNode} from 'react';
import AccountForm from '../account/account-form';
import {useProductSession} from '@/lib/use-product-session';
import {LearningAccessContext} from '@/lib/learning-access';
import type {AccountAccess} from '@/lib/session-proof';
import {openWebOfflineProduct} from '@/lib/pwa-cold-offline/product-runtime';
import type {WebOfflineBuildConfig} from '@/lib/pwa-cold-offline/product-config';
import type {PwaOfflineCandidate} from '@/lib/pwa-cold-offline/client';
import {OrdinaryPractice} from '@/lib/pwa-cold-offline/practice-candidate';
import {prepareStudyContent} from '@/lib/prepare-study-content';
import type {Question} from '@/lib/study-model';
import './web-offline-product.css';

type Props={config:WebOfflineBuildConfig;initialAccount?:boolean;online:(access:AccountAccess,onAccount:()=>void,client:PwaOfflineCandidate)=>ReactNode};
export function WebOfflineProduct(props:Props){
 const [client,setClient]=useState<PwaOfflineCandidate|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{document.documentElement.dataset.theme='paper';let current=true,opened:PwaOfflineCandidate|undefined;void openWebOfflineProduct(props.config).then(value=>{opened=value;if(current)setClient(value);else void value.dispose();},()=>{if(current)setError(true);});return()=>{current=false;void opened?.dispose();};},[props.config,retry]);
 if(!client)return <main className="workspace"><section className="panel"><h1>{error?'暂时无法准备离线学习':'正在准备学习页面'}</h1>{error&&<><p>请联网后重试。</p><button className="button primary" onClick={()=>{setError(false);setRetry(x=>x+1);}}>重试</button><a href="/account?mode=login">在线登录</a></>}</section></main>;
 return <WebOfflineSession {...props} client={client}/>;
}
function WebOfflineSession({client,initialAccount,online}:Props&{client:PwaOfflineCandidate}){
 const [account,setAccount]=useState(!!initialAccount),[accountKey,setAccountKey]=useState(0),[refreshPending,setRefreshPending]=useState(false);
 const session=useProductSession(undefined,false,!account,client);
 const [choice,setChoice]=useState(false),[pending,setPending]=useState(false),[recoverable,setRecoverable]=useState(false),[permitted,setPermitted]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[local,setLocal]=useState<AccountAccess|null>(null),[questions,setQuestions]=useState<Question[]|null>(null);
 const refresh=async()=>{const state=await client.preference();setChoice(state.personalDevice);setPending(state.pending);setRecoverable(state.recoverable);setPermitted(state.permitted);};
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),1000);return()=>clearInterval(timer);},[client]);
 useEffect(()=>{const recheck=()=>session.recheck();window.addEventListener('lantern-web-session-recheck',recheck);return()=>window.removeEventListener('lantern-web-session-recheck',recheck);},[session.recheck]);
 const access=local?.canAccess()?local:session.access;
 const localMode=access?.scope==='local-study-only';
 useEffect(()=>{let active=true;if(localMode)void prepareStudyContent().then(()=>import('@/lib/question-catalog')).then(({QUESTIONS})=>{if(active)setQuestions(QUESTIONS);});return()=>{active=false;};},[localMode]);
 useEffect(()=>{if(!local)return;const t=setInterval(()=>{if(!local.canAccess())setLocal(null);},250);return()=>clearInterval(t);},[local]);
 const openAccount=async()=>{await client.revoke();setLocal(null);setAccountKey(x=>x+1);setAccount(true);};
 useEffect(()=>{if(!account&&refreshPending&&session.status==='checking')setRefreshPending(false);if(!account&&!refreshPending&&session.status==='ready'&&!session.access?.owner)setAccount(true);},[account,refreshPending,session.status,session.access]);
 if(account)return <><div className="pwa-offline-toolbar">{pending&&<p>上次账号操作未完成确认。可重新登录继续在线学习。</p>}<button onClick={()=>{setRefreshPending(true);setAccount(false);setLocal(null);}}>返回学习</button></div><AccountForm key={accountKey} initialMode="login" offline={client} onAuthenticated={()=>{setLocal(null);setRefreshPending(true);setAccount(false);}}/></>;
 const changeChoice=async(value:boolean)=>{setBusy(true);try{await client.choosePersonalDevice(value);setLocal(null);await refresh();setNotice(value?'已选择本人的设备。联网准备后即可离线练习。':'已关闭离线学习。');}catch{setNotice('暂时无法保存，请重试。');}finally{setBusy(false);}};
 const enable=async()=>{setBusy(true);try{const remote=session.access;if(!remote||remote.scope!=='remote'||!remote.assertAccess())throw Error('remote-required');const lease=await client.requestPermit();if(!lease||lease.owner!==remote.owner){await client.revoke();throw Error('owner-changed');}await refresh();setNotice('离线练习已准备好。');}catch{setNotice(pending?'请先确认上次账号操作，再准备离线学习。':'暂时无法准备，请联网后重试。');}finally{setBusy(false);}};
 const enterLocal=async()=>{const lease=await client.restore();if(lease)setLocal(lease);else setNotice('离线练习尚未准备好，请先联网准备。');};
 return <>
  <section className="pwa-offline-toolbar" aria-label="本机离线学习">
   <details><summary>离线学习</summary><label><input type="checkbox" checked={choice} disabled={busy} onChange={event=>void changeChoice(event.target.checked)}/>这是本人的设备，启用离线学习</label><p>共用或公共浏览器请勿开启。离线可完成已缓存的阅读练习和打卡。</p>
    {choice&&<><button disabled={busy||session.access?.scope!=='remote'||pending&&!recoverable} onClick={()=>void enable()}>准备离线练习</button><button disabled={busy||!permitted||pending} onClick={()=>void enterLocal()}>打开缓存练习</button></>}
    <a href="/offline-candidate/">打开可离线启动的学习页面</a>{pending&&<p>上次账号操作尚未确认，离线学习暂不可用。</p>}{notice&&<p role="status">{notice}</p>}
   </details><button onClick={()=>void openAccount()}>账号与安全</button>
  </section>
  {access?.owner&&access.canAccess()?<LearningAccessContext.Provider value={access}>
   {localMode?<main className="workspace pwa-offline-practice"><h1>离线阅读练习</h1><p>作答与打卡保存在本机，联网后同步。</p>{questions?<OrdinaryPractice key={access.owner+':'+access.epoch} access={access} client={client} questions={questions} maxQuestions={5}/>:<p role="status">正在准备练习…</p>}<button onClick={()=>{setLocal(null);session.recheck();}}>返回在线学习</button></main>:online(access,()=>void openAccount(),client)}
  </LearningAccessContext.Provider>:<main className="workspace"><section className="panel"><h1>{session.status==='checking'?'正在核对账号':'暂时无法打开学习'}</h1><p>请联网后重试，或打开已准备好的离线练习。</p><button className="button primary" onClick={()=>{setLocal(null);session.recheck();}}>重新连接</button><button onClick={()=>void openAccount()}>重新登录</button></section></main>}
 </>;
}
