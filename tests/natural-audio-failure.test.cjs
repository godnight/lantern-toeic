'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const loader=createSourceLoader({root:path.resolve(__dirname,'..')}),{NaturalAudioRegistry}=loader.load('lib/natural-audio.ts'),{isNaturalAudioUnavailable}=loader.load('lib/natural-audio-failure.ts');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
function fixture(){const text='Hello fixture.',key=sha('cache'),bytes=new Uint8Array(64);bytes.set([0x49,0x44,0x33]);const pack={schemaVersion:1,status:'PRIVATE_LOCAL_CANDIDATE',engine:'kokoro',engineIdentity:{model:'synthetic'},generationConfig:{sampleRate:24000},voiceProfileId:'fixture-neutral',locale:'en-US',accentValidated:false,humanAccepted:false,publishAllowed:false,clips:[{id:'natural-'+key,text,textSha256:sha(text),cacheKey:key,sha256:sha(bytes),bytes:64,durationSeconds:1,codec:'mp3',sampleRateHz:24000,channels:1,bitrateKbps:64,sourceWavSha256:sha('master'),voiceProfileId:'fixture-neutral',locale:'en-US',references:[{materialId:'fixture',segmentId:'line',kind:'existing-core',contentReview:'fixture'}],qualityStatus:'TECHNICAL_CANDIDATE',humanAccepted:false,publishAllowed:false}],excluded:[],knownAssetSha256Hold:[],sourceFiles:[{path:'synthetic.txt',sha256:sha('fixture')}]};const digest=sha(canonical(pack));return {text,bytes,pack:{...pack,packId:'v040-kokoro-'+digest.slice(0,12),manifestSha256:digest}};}
test('resource failure classification distinguishes unavailable bytes from cancellation',async()=>{
 const {text,bytes,pack}=fixture(),registry=new NaturalAudioRegistry();assert.equal((await registry.activate(pack,{allowLocalCandidate:true})).status,'ready');
 for(const fetcher of [async()=>new Response('',{status:404}),async()=>{throw Error('network');},async()=>new Response(new Uint8Array(64))])await assert.rejects(registry.prepare(text,{fetcher,cacheStorage:null}),isNaturalAudioUnavailable);
 const cancelled=new AbortController();cancelled.abort();await assert.rejects(registry.prepare(text,{signal:cancelled.signal,cacheStorage:null}),error=>!isNaturalAudioUnavailable(error));
 const actual=await registry.prepare(text,{fetcher:async()=>new Response(bytes),cacheStorage:null,createObjectURL:()=> 'blob:fixture',revokeObjectURL:()=>{}});assert.equal(actual.url,'blob:fixture');actual.release();
});
test('metadata-only locator without an admitted source is unavailable, while cancellation and changed identity are not',async()=>{
 const {NaturalAudioCatalogRegistry}=loader.load('lib/natural-audio-catalog.ts');let current=null,abort;
 const base={getSnapshot:()=>({phase:'ready',message:''}),subscribe:()=>()=>{},resolve:()=>{if(abort)abort.abort();return current;}};
 const registry=new NaturalAudioCatalogRegistry(base);registry.resolve=()=>({url:'/audio/fixture.mp3',sourceId:'expected',packId:'fixture',label:'fixture',metadataOnly:true});registry.route=()=>null;
 await assert.rejects(registry.prepare('fixture'),isNaturalAudioUnavailable);
 abort=new AbortController();await assert.rejects(registry.prepare('fixture',{signal:abort.signal}),error=>!isNaturalAudioUnavailable(error));abort=null;
 current={sourceId:'changed',clip:{sha256:'other',sourceWavSha256:'other',references:[]}};await assert.rejects(registry.prepare('fixture'),error=>!isNaturalAudioUnavailable(error));
});
