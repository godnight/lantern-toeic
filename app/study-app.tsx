'use client';
import {useState,useEffect} from 'react';
import {WebOfflineProduct} from './learn/web-offline-product';
import type {PwaOfflineCandidate} from '@/lib/pwa-cold-offline/client';
import type {WebOfflineBuildConfig} from '@/lib/pwa-cold-offline/product-config';
import {useProductSession} from '@/lib/use-product-session';
import {LearningAccessContext,useLearningAccess} from '@/lib/learning-access';
import type {AccountAccess} from '@/lib/session-proof';
import {GuestDataRecovery} from './learn/guest-data-recovery';
import AccountForm from './account/account-form';
import {PublicInfoLinks} from './learn/legal-pages';
import {applyDocumentTheme} from '@/lib/ui-theme';
import {hasSpeakingRecovery} from '@/lib/speaking-recovery';
import {PreparedStudyContent} from './learn/prepared-study-content';
import type {NativeWorkspaceResume} from '@/lib/native-workspace-resume';
import {nativePracticeGroupAvailable} from '@/lib/native-practice-group-channel';
import {startWebPracticeSync} from '@/lib/cloud-sync/web-practice-sync';
import type {NativeWordRatingPort} from '@/lib/cloud-sync/web-word-ratings';
const loadWorkspace=()=>import('./study-workspace').then(module=>module.StudyWorkspace);
export type StudyWorkspaceProps={
 owner:string|null; nativeMode?:boolean; onAccount?:()=>void; legacyAvailable?:boolean;
 remoteLearningEnabled?:boolean;
 groupContinuationEnabled?:boolean;
 practiceTransfer?:'checkins'|'practice'|'read'|'practiceWithWords'|'readWithWords';
 wordRatingAccess?:AccountAccess; nativeWordRatingPort?:NativeWordRatingPort; onWordRatingIdentityRejected?:(access:AccountAccess)=>void;
 resumeSnapshot?:NativeWorkspaceResume|null; onResumeSnapshot?:(snapshot:NativeWorkspaceResume|null)=>void;
};
type StudyAppProps=StudyWorkspaceProps & {webOffline?:WebOfflineBuildConfig;initialAccount?:boolean;accountAvailable?:boolean; access?:AccountAccess; webPracticeReadEnabled?:boolean;webPracticeUploadEnabled?:boolean;webWordRatingsEnabled?:boolean};
export default function StudyApp(props:StudyAppProps){
 if(props.webOffline&&!props.nativeMode)return <WebOfflineProduct config={props.webOffline} initialAccount={props.initialAccount} online={(access,onAccount,offline)=><><WebPracticeSync offline={offline} access={access} uploadEnabled={!!props.webPracticeUploadEnabled} onIdentityRejected={()=>window.dispatchEvent(new Event('lantern-web-session-recheck'))}/><StudyWorkspace owner={access.owner} onAccount={onAccount} practiceTransfer={props.webPracticeUploadEnabled?(props.webWordRatingsEnabled?'practiceWithWords':'practice'):(props.webWordRatingsEnabled?'readWithWords':'read')} wordRatingAccess={props.webWordRatingsEnabled?access:undefined} onWordRatingIdentityRejected={()=>window.dispatchEvent(new Event('lantern-web-session-recheck'))} groupContinuationEnabled={!!props.webPracticeUploadEnabled&&!!props.groupContinuationEnabled}/></>}/>;
 return <OnlineStudyApp {...props}/>;
}
function OnlineStudyApp({owner:initialOwner,nativeMode=false,onAccount,legacyAvailable=false,access:externalAccess,remoteLearningEnabled=false,practiceTransfer,webPracticeReadEnabled=false,webPracticeUploadEnabled=false,webWordRatingsEnabled=false,groupContinuationEnabled=false,nativeWordRatingPort,onWordRatingIdentityRejected,resumeSnapshot,onResumeSnapshot}:StudyAppProps){
 const practiceSite=!nativeMode&&webPracticeReadEnabled;
 const webTransfer=webPracticeUploadEnabled
  ? (webWordRatingsEnabled?'practiceWithWords':'practice')
  : (webWordRatingsEnabled?'readWithWords':'read');
 const session=useProductSession(practiceSite?undefined:initialOwner,nativeMode,practiceSite||initialOwner!==null),[recover,setRecover]=useState(false);
 const owner=practiceSite?session.access?.owner??null:initialOwner;
 const signedOut=practiceSite&&session.status==='ready'&&!owner;
 useEffect(()=>{if(signedOut)window.location.replace('/account?mode=login');},[signedOut]);
 useEffect(()=>{if(!document.documentElement.dataset.uiTheme)applyDocumentTheme('paper');},[]);
 if(recover)return <GuestDataRecovery nativeMode={nativeMode} onBack={()=>setRecover(false)}/>;
 if(!owner&&!practiceSite)return <><AccountForm/><button className="button secondary" style={{margin:24}} onClick={()=>setRecover(true)}>查看旧本机数据与备份</button></>;
 if(signedOut)return <main className="workspace"><a href="/account?mode=login">登录账号</a></main>;
 const access=nativeMode?externalAccess:session.access;
 const allowed=!!owner&&session.status==='ready'&&access?.owner===owner&&access.canAccess();
 const guard=(event:{preventDefault:()=>void;stopPropagation:()=>void})=>{if(!access?.assertAccess()){event.preventDefault();event.stopPropagation();}};
 return <><SpeakingRecoveryGuard/>{allowed&&access?<LearningAccessContext.Provider value={access}><section style={{display:'contents'}} onPointerDownCapture={guard} onClickCapture={guard} onKeyDownCapture={guard} onSubmitCapture={guard} onInputCapture={guard}>
  {practiceSite&&<WebPracticeSync uploadEnabled={webPracticeUploadEnabled} key={JSON.stringify([owner,access.epoch])} access={access} onIdentityRejected={session.holdIfCurrent}/>}
  <StudyWorkspace key={JSON.stringify([nativeMode,owner,access.epoch])} owner={owner} nativeMode={nativeMode} onAccount={onAccount} legacyAvailable={legacyAvailable}
   groupContinuationEnabled={nativeMode?nativePracticeGroupAvailable():practiceSite&&webPracticeUploadEnabled&&groupContinuationEnabled}
   practiceTransfer={practiceSite?webTransfer:practiceTransfer}
   wordRatingAccess={(practiceSite&&webWordRatingsEnabled||nativeMode&&nativeWordRatingPort?.access===access)?access:undefined}
   nativeWordRatingPort={nativeMode?nativeWordRatingPort:undefined} onWordRatingIdentityRejected={nativeMode?onWordRatingIdentityRejected:session.holdIfCurrent}
   remoteLearningEnabled={!practiceSite&&remoteLearningEnabled} resumeSnapshot={resumeSnapshot} onResumeSnapshot={onResumeSnapshot}/></section></LearningAccessContext.Provider>:<main className="workspace"><section className="panel" aria-live="polite"><h1>核对账号状态</h1><p>{session.status==='checking'?'正在确认账号，请稍候。':'暂时无法确认账号，已保存的学习记录会保留。'}</p><button className="button primary" onClick={()=>nativeMode?onAccount?.():session.recheck()}>重新核对账号</button><PublicInfoLinks compact/></section></main>}</>;
}

