import type {NativeAccountController} from '../native-account-controller';
import {createNativeStudyTransport} from '../native-study-transport';
import {createCheckinSyncClient,createPracticeSyncClient} from './checkin-client';
import {createNativeSyncLifecycle,type LocalSyncClient,type NativeSyncLeasePort} from './native-lifecycle';
import {createNativeSyncLeasePort} from './native-lifecycle-port';
import type {NativeWordRatingPort} from './web-word-ratings';

// The existing all-types candidate remains disabled independently of check-ins.
export const NATIVE_ACCOUNT_SYNC_ENABLED:boolean=false;
type Port=NativeSyncLeasePort&{dispose:()=>void};
type Dependencies={enabled:boolean;createClient?:()=>LocalSyncClient;createPort?:()=>Port};

type Bridge=Partial<Record<string,unknown>>;
type CheckinWindow={
  location:{origin:string}; top:unknown; self:unknown;
  LanternAuthHost?:Bridge; LanternSyncHost?:Bridge;
  LanternStudySyncHost?:Bridge; LanternLifecycleHost?:Bridge;
};

function hasScopedStudySync(target:CheckinWindow,mode:'checkin'|'practice'):boolean {
  const has=(bridge:Bridge|undefined,method:string)=>typeof bridge?.[method]==='function';
  return target.location.origin==='https://lantern.local' && target.top===target && target.self===target &&
    has(target.LanternAuthHost,'request') && (mode!=='practice'||has(target.LanternAuthHost,'reserveIdentity')) && has(target.LanternAuthHost,'isLocalActive') &&
    has(target.LanternSyncHost,'drain') && !has(target.LanternSyncHost,'request') &&
    has(target.LanternStudySyncHost,mode==='practice'?'requestPractice':'requestCheckin') &&
    !has(target.LanternStudySyncHost,mode==='practice'?'requestCheckin':'requestPractice') && !has(target.LanternStudySyncHost,'request') &&
    has(target.LanternStudySyncHost,'cancel') && has(target.LanternStudySyncHost,'drain') &&
    ['snapshot','hold','complete','resume'].every(method=>has(target.LanternLifecycleHost,method));
}

export function hasNativeCheckinSync(target:CheckinWindow=window as unknown as CheckinWindow):boolean {
  return hasScopedStudySync(target,'checkin');
}
export function hasNativePracticeSync(target:CheckinWindow=window as unknown as CheckinWindow):boolean {
  return hasScopedStudySync(target,'practice');
}

export function hasNativeWordRatingSync(target:CheckinWindow=window as unknown as CheckinWindow):boolean {
  return hasNativePracticeSync(target)&&typeof target.LanternStudySyncHost?.requestWordRating==='function';
}

// Only called for the paired native study bridge. Like the lifecycle port,
// the study transport owns JS receivers that must be removed on unmount.
export function attachNativeCheckinSync(account:NativeAccountController):()=>void {
  return attachStudySync(account,'checkin');
}
type PublishWordPort=(port:NativeWordRatingPort|null)=>void;
export function attachNativePracticeSync(account:NativeAccountController,publishWordPort?:PublishWordPort):()=>void {
  return attachStudySync(account,'practice',publishWordPort);
}
function attachStudySync(account:NativeAccountController,mode:'checkin'|'practice',publishWordPort?:PublishWordPort):()=>void {
  let transport:ReturnType<typeof createNativeStudyTransport>|undefined;
  const detach=attachNativeAccountSync(account,{enabled:true,createClient(){
    transport=createNativeStudyTransport(undefined,mode);
    if(mode==='checkin')return createCheckinSyncClient(transport);
    const practice=createPracticeSyncClient(transport);
    const {wordRatingPull,wordRatingUpload}=transport;
    if(!publishWordPort||!wordRatingPull||!wordRatingUpload)return practice;
    let active:AbortController|undefined;
    return {
      activate:practice.activate,
      start(owner){
        practice.start?.(owner);
        const state=account.getSnapshot();
        if(state.status!=='ready'||state.user?.id!==owner||state.access.scope!=='remote'||!state.access.canAccess())return;
        active=new AbortController();
        publishWordPort({access:state.access,signal:active.signal,wordRatingPull,wordRatingUpload});
      },
      cancel(){
        if(active){active.abort();active=undefined;publishWordPort(null);}
        return practice.cancel();
      },
    };
  }});
  return ()=>{detach();transport?.dispose();};
}

/** Install synchronously before the controller starts; never open real data here. */
export function attachNativeAccountSync(account:NativeAccountController,dependencies?:Dependencies):()=>void {
  if(!(dependencies?.enabled??NATIVE_ACCOUNT_SYNC_ENABLED))return ()=>{};
  let port:Port|undefined,client:LocalSyncClient|undefined;
  try{
    if(!dependencies?.createClient)throw Error('account sync client unavailable');
    client=dependencies.createClient();
    port=(dependencies.createPort??createNativeSyncLeasePort)();
    const lifecycle=createNativeSyncLifecycle(account,client,port);
    let disposed=false;
    return ()=>{if(disposed)return;disposed=true;lifecycle.dispose();port?.dispose();};
  }catch{
    port?.dispose();
    try{void Promise.resolve(client?.cancel()).catch(()=>{});}catch{/* Fail closed below. */}
    // If a future build enables this before its dependencies are ready, do not
    // let an account mutation race an unguarded native sync operation.
    return account.setSyncTransitionGuard({
      prepare:async()=>{throw Error('account sync unavailable');},
      complete:async()=>{throw Error('account sync unavailable');},
    });
  }
}
