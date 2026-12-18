'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import StudyApp from '@/app/study-app';
import {AccountPanel} from '@/app/account/account-panel';
import {NativeStudyWait} from '@/app/learn/native-study-wait';
import PhoneFlow from '@/app/account/phone-flow';
import type {PhoneCapabilities,PhoneChallenge,PhoneOutcome,PhonePurpose,PhoneVerification} from '@/lib/phone-auth-client';
import type {NativeAuthProviders,NativeIdentityAction} from '@/lib/native-auth-transport';
import {GuestDataRecovery} from '@/app/learn/guest-data-recovery';
import {awaitingNativePageState,subscribeNativeState,registerNativeBack} from '@/lib/native-host';
import {createNativeAuthTransport} from '@/lib/native-auth-transport';
import {INITIAL_NATIVE_ACCOUNT_STATE,NativeAccountController,type NativeAccountState} from '@/lib/native-account-controller';
import {applyDocumentTheme} from '@/lib/ui-theme';
import {permitCurrentNativeTheme,revokeNativeTheme} from '@/lib/native-theme';
import {attachNativePracticeSync,hasNativePracticeSync,hasNativeWordRatingSync,attachNativeCheckinSync,hasNativeCheckinSync} from '@/lib/cloud-sync/native-account-root';
import {resumeForOwner,type NativeWorkspaceResume} from '@/lib/native-workspace-resume';
import type {NativeWordRatingPort} from '@/lib/cloud-sync/web-word-ratings';
import type {AccountAccess} from '@/lib/session-proof';
import {observeEarOwner,stopEar} from './ear-lessons/ear-player';

type PhoneDraft={owner:string|null;purpose:PhonePurpose;challenge:PhoneChallenge|null;outcome:PhoneOutcome|null};
type ProviderSnapshot=NativeAuthProviders&PhoneCapabilities&{state:NativeAccountState};

