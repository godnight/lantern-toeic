import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {REVISION_DIR,ORIGINALS,BASE_FILES,reviseCapacity,hasRepeatedBlock,sha,canonical,version} from '../scripts/build-capacity-answer-revision.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url);
const read=async file=>JSON.parse((await readFile(new URL('../'+file,import.meta.url),'utf8')).replace(/^\uFEFF/,''));
const own=file=>read(REVISION_DIR+'/'+file);
const drafts=await Promise.all(ORIGINALS.map(x=>own('originals/'+x.name)));
const [reading,readingSchedule,readingSource,listening,listeningSchedule,tracks]=await Promise.all(BASE_FILES.map(read));
const input={drafts,reading,readingSchedule,readingSource,listening,listeningSchedule,tracks};
const produced=reviseCapacity(input),mapping=await own('mapping.json');
const old=await own('legacy-questions.json'),added=await own('new-questions.json'),active=await own('active-questions.json'),compatible=await own('compatible-questions.json');
const byOld=new Map(old.map(q=>[q.id,q])),byNew=new Map(added.map(q=>[q.id,q]));
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const {createVersionedPracticeGrader}=createSourceLoader({root}).load('lib/versioned-practice-grading.ts');
const unchangedFields=q=>Object.fromEntries(Object.entries(q).filter(([k])=>!['id','groupId','options','correctIndex','explanation'].includes(k)));

test('frozen originals and original CAP six files remain exact, revision reproduces without mutating input',async()=>{
 const before=canonical(input),result=reviseCapacity(input);assert.equal(canonical(input),before);
 for(const x of ORIGINALS)assert.equal(sha(await readFile(new URL('../'+REVISION_DIR+'/originals/'+x.name,import.meta.url))),x.sha256);
 const selected=await read('docs/reviews/capacity-daily-20261202/selection.json');
 for(const file of BASE_FILES)assert.equal(sha(await readFile(new URL('../'+file,import.meta.url))),selected.inputs[file]);
 for(const [file,key] of Object.entries({'mapping.json':'contract','legacy-questions.json':'oldQuestions','new-questions.json':'newQuestions','active-questions.json':'activeQuestions','compatible-questions.json':'compatibleQuestions','reading-questions.json':'revisedReading','listening-questions.json':'revisedListening','reading-source.json':'readingSource','reading-schedule.json':'readingSchedule','listening-schedule.json':'listeningSchedule','listening-tracks.json':'tracks','compatible-listening-tracks.json':'compatibleTracks'}))assert.deepEqual(await own(file),result[key],file);
 for(let i=0;i<ORIGINALS.length;i++)assert.deepEqual(await own('sources/'+ORIGINALS[i].name),result.revisedDrafts[i]);
});

test('all 79 option mappings are bijections, preserve correct text and remap distractor indices/reasons',()=>{
 assert.equal(added.length,79);assert.equal(mapping.oldToNewQuestions.length,79);
 assert.equal(new Set(mapping.oldToNewQuestions.map(m=>m.oldId)).size,79);
 assert.equal(new Set(mapping.oldToNewQuestions.map(m=>m.newId)).size,79);
 for(const m of mapping.oldToNewQuestions){
  const a=byOld.get(m.oldId),b=byNew.get(m.newId);
  assert.deepEqual([...m.newToOld].sort(),[0,1,2,3]);assert.deepEqual([...m.oldToNew].sort(),[0,1,2,3]);
  assert.deepEqual(b.options,m.newToOld.map(i=>a.options[i]));assert.notDeepEqual(b.options,a.options);
  assert.equal(a.options[a.correctIndex],b.options[b.correctIndex]);assert.equal(b.correctIndex,m.newCorrectIndex);
  assert.deepEqual(unchangedFields(a),unchangedFields(b));assert.equal(a.explanation,b.explanation,'existing explanations have no positional references');
  const source=drafts.flatMap(d=>d.groups).flatMap(g=>g.questions).find(q=>q.id===m.oldId);
  const revised=produced.revisedDrafts.flatMap(d=>d.groups).flatMap(g=>g.questions).find(q=>q.id===m.newId);
  for(const d of source.distractors){const after=revised.distractors.find(x=>x.optionIndex===m.oldToNew[d.optionIndex]);assert(after);assert.equal(after.reason,d.reason);assert.equal(revised.options[after.optionIndex],source.options[d.optionIndex]);}
  assert.deepEqual(revised.distractors.map(x=>x.optionIndex),[0,1,2,3].filter(i=>i!==revised.correctIndex));
  assert.deepEqual(revised.evidenceSpans,source.evidenceSpans);
 }
});

test('full 431 preserves original 352; actual versioned grader agrees for every old and revised option',async()=>{
 const original37=[...(await read('content/questions-v040-b03-r2.json')).filter(q=>q.part>=5),...await read('content/questions-v041-part1-twelve.json')];
 const previous=[...original37,...old],next=[...original37,...compatible];
 assert.equal(previous.length,352);assert.equal(next.length,431);
 assert.equal(version(previous),'practice-v1:4bfe5f07f7625321b2b7c82dc5ff6f2e00cb891d3b8ec7fe639e62d2966f28bc');
 assert.deepEqual(next.slice(0,352),previous);
 const grader=createVersionedPracticeGrader([{catalogVersion:version(previous),questions:previous},{catalogVersion:version(next),questions:next}]);
 for(const q of previous)for(let i=0;i<q.options.length;i++)assert.equal(grader.grade({catalogVersion:version(previous),qid:q.id,choice:i}).correct,grader.grade({catalogVersion:version(next),qid:q.id,choice:i}).correct);
 for(const m of mapping.oldToNewQuestions){
  for(let i=0;i<4;i++)assert.equal(grader.grade({catalogVersion:version(previous),qid:m.oldId,choice:i}).correct,grader.grade({catalogVersion:version(next),qid:m.newId,choice:m.oldToNew[i]}).correct);
  assert.throws(()=>grader.grade({catalogVersion:version(previous),qid:m.newId,choice:0}),/unknown-question/);
 }
});

