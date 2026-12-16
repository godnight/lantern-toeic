import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {assembleNumberedEarProgram} from '../scripts/assemble-ear-numbered-program.mjs';
import {verifyNumberedEarAssembly} from '../scripts/verify-ear-numbered-assembly.mjs';
import {rebindNumberedEarAssembly} from '../scripts/rebind-ear-numbered-assembly.mjs';
import {readEarListeningInputs,EAR_CATALOG,EAR_REVIEW} from '../scripts/select-ear-listening.mjs';

const root=await mkdtemp(path.join(os.tmpdir(),'lantern-ear-assembly-'));
after(()=>rm(root,{recursive:true,force:true}));
const hash=b=>createHash('sha256').update(b).digest('hex'),json=x=>Buffer.from(JSON.stringify(x,null,2)+'\n');
const files=new Map(),packs={'en-US':{locale:'en-US',formalAllowed:false,clips:[]},'en-GB':{locale:'en-GB',formalAllowed:false,clips:[]}};
let frequency=250;
async function tone(key,text,locale,seconds){
 const file=path.join(root,key+'.mp3');
 const result=spawnSync('ffmpeg',['-v','error','-nostdin','-f','lavfi','-i',`sine=frequency=${frequency+=80}:sample_rate=24000:duration=${seconds}`,'-ac','1','-c:a','libmp3lame','-b:a','96k',file],{windowsHide:true});
 assert.equal(result.status,0,String(result.stderr));
 const bytes=await readFile(file),sha256=hash(bytes),manifestPath='/audio/'+locale+'/manifest.json';
 packs[locale].clips.push({cacheKey:key,text,locale,voiceProfileId:'synthetic-'+locale,
  // Deliberately inaccurate manifest duration: cues must use decoded frames.
  durationSeconds:seconds+0.05,sha256,bytes:bytes.length});
 files.set('/audio/'+locale+'/'+sha256+'.mp3',bytes);return {manifestPath,cacheKey:key};
}
const sentences=[];
for(const [i,word]of ['one','two'].entries()){
 const n=i+1,en='Synthetic sentence '+n;
 sentences.push({id:'s'+n,en,zh:'合成句'+n,number:await tone('number'+n,'Number '+word,'en-US',.12),
  us:await tone('us'+n,en,'en-US',.20),uk:await tone('uk'+n,en,'en-GB',.24)});
}
for(const[locale,pack]of Object.entries(packs))files.set('/audio/'+locale+'/manifest.json',json(pack));
const read=async name=>{assert(files.has(name),'missing '+name);return files.get(name);};
const program={id:'offices',title:'办公事务',sentences};
const out=path.join(root,'joined');
const report=await assembleNumberedEarProgram({program,readPublicAsset:read,outDir:out});
const audio=await readFile(path.join(out,report.encoded.file));

test('actual codec round-trip uses decoded frames and pauses, with no ten-minute padding',async()=>{
 assert.equal(report.frames,Math.round((2*(.12+.20+.24)+4*.18+.65)*24000));
 assert.equal(report.seconds,2.49);assert.equal(report.encoded.decodedFrames,report.frames);
 assert.equal(report.segments[0].seconds,.12);assert.equal(report.segments[0].declaredSourceSeconds,packs['en-US'].clips[0].durationSeconds);
 assert.deepEqual(report.playlist.items[0].lines.map(l=>[l.at,l.usAt,l.ukAt]),[[0,.3,.68],[1.57,1.87,2.25]]);
 assert.equal(report.humanListeningPerformed,false);assert.equal(report.formalAllowed,false);
 const verified=await verifyNumberedEarAssembly(program,report,read,audio);
 assert.deepEqual(verified.playlist,report.playlist);
 await assert.rejects(assembleNumberedEarProgram({program,readPublicAsset:read,outDir:out}),/already exists/);
});
test('changed output, source text, accent, cues and added silence fail preparation verification',async()=>{
 for(const mutate of [r=>r.segments[0].phase='us',r=>r.segments[1].locale='en-GB',
  r=>r.segments[2].gapAfterFrames+=24000,r=>r.playlist.items[0].lines[1].at+=.1]){
  const r=structuredClone(report);mutate(r);await assert.rejects(verifyNumberedEarAssembly(program,r,read,audio));
 }
 await assert.rejects(verifyNumberedEarAssembly(program,report,read,Buffer.concat([audio,Buffer.from([0])])),/delivered audio/);
 const changed=structuredClone(program);changed.sentences[0].en='Changed';
 await assert.rejects(verifyNumberedEarAssembly(changed,report,read,audio),/mismatch/);
});

