'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {hostRuntime, response} = require('./helpers/native-auth-host-runtime.cjs');
const origin = 'https://auth.test', token = '1'.repeat(64), day = 86400000;
const user = {id:'usr_aaaaaaaa-1111-4111-8111-111111111111', username:'synthetic'};
const proof = {user, capabilities:{passwordLogin:true, phoneLogin:false, passwordRecovery:false}, session:{version:2,remainingMs:day/2}};

// Only the system Asset port is simulated. New host instances can reopen the
// same record; they run the actual host and AuthSessionStore implementations.
function assetPort(){
  const missing = Object.assign(new Error('missing'), {code:24000002});
  return {
    Tag:{ALIAS:1,SECRET:2,RETURN_TYPE:3,ACCESSIBILITY:4,SYNC_TYPE:5},
    ReturnType:{ALL:1}, Accessibility:{DEVICE_UNLOCKED:1}, SyncType:{NEVER:1},
    record:undefined, updates:0,
    async query(){if(!this.record)throw missing;return [new Map(this.record)];},
    async add(attributes){
      if(this.record)throw Object.assign(new Error('exists'), {code:24000003});
      this.record=new Map(attributes);
    },
    async update(_query,attributes){
      if(!this.record)throw missing;
      this.updates++; for(const [key,value] of attributes)this.record.set(key,value);
    },
    async remove(){if(!this.record)throw missing;this.record=undefined;}
  };
}

test('fresh proofs retain the same credential across process restarts and keep offline access short',async t=>{
  const asset=assetPort();
  let now=Date.now(), lifetimes=['2592000','2592000','2592000'];
  const wallClock=class extends Date {static now(){return now;}};
  function open(){
    const h=hostRuntime({asset,wallClock,dispatch:async (_url,{header})=>{
      assert.equal(header['X-Lantern-Session-Policy'],'active-v1');
      assert.equal(header.Cookie,'__Host-lantern-session='+token);
      return response(200,proof,{'x-lantern-session-retain-seconds':lifetimes.shift()});
    }});
    t.after(()=>h.dispose());
    return [h,new (h.load('AuthSessionStore').AuthSessionStore)()];
  }
  let [h,store]=open();
  await store.save(origin,token,43200);
  let next=0;
  const probe=()=>h.invoke({id:'check'+(++next),action:'session',version:2});
  assert.equal((await probe()).body.session.validForMs,day/2);
  assert.equal(asset.updates,1);
  assert.equal((await probe()).status,200);
  assert.equal(asset.updates,1);
  h.dispose(); now+=29*day;
  [h,store]=open();
  assert.equal(await store.load(origin),token);
  assert.equal((await probe()).body.user.id,user.id);
  assert.equal(asset.updates,2);
  assert.equal((await store.readForOffline(origin)).expiresAt,now+day/2);
  now+=30*day+1;
  assert.equal(await store.load(origin),undefined);
  await assert.rejects(store.retainCurrent(origin,token,now+day));
});

test('unnegotiated and malformed lifetimes cannot update Asset or revive a different credential',async t=>{
  const asset=assetPort();
  const replies=[{}, {'X-Lantern-Session-Retain-Seconds':'2592001'}, {'X-Lantern-Session-Retain-Seconds':['3600','3600']}];
  const h=hostRuntime({asset,dispatch:async()=>response(200,proof,replies.shift())});
  t.after(()=>h.dispose());
  const store=new (h.load('AuthSessionStore').AuthSessionStore)();
  await store.save(origin,token,43200);
  let next=0;
  for(const status of [200,503,503])assert.equal((await h.invoke({id:'check'+(++next),action:'session',version:2})).status,status);
  assert.equal(asset.updates,0);
  await store.save(origin,'2'.repeat(64),43200);
  await assert.rejects(store.retainCurrent(origin,token,Date.now()+day));
  assert.equal(await store.load(origin),'2'.repeat(64));
  await store.clear();
  await assert.rejects(store.retainCurrent(origin,token,Date.now()+day));
});
