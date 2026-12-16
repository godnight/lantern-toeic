'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');

test('an interrupted high-water checkpoint preserves its exact receipts and retries on reopen without a new save',async()=>{
  const h=setup(),ops=Array.from({length:129},()=>event(A));
  for(const op of ops) h.put(op);
  for(const op of ops.slice(0,128)) h.storage.setItem(key(A)+':ack:'+op.id,'1');
  const retained=event(B);h.put(retained);
  const raw=h.storage.getItem(key(B)+':op:'+retained.id),set=h.storage.setItem;
  let fail=true,interrupts=0,uploads=0,pulls=0;
  h.storage.setItem=(name,value)=>{
    if(fail&&name.startsWith(key(A)+':checkpoint:')){interrupts++;throw Error('quota');}
    set(name,value);
  };
  const client=h.client({async upload(){uploads++;return ok;},async pull(){pulls++;return page(A);}});
  await client.activate(A);client.start(A);await until(()=>pulls>0);await client.cancel();
  assert.equal(interrupts,1);assert.equal(uploads,1);
  for(const op of ops){assert.equal(h.ack(op),'1');assert.ok(h.storage.getItem(key(A)+':op:'+op.id));}
  fail=false;await client.activate(A);client.start(A);await until(()=>pulls===2);await client.cancel();
  for(const op of ops){assert.equal(h.ack(op),null);assert.equal(h.storage.getItem(key(A)+':op:'+op.id),null);}
  assert.deepEqual(JSON.parse(JSON.stringify(h.checkin(A,ops[0].data.id))),ops[0].data);
  assert.equal(uploads,1);assert.equal(h.storage.getItem(key(B)+':op:'+retained.id),raw);
});

const A = 'usr_' + randomUUID(), B = 'usr_' + randomUUID();
const key = owner => 'lantern-v1-' + owner;
const token = char => 'n1.' + char.repeat(2086);
const fact = () => ({id: randomUUID(), date: '2026-01-02', createdAt: '2026-01-02T03:00:00.000Z', minutes: 9, note: 'synthetic', load: '轻'});
const event = (owner, type = 'checkin') => ({owner, type, id: randomUUID(), data: fact()});
const ok = {status: 200, body: {ok: true}};
const page = (owner, rows = [], rest = {}) => ({
  syncProtocol: 'native-m2a-v1', schemaVersion: 2, owner, hasProfile: false,
  profilePolicy: 'preserve-local-when-absent', changes: rows.map(data => ({kind: 'checkin', id: data.id, data})),
  checkpoint: token('x'), nextCursor: null, ...rest,
});
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
async function until(check) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  assert.fail('timed out waiting for the client');
}
function setup() {
  const data = new Map(), events = new EventTarget(), timers = new Set();
  const storage = {
    get length() { return data.size; }, key: i => [...data.keys()][i] ?? null,
    getItem: name => data.get(name) ?? null, setItem: (name, value) => data.set(name, value),
    removeItem: name => data.delete(name),
  };
  const loader = createSourceLoader({root: path.resolve(__dirname, '..'), globals: {
    CustomEvent, window: events, localStorage: storage, navigator: {get locks() { return locks; }},
    setTimeout(callback, delay) { const timer = {callback, delay}; timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); },
  }});
  const {createCheckinSyncClient,createPracticeSyncClient,createWebPracticeClient} = loader.load('lib/cloud-sync/checkin-client.ts');
  const projection = loader.load('lib/cloud-sync/checkin-projection.ts');
  const tails = new Map();
  let passes = 0;
  const locks = {request(name, {signal}, work) {
    const task = (tails.get(name) ?? Promise.resolve()).then(async () => {
      if (signal.aborted) throw Error('lock request aborted');
      try { return await work(); } finally { passes++; }
    });
    tails.set(name, task.catch(() => {}));
    return task;
  }};
  return {
    events, storage, locks, reader:createWebPracticeClient, get passes() { return passes; },
    client: (transport, practice = false) =>
      (practice ? createPracticeSyncClient : createCheckinSyncClient)(transport, storage, events, locks),
    put(op) { storage.setItem(key(op.owner) + ':op:' + op.id, JSON.stringify(op)); },
    ack: op => storage.getItem(key(op.owner) + ':ack:' + op.id),
    checkin: (owner, id) => projection.readLocalCheckin(storage, owner, id),
    cursor: owner => projection.readCheckinProgress(storage, owner).checkpoint,
    tick() { const timer = [...timers][0]; if (!timer) return; timers.delete(timer); timer.callback(); return timer.delay; },
  };
}

