import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';
import {readCapacityDailyInputs,appendDailyQuestions,DAILY_FILES,DAILY_REVIEW,EMPTY_DAILY} from '../scripts/select-capacity-daily.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),io=await createSourceReader(root);
const selection=JSON.parse(await readFile(new URL('../docs/reviews/capacity-daily-20261202/selection.json',import.meta.url)));
const hash=b=>createHash('sha256').update(b).digest('hex'),audition={channel:'audition-only'};
const changed=map=>({bytes:file=>map.has(file)?Promise.resolve(map.get(file)):io.bytes(file)});
const encode=value=>Buffer.from(JSON.stringify(value));

test('exact frozen 220 reading and 49 playable listening groups; missing AU remains unavailable',async()=>{
 const result=await readCapacityDailyInputs(io,selection,audition);
 assert.equal(result.questions.length,315);assert.equal(result.assets.size,49);
 assert.equal(result.input.reading.groups.length,100);assert.equal(result.input.listening.groups.length,49);assert.equal(result.input.tracks.length,95);
 assert.equal(result.input.listening.groups.some(g=>g.id==='lb1-p2-02'),false);
 assert(result.input.listening.plans.some(p=>p.weeks.some(w=>w.slots.some(s=>s.missing.some(g=>g.id==='lb1-p2-02')))));
 for(const course of [result.input.reading,result.input.listening])for(const plan of course.plans){
  const ids=plan.weeks.flatMap(w=>w.slots.flatMap(s=>s.groups.map(g=>g.id)));assert.equal(new Set(ids).size,ids.length);
  for(const week of plan.weeks)for(const slot of week.slots)if(slot.task)assert.deepEqual(slot.task.questions,slot.groups.flatMap(g=>g.questions));
 }
});
test('without explicit selection neither candidate words nor audio is read',async()=>{
 const result=await readCapacityDailyInputs({bytes(){assert.fail('unexpected candidate access');}},undefined);
 assert.deepEqual(result.input,EMPTY_DAILY);assert.equal(result.assets.size,0);assert.deepEqual(result.questions,[]);
});
test('pending review and underlying source flags block both release channels',async()=>{
 for(const channel of ['public-release','isolated-build-test'])await assert.rejects(readCapacityDailyInputs(io,selection,{channel}),/materialsGate BLOCKED/);
 const review=JSON.parse(await io.bytes(DAILY_REVIEW));review.publicAllowed=true;review.humanReviewPerformed=true;const b=encode(review);
 await assert.rejects(readCapacityDailyInputs(changed(new Map([[DAILY_REVIEW,b]])),{...selection,reviewSha256:hash(b)},{channel:'public-release'}),/materialsGate BLOCKED/);
});
test('selected pins and original audio changes reject before compilation',async()=>{
 const copy=structuredClone(selection);copy.inputs[DAILY_FILES[0]]='0'.repeat(64);
 await assert.rejects(readCapacityDailyInputs(io,copy,audition),/selected input changed/);
 const review=JSON.parse(await io.bytes(DAILY_REVIEW)),name=review.items.find(r=>r.path.endsWith('.mp3')).path,b=Buffer.from(await io.bytes(name));b[b.length-1]^=1;
 await assert.rejects(readCapacityDailyInputs(changed(new Map([[name,b]])),selection,audition),/member changed/);
});
test('refreshed pins cannot put an unsafe path or missing group into playback',async()=>{
 for(const mode of ['path','missing']){
  const file=DAILY_FILES[5],tracks=JSON.parse(await io.bytes(file));
  if(mode==='path')tracks.groups[0].track.path='media/../private.mp3';else tracks.groups.find(g=>!g.track).track=tracks.groups[0].track;
  const raw=encode(tracks),review=JSON.parse(await io.bytes(DAILY_REVIEW));Object.assign(review.items.find(r=>r.path===file),{sha256:hash(raw),bytes:raw.length});const rb=encode(review);
  await assert.rejects(readCapacityDailyInputs(changed(new Map([[file,raw],[DAILY_REVIEW,rb]])),{inputs:{...selection.inputs,[file]:hash(raw)},reviewSha256:hash(rb)},audition),/track identity/);
 }
});
test('expanded catalog keeps base order and rejects conflicting same-ID content',()=>{
 const first={id:'one',part:5},second={id:'two',part:6},r=appendDailyQuestions([first],[first,second]);
 assert.deepEqual(r.questions,[first,second]);assert.notEqual(r.catalogVersion,r.previousCatalogVersion);
 assert.throws(()=>appendDailyQuestions([first],[{...first,part:7}]),/conflicting/);
});
test('a new HOLD blocks audition even when the operator refreshes input pins',async()=>{
 const file=DAILY_FILES[5],tracks=JSON.parse(await io.bytes(file));tracks.groups[0].status='HOLD';
 const raw=encode(tracks),review=JSON.parse(await io.bytes(DAILY_REVIEW));Object.assign(review.items.find(r=>r.path===file),{sha256:hash(raw),bytes:raw.length});const rb=encode(review);
 await assert.rejects(readCapacityDailyInputs(changed(new Map([[file,raw],[DAILY_REVIEW,rb]])),{inputs:{...selection.inputs,[file]:hash(raw)},reviewSha256:hash(rb)},audition),/held material/);
});
