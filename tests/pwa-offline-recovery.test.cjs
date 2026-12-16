const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{IDBFactory}=require('fake-indexeddb');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
test('a later explicit login without generation cannot reuse the earlier recovery header',async()=>{
 const origin='https://recovery.synthetic.invalid',user={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_a'},capabilities={passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
 const old=randomUUID(),next=randomUUID(),pending=randomUUID();let requests=0;
 const responses=[Response.json({user,capabilities},{headers:{'X-Lantern-Offline-Session-Generation':old}}),Response.json({user,capabilities}),Response.json({user,capabilities,session:{version:2,remainingMs:100000}},{headers:{'X-Lantern-Offline-Session-Generation':next}})];
 const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const loader=createSourceLoader({root:path.resolve(__dirname,'..'),imports:{'../cloud-sync/web-practice-sync':{startWebPracticeSync(){throw Error('not a sync test');}}},globals:{indexedDB:new IDBFactory(),location:{origin},navigator:{locks:{request:(_name,fn)=>fn()}},performance,AbortSignal,CustomEvent,sessionStorage:storage,localStorage:storage,window:{dispatchEvent(){}},BroadcastChannel:class{postMessage(){}close(){}},fetch:async()=>{requests++;return responses.shift();}}});
 const {OfflineFenceStore}=loader.load('lib/pwa-cold-offline/store.ts'),{PwaOfflineCandidate}=loader.load('lib/pwa-cold-offline/client.ts');
 const store=new OfflineFenceStore('recovery-header-test'),client=new PwaOfflineCandidate({enabled:true,origin,keyId:'synthetic',publicKey:{},manifestSha256:'a'.repeat(64),resourcesReady:async()=>false,store});
 await store.update(s=>({state:{...s,identityPending:{ticket:pending,action:'logout'}},value:undefined}));
 const transport=client.transport();try{
  assert.equal((await transport.request('login',{username:'synthetic_a',password:'synthetic-only'})).status,200);
  // A second deliberate login must reset the first not-yet-confirmed recovery.
  assert.equal((await transport.request('login',{username:'synthetic_a',password:'synthetic-only'})).status,200);
  assert.equal((await transport.request('session',undefined,undefined,2)).status,200);
  assert.equal((await store.read()).identityPending.ticket,pending);
  await assert.rejects(client.requestPermit(),/offline-identity-pending/);assert.equal(requests,3);
 }finally{transport.dispose();await client.dispose();}
});

test('text-only online writes recheck the original lease after fresh v2 and do not bypass pending or accept local scope',async()=>{
 const origin='https://online.synthetic.invalid',user={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_a'},generation=randomUUID();let resolve,requests=0,writes=0,current=true;
 const loader=createSourceLoader({root:path.resolve(__dirname,'..'),imports:{'../cloud-sync/web-practice-sync':{startWebPracticeSync(){throw Error('not a sync test');}}},globals:{indexedDB:new IDBFactory(),location:{origin},navigator:{locks:{request:(_name,fn)=>fn()}},performance,AbortSignal,BroadcastChannel:class{postMessage(){}close(){}},fetch:()=>{requests++;return new Promise(r=>resolve=r);}}});
 const {OfflineFenceStore}=loader.load('lib/pwa-cold-offline/store.ts'),{PwaOfflineCandidate}=loader.load('lib/pwa-cold-offline/client.ts');const store=new OfflineFenceStore('online-write-test'),client=new PwaOfflineCandidate({enabled:true,origin,keyId:'synthetic',publicKey:{},manifestSha256:'a'.repeat(64),resourcesReady:async()=>false,store});
 const access={user,owner:user.id,epoch:1,scope:'remote',canAccess:()=>current,assertAccess:()=>current};
 const response=()=>Response.json({user,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false},session:{version:2,remainingMs:100000}},{headers:{'X-Lantern-Offline-Session-Generation':generation}});
 const wait=async n=>{while(requests<n)await new Promise(r=>setTimeout(r,1));};
 try{await store.update(s=>({state:{...s,expectedSession:{owner:user.id,generation}},value:undefined}));
  const first=client.onlineLocal(access,'attempt',async()=>++writes);await wait(1);current=false;resolve(response());await assert.rejects(first,/online-superseded/);assert.equal(writes,0);
  current=true;const next=client.onlineLocal(access,'checkin',async()=>++writes);await wait(2);resolve(response());assert.equal(await next,1);assert.equal((await store.read()).grant,null);
  await assert.rejects(client.onlineLocal({...access,scope:'local-study-only'},'attempt',async()=>++writes),/online-locked/);
  await store.update(s=>({state:{...s,identityPending:{ticket:randomUUID(),action:'logout'}},value:undefined}));await assert.rejects(client.onlineLocal(access,'attempt',async()=>++writes),/online-identity-pending/);assert.equal(requests,2);assert.equal(writes,1);
 }finally{await client.dispose();}
});