test('a large Web read continues across lock batches without sending or acknowledging local events', async () => {
  const h=setup(), pending=event(A), rows=Array.from({length:25},fact);
  h.put(pending);
  let reads=0;
  const statuses=[];
  const reader=h.reader({async pull({owner}) {
    const index=reads++, last=index===rows.length-1;
    return page(owner,[rows[index]],{syncProtocol:'native-practice-v2',checkpoint:last?token('x'):null,
      nextCursor:last?null:token(String.fromCharCode(65+index))});
  }},{owner:A,scope:'remote',canAccess:()=>true},ok=>statuses.push(ok));
  await reader.activate(A);
  reader.start(A);
  await until(()=>h.passes===2);
  assert.equal(reads,25);
  assert.ok(statuses.length&&statuses.every(Boolean));
  assert.equal(h.ack(pending),null);
  assert.deepEqual(h.checkin(A,rows.at(-1).id),rows.at(-1));
  await reader.cancel();
});

test('Web reconnection verifies the owner before any write and preserves operations if the lease changes', async () => {
  const h = setup(), op = event(A), proof = deferred(), started = deferred();
  let writes = 0, valid = true;
  h.put(op);
  const client = h.reader({
    async verifyOwner(owner) { assert.equal(owner,A); started.resolve(); await proof.promise; },
    async upload() { writes++; return ok; },
    async pull() { return page(A,[],{syncProtocol:'native-practice-v2'}); },
  },{owner:A,scope:'remote',canAccess:()=>valid},()=>{});
  await client.activate(A); client.start(A);
  await started.promise; valid = false; proof.resolve(); await client.cancel();
  assert.equal(writes,0);
  assert.equal(h.ack(op),null);
  assert.deepEqual(JSON.parse(h.storage.getItem(key(A)+':op:'+op.id)),op);
});

test('a conflicting Web operation stays pending while another fact is confirmed', async () => {
  const h = setup(), bad = event(A), good = event(A), statuses = [], sends = [];
  h.put(bad); h.put(good);
  const client = h.reader({
    async verifyOwner(owner) { assert.equal(owner,A); },
    async upload({wire}) {
      sends.push(wire.id);
      if (wire.id === bad.id) throw Object.assign(Error('conflict'),{code:'NATIVE_EVENT_CONFLICT'});
      return ok;
    },
    async pull() { return page(A,[],{syncProtocol:'native-practice-v2'}); },
  },{owner:A,scope:'remote',canAccess:()=>true},ok=>statuses.push(ok));
  await client.activate(A); client.start(A); await until(()=>h.passes===1);
  h.events.dispatchEvent(new Event('online')); await until(()=>h.passes===2);
  assert.deepEqual(sends.sort(),[bad.id,good.id].sort());
  assert.deepEqual(statuses,[false,false]); assert.equal(h.ack(bad),null); assert.equal(h.ack(good),'1');
  assert.equal(h.storage.getItem(key(A)+':op:'+bad.id),JSON.stringify(bad));
  await client.cancel();
});

test('reopen after lost acknowledgement reuses both original IDs; unsupported events stay local', async () => {
  const h = setup(), mine = event(A), other = event(B);
  const unsupported = {...event(A), type: 'theme', data: {theme: 'paper'}};
  [mine, other, unsupported].forEach(h.put);
  const accepted = new Map(), sent = [];
  let lost = true;
  const transport = {
    async upload({owner, wire}) {
      assert.equal(owner, A);
      sent.push(JSON.stringify(wire));
      accepted.set(wire.data.id, wire.data);
      if (lost) throw Error('ACK lost after commit');
      return ok;
    },
    async pull({owner}) { return page(owner, [...accepted.values()]); },
  };
  const first = h.client(transport);
  await first.activate(A);
  assert.equal(h.passes, 0);
  first.start(A);
  await until(() => h.passes === 1);
  assert.equal(h.ack(mine), null);
  await first.cancel();
  lost = false;
  const second = h.client(transport);
  await second.activate(A);
  second.start(A);
  await until(() => h.passes === 2);
  assert.deepEqual(sent.map(bytes => JSON.parse(bytes)), [mine, mine]);
  assert.equal(accepted.size, 1);
  assert.equal(h.ack(mine), '1');
  assert.equal(h.ack(other), null);
  assert.equal(h.ack(unsupported), null);
  assert.equal(h.cursor(A), token('x'));
  await second.cancel();
});

