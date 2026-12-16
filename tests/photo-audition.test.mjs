import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {selectPhotoAuditionInputs} from '../scripts/select-photo-audition.mjs';
import {selectPublicInputs} from '../scripts/select-public-release-inputs.mjs';
import {buildPhotoAuditionStage} from '../scripts/build-public-release.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const sha=value=>createHash('sha256').update(value).digest('hex');
async function source(name){
  const bytes=await readFile(path.join(root,'content',name));
  return {rows:JSON.parse(bytes),sha:sha(bytes)};
}
const reading=await source('questions-v040-b03-r2.json'),readingGate=await source('questions-v040-b03-r2-gates.json');
const photos=await source('questions-v041-part1-twelve.json'),images=await source('questions-v041-part1-twelve-gate.json'),media=await source('questions-v041-part1-twelve-media.json');
const rows=(list,sourceSha256)=>list.map(q=>({id:q.id,sourceSha256,sha256:sha(JSON.stringify(q))}));
const selection={
  schemaVersion:1,words:[],questions:[...rows(reading.rows.filter(q=>readingGate.rows.readingQuestionIds.includes(q.id)),reading.sha),...rows(photos.rows,photos.sha)],
  images:images.rows.questions.map(q=>({questionId:q.qid,sourceSha256:images.sha,sha256:q.image.sha256})),
  clips:media.rows.units.map(u=>({questionId:u.qid,role:'body',sourceSha256:media.sha,sha256:u.body.mp3Sha256})),
  icons:await Promise.all(['app_icon.png','start_window_icon.png'].map(async name=>({name,sha256:sha(await readFile(path.join(root,'harmony/AppScope/resources/base/media',name)))}))),
};

test('private photo audition binds all twelve original questions and exact media, independently of release eligibility',async()=>{
  const actual=await selectPhotoAuditionInputs(root,selection);
  assert.deepEqual(actual.questions.slice(25),photos.rows);
  for(const q of photos.rows){
    const image=actual.images.find(r=>r.questionId===q.id),track=actual.clips.find(r=>r.questionId===q.id);
    assert.equal(q.image,'/'+image.path);
    const audio=media.rows.units.find(unit=>unit.qid===q.id);
    assert.equal(track.sourceId,'natural:'+audio.packId+':'+audio.body.audio.audioKey+':'+track.sha256);
    for(const item of [image,track])assert.equal(sha(actual.assets.get('resources/rawfile/web/'+item.path)),item.sha256);
  }
  await assert.rejects(selectPublicInputs({root,selection,qualification:true}),/requires formalAllowed/);
  for(const type of ['questions','images','clips']){
    const changed=structuredClone(selection);changed[type].at(-1).sha256='f'.repeat(64);
    await assert.rejects(selectPhotoAuditionInputs(root,changed),/selected review manifest/);
  }
  await assert.rejects(buildPhotoAuditionStage({directory:path.join(root,'unexpected-audition'),selection}),/local temporary parent/);
});
