import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';
import {readCapacityDailyInputs} from '../scripts/select-capacity-daily.mjs';
import {readCapacityAnswerRevision,CAP_REVISION_ROOT} from '../scripts/select-capacity-answer-revision.mjs';
import {readCapacityAuCompletion,CAP_AU_ROOT} from '../scripts/select-capacity-au-completion.mjs';
import {readCapacityAuRevision} from '../scripts/select-capacity-au-revision.mjs';
import {REVISION_ROOT} from '../scripts/build-capacity-au-revision.mjs';
import {projectPublicCourse} from '../mobile/public-release/build.mjs';
const io=await createSourceReader(fileURLToPath(new URL('../',import.meta.url))),opts={channel:'audition-only'};
const daily=await readCapacityDailyInputs(io,await io.json('docs/reviews/capacity-daily-20261202/selection.json'),opts);
const revised=await readCapacityAnswerRevision(io,await io.json(CAP_REVISION_ROOT+'/selection.json'),daily,opts);
const base=await readCapacityAuCompletion(io,await io.json(CAP_AU_ROOT+'/selection.json'),revised,opts);
const selected=await io.json(REVISION_ROOT+'/selection.json');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const encode=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');

test('four revised groups replace only active entries and retain all 455 previous identities and recordings',async()=>{
 const result=await readCapacityAuRevision(io,selected,base,opts);
 assert.equal(result.questions.length,467);assert.equal(result.activeQuestionIds.length,376);
 assert.deepEqual(result.questions.slice(0,455),base.questions);
 assert.deepEqual(result.input.tracks.slice(0,183),base.input.tracks);
 assert.equal(result.input.tracks.length,195);assert.equal(result.assets.size,85);
 for(const [name,bytes]of base.assets)assert.strictEqual(result.assets.get(name),bytes);
 assert.deepEqual(result.input.reading,base.input.reading);
 const mapping=await io.json(REVISION_ROOT+'/mapping.json');
 for(const pair of mapping.oldToNewQuestions){
  assert(result.questions.some(q=>q.id===pair.oldId));assert(!result.activeQuestionIds.includes(pair.oldId));
  assert(result.activeQuestionIds.includes(pair.newId));
  const old=result.questions.find(q=>q.id===pair.oldId),q=result.questions.find(q=>q.id===pair.newId);
  assert.equal(old.options[old.correctIndex],q.options[q.correctIndex]);
 }
 assert.equal(result.input.listening.groups.length,84);
 for(const pair of mapping.oldToNewGroups){
  assert(!result.input.listening.groups.some(g=>g.id===pair.oldGroupId));
  assert(result.input.listening.groups.some(g=>g.id===pair.newGroupId));
 }
 for(const plan of result.input.listening.plans)for(const week of plan.weeks)for(const slot of week.slots){
  assert.deepEqual(slot.missing,[]);assert.deepEqual(slot.task?.questions??[],slot.groups.flatMap(g=>g.questions));
  assert(slot.groups.every(g=>g.questions.every(q=>result.activeQuestionIds.includes(q.id))));
 }
 const tracks=result.input.tracks;
 for(const pair of mapping.oldToNewQuestions){
  const old=tracks.find(t=>t.question.id===pair.oldId),current=tracks.find(t=>t.question.id===pair.newId);
  assert(old&&current);assert.equal(old.track.url===current.track.url,pair.part===4);
 }
 projectPublicCourse(result.questions,[],[],[],result.input,result.activeQuestionIds);
});

test('optional omission reads nothing and pending material stays blocked in both release modes',async()=>{
 assert.strictEqual(await readCapacityAuRevision({bytes(){assert.fail('read');}},undefined,base),base);
 for(const channel of ['public-release','isolated-build-test'])await assert.rejects(readCapacityAuRevision(io,selected,base,{channel}),/materialsGate BLOCKED/);
});

async function changed(name,mutate){
 const path=REVISION_ROOT+'/'+name,doc=await io.json(path);mutate(doc);const bytes=encode(doc);
 const review=await io.json(selected.reviewPath);Object.assign(review.items.find(x=>x.path===path),{sha256:sha(bytes),bytes:bytes.length});
 const reviewBytes=encode(review),overlay=new Map([[path,bytes],[selected.reviewPath,reviewBytes]]);
 return {io:{bytes:path=>overlay.has(path)?Promise.resolve(overlay.get(path)):io.bytes(path)},selection:{...selected,reviewSha256:sha(reviewBytes),inputs:{...selected.inputs,[path]:sha(bytes)}}};
}
test('repinning a changed answer or shortened audio does not change the accepted editorial transformation',async()=>{
 for(const [name,mutate]of [
  ['new-questions.json',rows=>rows[0].correctIndex=(rows[0].correctIndex+1)%4],
  ['completed-tracks.json',doc=>doc.groups[0].track.answerWindows[0].toSecond=99999],
  ['mapping.json',doc=>doc.oldToNewQuestions.pop()],
 ]){const bad=await changed(name,mutate);await assert.rejects(readCapacityAuRevision(bad.io,bad.selection,base,opts),/fixed source transformation/);}
 const modified={...base,questions:base.questions.map(q=>({...q}))};
 modified.questions.find(q=>q.id==='lb2-p3-10-q1').correctIndex=99;
 await assert.rejects(readCapacityAuRevision(io,selected,modified,opts),/parent questions/);
});

test('three reused AU tracks have separate base and revision audit identities without changing output bytes',async()=>{
 const result=await readCapacityAuRevision(io,selected,base,opts);
 const reused=result.records.filter(r=>r.path.includes('#')).map(r=>({revision:r,original:base.records.find(old=>old.path===r.path.split('#')[0])})).filter(x=>x.original?.kind==='audio');
 assert.equal(reused.length,3);
 for(const {revision,original} of reused){
  assert.notEqual(revision.path,original.path);assert.equal(revision.sha256,original.sha256);
  assert.deepEqual(result.recordContents.get(revision.path),base.recordContents.get(original.path));
  assert.notDeepEqual(revision.gates,original.gates);
  assert.equal(result.records.filter(r=>r.path===original.path).length,1);
  assert.equal(result.records.filter(r=>r.path===revision.path).length,1);
 }
});