test('wake during in-flight upload is not lost; changed bytes or malformed receipt cannot acknowledge', async () => {
  const h = setup(), first = event(A), later = event(A), pause = deferred(), seen = [];
  h.put(first);
  const client = h.client({
    async upload({wire}) {
      seen.push(wire.id);
      if (seen.length === 1) { await pause.promise; return ok; }
      if (wire.id === first.id) throw Object.assign(Error(), {code: 'NATIVE_EVENT_CONFLICT'});
      return {status: 200, body: {ok: true, extra: true}};
    },
    async pull({owner}) { return page(owner); },
  });
  await client.activate(A);
  client.start(A);
  await until(() => seen.length === 1);
  first.data.note = 'changed before ACK';
  h.put(first);
  h.put(later);
  h.events.dispatchEvent(new CustomEvent('lantern-study-changed', {detail: key(A)}));
  pause.resolve();
  await until(() => h.passes === 2);
  assert.deepEqual(seen, [first.id, first.id, later.id]);
  assert.equal(h.ack(first), null);
  assert.equal(h.ack(later), null);
  await client.cancel();
});

test('revocation fences a late upload and a late page even if transport ignores abort; new owner runs afterwards', async () => {
  for (const delayed of ['upload', 'pull']) {
    const h = setup(), mine = event(A), theirs = event(B), gate = deferred();
    if (delayed === 'upload') h.put(mine);
    h.put(theirs);
    let entered = false, notified = 0;
    h.events.addEventListener('lantern-checkins-projected', () => { notified++; });
    const client = h.client({
      async upload({owner}) { if (owner === A) { entered = true; await gate.promise; } return ok; },
      async pull({owner}) {
        if (owner === A && delayed === 'pull') { entered = true; await gate.promise; }
        return page(owner, owner === A ? [mine.data] : []);
      },
    });
    await client.activate(A);
    client.start(A);
    await until(() => entered);
    const drained = client.cancel();
    await client.activate(B);
    client.start(B);
    assert.equal(h.ack(theirs), null);
    gate.resolve();
    await drained;
    await until(() => h.passes === 2);
    assert.equal(h.ack(mine), null);
    assert.equal(h.cursor(A), null);
    assert.equal(notified, 0);
    assert.equal(h.checkin(B, mine.data.id), undefined);
    assert.equal(h.ack(theirs), '1');
    await client.cancel();
  }
});

test('pages resume from a dedicated cursor and only project each new check-in once; wrong owner never advances', async () => {
  const h = setup(), first = fact(), second = fact(), requests = [];
  let notices = 0;
  h.events.addEventListener('lantern-checkins-projected', e => { assert.equal(e.detail, key(A)); notices++; });
  let wrong = true;
  const client = h.client({
    async upload() { assert.fail('projected facts have no outbound event'); },
    async pull({owner, continuation, checkpoint}) {
      requests.push([checkpoint, continuation]);
      if (!continuation && !checkpoint) return page(owner, [first], {nextCursor: token('n'), checkpoint: null});
      return page(wrong ? B : owner, [first, second]);
    },
  });
  await client.activate(A);
  client.start(A);
  await until(() => h.passes === 1);
  assert.equal(h.checkin(A, second.id), undefined);
  assert.equal(h.cursor(A), null);
  wrong = false;
  h.events.dispatchEvent(new Event('online'));
  await until(() => h.passes === 2);
  h.events.dispatchEvent(new Event('focus'));
  await until(() => h.passes === 3);
  assert.deepEqual(requests, [[null, null], [null, token('n')], [null, token('n')], [token('x'), null]]);
  assert.equal(h.checkin(A, second.id).id, second.id);
  assert.equal(notices, 2);
  await client.cancel();
});

test('bounded reconnect retries leave operations intact and two tabs cannot both send an acknowledged event', async () => {
  const h = setup(), op = event(A);
  h.put(op);
  let offline = true, posts = 0;
  const transport = {
    async upload() { posts++; if (offline) throw Error('offline'); return ok; },
    async pull({owner}) { return page(owner); },
  };
  const first = h.client(transport);
  await first.activate(A);
  first.start(A);
  await until(() => h.passes === 1);
  assert.equal(h.tick(), 5000);
  await until(() => h.passes === 2);
  assert.equal(h.tick(), 30000);
  await until(() => h.passes === 3);
  assert.equal(h.tick(), undefined);
  assert.equal(h.ack(op), null);
  const second = h.client(transport);
  await second.activate(A);
  offline = false;
  second.start(A);
  h.events.dispatchEvent(new Event('online'));
  await until(() => h.passes >= 5);
  assert.equal(posts, 4);
  assert.equal(h.ack(op), '1');
  await Promise.all([first.cancel(), second.cancel()]);
});

