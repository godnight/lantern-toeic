import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash}from'node:crypto';
import {planNumberedEarProgram,spokenSentenceNumber}from'../scripts/ear-numbered-program.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture() {
 const files=new Map(),pack={locale:'en-US',clips:[]},british={locale:'en-GB',clips:[]};
 const add=(key,text,locale,durationSeconds)=>{
  const bytes=Buffer.from('synthetic MP3 '+key),sha256=hash(bytes),manifestPath='/audio/'+locale+'/manifest.json';
  const clip={cacheKey:key,text,locale,voiceProfileId:'voice-'+locale,durationSeconds,sha256,bytes:bytes.length};
  (locale==='en-US'?pack:british).clips.push(clip);files.set('/audio/'+locale+'/'+sha256+'.mp3',bytes);return{manifestPath,cacheKey:key};
 };
 const sentences=[1,2].map(n=>({id:'s'+n,en:'Sentence '+n,zh:'句子'+n,number:add('number'+n,spokenSentenceNumber(n),'en-US',1),us:add('us'+n,'Sentence '+n,'en-US',2),uk:add('uk'+n,'Sentence '+n,'en-GB',3)}));
 const sync=()=>{files.set('/audio/en-US/manifest.json',Buffer.from(JSON.stringify(pack)));files.set('/audio/en-GB/manifest.json',Buffer.from(JSON.stringify(british)));};sync();
 return{program:{id:'office',title:'办公室',sentences},files,pack,british,sync,read:async name=>{if(!files.has(name))throw Error('missing file');return files.get(name);}};
}
test('two sentences produce number-US-UK per sentence and an exact cue timeline',async()=>{
 const f=fixture(),plan=await planNumberedEarProgram(f.program,f.read);
 assert.deepEqual(plan.segments.map(x=>x.phase),['number','us','uk','number','us','uk']);
 assert.equal(plan.seconds,12);assert.deepEqual(plan.lines.map(x=>[x.at,x.usAt,x.ukAt]),[[0,1,3],[6,7,9]]);
 assert.equal(plan.publicAllowed,false);assert.equal(plan.status,'AUDIO_ASSEMBLY_PLAN');
});
test('missing number, wrong accent, mismatched sentence, reused voice and held bytes reject',async()=>{
 const cases=[f=>delete f.program.sentences[0].number,f=>f.british.clips[0].locale='en-US',
  f=>f.british.clips[0].text='Different sentence',f=>f.british.clips[0].voiceProfileId='voice-en-US',
  f=>f.pack.knownAssetSha256Hold=[f.pack.clips[0].sha256]];
 for(const change of cases){const f=fixture();change(f);f.sync();await assert.rejects(planNumberedEarProgram(f.program,f.read));}
});
test('changed media, zero duration and duplicate sentence IDs do not produce plans',async()=>{
 for(const change of [f=>{const key=[...f.files.keys()].find(x=>x.endsWith('.mp3'));f.files.set(key,Buffer.from('changed'));},
  f=>f.pack.clips[0].durationSeconds=0,f=>f.program.sentences[1].id='s1']){
  const f=fixture();change(f);f.sync();await assert.rejects(planNumberedEarProgram(f.program,f.read));
 }
});
test('numbering has exact spoken text rather than digits or silent ordering labels',()=>{
 assert.equal(spokenSentenceNumber(1),'Number one');assert.equal(spokenSentenceNumber(21),'Number twenty-one');
 assert.equal(spokenSentenceNumber(71),'Number seventy-one');assert.equal(spokenSentenceNumber(105),'Number one hundred five');
 for(const n of [0,501,NaN,1.5])assert.throws(()=>spokenSentenceNumber(n));
});
