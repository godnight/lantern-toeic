'use strict';
// Source contract: the native runtime bridge remains off until the missing
// migration, account lifecycle and service paths receive end-to-end validation.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n');
const index=read('harmony/entry/src/main/ets/pages/Index.ets'),config=read('harmony/entry/src/main/ets/sync/SyncConfiguration.ets');
function section(begin,end){const a=index.indexOf(begin),b=index.indexOf(end,a+begin.length);assert.ok(a>=0&&b>a,begin);return index.slice(a,b);}
test('production configuration cannot register the unready sync bridge',()=>{
 assert.match(config,/export const NATIVE_CLOUD_SYNC_ENABLED:\s*boolean\s*=\s*false\s*;/);
 const attach=section('.onControllerAttached(() => {','.onPageBegin(');
 assert.match(config,/export const NATIVE_CHECKIN_SYNC_ENABLED:\s*boolean\s*=\s*false\s*;/);
 const auth = read('harmony/entry/src/main/ets/auth/AuthConfiguration.ets');
 const fence = read('harmony/entry/src/main/ets/auth/OfflineOwnerFence.ets');
 assert.match(auth,/export const AUTH_PRACTICE_SYNC_TRIAL:\s*boolean\s*=\s*false\s*;/);
 assert.match(config,/export const NATIVE_PRACTICE_SYNC_ENABLED:\s*boolean\s*=\s*AUTH_PRACTICE_SYNC_TRIAL\s*;/);
 assert.match(fence,/export const OFFLINE_OWNER_ENABLED:\s*boolean\s*=\s*AUTH_PRACTICE_SYNC_TRIAL\s*;/);
 assert.match(attach,/checkinOnly: boolean = NATIVE_CHECKIN_SYNC_ENABLED && !NATIVE_PRACTICE_SYNC_ENABLED && !NATIVE_CLOUD_SYNC_ENABLED && OFFLINE_OWNER_ENABLED;/);
 assert.match(attach,/practiceOnly: boolean = NATIVE_PRACTICE_SYNC_ENABLED && !NATIVE_CHECKIN_SYNC_ENABLED && !NATIVE_CLOUD_SYNC_ENABLED && OFFLINE_OWNER_ENABLED;/);
 assert.match(attach,/allStudy: boolean = NATIVE_CLOUD_SYNC_ENABLED && !NATIVE_CHECKIN_SYNC_ENABLED && !NATIVE_PRACTICE_SYNC_ENABLED;/);
 assert.match(attach,/this.authHost, true, checkinOnly \|\| practiceOnly\);/);
 assert.match(attach,/this.authHost, true, checkinOnly, practiceOnly, practiceOnly && NATIVE_WORD_RATING_ENABLED, practiceOnly && NATIVE_PRACTICE_GROUP_ENABLED\);/);
 const guard=attach.indexOf('if (checkinOnly || practiceOnly || allStudy) {');
 assert.ok(guard>=0&&attach.indexOf('new NativeSyncHost',guard)>guard&&attach.indexOf('new NativeStudySyncHost',guard)>guard);
 assert.match(attach,/if \(nativeSync\.attach\(\) && nativeStudySync\.attach\(\) && nativeLifecycle\.attach\(\)\)/);
 assert.match(attach,/nativeSync\.dispose\(\);\s*nativeStudySync\.dispose\(\);\s*nativeLifecycle\.dispose\(\);/);
});
test('document, foreground and disposal paths invalidate or dispose both bridges',()=>{
 const invalidate=section('private invalidateBridge(): void {','private onForegroundChanged(): void {');
 assert.match(invalidate,/this\.syncHost\?\.invalidate\(\)/);assert.match(invalidate,/this\.studySyncHost\?\.invalidate\(\)/);
 const foreground=section('private onForegroundChanged(): void {','private startBridgeSync(): void {');assert.match(foreground,/this\.startBridgeSync\(\)/);
 const start=section('private startBridgeSync(): void {','private syncBridge(');assert.match(start,/this\.invalidateBridge\(\)/);
 const page=section('private pageBegin(','private pageEnd(');assert.match(page,/this\.invalidateBridge\(\)/);
 const dispose=section('aboutToDisappear(): void {','private context():');
 assert.ok(dispose.indexOf('this.syncHost?.dispose()')<dispose.indexOf('this.authHost?.dispose()'));
 assert.ok(dispose.indexOf('this.studySyncHost?.dispose()')<dispose.indexOf('this.authHost?.dispose()'));
 assert.ok(dispose.indexOf('this.syncLifecycleObserver?.dispose()')<dispose.indexOf('this.authHost?.dispose()'));
});
