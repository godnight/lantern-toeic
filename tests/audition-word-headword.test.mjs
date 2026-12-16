import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';
import {readAuditionWordHeadword} from '../scripts/audition-word-example.mjs';
import {selectPhotoAuditionInputs} from '../scripts/select-photo-audition.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),io=await createSourceReader(root);
const sha=b=>createHash('sha256').update(b).digest('hex');
const vocabulary=await io.bytes('content/vocabulary.json'),word=JSON.parse(vocabulary).find(w=>w.id==='v-document');
const input={wordId:word.id,role:'headword',sourceSha256:sha(await io.bytes('content/natural-audio-manifest.json')),
 sha256:'3f2a8173be86b301421cf5286efdb8edc2933ae1bf7590ff199c63868379ed26'};

test('explicit document candidate uses existing Kokoro bytes with the exact original noun and corrected translation',async()=>{
 const actual=await readAuditionWordHeadword(io,word,input);
 assert.equal(actual.bytes.length,13440);assert.equal(sha(actual.bytes),input.sha256);
 assert.equal(actual.clip.text,'document');assert.equal(actual.clip.role,'headword');
 assert.match(actual.sourceId,/^natural:v040-kokoro-d236949c055e:/);
 const old={...word,translation:'请留存一份这份文件的副本，以备查阅。'};
 assert.deepEqual(await readAuditionWordHeadword(io,old,input),actual);
});

test('headword rejects another sense, a changed source, damaged audio and later holds',async()=>{
 await assert.rejects(readAuditionWordHeadword(io,{...word,pos:'verb'},input),/Unrecognized/);
 await assert.rejects(readAuditionWordHeadword(io,word,{...input,sourceSha256:'0'.repeat(64)}),/edition/);
 await assert.rejects(readAuditionWordHeadword(io,word,{...input,role:'word'}),/Unrecognized/);
 const damaged={...io,bytes:f=>f.endsWith('.mp3')?Buffer.alloc(13440):io.bytes(f)};
 await assert.rejects(readAuditionWordHeadword(damaged,word,input),/recording mismatch/);
 const catalog=await io.json('content/natural-audio-catalog-v1.json');
 await assert.rejects(readAuditionWordHeadword({...io,json:async()=>({...catalog,blockedAssetSha256:[input.sha256]})},word,input),/unavailable/);
});

test('photo candidate selects a single new headword without editing the old audio or granting publication',async()=>{
 async function rows(file,filter=()=>true){const b=await io.bytes('content/'+file);return JSON.parse(b).filter(filter).map(q=>({id:q.id,sourceSha256:sha(b),sha256:sha(JSON.stringify(q))}));}
 const gate=await io.json('content/questions-v040-b03-r2-gates.json');
 const imageBytes=await io.bytes('content/questions-v041-part1-twelve-gate.json'),images=JSON.parse(imageBytes);
 const mediaBytes=await io.bytes('content/questions-v041-part1-twelve-media.json'),media=JSON.parse(mediaBytes);
 const selection={schemaVersion:1,
  questions:[...await rows('questions-v040-b03-r2.json',q=>gate.readingQuestionIds.includes(q.id)),...await rows('questions-v041-part1-twelve.json')],
  words:[{id:word.id,sourceSha256:sha(vocabulary),sha256:sha(JSON.stringify(word))}],
  images:images.questions.map(q=>({questionId:q.qid,sourceSha256:sha(imageBytes),sha256:q.image.sha256})),
  clips:[...media.units.map(u=>({questionId:u.qid,role:'body',sourceSha256:sha(mediaBytes),sha256:u.body.mp3Sha256})),input],
  icons:await Promise.all(['app_icon.png','start_window_icon.png'].map(async name=>({name,sha256:sha(await io.bytes('harmony/AppScope/resources/base/media/'+name))}))) };
 const oldBytes=await io.bytes('mobile/offline-audio/manifest.json');
 const oldWord=JSON.parse(oldBytes).clips.find(c=>c.text==='document'&&c.references.some(r=>r.id===word.id));
 const oldAudio=await io.bytes('mobile/offline-audio/mp3/'+oldWord.file);
 const actual=await selectPhotoAuditionInputs(root,selection);
 assert.equal(actual.clips.filter(c=>c.wordId===word.id).length,1);
 const selected=actual.clips.find(c=>c.wordId===word.id);
 assert.equal(selected.sha256,input.sha256);assert.notEqual(selected.sha256,oldWord.sha256);
 assert.equal(sha(actual.assets.get('resources/rawfile/web/'+selected.path)),input.sha256);
 assert.equal(sha(await io.bytes('mobile/offline-audio/mp3/'+oldWord.file)),sha(oldAudio));
 assert.equal(sha(await io.bytes('mobile/offline-audio/manifest.json')),sha(oldBytes));
 const natural=await io.json('content/natural-audio-manifest.json');
 assert.equal(natural.publishAllowed,false);assert.equal(natural.clips.find(c=>c.sha256===input.sha256).publishAllowed,false);
 await assert.rejects(selectPhotoAuditionInputs(root,{...selection,clips:[...selection.clips,input]}),/duplicate natural word role/);
 await assert.rejects(selectPhotoAuditionInputs(root,{...selection,clips:[...selection.clips,{wordId:word.id,role:'word',sourceSha256:sha(oldBytes),sha256:oldWord.sha256}]}),/multiple headword/);
});
