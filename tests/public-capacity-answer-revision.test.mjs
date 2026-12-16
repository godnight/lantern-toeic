import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';
import {readCapacityDailyInputs} from '../scripts/select-capacity-daily.mjs';
import {readCapacityAnswerRevision,CAP_REVISION_ROOT} from '../scripts/select-capacity-answer-revision.mjs';
import {projectPublicCourse} from '../mobile/public-release/build.mjs';
const io=await createSourceReader(fileURLToPath(new URL('../',import.meta.url))),audition={channel:'audition-only'};
const base=await readCapacityDailyInputs(io,await io.json('docs/reviews/capacity-daily-20261202/selection.json'),audition);
const selected=await io.json(CAP_REVISION_ROOT+'/selection.json');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const encoded=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');

test('actual revised daily course appends 79 identities while new entry keeps 315 active questions',async()=>{
 const result=await readCapacityAnswerRevision(io,selected,base,audition);
 assert.deepEqual(result.questions.slice(0,315),base.questions);
 assert.equal(result.questions.length,394);assert.equal(result.activeQuestionIds.length,315);
 assert.equal(result.assets.size,49);assert.equal(result.input.reading.groups.length,100);assert.equal(result.input.listening.groups.length,49);
 assert.equal(result.input.tracks.length,122);assert.equal(new Set(result.input.tracks.map(t=>t.track.url)).size,49);
 const active=new Set(result.activeQuestionIds);
 for(const subject of ['reading','listening'])for(const plan of result.input[subject].plans)for(const week of plan.weeks)for(const slot of week.slots){
  assert(slot.groups.flatMap(g=>g.questions).every(q=>active.has(q.id)));
  if(slot.task)assert.deepEqual(slot.task.questions,slot.groups.flatMap(g=>g.questions));
 }
 projectPublicCourse(result.questions,[],[],[],result.input,result.activeQuestionIds);
});

test('old and revised Part 4 questions use identical original recordings and correct answer text',async()=>{
 const result=await readCapacityAnswerRevision(io,selected,base,audition),mapping=await io.json(CAP_REVISION_ROOT+'/mapping.json');
 for(const pair of mapping.oldToNewQuestions){
  const old=result.questions.find(q=>q.id===pair.oldId),next=result.questions.find(q=>q.id===pair.newId);
  assert.equal(old.options[old.correctIndex],next.options[next.correctIndex]);
  if(pair.part===4)assert.deepEqual(result.input.tracks.find(t=>t.question.id===old.id).track,result.input.tracks.find(t=>t.question.id===next.id).track);
 }
});

test('no revision is an exact no-op; pending revision never grants public approval',async()=>{
 assert.strictEqual(await readCapacityAnswerRevision({bytes(){assert.fail('unexpected read');}},undefined,base),base);
 for(const channel of ['public-release','isolated-build-test'])await assert.rejects(readCapacityAnswerRevision(io,selected,base,{channel}),/materialsGate BLOCKED/);
});

async function changed(name,mutate){
 const target=CAP_REVISION_ROOT+'/'+name,doc=await io.json(target);mutate(doc);const bytes=encoded(doc);
 const review=await io.json(selected.reviewPath);Object.assign(review.items.find(row=>row.path===target),{sha256:sha(bytes),bytes:bytes.length});
 const reviewBytes=encoded(review),overlay=new Map([[target,bytes],[selected.reviewPath,reviewBytes]]);
 return {io:{bytes:path=>overlay.has(path)?Promise.resolve(overlay.get(path)):io.bytes(path)},selection:{...selected,reviewSha256:sha(reviewBytes),inputs:{...selected.inputs,[target]:sha(bytes)}}};
}
test('new hashes cannot rewrite old content, change correct text or activate both editions',async()=>{
 for(const [name,mutate]of [
  ['legacy-questions.json',rows=>rows[0].correctIndex=(rows[0].correctIndex+1)%4],
  ['new-questions.json',rows=>rows[0].options[rows[0].correctIndex]='Changed answer'],
  ['active-questions.json',rows=>rows.push(base.questions[0])],
 ]){
  const fixture=await changed(name,mutate);
  await assert.rejects(readCapacityAnswerRevision(fixture.io,fixture.selection,base,audition));
 }
});
