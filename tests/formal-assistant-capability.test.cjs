'use strict';
// Actual ETS implementations with the exact formal SDK capability overlay.
// Asset, owner/platform events and microphone are controlled ports. Model
// requests, when enabled for the private control, use loopback TLS only.
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {assistantRuntime}=require('./helpers/learning-assistant-runtime.cjs');
const {speechRuntime}=require('./helpers/assistant-speech-runtime.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const assetBytes=assets=>JSON.stringify([...assets].map(([alias,fields])=>[alias,[...fields].map(([key,value])=>[key,value instanceof Uint8Array?Buffer.from(value).toString('hex'):value])]));
const noNativeEffects=r=>{
 assert.deepEqual(r.metrics,{httpCreates:0,assetAdd:0,assetUpdate:0,assetQuery:0,assetRemove:0});
 assert.equal(r.requests.length,0);
 assert.equal(r.registrations.length,0);
 assert.equal(r.replies.length,0);
};
async function formalSource(){
 const {FORMAL_NATIVE_CAPABILITIES_SOURCE}=await import('../scripts/release-capabilities.mjs');
 assert.equal(typeof FORMAL_NATIVE_CAPABILITIES_SOURCE,'string');
 return FORMAL_NATIVE_CAPABILITIES_SOURCE;
}
function directRequests(r,owner=r.A){
 const config={provider:'custom',baseUrl:r.baseUrl,model:'synthetic-model'};
 for(const [action,payload] of [['status',{}],['save',{config,apiKey:'must-not-save'}],['clear',{}],['test',{}],['ask',{question:'must-not-send',attachment:''}]])r.send(action,payload,owner);
}

test('formal fresh install refuses direct status/save/clear/test/ask before Asset and HTTP',async()=>{
 const r=await assistantRuntime({capabilitiesSource:await formalSource()});
 try{
  assert.equal(r.attached,false);
  directRequests(r);await tick();
  noNativeEffects(r);assert.equal(r.assets.size,0);
  // A stale internal continuation also cannot reach the store. This exercises
  // the second guard at the actual async perform boundary, not just attach.
  for(const action of ['status','clear','test']){
   const operation={id:'assistant-'+randomUUID(),owner:r.lease.snapshot(),cancelled:false};
   await r.host.perform({version:1,id:operation.id,owner:r.A,action},operation);
  }
  noNativeEffects(r);
 }finally{await r.close();}
});

test('formal upgrade retains private saved key bytes without reads through reattach and owner recovery',async()=>{
 const previous=await assistantRuntime();let previousAssets;
 try{
  assert.equal(previous.attached,true);
  const reply=await previous.invoke('save',{config:{provider:'custom',baseUrl:previous.baseUrl,model:'synthetic-upgrade'},apiKey:'synthetic-old-key-preserved'});
  assert.equal(reply.ok,true);assert.equal(previous.assets.size,1);
  previousAssets=new Map([...previous.assets].map(([key,value])=>[key,new Map([...value].map(([tag,item])=>[tag,item instanceof Uint8Array?Uint8Array.from(item):item]))]));
 }finally{await previous.close();}
 const before=assetBytes(previousAssets);
 const r=await assistantRuntime({capabilitiesSource:await formalSource(),initialAssets:previousAssets});
 try{
  directRequests(r);await tick();
  r.background();r.foreground();assert.equal(r.host.attach(),false);
  directRequests(r);r.switchOwner(r.B);directRequests(r,r.B);
  r.switchOwner(r.A);directRequests(r);await tick();
  noNativeEffects(r);assert.equal(assetBytes(r.assets),before);
  r.host.dispose();assert.equal(r.host.attach(),false);directRequests(r);await tick();
  noNativeEffects(r);assert.equal(assetBytes(r.assets),before);
 }finally{await r.close();}
});

test('formal assistant dictation never registers, requests microphone, or creates an engine after resume',async()=>{
 const r=speechRuntime({capabilitiesSource:await formalSource()});
 try{
  assert.equal(r.attached,false);
  const id=r.start();r.host.finish(id);r.host.cancel(id);await tick();
  r.background();r.foreground();assert.equal(r.host.attach(),false);r.start();
  r.switchOwner(r.B);r.start(r.B);r.switchOwner(r.A);r.start();await tick();
  assert.deepEqual(r.events,[]);assert.deepEqual(r.registrations,[]);
  assert.equal(r.engines.length,0);assert.equal(r.replies.length,0);assert.equal(r.host.busy(),false);
 }finally{r.close();}
});

test('private configuration still reads its key, sends explicit local TLS request and supports dictation',async()=>{
 const r=await assistantRuntime();
 try{
  assert.equal(r.attached,true);
  await r.invoke('save',{config:{provider:'custom',baseUrl:r.baseUrl,model:'synthetic-private'},apiKey:'synthetic-private-key'});
  const status=await r.invoke('status');assert.equal(status.config.hasKey,true);
  assert.equal(r.metrics.httpCreates,0,'opening or saving settings does not send a model request');
  const answer=await r.invoke('ask',{question:'private control',attachment:''});
  assert.equal(answer.ok,true);assert.equal(answer.answer,'你好，这是合成回答。');
  assert.equal(r.metrics.httpCreates,1);assert.equal(r.requests.length,1);
  assert.ok(r.metrics.assetQuery>0);assert.ok(r.metrics.assetAdd>0);
 }finally{await r.close();}
 const speech=speechRuntime();
 try{
  assert.equal(speech.attached,true);speech.start();await tick();
  assert.equal(speech.engines.length,1);assert.ok(speech.events.includes('verify-permission'));
  speech.result('合成私人听写');speech.complete();assert.equal(speech.replies.at(-1).text,'合成私人听写');
 }finally{speech.close();}
});
