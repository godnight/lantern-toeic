import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';
import {readCapacityDailyInputs} from '../scripts/select-capacity-daily.mjs';
import {readCapacityAnswerRevision,CAP_REVISION_ROOT} from '../scripts/select-capacity-answer-revision.mjs';
import {readCapacityAuCompletion,CAP_AU_ROOT} from '../scripts/select-capacity-au-completion.mjs';
import {projectPublicCourse} from '../mobile/public-release/build.mjs';
const io=await createSourceReader(fileURLToPath(new URL('../',import.meta.url))),opts={channel:'audition-only'};
const original=await readCapacityDailyInputs(io,await io.json('docs/reviews/capacity-daily-20261202/selection.json'),opts);
const revised=await readCapacityAnswerRevision(io,await io.json(CAP_REVISION_ROOT+'/selection.json'),original,opts);
const selected=await io.json(CAP_AU_ROOT+'/selection.json');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const encoded=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');

test('actual AU completion fills the 35 original gaps after answer revision without replacing old facts or audio',async()=>{
 const result=await readCapacityAuCompletion(io,selected,revised,opts);
 assert.deepEqual(result.questions.slice(0,394),revised.questions);
 assert.equal(result.questions.length,455);assert.equal(result.activeQuestionIds.length,376);
 assert.equal(result.input.listening.groups.length,84);assert.equal(result.assets.size,84);
 assert.equal(result.input.tracks.length,183);
 assert.deepEqual(result.input.tracks.slice(0,122),revised.input.tracks);
 assert.deepEqual(result.input.reading,revised.input.reading);
 for(const [name,bytes]of revised.assets)assert.strictEqual(result.assets.get(name),bytes);
 const order=(await io.json(CAP_AU_ROOT+'/completion.json')).originalGroupOrder;
 assert.deepEqual(result.input.listening.groups.map(g=>g.id.replace(/-r2$/,'')),order);
 for(const plan of result.input.listening.plans)for(const week of plan.weeks)for(const slot of week.slots){
  assert.deepEqual(slot.missing,[]);assert.deepEqual(slot.task?.questions??[],slot.groups.flatMap(g=>g.questions));
  assert(slot.groups.every(g=>g.questions.every(q=>result.activeQuestionIds.includes(q.id))));
 }
 projectPublicCourse(result.questions,[],[],[],result.input,result.activeQuestionIds);
});

test('completion alone also preserves original 315 and produces 376 active daily questions',async()=>{
 const result=await readCapacityAuCompletion(io,selected,original,opts);
 assert.deepEqual(result.questions.slice(0,315),original.questions);assert.equal(result.questions.length,376);
 assert.equal(result.input.tracks.length,156);assert.equal(result.activeQuestionIds.length,376);
 projectPublicCourse(result.questions,[],[],[],result.input,result.activeQuestionIds);
});

test('no completion does not read files; review pending is still blocked on both release channels',async()=>{
 assert.strictEqual(await readCapacityAuCompletion({bytes(){assert.fail('read');}},undefined,revised),revised);
 for(const channel of ['public-release','isolated-build-test'])await assert.rejects(readCapacityAuCompletion(io,selected,revised,{channel}),/materialsGate BLOCKED/);
});

async function changed(name,mutate){
 const path=CAP_AU_ROOT+'/'+name,doc=await io.json(path);mutate(doc);const bytes=encoded(doc);
 const review=await io.json(selected.reviewPath);Object.assign(review.items.find(x=>x.path===path),{sha256:sha(bytes),bytes:bytes.length});
 const reviewBytes=encoded(review),overlay=new Map([[path,bytes],[selected.reviewPath,reviewBytes]]);
 return {io:{bytes:path=>overlay.has(path)?Promise.resolve(overlay.get(path)):io.bytes(path)},selection:{...selected,reviewSha256:sha(reviewBytes),inputs:{...selected.inputs,[path]:sha(bytes)}}};
}
test('repinned candidates cannot alias an old question, lose a group or move answer windows past the real audio',async()=>{
 for(const [name,mutate]of [
  ['new-questions.json',rows=>rows[0].id=revised.questions[0].id],
  ['completion.json',doc=>doc.addedGroupIds.pop()],
  ['completed-tracks.json',doc=>doc.groups[0].track.answerWindows[0].toSecond=99999],
 ]){
  const bad=await changed(name,mutate);await assert.rejects(readCapacityAuCompletion(bad.io,bad.selection,revised,opts));
 }
 const changedBase=structuredClone(revised);changedBase.questions[220].correctIndex=2;
 await assert.rejects(readCapacityAuCompletion(io,selected,changedBase,opts),/original questions retained/);
});