function WebPracticeSync({access,onIdentityRejected,uploadEnabled,offline}:{access:AccountAccess;uploadEnabled:boolean;onIdentityRejected:(lease:AccountAccess)=>void;offline?:PwaOfflineCandidate}){
 const [failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  if(offline){let active=true,busy=false;const sync=async()=>{if(busy||!active||!access.canAccess())return;busy=true;try{const ok=await offline.onlineSyncOnce(access.owner!,uploadEnabled);if(active)setFailed(!ok);}finally{busy=false;}};void sync();const timer=setInterval(()=>void sync(),3000);return()=>{active=false;clearInterval(timer);};}
  try{return startWebPracticeSync(access,ok=>setFailed(!ok),onIdentityRejected,uploadEnabled);}
  catch{setFailed(true);}
 },[access,onIdentityRejected,uploadEnabled,attempt,offline]);
 if(!failed)return null;
 return <aside className="panel" aria-live="polite">{uploadEnabled?'部分作答或打卡尚未同步，本机记录已保留。':'暂时无法读取账号的练习记录。'}
  <button type="button" className="button secondary" onClick={()=>{setFailed(false);setAttempt(n=>n+1);}}>{uploadEnabled?'重新同步':'重新读取'}</button>
 </aside>;
}
export function SpeakingRecoveryGuard(){
 useEffect(()=>{const protect=(event:BeforeUnloadEvent)=>{if(hasSpeakingRecovery()){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',protect);return()=>window.removeEventListener('beforeunload',protect);},[]);
 return null;
}
export function StudyWorkspace(props:StudyWorkspaceProps){
 const current=useLearningAccess(props.owner,true);
 return <PreparedStudyContent loader={loadWorkspace} componentProps={props} current={current} nativeStartup={props.nativeMode}/>;
}