test('final inventory and translation rebind preserve exact real MP3, frames and original receipt',async()=>{
 const original=JSON.stringify(report),updated=new Map(files);
 const manifest='/audio/en-US/manifest.json',pack=JSON.parse(updated.get(manifest));
 pack.clips.push({...pack.clips[0],cacheKey:'later-batch-number'});updated.set(manifest,json(pack));
 const translated=structuredClone(program);translated.sentences[0].zh='已校对的合成译文';
 const next=await rebindNumberedEarAssembly({originalProgram:program,originalReport:report,originalRead:read,
  program:translated,readPublicAsset:async source=>updated.get(source),encodedBytes:audio});
 assert.deepEqual(next.encoded,report.encoded);assert.equal(next.frames,report.frames);
 assert.deepEqual(next.segments.map(({manifestSha256,...x})=>x),report.segments.map(({manifestSha256,...x})=>x));
 assert.equal(next.playlist.items[0].lines[0].zh,translated.sentences[0].zh);
 assert.equal(next.metadataRebind.translationChanges.length,1);assert.equal(next.metadataRebind.audioReencoded,false);
 assert.equal(next.publishAllowed,false);assert.equal(JSON.stringify(report),original);
 await verifyNumberedEarAssembly(translated,next,async source=>updated.get(source),audio);
});

test('metadata rebind cannot change speech, voices, source files or PCM timing',async()=>{
 for(const change of ['text','voice','bytes','duration']){
  const changed=new Map(files),manifest='/audio/en-US/manifest.json',pack=JSON.parse(changed.get(manifest));
  if(change==='text')pack.clips[0].text='Wrong number';
  if(change==='voice')pack.clips[0].voiceProfileId='another-voice';
  if(change==='bytes')pack.clips[0].bytes++;
  if(change==='duration')pack.clips[0].durationSeconds+=.1;
  changed.set(manifest,json(pack));
  await assert.rejects(rebindNumberedEarAssembly({originalProgram:program,originalReport:report,originalRead:read,
   readPublicAsset:async source=>changed.get(source),encodedBytes:audio}));
 }
 const changed=structuredClone(report);changed.segments[1].startFrame++;
 await assert.rejects(rebindNumberedEarAssembly({originalProgram:program,originalReport:changed,originalRead:read,
  readPublicAsset:read,encodedBytes:audio}));
 const spoken=structuredClone(program);spoken.sentences[0].en='New spoken sentence';
 await assert.rejects(rebindNumberedEarAssembly({originalProgram:program,originalReport:report,originalRead:read,
  program:spoken,readPublicAsset:read,encodedBytes:audio}),/only Chinese/);
});

function selectionFixture(){
 const programPath='docs/reviews/ear-listening-20261203/offices/program.json',assemblyPath='docs/reviews/ear-listening-20261203/offices/assembly.json';
 const catalog={schemaVersion:1,playlists:[report.playlist]};
 const review={schemaVersion:1,publicAllowed:false,items:[],legacyShortPlaylists:[],numberedPrograms:[{
  id:program.id,programPath,programSha256:hash(json(program)),assemblyPath,assemblySha256:hash(json(report)),
  formalAllowed:false,publishAllowed:false,humanListeningPerformed:false
 }]};
 const data=new Map([...files].map(([name,bytes])=>['public'+name,bytes]));
 data.set(programPath,json(program));data.set(assemblyPath,json(report));
 data.set('public'+report.playlist.items[0].source,audio);
 const sync=()=>{data.set(EAR_CATALOG,json(catalog));data.set(EAR_REVIEW,json(review));return{catalogSha256:hash(json(catalog)),reviewSha256:hash(json(review))};};
 const io={bytes:async name=>{assert(data.has(name),'missing selection '+name);return data.get(name);}};
 return {catalog,review,data,io,sync};
}
test('audition selects only the joined MP3 and catalog, never intermediate WAVs or source copies',async()=>{
 const f=selectionFixture(),selected=f.sync();
 const result=await readEarListeningInputs(f.io,selected,{channel:'audition-only'});
 assert.equal(result.assets.size,2);assert.equal([...result.assets.keys()].filter(x=>x.endsWith('.mp3')).length,1);
 assert.deepEqual(result.catalog.playlists[0],report.playlist);
 for(const channel of ['public-release','isolated-build-test'])await assert.rejects(readEarListeningInputs(f.io,selected,{channel}),/publicAllowed=false/);
});
test('numbered catalog cannot bypass missing review or use edited lines despite fresh selection hashes',async()=>{
 for(const mutate of [f=>f.review.numberedPrograms=[],f=>f.catalog.playlists[0].items[0].lines[0].zh='改过的句子',
  f=>f.catalog.playlists[0].items[0].lines[0].usAt=0,f=>f.review.numberedPrograms.push({...f.review.numberedPrograms[0]})]){
  const f=selectionFixture();
  // Keep each fixture independent of the immutable assembly result.
  f.catalog.playlists=structuredClone(f.catalog.playlists);mutate(f);
  await assert.rejects(readEarListeningInputs(f.io,f.sync(),{channel:'audition-only'}));
 }
});
