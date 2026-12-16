'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {speechRuntime}=require('./helpers/assistant-speech-runtime.cjs');
const tick=()=>new Promise(r=>setImmediate(r));
test('explicit offline zh-CN microphone, capture gate, short duration and final text only',async()=>{
 const r=speechRuntime();try{assert.equal(r.events.length,0);const id=r.start();await tick();assert.equal(r.host.busy(),true);assert.equal(r.events[0],'capture-gate');const create=r.events.find(x=>Array.isArray(x)&&x[0]==='create')[1];assert.deepEqual(JSON.parse(JSON.stringify(create)),{language:'zh-CN',online:1,extraParams:{locate:'CN',recognizerMode:'short'}});const params=r.engines[0].params;assert.equal(params.extraParams.recognitionMode,0);assert.equal(params.extraParams.maxAudioDuration,20000);assert.equal(r.replies.at(-1).state,'listening');r.result('interim',false);assert.equal(r.replies.some(v=>v.text),false);r.host.finish(id);assert.equal(r.replies.at(-1).state,'finishing');r.result('请解释这道题');r.complete();assert.equal(r.replies.at(-1).text,'请解释这道题');assert.equal(r.host.busy(),false);assert.ok(r.events.includes('shutdown'));}finally{r.close();}
});
test('permission denied and unsupported do not initialize recognition',async()=>{
 const r=speechRuntime();try{r.permission(-1);r.start();await tick();assert.equal(r.replies.at(-1).code,'permission');assert.equal(r.engines.length,0);r.supported(false);r.start();await tick();assert.equal(r.replies.at(-1).code,'unsupported');assert.equal(r.engines.length,0);}finally{r.close();}
});
test('cancellation while capture gate or OS permission waits cannot start microphone',async()=>{
 for(const step of ['gate','permission']){const r=speechRuntime();try{if(step==='gate')r.holdGate();else{r.permission(-1);r.holdPermission();}const id=r.start();await tick();r.host.cancel(id);r.permission(0);r.releaseGate();r.releasePermission();await tick();assert.equal(r.engines.length,0);assert.equal(r.host.busy(),false);assert.equal(r.replies.length,0);}finally{r.close();}}
});
test('late engine is released after owner switch, without start or transcript',async()=>{
 const r=speechRuntime();try{r.holdEngine();r.start();await tick();r.switchOwner(r.B);r.releaseEngine();await tick();assert.equal(r.engines[0].params,undefined);assert.ok(r.events.includes('shutdown'));assert.equal(r.replies.length,0);}finally{r.close();}
});
test('background/cancel invalidates callback generation; fresh account cannot receive old text',async()=>{
 for(const action of ['background','cancel','owner']){const r=speechRuntime();try{const id=r.start();await tick();const engine=r.engines[0],count=r.replies.length;if(action==='background')r.background();else if(action==='cancel')r.host.cancel(id);else r.switchOwner(r.B);r.result('old private draft',true,engine);r.complete(engine);assert.equal(r.replies.length,count);assert.equal(r.host.busy(),false);}finally{r.close();}}
});
test('wrong frame/owner, duplicate and concurrent start, capture lock refusal',async()=>{
 const r=speechRuntime();try{r.frame('https://elsewhere.invalid/');r.start();await tick();assert.equal(r.events.length,0);r.frame('https://lantern.local/');r.start(r.B);assert.equal(r.replies.at(-1).code,'unauthorized');const id=r.start();r.raw(JSON.stringify({version:1,id,owner:r.A}));r.start();await tick();assert.equal(r.engines.length,1);assert.ok(r.replies.some(v=>v.code==='busy'));r.host.cancel(id);r.failGate();r.start();await tick();assert.equal(r.engines.length,1);assert.equal(r.host.busy(),false);}finally{r.close();}
});
test('20 second finish and missing callback timeout release engine; empty recognition stays draft-free',async()=>{
 const r=speechRuntime();try{r.start();await tick();r.timeout(20000);assert.equal(r.replies.at(-1).state,'finishing');r.timeout(5000);assert.equal(r.replies.at(-1).code,'timeout');assert.equal(r.host.busy(),false);r.start();await tick();r.complete();assert.equal(r.replies.at(-1).code,'empty');}finally{r.close();}
});
test('pending engine and uncertain shutdown keep the microphone slot until actual cleanup',async()=>{
 const r=speechRuntime();try{r.holdEngine();const id=r.start();await tick();r.host.cancel(id);r.start();assert.equal(r.replies.at(-1).code,'busy');assert.equal(r.engines.length,1);r.engines[0].failShutdown=true;r.releaseEngine();await tick();assert.equal(r.host.busy(),true);r.start();assert.equal(r.replies.at(-1).code,'busy');assert.equal(r.engines[0].params,undefined);r.engines[0].failShutdown=false;r.host.invalidate();assert.equal(r.host.busy(),false);}finally{r.close();}
});
