'use strict';
// Actual store/controller source with isolated, disposable fake-indexeddb only.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {IDBFactory,IDBDatabase,IDBObjectStore}=require('fake-indexeddb');
const loader=require('./helpers/actual-source-loader.cjs').createSourceLoader({root:path.resolve(__dirname,'..')});
const {createLrGoalStore}=loader.load('lib/lr-goal-v2-store.ts');
const {createLrGoalController}=loader.load('lib/lr-goal-v2-controller.ts');
const {createPersonalPlanStore}=loader.load('lib/personal-plan-store.ts');
const {preparePersonalPlan}=loader.load('lib/personalized-plan.ts');
const {buildLrGoalV2}=loader.load('lib/lr-goal-v2.ts');
const plain=x=>JSON.parse(JSON.stringify(x));
const today='2026-11-26',DB='lantern-lr-goal-v2',V1='lantern-personal-plan-v1';
const requestId=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const goal=(target=600)=>({target,examDate:'2027-02-18'});
const draft=(target=600,selfReports=[])=>({goal:goal(target),selfReports});
const report=()=>({id:'local-self-report',assessedOn:'2026-11-25',kind:'self-report',reference:'synthetic-user-entry',verification:'unverified',listening:310,reading:270});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
async function existingDb(factory,name){return new Promise((resolve,reject)=>{const r=factory.open(name);r.onupgradeneeded=()=>{r.transaction.abort();reject(Error('Test inspection will not create missing database'));};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function dump(factory,name=DB){const db=await existingDb(factory,name);try{return await new Promise((resolve,reject)=>{const names=[...db.objectStoreNames].sort(),tx=db.transaction(names,'readonly'),out={version:db.version,stores:{}};for(const name of names){const r=tx.objectStore(name).getAll();r.onsuccess=()=>{out.stores[name]=plain(r.result).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));};}tx.oncomplete=()=>resolve(out);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
async function alter(factory,name,store,value){const db=await existingDb(factory,name);try{await new Promise((resolve,reject)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(value);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
async function seeded(t){const factory=new IDBFactory(),store=createLrGoalStore(factory);t.after(()=>store.close());await store.save('web:A',draft(),0,requestId(1),today,()=>true);await store.save('web:B',draft(650),0,requestId(2),today,()=>true);return {factory,store};}

test('replaying an older request after a newer save cannot return or restore the older plan',async t=>{
  const {factory,store}=await seeded(t);await store.save('web:A',draft(650),1,requestId(3),today,()=>true);const before=await dump(factory);
  assert.equal((await store.save('web:A',draft(),0,requestId(1),today,()=>true)).status,'conflict');assert.deepEqual(await dump(factory),before);assert.equal((await store.read('web:A',()=>true)).goal.target,650);
});
test('saving the same normalized controller draft is a no-op with no extra receipt or revision',async t=>{
  const factory=new IDBFactory(),store=createLrGoalStore(factory),controller=createLrGoalController({scope:'web:A',current:()=>true,today:()=>today,store,id:()=>requestId(1)});t.after(()=>controller.close());await controller.refresh();
  assert.equal((await controller.save({...goal(),slots:undefined})).status,'committed');const before=await dump(factory);assert.equal((await controller.save(goal())).status,'replayed');assert.deepEqual(await dump(factory),before);
});

test('two-field goal resolves only after transaction durability and reopens from the same scope',async t=>{
  const factory=new IDBFactory(),store=createLrGoalStore(factory);t.after(()=>store.close());let completed=false;const original=IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction=function(...args){const tx=original.apply(this,args);if(this.name===DB&&args[1]==='readwrite')tx.addEventListener('complete',()=>{completed=true;},{once:true});return tx;};
  try{const saved=await store.save('web:A',draft(),0,requestId(1),today,()=>true);assert.equal(saved.status,'committed');assert.equal(completed,true);assert.equal(saved.value.schemaVersion,2);assert.equal(saved.value.revision,1);assert.deepEqual(Object.keys(saved.value.goal).sort(),['examDate','target']);}finally{IDBDatabase.prototype.transaction=original;}
  const raw=await dump(factory);assert.equal(raw.version,1);assert.equal(raw.stores.plans.length,1);assert.equal(raw.stores.receipts.length,1);assert.equal(raw.stores.receipts[0].requestId,requestId(1));
  await store.close();const reopened=createLrGoalStore(factory);t.after(()=>reopened.close());const value=await reopened.read('web:A',()=>true);assert.deepEqual(plain(value.goal),goal());assert.equal(value.revision,1);assert.equal(value.updatedOn,today);
});

test('A, B, guest, native and web scopes remain separate across saved documents and receipts',async t=>{
  const factory=new IDBFactory(),store=createLrGoalStore(factory);t.after(()=>store.close());const scopes=['web:A','web:B','web:guest-device','native:A','native:B','native:guest-device'];
  await store.save(scopes[0],draft(),0,requestId(1),today,()=>true);for(const scope of scopes.slice(1))assert.equal(await store.read(scope,()=>true),null);
  for(let i=1;i<scopes.length;i++)await store.save(scopes[i],draft(600+i*5),0,requestId(1),today,()=>true);
  for(let i=0;i<scopes.length;i++){const value=await store.read(scopes[i],()=>true);assert.equal(value.goal.target,600+i*5);assert.equal(value.revision,1);}
  const rows=await dump(factory);assert.equal(rows.stores.plans.length,6);assert.equal(rows.stores.receipts.length,6);assert.equal(new Set(rows.stores.receipts.map(r=>r.scope)).size,6);
});

test('stable request replay returns the same receipt without a new revision, while changed payload is rejected',async t=>{
  const {factory,store}=await seeded(t),before=await dump(factory);const replay=await store.save('web:A',draft(),0,requestId(1),'2026-11-27',()=>true);assert.equal(replay.status,'replayed');assert.equal(replay.value.revision,1);assert.equal(replay.value.updatedOn,today);assert.deepEqual(await dump(factory),before);
  await assert.rejects(store.save('web:A',draft(650),0,requestId(1),today,()=>true),/意图不一致/);assert.deepEqual(await dump(factory),before);
});

test('revision CAS allows one concurrent change and leaves the loser without a receipt or partial state',async t=>{
  const {factory,store}=await seeded(t);const outcomes=await Promise.all([store.save('web:A',draft(610),1,requestId(3),today,()=>true),store.save('web:A',draft(620),1,requestId(4),today,()=>true)]);assert.deepEqual(outcomes.map(x=>x.status).sort(),['committed','conflict']);
  const raw=await dump(factory),a=raw.stores.plans.find(r=>r.scope==='web:A');assert.equal(a.value.revision,2);assert.equal(raw.stores.receipts.length,3);const winner=outcomes.find(x=>x.status==='committed');assert.equal(a.value.goal.target,winner.value.goal.target);assert.equal(raw.stores.plans.find(r=>r.scope==='web:B').value.goal.target,650);
});

test('controller retries an unknown-after-commit result with the same request and obtains replay, not a second revision',async t=>{
  const factory=new IDBFactory(),actual=createLrGoalStore(factory),ids=[],calls=[];let lost=true;
  const proxy={read:actual.read,close:actual.close,save:async(...args)=>{calls.push({requestId:args[3],expected:args[2]});const result=await actual.save(...args);if(lost){lost=false;throw Error('Synthetic reply lost after durable commit');}return result;}};
  const controller=createLrGoalController({scope:'web:A',current:()=>true,today:()=>today,store:proxy,id:()=>{const id=requestId(ids.length+1);ids.push(id);return id;}});t.after(()=>controller.close());await controller.refresh();
  const first=await controller.save(goal());assert.equal(first.status,'pending');assert.equal(controller.getSnapshot().value,null);assert.equal(controller.getSnapshot().busy,false);let raw=await dump(factory);assert.equal(raw.stores.plans[0].value.revision,1);assert.equal(raw.stores.receipts.length,1);
  const changed=await controller.save(goal(650));assert.equal(changed.status,'pending');assert.equal(calls.length,1,'a changed draft cannot replace an unknown intent');
  const retry=await controller.save(goal());assert.equal(retry.status,'replayed');assert.equal(ids.length,1);assert.deepEqual(calls.map(x=>x.requestId),[requestId(1),requestId(1)]);assert.deepEqual(calls.map(x=>x.expected),[0,0]);assert.equal(controller.getSnapshot().value.revision,1);raw=await dump(factory);assert.equal(raw.stores.plans.length,1);assert.equal(raw.stores.receipts.length,1);
});

test('controller conflict requires a refresh before saving a new intent over the newer durable revision',async t=>{
  const factory=new IDBFactory(),store=createLrGoalStore(factory);let generated=0;const controller=createLrGoalController({scope:'web:A',current:()=>true,today:()=>today,store,id:()=>requestId(++generated)});t.after(()=>controller.close());await controller.refresh();
  await store.save('web:A',draft(650),0,requestId(50),today,()=>true);assert.equal((await controller.save(goal())).status,'conflict');assert.equal(controller.getSnapshot().value,null);assert.match(controller.getSnapshot().error,/重新读取/);assert.equal((await dump(factory)).stores.receipts.length,1);
  await controller.refresh();assert.equal(controller.getSnapshot().value.goal.target,650);assert.equal((await controller.save(goal())).status,'committed');assert.equal(controller.getSnapshot().value.revision,2);assert.equal(generated,2);const raw=await dump(factory);assert.equal(raw.stores.receipts.length,2);assert.equal(raw.stores.plans[0].value.goal.target,600);
});

test('refresh and a duplicate save cannot turn an unresolved write into committed UI state',async t=>{
  const factory=new IDBFactory(),actual=createLrGoalStore(factory),gate=deferred(),entered=deferred();let reads=0,writes=0;const proxy={read:async(...args)=>{reads++;return actual.read(...args);},close:actual.close,save:async(...args)=>{writes++;entered.resolve();await gate.promise;return actual.save(...args);}};
  const controller=createLrGoalController({scope:'web:A',current:()=>true,today:()=>today,store:proxy,id:()=>requestId(1)});t.after(()=>controller.close());await controller.refresh();const saving=controller.save(goal());await entered.promise;assert.equal(controller.getSnapshot().busy,true);assert.equal(controller.getSnapshot().value,null);const readCount=reads;assert.equal(await controller.refresh(),undefined);assert.equal(reads,readCount);assert.equal(controller.getSnapshot().busy,true);assert.equal((await controller.save(goal())).status,'blocked');assert.equal(writes,1);
  gate.resolve();assert.equal((await saving).status,'committed');assert.equal(controller.getSnapshot().busy,false);assert.equal(controller.getSnapshot().value.revision,1);assert.equal((await dump(factory)).stores.receipts.length,1);
});

test('owner invalidation before any read does not open a database or present a successful receipt',async t=>{
  const factory=new IDBFactory(),store=createLrGoalStore(factory);t.after(()=>store.close());await assert.rejects(store.read('web:A',()=>false));await assert.rejects(store.save('web:A',draft(),0,requestId(1),today,()=>false));assert.deepEqual(await factory.databases(),[]);
  const signal=new AbortController();signal.abort();await assert.rejects(store.save('web:A',draft(),0,requestId(1),today,()=>true,signal.signal));assert.deepEqual(await factory.databases(),[]);
});

test('owner loss after a real plans get aborts all plans and receipts for A while B remains byte-for-byte unchanged',async t=>{
  const {factory,store}=await seeded(t),before=await dump(factory),original=IDBObjectStore.prototype.get;let current=true,tripped=false;
  IDBObjectStore.prototype.get=function(...args){const request=original.apply(this,args);if(this.name==='plans'&&args[0]==='web:A'&&!tripped)request.addEventListener('success',()=>{tripped=true;current=false;},{once:true});return request;};
  try{await assert.rejects(store.save('web:A',draft(625),1,requestId(3),today,()=>current),/账号已变化/);}finally{IDBObjectStore.prototype.get=original;}
  assert.equal(tripped,true);assert.deepEqual(await dump(factory),before);current=true;assert.equal((await store.save('web:A',draft(625),1,requestId(3),today,()=>current)).status,'committed');const after=await dump(factory);assert.equal(after.stores.plans.find(r=>r.scope==='web:A').value.revision,2);assert.equal(after.stores.receipts.length,3);assert.deepEqual(after.stores.plans.find(r=>r.scope==='web:B'),before.stores.plans.find(r=>r.scope==='web:B'));
});

test('owner loss during the plans put and during the receipt put each roll back the complete transaction',async t=>{
  for(const point of ['plans','receipts']){const {factory,store}=await seeded(t),before=await dump(factory),original=IDBObjectStore.prototype.put;let current=true,tripped=false;
    IDBObjectStore.prototype.put=function(...args){const request=original.apply(this,args);if(this.name===point&&args[0]?.scope==='web:A'&&!tripped)request.addEventListener('success',()=>{tripped=true;current=false;},{once:true});return request;};
    try{await assert.rejects(store.save('web:A',draft(630),1,requestId(3),today,()=>current),/账号已变化/);}finally{IDBObjectStore.prototype.put=original;}
    assert.equal(tripped,true,point);assert.deepEqual(await dump(factory),before,point);current=true;assert.equal((await store.save('web:A',draft(630),1,requestId(3),today,()=>current)).status,'committed');const raw=await dump(factory);assert.equal(raw.stores.plans.find(r=>r.scope==='web:A').value.revision,2);assert.equal(raw.stores.receipts.length,3);assert.deepEqual(raw.stores.plans.find(r=>r.scope==='web:B'),before.stores.plans.find(r=>r.scope==='web:B'));
  }
});

test('an abort signal fired after the actual plan put cancels the receipt and durable row together',async t=>{
  const {factory,store}=await seeded(t),before=await dump(factory),signal=new AbortController(),original=IDBObjectStore.prototype.put;let tripped=false;
  IDBObjectStore.prototype.put=function(...args){const request=original.apply(this,args);if(this.name==='plans'&&args[0]?.scope==='web:A'&&!tripped)request.addEventListener('success',()=>{tripped=true;signal.abort();},{once:true});return request;};
  try{await assert.rejects(store.save('web:A',draft(630),1,requestId(3),today,()=>true,signal.signal),/账号已变化/);}finally{IDBObjectStore.prototype.put=original;}
  assert.equal(tripped,true);assert.deepEqual(await dump(factory),before);
});

test('future schema and corrupted existing rows remain errors and cannot be mistaken for an empty plan or overwritten',async t=>{
  for(const change of [row=>({...row,value:{...row.value,schemaVersion:99}}),row=>({...row,unknownField:true}),row=>({...row,value:{...row.value,goal:{target:601,examDate:'2027-02-18'}}})]){
    const {factory,store}=await seeded(t),old=(await dump(factory)).stores.plans.find(r=>r.scope==='web:A');await alter(factory,DB,'plans',change(old));const before=await dump(factory);await assert.rejects(store.read('web:A',()=>true));await assert.rejects(store.save('web:A',draft(620),1,requestId(3),today,()=>true));assert.deepEqual(await dump(factory),before);
    const controller=createLrGoalController({scope:'web:A',current:()=>true,today:()=>today,store,id:()=>requestId(4)});t.after(()=>controller.close());await controller.refresh();assert.equal(controller.getSnapshot().ready,false);assert(controller.getSnapshot().error);assert.equal((await controller.save(goal())).status,'blocked');assert.deepEqual(await dump(factory),before);
  }
});

test('a newer IndexedDB database version is refused without recreating, downgrading or clearing its data',async t=>{
  const factory=new IDBFactory();await new Promise((resolve,reject)=>{const r=factory.open(DB,2);r.onupgradeneeded=()=>{r.result.createObjectStore('plans',{keyPath:'scope'});r.result.createObjectStore('receipts',{keyPath:['scope','requestId']});};r.onsuccess=()=>{r.result.close();resolve();};r.onerror=()=>reject(r.error);});
  await alter(factory,DB,'plans',{scope:'web:A',value:{schemaVersion:2,revision:1,updatedOn:today,goal:goal(),selfReports:[]}});const before=await dump(factory),store=createLrGoalStore(factory);t.after(()=>store.close());
  await assert.rejects(store.read('web:A',()=>true),error=>error.name==='VersionError');await assert.rejects(store.save('web:A',draft(650),1,requestId(1),today,()=>true),error=>error.name==='VersionError');assert.deepEqual(await dump(factory),before);assert.equal(before.version,2);
});

test('tampered receipts fail closed and preserve the existing plan and both owners',async t=>{
  const {factory,store}=await seeded(t),receipt=(await dump(factory)).stores.receipts.find(r=>r.scope==='web:A');await alter(factory,DB,'receipts',{...receipt,value:{...receipt.value,schemaVersion:3}});const before=await dump(factory);await assert.rejects(store.save('web:A',draft(),0,requestId(1),today,()=>true));assert.deepEqual(await dump(factory),before);
});

test('self reports remain unverified and cannot persist a forged verified or official classification',async t=>{
  const factory=new IDBFactory(),store=createLrGoalStore(factory);t.after(()=>store.close());const self=report();const saved=await store.save('web:A',draft(600,[self]),0,requestId(1),today,()=>true);assert.deepEqual(plain(saved.value.selfReports),[self]);assert.equal(buildLrGoalV2(saved.value.goal,{today,evidence:saved.value.selfReports}).assessment.baselineStatus,'pending-baseline');const before=await dump(factory);
  for(const forged of [{...self,verification:'verified'},{...self,kind:'official-report',verification:'verified'},{...self,mock:{independent:true}}]){await assert.rejects(store.save('web:A',draft(600,[forged]),1,requestId(2),today,()=>true));assert.deepEqual(await dump(factory),before);}
});

test('V2 does not open or upgrade the V1 database, and a V1 reader still recovers unchanged LR, speaking and goal data',async t=>{
  const factory=new IDBFactory(),v1=createPersonalPlanStore(factory);t.after(()=>v1.close());const old=preparePersonalPlan(null,{lr:{enabled:true,target:650,deadline:{kind:'date',date:'2027-02-18'}},speaking:{enabled:true,target:130,deadline:{kind:'cycle',weeks:8,startDate:today}},minutes:40,weekdays:[1,2,3,4,5],diagnostic:'skipped'},today);await v1.save('native:A',old,0,()=>true);const before=await dump(factory,V1);const opened=[],original=factory.open.bind(factory);factory.open=(...args)=>{opened.push(args);return original(...args);};
  const v2=createLrGoalStore(factory);t.after(()=>v2.close());assert.equal(await v2.read('native:A',()=>true),null);await v2.save('native:A',draft(),0,requestId(1),today,()=>true);assert(opened.every(args=>args[0]===DB));assert.equal((await dump(factory,DB)).version,1);assert.deepEqual(await dump(factory,V1),before);
  await v1.close();const downgraded=createPersonalPlanStore(factory);t.after(()=>downgraded.close());const recovered=await downgraded.read('native:A',()=>true);assert.deepEqual(plain(recovered),plain(old));assert.equal(recovered.lr.target,650);assert.equal(recovered.speaking.target,130);assert.equal(recovered.schemaVersion,1);assert.equal((await dump(factory,V1)).version,1);
});
