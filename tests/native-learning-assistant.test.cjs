'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assistantRuntime}=require('./helpers/learning-assistant-runtime.cjs');
const tick=()=>new Promise(r=>setTimeout(r,10));
async function until(fn){for(let i=0;i<300&&!fn();i++)await tick();assert.ok(fn(),'checkpoint reached');}
test('native assistant real TLS, SSE, owner fencing, key isolation and explicit sending',async()=>{
 const r=await assistantRuntime();try{
  const config={provider:'custom',baseUrl:r.baseUrl,model:'synthetic-model'};
  let v=await r.invoke('status');assert.equal(v.config.hasKey,false);assert.equal(r.requests.length,0);
  v=await r.invoke('save',{config,apiKey:'synthetic-local-key'});assert.equal(v.ok,true);assert.equal(v.config.hasKey,true);assert.equal(r.requests.length,0,'save is not a paid test');
  const item=[...r.assets.values()][0];assert.equal(item.get(r.asset.Tag.ACCESSIBILITY),r.asset.Accessibility.DEVICE_UNLOCKED);assert.equal(item.get(r.asset.Tag.SYNC_TYPE),r.asset.SyncType.NEVER);
  await r.invoke('test');assert.equal(r.requests.length,1);assert.equal(r.requests[0].body.stream,false);assert.equal(r.requests[0].body.messages[0].content,'Reply with OK.');assert.equal(r.requests[0].cookie,undefined);
  v=await r.invoke('ask',{question:'解释这句话',attachment:'Only explicitly selected text.'});assert.equal(v.answer,'你好，这是合成回答。');assert.ok(r.partials.length>0);assert.ok(r.partials.every(x=>!x.answer.includes('reasoning')));
  assert.deepEqual(r.requests[1].body.messages,[{role:'user',content:'解释这句话\n\n用户附加的文本\nOnly explicitly selected text.'}]);assert.equal(r.requests[1].body.stream,true);
  assert.ok(r.optionsSeen.every(x=>x.maxRedirects===0&&x.usingCache===false));assert.ok(!JSON.stringify(r.replies).includes('synthetic-local-key'));
  r.lateStatus();v=await r.invoke('ask',{question:'late status',attachment:''});assert.equal(v.ok,true,'works when status promise resolves after dataEnd');
  for(const [mode,code]of [['401','auth'],['402','balance'],['429','rate'],['500','response'],['redirect','response'],['malformed','response'],['truncated','response'],['incomplete-utf8','response'],['invalid-utf8','response'],['oversized','response']]){r.mode(mode);v=await r.invoke('ask',{question:'error',attachment:''});assert.equal(v.code,code,mode);}
  assert.equal(r.requests.filter(x=>x.url==='/redirect-target').length,0);
  r.mode('hold');const count=r.requests.length;const id=r.send('ask',{question:'cancel',attachment:''});await until(()=>r.requests.length===count+1);r.host.cancel(id);r.release();await tick();assert.ok(!r.replies.some(x=>x.id===id));
  r.mode('hold');const before=r.requests.length;const late=r.send('ask',{question:'owner A delayed',attachment:''});await until(()=>r.requests.length===before+1);r.switchOwner(r.B);r.release();await tick();assert.ok(!r.replies.some(x=>x.id===late));
  v=await r.invoke('status',{},r.B);assert.equal(v.config.hasKey,false);v=await r.invoke('ask',{question:'B question',attachment:''},r.B);assert.equal(v.code,'unconfigured');
  const net=r.requests.length;r.send('test',{},r.A);await tick();assert.equal(r.requests.length,net);assert.equal(r.replies.at(-1).code,'unauthorized');
  r.switchOwner(r.A);v=await r.invoke('status');assert.equal(v.config.hasKey,true);r.mode('hold');const pending=r.invoke('ask',{question:'timeout',attachment:''});await until(()=>r.requests.length===net+1);r.timeout();v=await pending;assert.equal(v.code,'timeout');r.release();await tick();
  r.frame('https://evil.test/');r.send('test');await tick();assert.equal(r.requests.length,net+1);r.frame('https://lantern.local/');
  r.failAsset(true);v=await r.invoke('save',{config,apiKey:'changed-synthetic'});assert.equal(v.code,'storage');r.failAsset(false);
  v=await r.invoke('save',{config:{...config,baseUrl:r.baseUrl+'/different'},apiKey:''});assert.equal(v.code,'invalid','old key is never reused for another endpoint');
  v=await r.invoke('clear');assert.equal(v.config.hasKey,false);assert.equal(r.assets.size,0);
  console.log(JSON.stringify({scope:'actual ETS + local HTTPS; OS Asset/ArkWeb ports simulated',requests:r.requests.length,externalRequests:0,realKeys:0,partials:r.partials.length,assertions:'TLS/SSE/error/cancel/owner/storage/explicit-send',evidence:r.dir}));
 }finally{await r.close();}
});
test('Harmony empty-input decoder contract cannot turn a complete SSE response into an error',async()=>{
 const r=await assistantRuntime();try{
  await r.invoke('save',{config:{provider:'custom',baseUrl:r.baseUrl,model:'synthetic-model'},apiKey:'synthetic-decoder-key'});
  const testReply=await r.invoke('test');assert.equal(testReply.ok,true);
  const reply=await r.invoke('ask',{question:'synthetic UTF-8 boundary',attachment:''});
  assert.equal(reply.ok,true);assert.equal(reply.answer,'你好，这是合成回答。');
  assert.ok(r.decoderCalls.some(call=>call.method==='decodeToString'&&call.bytes>0&&call.stream));
  assert.ok(r.decoderCalls.some(call=>call.method==='decodeToString'&&call.bytes===0&&!call.stream));
  assert.equal(r.decoderCalls.some(call=>call.method==='decodeWithStream'&&call.bytes===0),false);
  console.log(JSON.stringify({scope:'actual ETS/local TLS with documented legacy empty decoder behavior',testOk:testReply.ok,askOk:reply.ok,streamedPartials:r.partials.length,realProviderCalls:0,evidence:r.dir}));
 }finally{await r.close();}
});
