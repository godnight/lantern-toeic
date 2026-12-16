'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const ts = require('typescript');
const {hostRuntime,response} = require('./helpers/native-auth-host-runtime.cjs');
const origin = 'https://auth.test';
const token = 'a'.repeat(64);
const user = {id:'usr_00000000-0000-4000-8000-000000000001',username:'alpha'};
const capabilities = {passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
function ports() {
  const entries = new Map();
  const asset = {
    Tag:{ALIAS:'alias',SECRET:'secret',RETURN_TYPE:'return',ACCESSIBILITY:'access',SYNC_TYPE:'sync'},
    ReturnType:{ALL:'all'}, Accessibility:{DEVICE_UNLOCKED:'unlocked'}, SyncType:{NEVER:'never'},
    async query(q){const secret=entries.get(String(q.get('alias')));if(!secret)throw {code:24000002};return [new Map([['secret',secret]])];},
    async add(m){const key=String(m.get('alias'));if(entries.has(key))throw {code:24000003};entries.set(key,m.get('secret'));},
    async update(q,m){entries.set(String(q.get('alias')),m.get('secret'));},
    async remove(q){entries.delete(String(q.get('alias')));}
  };
  const crypto = {createMd(name){assert.equal(name,'SHA256');const hash=createHash('sha256');return {
    async update(blob){hash.update(blob.data);}, async digest(){return {data:new Uint8Array(hash.digest())};}
  };}};
  const imports = {'@ohos.security.asset':asset,'@ohos.security.cryptoFramework':crypto,'./AuthConfiguration':{AUTH_SESSION_ALIAS:'synthetic-token-for-offline-sync'}};
  function ets(module) {
    const file=path.resolve(__dirname,'../harmony/entry/src/main/ets/auth',module+'.ets');
    const {outputText}=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});
    const exports={};vm.runInNewContext(outputText,{exports,require:id=>{assert(Object.hasOwn(imports,id));return imports[id];},Uint8Array,Date,Map,Math,Number,Object,JSON});
    return exports[module];
  }
  const Store=ets('AuthSessionStore'), Fence=ets('OfflineOwnerFence');
  return {store:new Store(),fence:new Fence()};
}
function start({store,fence},reply) {
  const runtime=hostRuntime({origin,sessionStore:store,offlineFence:fence,dispatch:(url,options)=>reply(url,options)});
  let sequence=0;
  return {...runtime,local:()=>runtime.invoke({id:'local'+(++sequence),action:'local-session'}),
    verify:()=>runtime.invoke({id:'session'+(++sequence),action:'session',version:2})};
}
function validV2() {return response(200,{user,capabilities,session:{version:2,remainingMs:120000}});}
function offline() {throw Error('synthetic offline');}

test('cold offline study uses only the current valid credential and originally proven owner',async()=>{
  const system=ports();await system.store.save(origin,token,30);
  const first=start(system,validV2);assert.equal((await first.verify()).status,200);first.dispose();
  const cold=start(system,offline);
  try{
    const grant=await cold.local();
    assert.equal(grant.status,200);
    assert.equal(grant.body.user.id,user.id);
    assert.deepEqual(Object.keys(grant.body.local).sort(),['generation','scope','validForMs']);
    assert(grant.body.local.validForMs>0&&grant.body.local.validForMs<=30000);
    const check=JSON.stringify({uid:user.id,generation:grant.body.local.generation});
    assert(cold.host.isLocalActive(check));
    cold.advance(30000);
    assert.equal(cold.host.isLocalActive(check),false);
    await system.store.save(origin,'b'.repeat(64),30);
    assert.equal((await cold.local()).status,401);
    assert.equal((await cold.local()).body.user,undefined);
    await system.store.save('https://second.test',token,30);
    assert.equal((await cold.local()).status,401);
  }finally{cold.dispose();}
});

test('expired token or a confirmed session rejection prevents cold reopening the old learning owner',async()=>{
  const system=ports();let now=Date.now();const originalNow=Date.now;
  Date.now=()=>now;
  const runtime=start(system,validV2);
  try{
    await system.store.save(origin,token,20);
    assert.equal((await runtime.verify()).status,200);
    now+=20001;assert.equal((await runtime.local()).status,401);
    await system.store.save(origin,token,30);assert.equal((await runtime.verify()).status,200);
    runtime.dispose();
    const rejected=start(system,()=>response(401,{code:'unauthenticated'}));
    try{
      assert.equal((await rejected.local()).status,200);
      assert.equal((await rejected.verify()).status,401);
      await system.store.save(origin,token,30);
      assert.equal((await rejected.local()).status,401);
    }finally{rejected.dispose();}
  }finally{Date.now=originalNow;runtime.dispose();}
});

