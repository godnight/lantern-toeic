const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {IDBFactory} = require('fake-indexeddb');
const loader = require('./helpers/actual-source-loader.cjs').createSourceLoader({root: path.resolve(__dirname, '..')});
const {createPracticeWorkflow, practiceCatalogVersion} = loader.load('lib/practice-workflow.ts');
const {openLearningDomainRepository} = loader.load('lib/learning-domain-repository.ts');
const {loadPracticeEvidence} = loader.load('lib/cloud-sync/legacy-practice-evidence.ts');
const owner = 'usr_aaaaaaaa-1111-4111-8111-111111111111';
const scope = {kind: 'harmony-owner', ownerId: owner};
const question = id => ({id, part:5, title:id, prompt:'Choose one.', options:['A','B','C','D'], correctIndex:1,
  explanation:'B.', evidence:'B', skill:'detail', difficulty:'basic'});
const a = question('example-a'), b = question('example-b');
const plain = value => JSON.parse(JSON.stringify(value));
function memory() {
  const items = new Map();
  return {get length(){return items.size;}, key:i=>[...items.keys()][i]??null, getItem:k=>items.get(k)??null,
    setItem:(k,v)=>items.set(k,v), removeItem:k=>items.delete(k)};
}
async function fixture() {
  const factory = new IDBFactory(), storage = memory(), options = {factory, storage};
  const facts = new Map();
  let preventLegacy = false;
  const write = (fact, to = storage, targetOwner = owner) => {
    const op = {id:randomUUID(), owner:targetOwner, type:'attempt', data:plain(fact)};
    to.setItem('lantern-v1-'+targetOwner+':op:'+op.id, JSON.stringify(op));
  };
  const legacy = {
    addAttempt(fact) {if(preventLegacy)return false; facts.set(fact.id,plain(fact)); write(fact); return true;},
    readAttempt:id=>facts.get(id), readCheckin:()=>undefined, addCheckin:()=>false,
  };
  async function submit(catalog, q, mode, conf, prepared=false) {
    const wf=await createPracticeWorkflow({scope, questions:catalog, timezone:'Asia/Shanghai', factory, legacy});
    try {
      const started=await wf.start([q], {unitIds:['question:'+q.id], initialSeenQids:mode==='review'?[q.id]:[],mode:'new'});
      assert.equal(started.status,'started',JSON.stringify(started));
      preventLegacy=prepared;
      const result=await wf.submit(started.sessionId,1,8,0,undefined,conf);
      assert.equal(result.status,prepared?'pending':'applied',JSON.stringify(result));
      if(!prepared){ assert.equal((await wf.next(started.sessionId,0)).status,'applied'); }
      const bk=await wf.repository.exportBackup();
      const step=bk.records.sessions.find(row=>row.id===started.sessionId).value.steps[0];
      assert.equal(step.pendingPayload.mode,mode);
      if(prepared)write(step.pendingPayload);
      return plain(step.pendingPayload);
    } finally {preventLegacy=false; wf.close();}
  }
  const inspect = (who = owner, kind = scope.kind) => loadPracticeEvidence(who,kind,options);
  return {factory,storage,facts,write,submit,inspect};
}
test('web/harmony and owner fence; old first and later review use independent exact catalog versions', async () => {
  const h=await fixture(), first=await h.submit([a],a,'first'), review=await h.submit([a,b],a,'review','uncertain');
  const evidence=await h.inspect();
  assert.deepEqual(plain(evidence.resolve(first)),{firstAttemptId:first.id,catalogVersion:practiceCatalogVersion([a])});
  assert.deepEqual(plain(evidence.resolve(review)),{firstAttemptId:first.id,catalogVersion:practiceCatalogVersion([a,b])});
  for(const change of [{seconds:7},{createdAt:new Date(0).toISOString()},{mode:'first'},{choice:2},
    {correct:false},{confidence:'certain'},{contentHash:'0'.repeat(64)},{unexpected:true}]) {
    assert.equal(evidence.resolve({...review,...change}),undefined);
  }
  assert.equal((await h.inspect(owner,'web-owner')).resolve(first),undefined);
  const other='usr_bbbbbbbb-1111-4111-8111-111111111111';
  h.write(first,h.storage,other);
  assert.equal((await h.inspect(other)).resolve(first),undefined);
});
test('conflicting firsts and orphan facts do not establish an anchor; other question remains eligible', async () => {
  const h=await fixture(), first=await h.submit([a,b],a,'first'), review=await h.submit([a,b],a,'review');
  const other=await h.submit([a,b],b,'first');
  const orphan={...first,id:randomUUID()}; h.write(orphan);
  const ev=await h.inspect();
  for(const fact of [orphan,first,review])assert.equal(ev.resolve(fact),undefined);
  assert.deepEqual(plain(ev.resolve(other)),{firstAttemptId:other.id,catalogVersion:practiceCatalogVersion([a,b])});
});
test('an owner with only a review cannot supply its first; a prepared step and file fact do not prove apply', async () => {
  const h=await fixture(), review=await h.submit([a,b],a,'review'), pending=await h.submit([a,b],b,'first',undefined,true);
  const ev=await h.inspect();
  assert.equal(ev.resolve(review),undefined); assert.equal(ev.resolve(pending),undefined); assert.equal(ev.resolve(null),undefined);
});
test('matching fact plus row and bridge without the actual apply transaction cannot authorize upload',async()=>{
  const h=await fixture(), first=await h.submit([a],a,'first');
  const r=await openLearningDomainRepository(scope,{factory:h.factory});
  const backup=await r.exportBackup();r.close();
  const cut=plain(backup);
  cut.commands=cut.commands.filter(row=>!row.command.commandId.endsWith(':apply'));
  const fresh=new IDBFactory(), target=await openLearningDomainRepository(scope,{factory:fresh});
  assert.equal((await target.restoreBackup(cut)).status,'committed');target.close();
  const ev=await loadPracticeEvidence(owner,scope.kind,{factory:fresh,storage:h.storage});
  assert.equal(ev.resolve(first),undefined);
});
test('multiple operation IDs for one first block that anchor and its reviews',async()=>{
  const h=await fixture(), first=await h.submit([a,b],a,'first'), review=await h.submit([a,b],a,'review');
  h.write(first);
  const ev=await h.inspect();
  assert.equal(ev.resolve(first),undefined);
  assert.equal(ev.resolve(review),undefined);
});
