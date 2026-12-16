const assert = require('node:assert/strict');
const test = require('node:test');
const {randomUUID} = require('node:crypto');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');
const loader = createSourceLoader({root:process.cwd()});
const {projectPracticeFacts, readStudySnapshot, readPracticeProgress} = loader.load('lib/cloud-sync/checkin-projection.ts');
const {reviewSchedule, firstAttempts} = loader.load('lib/study-model.ts');
const {compactStudyJournal} = loader.load('lib/study-journal.ts');
const owner = 'usr_' + randomUUID(), key = 'lantern-v1-' + owner;
const version = 'practice-v1:' + '1'.repeat(64), id = randomUUID();
const first = {id, qid:'q1', choice:0, correct:false, createdAt:'2026-11-28T03:00:00.000Z',
  seconds:31, mode:'first', firstAttemptId:id, catalogVersion:version};
const review = {...first, id:randomUUID(), choice:1, correct:true, mode:'review', seconds:6,
  createdAt:'2026-11-28T03:04:00.000Z', catalogVersion:'practice-v1:' + '2'.repeat(64)};
const initial = {checkpoint:null, continuation:null};
const next = {checkpoint:'n1.' + 'r'.repeat(2086), continuation:null};
function storage() {
  const data = new Map();
  return {get length(){return data.size;}, key:i=>[...data.keys()][i]??null, getItem:k=>data.get(k)??null,
    setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k)};
}
const json = value => JSON.parse(JSON.stringify(value));
function fact({catalogVersion,firstAttemptId,...value}) { return value; }

test('repeated pages preserve both original grades, timestamps and schedule; page + cursor commit together',()=>{
  const s = storage(), page = {previous:initial,next};
  assert.throws(()=>projectPracticeFacts(s,owner,[review],[],page),/首答/);
  assert.equal(s.length,0);
  assert.equal(projectPracticeFacts(s,owner,[first,review],[],page),true);
  const saved = s.getItem(s.key(0)), data = readStudySnapshot(s,key,owner);
  assert.deepEqual(json(data.attempts),[fact(first),fact(review)]);
  assert.deepEqual(json(firstAttempts(data.attempts)),[fact(first)]);
  const schedule = reviewSchedule(data.attempts);
  assert.equal(schedule[0].due,Date.parse(first.createdAt)+86400000);
  assert.equal(projectPracticeFacts(s,owner,[review,first],[],{previous:next,next}),false);
  assert.deepEqual(json(reviewSchedule(readStudySnapshot(s,key,owner).attempts)),json(schedule));
  for(const invalid of [{...first,correct:true},{...first,catalogVersion:review.catalogVersion},{...first,id:randomUUID()}]) {
    assert.throws(()=>projectPracticeFacts(s,owner,[invalid],[],{previous:next,next}));
    assert.equal(s.getItem(s.key(0)),saved);
  }
  assert.throws(()=>projectPracticeFacts(s,owner,[first],[],page));
  const other='usr_'+randomUUID();
  assert.deepEqual(json(readStudySnapshot(s,'lantern-v1-'+other,other).attempts),[]);
  assert.deepEqual(json(readPracticeProgress(s,other)),initial);
  assert.equal(s.length,1);
});

test('catalog proof survives journal compaction and mismatched version or grade cannot consume a page',async()=>{
  const s=storage(),opId=randomUUID();
  s.setItem(key+':op:'+opId,JSON.stringify({id:opId,owner,type:'attempt',data:fact(first),catalogVersion:version,firstAttemptId:id}));
  assert.throws(()=>projectPracticeFacts(s,owner,[{...first,catalogVersion:review.catalogVersion}],[]),/题版/);
  assert.throws(()=>projectPracticeFacts(s,owner,[{...first,correct:true}],[]),/判分/);
  assert.equal(s.length,1);
  assert.equal(projectPracticeFacts(s,owner,[first],[]),false);
  s.setItem(key+':ack:'+opId,'1');
  const result=await compactStudyJournal({storage:s,key,owner,threshold:1,createId:randomUUID,
    readSnapshot:()=>readStudySnapshot(s,key,owner),withLock:async(_,work)=>work()});
  assert.equal(result.removedOps,1);
  assert.equal(s.getItem(key+':op:'+opId),null);
  assert.throws(()=>projectPracticeFacts(s,owner,[{...first,catalogVersion:review.catalogVersion}],[],{previous:initial,next}),/冲突/);
  assert.deepEqual(json(readPracticeProgress(s,owner)),initial);
  assert.equal(projectPracticeFacts(s,owner,[first],[],{previous:initial,next}),false);
  assert.deepEqual(json(readStudySnapshot(s,key,owner).attempts),[fact(first)]);
});

test('a review with an earlier device timestamp cannot replace the proven first answer',()=>{
  const s=storage(),earlier={...review,createdAt:'2026-11-28T02:59:00.000Z'};
  projectPracticeFacts(s,owner,[first,earlier],[],{previous:initial,next});
  const data=readStudySnapshot(s,key,owner);
  assert.equal(data.attempts.find(a=>a.id===earlier.id).createdAt,earlier.createdAt);
  assert.deepEqual(json(firstAttempts(data.attempts)),[fact(first)]);
  const tied={...review,createdAt:first.createdAt}, reversed=storage();
  projectPracticeFacts(reversed,owner,[tied,first],[],{previous:initial,next});
  assert.deepEqual(json(readStudySnapshot(reversed,key,owner).attempts),[fact(first),fact(tied)]);
});

test('an old practice cursor never skips the new confidence-bearing feed; old local facts remain visible',()=>{
  const s=storage(), oldKey=key+':native-practice-progress-v1';
  const bytes=JSON.stringify({version:1,owner,...next,checkins:[],attempts:[first]});
  s.setItem(oldKey,bytes);
  assert.deepEqual(json(readPracticeProgress(s,owner)),initial);
  assert.deepEqual(json(readStudySnapshot(s,key,owner).attempts),[fact(first)]);
  assert.throws(()=>projectPracticeFacts(s,owner,[{...first,catalogVersion:review.catalogVersion}],[],{previous:initial,next}));
  const hash='a'.repeat(64);
  const confident={...review,confidence:'uncertain',contentHash:hash};
  projectPracticeFacts(s,owner,[first,confident],[],{previous:initial,next});
  assert.deepEqual(json(readStudySnapshot(s,key,owner).attempts),[fact(first),fact(confident)]);
  assert.throws(()=>projectPracticeFacts(s,owner,[review],[],{previous:next,next}));
  assert.throws(()=>projectPracticeFacts(s,owner,[{...confident,confidence:'certain'}],[],{previous:next,next}));
  assert.equal(s.getItem(oldKey),bytes);
});
