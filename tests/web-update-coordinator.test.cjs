'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {IDBFactory}=require('fake-indexeddb');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const source=createSourceLoader({root:path.resolve(__dirname,'..')}).load('lib/web-update-coordinator.ts');
const {WEB_UPDATE_PROTOCOL:protocol,openWebUpdateStore,createWebUpdateCoordinator,authorizeWebUpdate}=source;
const candidate={version:'build-b',digest:'b'.repeat(64)},scope={owner:'owner-a',epoch:'epoch-1'};
async function fixture(t){
 const factory=new IDBFactory(),stores=await Promise.all([openWebUpdateStore(factory),openWebUpdateStore(factory)]);
 t.after(()=>stores.forEach(s=>s.close()));
 let census=[],verified=true,verifyOverride,activationOverride,activated=0;const reloads=[];
 const bridge={verifyCandidate:async c=>verifyOverride?verifyOverride(c):verified,clients:async()=>census,
  activate:async ticket=>{if(activationOverride)return activationOverride(ticket);await authorizeWebUpdate(stores[0],ticket,census);activated++;}};
 async function client(id,index=0,options={}){
  const info={id,version:'build-a',protocol};census.push(info);
  const coordinator=createWebUpdateCoordinator({enabled:true,store:stores[index],client:info,scope,bridge,reload:()=>reloads.push(id),...options});
  await coordinator.join();await coordinator.setBlockers([]);return coordinator;
 }
 return {factory,stores,client,reloads,get activated(){return activated;},set census(v){census=v;},get census(){return census;},
  set verified(v){verified=v;},set verify(v){verifyOverride=v;},set activation(v){activationOverride=v;}};
}
// Hold delivery only after the actual IDB transaction committed, without
// changing its callback, persisted data or the coordinator's return value.
function completionGate(store){
 let next;
 return {
  store:{close:()=>store.close(),transact(change){const gate=next;next=undefined;const result=store.transact(change);
   return gate?result.then(async value=>{gate.arrived(value);await gate.wait;return value;},error=>{gate.failed(error);throw error;}):result;}},
  hold(){assert.equal(next,undefined);let arrived,failed,release;const reached=new Promise((resolve,reject)=>{arrived=resolve;failed=reject;}),wait=new Promise(resolve=>{release=resolve;});next={arrived,failed,wait};return {reached,release};}
 };
}
test('default disabled coordinator performs no register, store, channel or reload operation',async()=>{
 let called=0;const fail=()=>{called++;throw Error('unexpected');};
 const c=createWebUpdateCoordinator({store:{transact:fail,close:fail},client:{id:'a',version:'a',protocol},scope,
  bridge:{verifyCandidate:fail,clients:fail,activate:fail},reload:fail});
 assert.equal(c.state,'disabled');await assert.rejects(c.join(),/disabled/);await assert.rejects(c.requestUpdate(candidate),/disabled/);
 assert.equal(await c.controllerChanged('build-b'),false);await c.leave();assert.equal(called,0);
});
test('two durable connections block every active domain, then activate and reload each page once',async t=>{
 const f=await fixture(t),a=await f.client('a'),b=await f.client('b',1);
 for(const blocker of ['unknown','practice','exam','recording','draft','saving']){
  await b.setBlockers([blocker]);await assert.rejects(a.requestUpdate(candidate),/activity-pending/);assert.equal(a.state,'deferred');
 }
 assert.equal(f.activated,0);assert.deepEqual(f.reloads,[]);
 await b.setBlockers([]);await a.requestUpdate(candidate);assert.equal(f.activated,1);
 assert.deepEqual(f.reloads,[]);assert.equal(await a.controllerChanged('wrong-version'),false);
 await assert.rejects(b.setBlockers(['saving']),/activation-pending/);
 assert.equal(await a.controllerChanged('build-b'),true);assert.equal(await a.controllerChanged('build-b'),false);
 assert.equal(await b.controllerChanged('build-b'),true);assert.equal(await b.controllerChanged('build-b'),false);
 assert.deepEqual(f.reloads,['a','b']);assert.equal(await f.stores[0].transact(s=>s.ticket),null);
});
test('unknown or legacy windows cannot be treated as idle clients',async t=>{
 const f=await fixture(t),a=await f.client('a');f.census=[...f.census,{id:'legacy',version:'build-a',protocol:'old'}];
 await assert.rejects(a.requestUpdate(candidate),/unmanaged/);assert.equal(f.activated,0);
});
test('a disappeared saving tab remains blocking after database reopen; no timeout discards it',async t=>{
 const f=await fixture(t),a=await f.client('a'),b=await f.client('b',1);await b.setBlockers(['saving']);await b.leave();f.census=f.census.filter(c=>c.id!=='b');
 f.stores[1].close();const reopened=await openWebUpdateStore(f.factory);t.after(()=>reopened.close());
 assert.deepEqual(await reopened.transact(s=>[...s.leases.find(l=>l.id==='b').blockers]),['saving']);
 await assert.rejects(a.requestUpdate(candidate),/activity-pending/);assert.equal(f.activated,0);
});
test('candidate verification failure and offline exception never become latest or activation',async t=>{
 const f=await fixture(t),a=await f.client('a');f.verified=false;
 await assert.rejects(a.requestUpdate(candidate),/unverified/);assert.equal(a.state,'failed');
 f.verify=async()=>{throw Error('offline');};await assert.rejects(a.requestUpdate(candidate),/offline/);
 assert.equal(a.state,'failed');assert.equal(f.activated,0);assert.deepEqual(f.reloads,[]);
});
test('owner/epoch changes and user later cancel delayed candidate and activation authorizations',async t=>{
 const f=await fixture(t),a=await f.client('a');let finish;f.verify=()=>new Promise(r=>{finish=r;});
 const waiting=a.requestUpdate(candidate);await Promise.resolve();await a.changeScope({owner:'owner-b',epoch:'epoch-2'});finish(true);
 await assert.rejects(waiting,/scope-stale/);assert.equal(f.activated,0);assert.equal(await a.controllerChanged('build-b'),false);
 await assert.rejects(a.setBlockers([]),/scope-stale/);
 f.verify=undefined;await a.setBlockers([],{owner:'owner-b',epoch:'epoch-2'});let ticket;f.activation=async value=>{ticket=value;};
 await a.requestUpdate(candidate);await a.later();await assert.rejects(authorizeWebUpdate(f.stores[0],ticket,f.census),/ticket-stale/);
 assert.equal(await a.controllerChanged('build-b'),false);assert.deepEqual(f.reloads,[]);
});
test('new clients and saves serialize against the ticket instead of racing a snapshot',async t=>{
 const f=await fixture(t),a=await f.client('a'),b=await f.client('b',1);f.activation=async()=>{};await a.requestUpdate(candidate);
 await assert.rejects(f.client('c',1),/activation-pending/);await assert.rejects(b.setBlockers(['draft']),/activation-pending/);
 const ticket=await f.stores[0].transact(s=>structuredClone(s.ticket));
 await assert.rejects(authorizeWebUpdate(f.stores[0],ticket,f.census),/unmanaged/);
 assert.deepEqual(f.reloads,[]);
});
test('overlapping explicit update requests admit exactly one durable activation',async t=>{
 const f=await fixture(t),a=await f.client('a'),b=await f.client('b',1);
 const results=await Promise.allSettled([a.requestUpdate(candidate),b.requestUpdate(candidate)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.activated,1);
});
test('scope replacement cannot erase an unconfirmed old-owner save',async t=>{
 const f=await fixture(t),a=await f.client('a');await a.setBlockers(['saving']);
 await assert.rejects(a.changeScope({owner:'owner-b',epoch:'epoch-2'}),/activity-pending/);
 const row=await f.stores[0].transact(s=>structuredClone(s.leases[0]));assert.equal(row.scope.owner,'owner-a');assert.deepEqual(row.blockers,['saving']);
 assert.equal(await a.controllerChanged('build-b'),false);
});
test('an uncommitted activation request can still be cancelled after a lost receipt',async t=>{
 const f=await fixture(t),a=await f.client('a');f.activation=async()=>{throw Error('activation-ack-lost');};
 await assert.rejects(a.requestUpdate(candidate),/ack-lost/);assert.equal(a.state,'failed');
 await assert.rejects(a.setBlockers(['saving']),/activation-pending/);assert.deepEqual(f.reloads,[]);
 await a.later();await a.setBlockers(['saving']);assert.equal(await a.controllerChanged('build-b'),false);
});

test('committed authorization cannot be cancelled into a new save before every real controller observation',async t=>{
 const f=await fixture(t),a=await f.client('a'),b=await f.client('b',1);
 await a.requestUpdate(candidate);await a.later();assert.equal(a.state,'awaiting-controller');
 const ticket=await f.stores[0].transact(s=>structuredClone(s.ticket));
 assert.equal(ticket.phase,'committed');assert.deepEqual(ticket.reloadCancelled,['a']);assert.deepEqual(ticket.consumed,[]);
 for(const c of [a,b])await assert.rejects(c.setBlockers(['saving']),/activation-pending/);
 assert.equal(await a.controllerChanged('wrong-version'),false);
 assert.equal(await a.controllerChanged('build-b'),false);assert.deepEqual(f.reloads,[]);
 await assert.rejects(a.setBlockers(['saving']),/activation-pending/);
 assert.equal(await b.controllerChanged('build-b'),true);assert.deepEqual(f.reloads,['b']);
 await a.setBlockers(['saving']);assert.equal(a.state,'idle');
 const ledger=await f.stores[1].transact(s=>structuredClone(s));assert.equal(ledger.ticket,null);
 assert.deepEqual(ledger.leases.map(l=>[l.id,l.scope,l.blockers]),[['a',scope,['saving']],['b',scope,[]]]);
 assert.equal(await a.controllerChanged('build-b'),false);
});

test('committed authorization with an unknown ACK stays durable after cancellation and store reopen',async t=>{
 const f=await fixture(t),a=await f.client('a');
 f.activation=async ticket=>{await authorizeWebUpdate(f.stores[0],ticket,f.census);throw Error('committed-ack-lost');};
 await assert.rejects(a.requestUpdate(candidate),/committed-ack-lost/);await a.later();
 const before=await f.stores[0].transact(s=>JSON.stringify(s));f.stores[0].close();
 const reopened=await openWebUpdateStore(f.factory);t.after(()=>reopened.close());
 assert.equal(await reopened.transact(s=>JSON.stringify(s)),before);
 const restored=createWebUpdateCoordinator({enabled:true,store:reopened,client:f.census[0],scope,bridge:{},reload:()=>f.reloads.push('unexpected')});
 await assert.rejects(restored.join(),/activation-pending/);await assert.rejects(restored.setBlockers(['saving']),/activation-pending/);
 await restored.later();assert.equal(restored.state,'awaiting-controller');
 assert.equal(await restored.controllerChanged('wrong-version'),false);await assert.rejects(restored.setBlockers([]),/activation-pending/);
 assert.equal(await restored.controllerChanged('build-b'),false);await restored.setBlockers(['saving']);assert.deepEqual(f.reloads,[]);
});

test('scope changes after commitment cancel reload but retain the global fence and new-owner unknown state',async t=>{
 const f=await fixture(t),a=await f.client('a'),next={owner:'owner-b',epoch:'epoch-2'};
 await a.requestUpdate(candidate);await a.changeScope(next);assert.equal(a.state,'awaiting-controller');
 await assert.rejects(a.setBlockers(['saving']),/scope-stale/);await assert.rejects(a.setBlockers(['saving'],next),/activation-pending/);
 assert.equal(await a.controllerChanged('build-b'),false);assert.deepEqual(f.reloads,[]);
 const lease=await f.stores[0].transact(s=>structuredClone(s.leases[0]));assert.deepEqual(lease.scope,next);assert.deepEqual(lease.blockers,['unknown']);
 await assert.rejects(a.setBlockers([]),/scope-stale/);await a.setBlockers(['saving'],next);
});

test('a rejected second scope keeps the last durable owner available for controller confirmation',async t=>{
 const f=await fixture(t),a=await f.client('a'),ownerB={owner:'owner-b',epoch:'2'},ownerC={owner:'owner-c',epoch:'3'};
 await a.requestUpdate(candidate);await a.changeScope(ownerB);
 await assert.rejects(a.changeScope(ownerC),/activity-pending/);
 assert.deepEqual(await f.stores[1].transact(s=>s.leases.map(l=>[l.scope,l.blockers])),[[ownerB,['unknown']]]);
 assert.equal(await a.controllerChanged('build-b'),false);assert.deepEqual(f.reloads,[]);
 assert.equal(await f.stores[1].transact(s=>s.ticket),null);
 await assert.rejects(a.setBlockers(['saving'],ownerC),/scope-stale/);await a.setBlockers(['saving'],ownerB);
});

test('concurrent scope requests serialize through durable completion and controller observation waits for them',async t=>{
 for(const secondAfterCommit of [false,true])await t.test(String(secondAfterCommit),async t=>{
  const f=await fixture(t),gate=completionGate(f.stores[0]),a=await f.client('a',0,{store:gate.store}),ownerB={owner:'owner-b',epoch:'2'},ownerC={owner:'owner-c',epoch:'3'};
  await a.requestUpdate(candidate);const held=gate.hold(),changingB=a.changeScope(ownerB);
  let changingC,observed=false;
  if(!secondAfterCommit)changingC=a.changeScope(ownerC).then(()=>null,error=>error.message);
  const observing=a.controllerChanged('build-b').then(value=>{observed=true;return value;});
  try{
   await held.reached;
   // The first transaction is already durable; its promise delivery is held.
   if(secondAfterCommit)changingC=a.changeScope(ownerC).then(()=>null,error=>error.message);
   const persisted=await f.stores[1].transact(s=>structuredClone(s));
   assert.deepEqual(persisted.leases.map(l=>[l.scope,l.blockers]),[[ownerB,['unknown']]]);
   assert.deepEqual(persisted.ticket.consumed,[]);assert.equal(observed,false);
   await assert.rejects(a.setBlockers(['saving'],ownerB),/scope-pending/);
  }finally{held.release();}
  await changingB;assert.match(await changingC,/activity-pending/);
  assert.equal(await observing,false);assert.deepEqual(f.reloads,[]);
  assert.equal(await f.stores[1].transact(s=>s.ticket),null);
  await a.setBlockers(['saving'],ownerB);await assert.rejects(a.setBlockers([],ownerC),/scope-stale/);
 });
});

test('an aborted scope transaction rolls back the lease and leaves the confirmed scope usable',async t=>{
 const f=await fixture(t);let abortNext=false;
 const store={close:()=>{},transact(change){return f.stores[0].transact(ledger=>{const result=change(ledger);if(abortNext){abortNext=false;throw Error('synthetic-scope-abort');}return result;});}};
 const a=await f.client('a',0,{store}),ownerB={owner:'owner-b',epoch:'2'};await a.requestUpdate(candidate);
 const before=await f.stores[1].transact(s=>JSON.stringify(s));abortNext=true;
 await assert.rejects(a.changeScope(ownerB),/synthetic-scope-abort/);
 assert.equal(await f.stores[1].transact(s=>JSON.stringify(s)),before);
 // Abort is not a successful owner change or durable reload cancellation.
 // Explicitly decline reload, then consume a factual controller observation.
 await a.later();assert.equal(await a.controllerChanged('build-b'),false);assert.deepEqual(f.reloads,[]);
 await assert.rejects(a.setBlockers(['saving'],ownerB),/scope-stale/);await a.setBlockers([],scope);
 await a.changeScope(ownerB);assert.deepEqual(await f.stores[1].transact(s=>s.leases[0].scope),ownerB);
});

test('leaving after commitment preserves the unresolved fence rather than guessing that activation or saving completed',async t=>{
 const f=await fixture(t),a=await f.client('a'),b=await f.client('b',1);await a.requestUpdate(candidate);await a.leave();
 const ledger=await f.stores[0].transact(s=>structuredClone(s));assert.equal(ledger.ticket.phase,'committed');assert.deepEqual(ledger.ticket.reloadCancelled,['a']);assert.equal(ledger.leases.length,2);
 assert.equal(await a.controllerChanged('build-b'),false);assert.equal(await b.controllerChanged('build-b'),true);
 const final=await f.stores[0].transact(s=>structuredClone(s));assert.equal(final.ticket.phase,'committed');assert.deepEqual(final.ticket.consumed,['b']);
 await assert.rejects(f.client('new-page'),/activation-pending/);
});

test('a controller notification cannot consume a requested but unauthorised ticket',async t=>{
 const f=await fixture(t),a=await f.client('a');f.activation=async()=>{};await a.requestUpdate(candidate);
 assert.equal(await a.controllerChanged('build-b'),false);assert.equal((await f.stores[0].transact(s=>s.ticket)).phase,'requested');
 await a.later();await a.setBlockers(['saving']);assert.deepEqual(f.reloads,[]);
});

test('authorization and later serialize: cancellation before commit wins; cancellation after commit only removes reload consent',async t=>{
 for(const commitFirst of [false,true])await t.test(String(commitFirst),async t=>{
  const f=await fixture(t),a=await f.client('a');let ticket;f.activation=async value=>{ticket=value;};await a.requestUpdate(candidate);
  if(commitFirst){await Promise.all([authorizeWebUpdate(f.stores[0],ticket,f.census),a.later()]);await assert.rejects(a.setBlockers(['saving']),/activation-pending/);assert.equal(a.state,'awaiting-controller');}
  else{const outcomes=await Promise.allSettled([a.later(),authorizeWebUpdate(f.stores[0],ticket,f.census)]);assert.equal(outcomes[0].status,'fulfilled');assert.equal(outcomes[1].status,'rejected');assert.match(outcomes[1].reason.message,/ticket-stale/);await a.setBlockers(['saving']);}
 });
});
test('later during controller completion retains the live lease and cancels reload',async t=>{
 const f=await fixture(t),gate=completionGate(f.stores[0]),a=await f.client('a',0,{store:gate.store});await a.requestUpdate(candidate);
 const held=gate.hold(),observing=a.controllerChanged('build-b');
 try{
  assert.deepEqual(structuredClone(await held.reached),{shouldReload:true,settled:true});
  const committed=await f.stores[1].transact(s=>structuredClone(s));assert.equal(committed.ticket,null);assert.deepEqual(committed.leases.map(l=>[l.id,l.scope,l.blockers]),[['a',scope,[]]]);
  await a.later();await assert.rejects(a.setBlockers(['saving']),/controller-finishing/);assert.deepEqual(f.reloads,[]);
 }finally{held.release();}
 assert.equal(await observing,false);assert.deepEqual(f.reloads,[]);await a.setBlockers(['saving']);
 assert.deepEqual(await f.stores[1].transact(s=>s.leases.map(l=>[l.id,l.scope,l.blockers])),[['a',scope,['saving']]]);
});
test('owner change during controller completion retains the lease and persists new-owner unknown without reload',async t=>{
 const f=await fixture(t),gate=completionGate(f.stores[0]),a=await f.client('a',0,{store:gate.store}),next={owner:'owner-b',epoch:'epoch-2'};await a.requestUpdate(candidate);
 const held=gate.hold(),observing=a.controllerChanged('build-b');
 try{
  await held.reached;await a.changeScope(next);
  assert.deepEqual(await f.stores[1].transact(s=>s.leases.map(l=>[l.id,l.scope,l.blockers])),[['a',next,['unknown']]]);
  await assert.rejects(a.setBlockers(['saving'],next),/controller-finishing/);assert.deepEqual(f.reloads,[]);
 }finally{held.release();}
 assert.equal(await observing,false);assert.deepEqual(f.reloads,[]);
 await assert.rejects(a.setBlockers([]),/scope-stale/);await a.setBlockers(['saving'],next);
});
test('a save queued behind the final controller transaction cannot start before the pending reload',async t=>{
 const f=await fixture(t),gate=completionGate(f.stores[0]),a=await f.client('a',0,{store:gate.store});await a.requestUpdate(candidate);
 const held=gate.hold(),observing=a.controllerChanged('build-b');let started=0;
 // This call starts before the controller callback sets its local finishing
 // gate, but its real IDB transaction runs after the controller transaction.
 const saving=a.setBlockers(['saving']).then(()=>{started++;return null;},error=>error.message);
 try{
  await held.reached;assert.match(await saving,/controller-finishing/);assert.equal(started,0);
  await assert.rejects(a.setBlockers(['saving']),/controller-finishing/);
  assert.deepEqual(await f.stores[1].transact(s=>s.leases[0].blockers),[]);assert.deepEqual(f.reloads,[]);
 }finally{held.release();}
 assert.equal(await observing,true);assert.deepEqual(f.reloads,['a']);await assert.rejects(a.setBlockers(['saving']),/disabled/);assert.equal(started,0);
});
test('a previously queued activity rechecks reloaded state when its transaction finally runs',async t=>{
 const f=await fixture(t);let defer,release,queued=false;
 const store={close:()=>{},transact(change){if(defer){defer=false;queued=true;return new Promise(resolve=>{release=resolve;}).then(()=>f.stores[0].transact(change));}return f.stores[0].transact(change);}};
 const a=await f.client('a',0,{store});await a.requestUpdate(candidate);defer=true;let started=0;
 const saving=a.setBlockers(['saving']).then(()=>{started++;return null;},error=>error.message);assert.equal(queued,true);
 try{assert.equal(await a.controllerChanged('build-b'),true);assert.deepEqual(f.reloads,['a']);}finally{release();}
 assert.match(await saving,/disabled/);assert.equal(started,0);assert.deepEqual(await f.stores[1].transact(s=>s.leases[0].blockers),[]);
});
test('a later complete census retires only absent explicitly idle leases after controller settlement',async t=>{
 const f=await fixture(t),a=await f.client('a'),b=await f.client('b',1);await a.requestUpdate(candidate);
 await a.controllerChanged('build-b');await b.controllerChanged('build-b');assert.equal((await f.stores[0].transact(s=>s.leases)).length,2);
 const c=await f.client('c');f.census=f.census.filter(c=>c.id==='c');await c.requestUpdate(candidate);
 assert.deepEqual(await f.stores[0].transact(s=>s.leases.map(l=>l.id)),['c']);
});
test('asynchronous ledger callbacks abort rather than exposing partially committed state',async t=>{
 const f=await fixture(t);await f.client('a');const before=await f.stores[0].transact(s=>JSON.stringify(s));
 await assert.rejects(f.stores[0].transact(async s=>{s.leases=[];}),/must-be-synchronous/);
 assert.equal(await f.stores[1].transact(s=>JSON.stringify(s)),before);
});