test('new courses replace all 61 affected units, keep active capacity and retain old groups for resume',()=>{
 assert.deepEqual(compatible.slice(0,315),old);assert.deepEqual(compatible.slice(315),added);assert.equal(active.length,315);
 const changed=new Set(mapping.oldToNewQuestions.map(m=>m.oldId)),activeIds=new Set(active.map(q=>q.id));
 assert(active.every(q=>!changed.has(q.id)));assert(added.every(q=>activeIds.has(q.id)));
 assert.equal(mapping.activeUnitIds.length,149);assert.equal(mapping.excludedOldUnitIds.length,61);
 assert(mapping.excludedOldUnitIds.every(id=>!mapping.activeUnitIds.includes(id)));
 const refs=new Map([...mapping.oldToNewQuestions.map(m=>[m.oldId,m.newId]),...mapping.oldToNewGroups.map(m=>[m.oldGroupId,m.newGroupId])]);
 const reverse=new Map([...refs].map(([a,b])=>[b,a]));
 const back=x=>typeof x==='string'?(reverse.get(x)??x):Array.isArray(x)?x.map(back):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,back(v)])):x;
 assert.deepEqual(back(produced.readingSchedule),readingSchedule);assert.deepEqual(back(produced.listeningSchedule),listeningSchedule);
 assert(mapping.excludedOldUnitIds.every(id=>!JSON.stringify([produced.readingSchedule,produced.listeningSchedule]).includes('"'+id.split(':').slice(2).join(':')+'"')));
});

test('nine Part 4 tracks preserve original recording identity and all timestamps, with old 27 and new 27 playable references',()=>{
 assert.equal(mapping.trackInheritance.length,9);
 assert.deepEqual(produced.compatibleTracks.groups.slice(0,84),tracks.groups);
 assert.equal(produced.compatibleTracks.groups.length,93);
 for(const row of mapping.trackInheritance){
  const a=tracks.groups.find(g=>g.id===row.oldGroupId),b=produced.tracks.groups.find(g=>g.id===row.newGroupId);
  const refs=new Map(row.newQuestionIds.map((id,i)=>[id,row.oldQuestionIds[i]]));
  const back=x=>typeof x==='string'?(refs.get(x)??x):Array.isArray(x)?x.map(back):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,back(v)])):x;
  assert.deepEqual(back(b.track),a.track);assert.equal(row.trackSha256,a.track.sha256);assert.equal(row.trackBytes,a.track.bytes);
  assert(a.track.cues.every(c=>!c.kind.startsWith('option-')));
  const before=drafts[2].groups.find(g=>g.id===row.oldGroupId),after=produced.revisedDrafts[2].groups.find(g=>g.id===row.newGroupId);
  assert.equal(after.script,before.script);assert.deepEqual(after.speakers,before.speakers);assert.deepEqual(after.audioSpec,before.audioSpec);
  assert.deepEqual(after.questions.map(q=>q.prompt),before.questions.map(q=>q.prompt));
 }
});

test('fixed revision eliminates short periodic key patterns and keeps counts reasonably balanced',()=>{
 for(const [batch,count] of [['rb1-p5',30],['rb2-p5',30],['lb2-p4',27]]){
  const keys=active.filter(q=>q.id.startsWith(batch+'-')).map(q=>q.correctIndex);
  assert.equal(keys.length,count);assert.equal(hasRepeatedBlock(keys),false);
  const counts=[0,1,2,3].map(i=>keys.filter(x=>x===i).length);assert(Math.max(...counts)-Math.min(...counts)<=1);
  if(batch==='lb2-p4')assert.equal(new Set(Array.from({length:9},(_,i)=>keys.slice(i*3,i*3+3).join(''))).size,9);
 }
});

test('draft mismatch or an audio track that speaks options cannot reuse the old recording',()=>{
 const bad=structuredClone(input);bad.drafts[0].groups.find(g=>g.id==='rb1-p5-009').questions[0].options.reverse();
 assert.throws(()=>reviseCapacity(bad),/draft\/runtime mismatch/);
 const spoken=structuredClone(input);spoken.tracks.groups.find(g=>g.id==='lb2-p4-01').track.cues[0].kind='option-A';
 assert.throws(()=>reviseCapacity(spoken),/spoken options/);
});

test('new materials carry exact generated bytes and retain pending human/public gates',async()=>{
 const materials=await own('materials.json'),selection=await own('selection.json');
 assert.equal(sha(await readFile(new URL('../'+selection.reviewPath,import.meta.url))),selection.reviewSha256);
 assert.equal(materials.formalAllowed,false);assert.equal(materials.publicAllowed,false);assert.equal(materials.humanReviewed,false);
 for(const row of materials.items){const bytes=await readFile(new URL('../'+row.path,import.meta.url));assert.equal(bytes.length,row.bytes);assert.equal(sha(bytes),row.sha256);assert.equal(selection.inputs[row.path],row.sha256);}
 const original=await read('docs/reviews/capacity-daily-20261202/materials.json');
 assert.deepEqual(materials.inheritedAudio,original.items.filter(x=>/\.(mp3|wav)$/.test(x.path)));
 assert.equal(materials.inheritedAudio.length,49);
 assert.equal(mapping.formalAllowed,false);assert.equal(mapping.humanReviewed,false);assert.equal(mapping.publishAllowed,false);
});