test('an old answer without its workflow stays pending while an independent settlement uploads', async () => {
  const h=setup(), old={owner:A,type:'attempt',id:randomUUID(),data:{
    id:randomUUID(),qid:'v040-b03-p5-01',choice:1,correct:true,mode:'first',
    createdAt:'2026-11-29T01:00:00.000Z',seconds:17,
  }}, settlement=event(A), sent=[], status=[];
  h.put(old); h.put(settlement);
  const client=h.reader({
    async upload({wire}) { sent.push(wire.id); return ok; },
    async pull({owner}) { return {...page(owner),syncProtocol:'native-practice-v2'}; },
  },{owner:A,scope:'remote',canAccess:()=>true},ready=>status.push(ready));
  await client.activate(A);
  client.start(A);
  await until(()=>h.passes===1);
  assert.deepEqual(sent,[settlement.id]);
  assert.equal(h.ack(settlement),'1');
  assert.equal(h.ack(old),null);
  assert.equal(h.storage.getItem(key(A)+':op:'+old.id),JSON.stringify(old));
  assert.deepEqual(status,[false]);
  await client.cancel();
});

test('an unsupported original version, wrong returned grade or stale operation cannot acknowledge an offline answer', async () => {
  const h=setup(), catalogVersion='practice-v1:'+'1'.repeat(64);
  function attempt(qid) {
    const id=randomUUID(), data={id,qid,choice:1,correct:true,mode:'first',seconds:11,createdAt:'2026-11-29T01:00:00.000Z'};
    return {owner:A,id:randomUUID(),type:'attempt',data,firstAttemptId:id,catalogVersion};
  }
  const legacy=attempt('legacy'), unknown=attempt('unknown'), disagrees=attempt('disagrees'), late=attempt('late'), good=attempt('good');
  delete legacy.catalogVersion;
  [legacy,unknown,disagrees,late,good].forEach(h.put);
  const sent=[], gate=deferred();
  const client=h.client({
    async upload({wire}) {
      sent.push(wire.id);
      if(wire.id===unknown.id) throw Object.assign(Error(),{code:'NATIVE_EVENT_CONFLICT'});
      if(wire.id===late.id) await gate.promise;
      return {status:200,body:{ok:true,id:wire.id,owner:A,attempt:{...wire.data,correct:wire.id!==disagrees.id,mode:'first'}}};
    },
    async pull({owner}) { return {...page(owner),syncProtocol:'native-practice-v2'}; },
  },true);
  await client.activate(A); client.start(A);
  await until(()=>sent.includes(late.id));
  h.put({...late,catalogVersion:'practice-v1:'+'2'.repeat(64)});
  gate.resolve();
  await until(()=>h.passes===1);
  assert(!sent.includes(legacy.id));
  assert.deepEqual([legacy,unknown,disagrees,late].map(h.ack),[null,null,null,null]);
  assert.equal(h.ack(good),'1');
  assert.equal(h.storage.getItem(key(A)+':op:'+disagrees.id),JSON.stringify(disagrees));
  await client.cancel();
});

test('changing owner while high-water cleanup waits on another tab preserves the old partition',async()=>{
  const h=setup(),ops=Array.from({length:128},()=>event(A)),release=deferred(),locked=deferred();
  for(const op of ops){h.put(op);if(op!==ops.at(-1))h.storage.setItem(key(A)+':ack:'+op.id,'1');}
  const holding=h.locks.request('lantern-study-compaction:'+key(A),{signal:new AbortController().signal},async()=>{locked.resolve();await release.promise;});
  await locked.promise;
  let readB=false;
  const client=h.client({async upload(){return ok;},async pull({owner}){if(owner===B)readB=true;return page(owner);}});
  await client.activate(A);client.start(A);await until(()=>h.ack(ops.at(-1))==='1');
  const switched=client.activate(B);release.resolve();await holding;await switched;client.start(B);
  await until(()=>readB);await client.cancel();
  for(const op of ops){assert.equal(h.ack(op),'1');assert.equal(h.storage.getItem(key(A)+':op:'+op.id),JSON.stringify(op));}
});
