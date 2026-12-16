import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';
import {readEarListeningInputs,EAR_CATALOG,EAR_REVIEW} from '../scripts/select-ear-listening.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const io=await createSourceReader(root),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const catalogBytes=await io.bytes(EAR_CATALOG),reviewBytes=await io.bytes(EAR_REVIEW);
const selected={catalogSha256:hash(catalogBytes),reviewSha256:hash(reviewBytes)};
const catalog=JSON.parse(catalogBytes),review=JSON.parse(reviewBytes);
const audition={channel:'audition-only'};
function changed(files){return {bytes:file=>files.has(file)?Promise.resolve(files.get(file)):io.bytes(file)};}
const encoded=value=>Buffer.from(JSON.stringify(value));

test('exact selected 71 sentences and two short recordings produce 74 resources, with no extra private media',async()=>{
  const result=await readEarListeningInputs(io,selected,audition);
  assert.equal(result.catalog.playlists[0].seconds,602.75);
  assert.equal(result.catalog.playlists[0].distinctLines,71);
  assert.equal(result.assets.size,74);
  assert.equal([...result.assets.keys()].filter(name=>name.endsWith('.mp3')).length,73);
  assert.equal(result.catalog.playlists.length,3);
  assert.deepEqual(result.assets.get('resources/rawfile/web/audio/ear-listening/catalog.json'),catalogBytes);
});
test('omitted selection contains neither private text nor assets',async()=>{
  const result=await readEarListeningInputs(io,undefined);
  assert.deepEqual(result.catalog,{schemaVersion:1,playlists:[]});assert.equal(result.assets.size,0);
});
test('pending material cannot enter either public or qualification channel',async()=>{
  for(const channel of ['public-release','isolated-build-test'])
    await assert.rejects(readEarListeningInputs(io,selected,{channel}),/publicAllowed=false/);
});
test('stale selection digest is rejected',async()=>{
  await assert.rejects(readEarListeningInputs(io,{...selected,catalogSha256:'0'.repeat(64)},audition),/catalog or review changed/);
});
test('changed actual audio is rejected even when catalog and review are untouched',async()=>{
  const name='public'+catalog.playlists[0].items[0].source,bytes=Buffer.from(await io.bytes(name));bytes[bytes.length-1]^=1;
  await assert.rejects(readEarListeningInputs(changed(new Map([[name,bytes]])),selected,audition),/audio digest/);
});
test('duplicate playlist and unsafe media path are rejected despite refreshed catalog pin',async()=>{
  for(const mode of ['duplicate','path']){
    const copy=structuredClone(catalog);
    if(mode==='duplicate')copy.playlists.push(copy.playlists[0]);
    else for(const item of copy.playlists[0].items)if(item.wordId===copy.playlists[0].items[0].wordId)item.source='/audio/../private.mp3';
    const bytes=encoded(copy);
    await assert.rejects(readEarListeningInputs(changed(new Map([[EAR_CATALOG,bytes]])),{...selected,catalogSha256:hash(bytes)},audition),/playlist identity|item shape/);
  }
});
test('review text drift cannot borrow another sentence recording',async()=>{
  const copy=structuredClone(review);copy.items[0].text='Different sentence.';const bytes=encoded(copy);
  await assert.rejects(readEarListeningInputs(changed(new Map([[EAR_REVIEW,bytes]])),{...selected,reviewSha256:hash(bytes)},audition),/review content mismatch/);
});
test('a newly held source recording is rejected in audition as well',async()=>{
  const name='content/natural-audio-catalog-v1.json',copy=JSON.parse(await io.bytes(name));copy.blockedAssetSha256.push(review.items[0].sha256);
  await assert.rejects(readEarListeningInputs(changed(new Map([[name,encoded(copy)]])),selected,audition),/catalog hold/);
});
test('context hold uses the real audio material ID, not the displayed word ID',async()=>{
  const row=review.items[0],bindings=JSON.parse(await io.bytes('content/word-audio-bindings-v040.json')).currentBindings;
  const binding=bindings.find(b=>b.wordId===row.id&&b.slot==='example');assert.notEqual(binding.audio.materialId,row.id);
  const name='content/natural-audio-catalog-v1.json',copy=JSON.parse(await io.bytes(name));
  copy.blockedContexts.push([binding.audio.materialId,row.requestContextHash]);
  await assert.rejects(readEarListeningInputs(changed(new Map([[name,encoded(copy)]])),selected,audition),/catalog hold/);
});