test('word identity rejection blocks the current local grant, cold offline reopen, and sync until a fresh v2 proof',async()=>{
  const system=ports();await system.store.save(origin,token,120);
  const first=start(system,validV2);
  try{
    assert.equal((await first.verify()).status,200);
    const local=await first.local(),snapshot=first.host.trustedOwnerProvider().snapshot();
    const check=JSON.stringify({uid:user.id,generation:local.body.local.generation});
    assert(first.host.isLocalActive(check));
    await first.host.withSession(snapshot,async(_token,requireProof)=>{await requireProof();});
    assert.equal(first.host.isLocalActive(check),false);
    assert.equal((await first.local()).status,401);
    await assert.rejects(first.host.withSession(snapshot,async()=>assert.fail()));
  }finally{first.dispose();}
  let online=false;
  const cold=start(system,()=>online?validV2():offline());
  try{
    assert.equal((await cold.local()).status,401);
    assert.notEqual((await cold.verify()).status,200);
    assert.equal((await cold.local()).status,401);
    online=true;assert.equal((await cold.verify()).status,200);
    assert.equal((await cold.local()).body.user.id,user.id);
  }finally{cold.dispose();}
});

test('a settled old owner callback cannot suspend a newly logged-in account',async()=>{
  const system=ports(),other={id:'usr_00000000-0000-4000-8000-000000000002',username:'bravo'};
  let login=false;
  await system.store.save(origin,token,120);
  const runtime=start(system,url=>{
    if(url.endsWith('/login')){login=true;return response(200,{user:other,capabilities},
      {'set-cookie':'__Host-lantern-session='+'b'.repeat(64)+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=120'});}
    return response(200,{user:login?other:user,capabilities,session:{version:2,remainingMs:120000}});
  });
  try{
    assert.equal((await runtime.verify()).status,200);
    const old=runtime.host.trustedOwnerProvider().snapshot();let late;
    await runtime.host.withSession(old,async(_token,requireProof)=>{late=requireProof;});
    assert.equal((await runtime.invoke({id:'testloginB',action:'login',body:{username:other.username,password:'synthetic-password'}})).status,200);
    assert.equal((await runtime.verify()).body.user.id,other.id);
    await assert.rejects(late());
    assert.equal((await runtime.local()).body.user.id,other.id);
  }finally{runtime.dispose();}
});

test('uncertain grant update falls back to pending or loss of the rejected credential',async()=>{
  for(const failPending of [false,true]) {
    const system=ports();await system.store.save(origin,token,120);
    const runtime=start(system,validV2);
    try{
      assert.equal((await runtime.verify()).status,200);
      system.fence.requireOnlineProof=async()=>{throw Error('uncertain write');};
      if(failPending)system.fence.markPending=async()=>{throw Error('unavailable');};
      const lease=runtime.host.trustedOwnerProvider().snapshot();
      await runtime.host.withSession(lease,async(_token,requireProof)=>{await requireProof();});
    }finally{runtime.dispose();}
    const cold=start(system,offline);
    try{assert.equal((await cold.local()).status,401);}
    finally{cold.dispose();}
  }
});

test('study transport and a reserved identity change share one native operation slot',async()=>{
  const system=ports();await system.store.save(origin,token,30);
  const runtime=start(system,validV2);
  try{
    assert.equal((await runtime.verify()).status,200);
    const lease=runtime.host.trustedOwnerProvider().snapshot();
    const reservation='reserved_00000000-0000-4000-8000-000000000001';
    let enter,release;
    const entered=new Promise(resolve=>{enter=resolve;});
    const held=new Promise(resolve=>{release=resolve;});
    const inflight=runtime.host.withSession(lease,async session=>{
      assert.equal(session,token);
      enter();await held;
    });
    await entered;
    assert.equal(runtime.host.reserveIdentity(reservation,'huawei-bind'),'waiting');
    release();await inflight;
    assert.equal(runtime.host.reserveIdentity(reservation,'huawei-bind'),'reserved');
    let calls=0;
    await assert.rejects(runtime.host.withSession(lease,async()=>{calls++;}));
    assert.equal(calls,0);
    runtime.advance(2001);
    await runtime.host.withSession(lease,async()=>{calls++;});
    assert.equal(calls,1);
  }finally{runtime.dispose();}
});