export default function NativeAccountRoot(){
 const [state,setState]=useState<NativeAccountState>(INITIAL_NATIVE_ACCOUNT_STATE),[accountOpen,setAccountOpen]=useState(false),[legacy,setLegacy]=useState(false),[returnOwner,setReturnOwner]=useState<string|null>(null),[providers,setProviders]=useState<ProviderSnapshot|null>(null);
 const [phoneDraft,setPhoneDraft]=useState<PhoneDraft|null>(null);
 const [waitNotice,setWaitNotice]=useState<NativeAccountState|null>(null);
 const controller=useRef<NativeAccountController|null>(null);
 const [wordPort,setWordPort]=useState<NativeWordRatingPort|null>(null);
 const onWordIdentityRejected=useCallback((access:AccountAccess)=>{
  const active=controller.current;
  const snapshot=active?.getSnapshot();
  if(snapshot?.status==='ready'&&snapshot.access===access&&access.canAccess())active?.hold('账号会话需要重新核对，原学习记录已保留。');
 },[]);
 const discovering=useRef<Promise<void>|null>(null);
 const savedWorkspace=useRef<NativeWorkspaceResume|null>(null);
 const studyTransfer=useRef<'practiceWithWords'|'practice'|'checkins'|undefined>(undefined);
 const captureWorkspace=useCallback((snapshot:NativeWorkspaceResume|null)=>{
  const current=controller.current?.getSnapshot();
  if(current!==state||current.status!=='ready'||!current.user||current.access.owner!==current.user.id||!current.access.canAccess())return;
  savedWorkspace.current=resumeForOwner(snapshot,current.user.id);
 },[state]);
 useEffect(()=>{
  const practiceSync=hasNativePracticeSync(),checkinSync=hasNativeCheckinSync();
  studyTransfer.current=practiceSync?(hasNativeWordRatingSync()?'practiceWithWords':'practice'):checkinSync?'checkins':undefined;
  const transport=createNativeAuthTransport();
  const value=new NativeAccountController(transport,undefined,{localOffline:practiceSync||checkinSync});controller.current=value;
  const detachSync=practiceSync?attachNativePracticeSync(value,setWordPort):checkinSync?attachNativeCheckinSync(value):()=>{};
  let foreground=true,initialized=false,legacyCheck=false,lastOwner:string|null=null;
  const off=value.subscribe((next,sync)=>{
   if(next.status!=='checking')legacyCheck=false;
   if(next.status==='ready')observeEarOwner(next.user?.id??null);
   // A new account proof invalidates the previous partition's system-bar theme.
   // Only a confirmed signed-out account page can authorize its current theme.
   revokeNativeTheme();
   // Never carry a named theme into an anonymous, failed or different account.
   // A normal suspend/resume of the same owner keeps the existing canvas.
   if(next.status==='ready'||(next.status==='blocked'&&!next.passive)){
    const owner=next.status==='ready'?next.user?.id??null:null;
    if(lastOwner!==null&&owner!==lastOwner){
     applyDocumentTheme(document.documentElement.style.colorScheme==='dark'?'crystal':'paper');
    }
    lastOwner=owner;
   }
   if(next.status==='ready'&&!next.user&&!next.unavailable)permitCurrentNativeTheme(()=>value.getSnapshot()===next&&next.access.canAccess());
   if(next.status==='ready')setPhoneDraft(draft=>draft&&draft.owner!==(next.user?.id??null)?null:draft);
   if((next.status==='ready'&&next.user?.id!==savedWorkspace.current?.owner)||
      (next.status==='blocked'&&foreground&&document.visibilityState!=='hidden'))savedWorkspace.current=null;
   if(sync)flushSync(()=>setState(next));else setState(next);
  });
  // The auth proxy is installed before Index.pageEnd. A request sent during
  // that interval is deliberately ignored by the Host, without a reply.
  let waiting=awaitingNativePageState(),started=false;
  let compatibilityTimer:number|undefined;
  const hide=()=>{setPhoneDraft(null);value.suspend(true,true);};
  const leave=()=>{setPhoneDraft(null);savedWorkspace.current=null;value.suspend(true,false);};
  const show=()=>{
   if(!foreground||document.visibilityState==='hidden'){hide();return;}
   if(waiting)return;
   if(!started){started=true;legacyCheck=awaitingNativePageState();value.start();}
   else if(value.getSnapshot().status!=='ready')value.resume();
  };
  const native=subscribeNativeState(active=>{
   foreground=active;
   if(!initialized)return;
   waiting=false;window.clearTimeout(compatibilityTimer);
   if(legacyCheck&&active&&document.visibilityState!=='hidden')transport.retryStartupRead();
   legacyCheck=false;
   if(active)show();else hide();
  });
  const visibility=()=>document.visibilityState==='hidden'?hide():show();
  window.addEventListener('pagehide',leave);window.addEventListener('pageshow',show);window.addEventListener('focus',show);document.addEventListener('visibilitychange',visibility);
  initialized=true;
  // Older shells can expose a usable proxy without an initial state callback.
  // The timer only starts the ordinary Host proof; it never grants access.
  if(waiting)compatibilityTimer=window.setTimeout(()=>{waiting=false;show();},1200);
  if(foreground&&document.visibilityState!=='hidden')show();else value.suspend(false);
  if(!document.documentElement.dataset.uiTheme)applyDocumentTheme('paper');
  return()=>{window.clearTimeout(compatibilityTimer);detachSync();revokeNativeTheme();off();native();value.dispose();controller.current=null;savedWorkspace.current=null;window.removeEventListener('pagehide',leave);window.removeEventListener('pageshow',show);window.removeEventListener('focus',show);document.removeEventListener('visibilitychange',visibility);};
 },[]);
 useEffect(()=>{
  const active=controller.current;
  if(!active||state.status!=='ready'||state.unavailable||!state.access.canAccess()||state.user&&!accountOpen){setProviders(null);return;}
  let live=true;
  const current=()=>live&&controller.current===active&&active.getSnapshot()===state&&state.access.canAccess();
  // The Host has one operation slot. Probe these independent capabilities in order.
  const lookup=(async()=>{
   const huawei=await active.getProviders().catch(()=>({huaweiLogin:false,huaweiBinding:false}));
   if(!current())return;
   const phone=await active.getPhoneCapabilities();
   if(current())setProviders({...huawei,phoneLogin:phone?.phoneLogin===true,phoneBinding:phone?.phoneBinding===true,state});
  })();
  discovering.current=lookup;
  void lookup.finally(()=>{if(discovering.current===lookup)discovering.current=null;});
  return()=>{live=false;};
 },[state,accountOpen]);
 const methods=providers?.state===state?providers:null;
 const canReturn=accountOpen&&state.status==='ready'&&!!state.user&&state.user.id===returnOwner&&state.access.owner===returnOwner&&state.access.canAccess();
 const enter=()=>{if(state.status!=='ready'||!state.user||controller.current?.getSnapshot()!==state||state.access.owner!==state.user.id||!state.access.assertAccess())return false;setPhoneDraft(null);setAccountOpen(false);return true;};
 const admit=(action:NativeIdentityAction)=>{
  const active=controller.current;
  if(!active||active.getSnapshot()!==state||state.status!=='ready'||!state.access.assertAccess())return false;
  if(discovering.current||!active.reserveIdentity(action)){setWaitNotice(state);return false;}
  stopEar();
  setWaitNotice(null);return true;
 };
 const submit=(mode:'register'|'login',credentials:{username:string;password:string})=>{
  const active=controller.current;if(!active||!admit(mode))return false;
  return completePassword(active,mode,credentials);
 };
 const completePassword=async(active:NativeAccountController,mode:'register'|'login',credentials:{username:string;password:string})=>{
  savedWorkspace.current=null;setPhoneDraft(null);
  setAccountOpen(true);
  if(!await active.mutate(mode,credentials)||controller.current!==active)return;
  const confirmed=active.getSnapshot();
  if(confirmed.status==='ready'&&confirmed.user&&confirmed.access.owner===confirmed.user.id&&confirmed.access.assertAccess())setAccountOpen(false);
 };
 const huawei=async(purpose:'login'|'bind')=>{
  const active=controller.current;if(!active||!admit(purpose==='bind'?'huawei-bind':'huawei-login'))return;
  savedWorkspace.current=null;setPhoneDraft(null);
  setAccountOpen(true);
  if(!await active.mutateHuawei(purpose)||controller.current!==active||purpose==='bind')return;
  const confirmed=active.getSnapshot();
  if(confirmed.status==='ready'&&confirmed.user&&confirmed.access.owner===confirmed.user.id&&confirmed.access.assertAccess())setAccountOpen(false);
 };
 const openPhone=(purpose:PhonePurpose)=>{
  if(!methods||state.status!=='ready'||controller.current?.getSnapshot()!==state||!state.access.assertAccess()||
    !(purpose==='login'?methods.phoneLogin:methods.phoneBinding&&state.user))return;
  setPhoneDraft({owner:state.user?.id??null,purpose,challenge:null,outcome:null});
 };
 const verifyPhone=async(purpose:PhonePurpose,body:PhoneVerification)=>{
  const active=controller.current;
  if(!active||active.getSnapshot()!==state||state.status!=='ready'||!state.access.assertAccess()||
    !phoneDraft||phoneDraft.owner!==(state.user?.id??null)||phoneDraft.purpose!==purpose||
    phoneDraft.challenge?.challengeId!==body.challengeId||phoneDraft.challenge.phone!==body.phone||!admit(purpose==='bind'?'phone-bind':'phone-login'))return;
  savedWorkspace.current=null;setAccountOpen(true);
  const outcome=await active.mutatePhone(purpose,body);
  if(controller.current!==active||!outcome)return;
  const confirmed=active.getSnapshot();
  if(confirmed.status!=='ready'||!confirmed.access.assertAccess())return;
  if(outcome.status===200&&confirmed.user&&confirmed.access.owner===confirmed.user.id){
   setPhoneDraft(null);
   if(purpose==='login')setAccountOpen(false);
  }else setPhoneDraft(draft=>draft===phoneDraft?{...draft,outcome}:draft);
 };
 const phoneForm=phoneDraft&&state.status==='ready'&&phoneDraft.owner===(state.user?.id??null)&&controller.current&&
   (phoneDraft.purpose==='bind'?methods?.phoneBinding:methods?.phoneLogin)?
   <PhoneFlow purpose={phoneDraft.purpose} transport={controller.current.phoneClient} onMutation={verifyPhone}
    challenge={phoneDraft.challenge} outcome={phoneDraft.outcome}
    onChallenge={challenge=>setPhoneDraft(draft=>draft&&draft.owner===phoneDraft.owner&&draft.purpose===phoneDraft.purpose?{...draft,challenge,outcome:null}:draft)}/>:null;
 useEffect(()=>registerNativeBack(()=>{if(legacy){setLegacy(false);return true;}if(phoneDraft&&state.status==='ready'){setPhoneDraft(null);return true;}return canReturn?enter():false;},100),[canReturn,state,legacy,phoneDraft]);
 if(legacy)return <GuestDataRecovery nativeMode onBack={()=>setLegacy(false)}/>;
 // Automatic checks have no interactive login step. Keep the launch canvas
 // until the controller returns a real account, an anonymous user or an error.
 if(state.status==='blocked'&&state.passive)return <main className="native-study-wait"/>;
 if(state.status==='checking'&&state.passive)return <NativeStudyWait label="正在核对账号"/>;
 if(state.status==='ready'&&state.user&&!accountOpen&&state.access.canAccess())return <StudyApp key={state.user.id+':'+state.access.epoch} owner={state.user.id} nativeMode access={state.access} practiceTransfer={studyTransfer.current}
  nativeWordRatingPort={wordPort?.access===state.access?wordPort:undefined} onWordRatingIdentityRejected={onWordIdentityRejected}
  resumeSnapshot={resumeForOwner(savedWorkspace.current,state.user.id)} onResumeSnapshot={captureWorkspace}
  onAccount={()=>{setPhoneDraft(null);savedWorkspace.current=null;setReturnOwner(state.user!.id);setAccountOpen(true);}}/>;
 const panelState:NativeAccountState=state.status==='ready'&&state.user&&!state.access.canAccess()?{status:'blocked',message:'会话有效期已结束，原分区已锁定。请联网重新核对账号。'}:state;
 return <AccountPanel nativeLogin simplified={!accountOpen||!returnOwner} onConfirmClosure={async input=>controller.current?.confirmClosure(state,input)??'unauthenticated'} state={panelState} waitNotice={waitNotice===state?'刚才的账号操作未开始，请稍后重试。':undefined} onSubmit={submit} onLogout={()=>{if(!admit('logout'))return;setPhoneDraft(null);savedWorkspace.current=null;setReturnOwner(null);void controller.current?.mutate('logout');}} onRecheck={()=>{setPhoneDraft(null);savedWorkspace.current=null;controller.current?.recheck();}} onEnter={enter} onBack={canReturn?enter:undefined} onLegacy={()=>{setPhoneDraft(null);savedWorkspace.current=null;setLegacy(true);}} phone={{login:!!methods?.phoneLogin,binding:!!methods?.phoneBinding,form:phoneForm,onOpen:openPhone,onClose:()=>setPhoneDraft(null)}} huawei={{login:!!methods?.huaweiLogin,binding:!!methods?.huaweiBinding,onLogin:()=>{void huawei('login');},onBind:()=>{void huawei('bind');}}}/>;
}
