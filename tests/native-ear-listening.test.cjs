'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),tick=()=>new Promise(r=>setImmediate(r));
const uid='usr_aaaaaaaa-1111-4111-8111-111111111111';
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{resolve,promise};}
function multiItemCatalog(){
 const source=JSON.parse(fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json'))).playlists[0].items[0];
 const items=[4,8].map((seconds,index)=>({...source,seconds,lines:[{at:0,en:'Synthetic sentence '+index,zh:'合成句子'+index}]}));
 return {schemaVersion:1,playlists:[{id:'multi-item',title:'Synthetic multi-item queue',repetitions:1,distinctLines:2,seconds:12,items}]};
}
function runtime(options={}){
 let now=1000,active=true,frame='https://lantern.local/',lease={uid,authEpoch:1,expiresAtUptimeMs:1000000},timer=0,background=false,registered=false;
 const players=[],sessions=[],fds=new Set(),outputs=[],timers=new Map(),modules=new Map(),events=[],diagnostics=[];
 const media={async createAVPlayer(){
  if(options.createGate)await options.createGate.promise;
  const handlers=new Map(),p={state:'idle',position:0,playCalls:0,released:false,on:(name,fn)=>handlers.set(name,fn),emit:(name,value)=>handlers.get(name)?.(value),
   set fdSrc(value){this.fd=value;this.state='initialized';if(options.initialTimeUpdateStage==='initialized')this.emit('timeUpdate',0);this.emit('stateChange','initialized');},
   set audioRendererInfo(value){assert.equal(this.state,'initialized','SDK renderer info requires initialized');this.renderer=value;events.push('renderer:initialized');},
   set audioInterruptMode(value){if(!['prepared','playing','paused','completed'].includes(this.state))throw Object.assign(Error('SDK interrupt mode requires prepared'),{code:5400102});this.interrupt=value;events.push('interrupt:'+this.state);},
   async prepare(){if(options.prepareFailure)throw options.failureError??Error('prepare');this.state='prepared';if(options.initialTimeUpdateStage==='prepared')this.emit('timeUpdate',0);events.push('prepared');},
   seek(ms){if(options.initialTimeUpdateStage==='seek')this.emit('timeUpdate',0);this.position=ms;if(options.seekGate)options.seekGate.promise.then(()=>this.emit('seekDone',ms));else this.emit('seekDone',ms);},
   async play(){this.playCalls++;if(options.initialTimeUpdateStage==='play')this.emit('timeUpdate',0);this.state='playing';},async pause(){this.state='paused';},
   async release(){if(options.releaseFailure)throw Error('release');this.released=true;this.state='released';},
   finish(){this.state='completed';this.emit('stateChange','completed');}};
  players.push(p);return p;
 }};
 const avsession={PlaybackState:{PLAYBACK_STATE_PLAY:2,PLAYBACK_STATE_PAUSE:3},async createAVSession(){
  const handlers=new Map(),s={on:(n,f)=>handlers.set(n,f),emit:n=>handlers.get(n)?.(),async activate(){},async destroy(){this.destroyed=true;},
   async setAVMetadata(value){this.metadata=value;},async setAVPlaybackState(value){this.playback=value;}};
  sessions.push(s);return s;
 }};
 const api={
  '@kit.ArkWeb':{},'@kit.AbilityKit':{},'@kit.ArkTS':{util:{TextDecoder:class{constructor(...args){this.decoder=new TextDecoder(...args);}decodeWithStream(bytes){return this.decoder.decode(bytes);}}}},'@kit.BasicServicesKit':{systemDateTime:{TimeType:{STARTUP:1},getUptime:()=>now}},
  '@ohos.multimedia.media':{default:media,__esModule:true},
  '@ohos.multimedia.avsession':{default:avsession,__esModule:true},
  '@ohos.multimedia.audio':{default:{InterruptHint:{INTERRUPT_HINT_PAUSE:2,INTERRUPT_HINT_STOP:3},AudioStreamDeviceChangeReason:{REASON_OLD_DEVICE_UNAVAILABLE:2},StreamUsage:{STREAM_USAGE_MUSIC:1},InterruptMode:{INDEPENDENT_MODE:1}},__esModule:true},
  '@ohos.resourceschedule.backgroundTaskManager':{default:{BackgroundMode:{AUDIO_PLAYBACK:2},async startBackgroundRunning(){if(options.backgroundFailure)throw options.failureError??Error('background');background=true;events.push('start');},async stopBackgroundRunning(){background=false;events.push('stop');}},__esModule:true},
  '@ohos.app.ability.wantAgent':{default:{OperationType:{START_ABILITY:1},WantAgentFlags:{UPDATE_PRESENT_FLAG:1},async getWantAgent(){return{};}},__esModule:true}
 };
 function load(file){
  file=path.resolve(root,file);if(modules.has(file))return modules.get(file);
  const out={};modules.set(file,out);
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
   exports:out,require(id){if(api[id])return api[id];if(id.startsWith('.'))return load(path.resolve(path.dirname(file),id+'.ets'));throw Error(id);},
   console:{...console,warn:(...args)=>diagnostics.push(args)},Date,Promise,setTimeout(fn,ms){const id=++timer;timers.set(id,{fn,at:now+ms});return id;},clearTimeout(id){timers.delete(id);}}, {filename:file});
  return out;
 }
 const controller={registerJavaScriptProxy(){registered=true;},deleteJavaScriptRegister(){registered=false;},getLastJavascriptProxyCallingFrameUrl:()=>frame,runJavaScript:async script=>{outputs.push(script);}};
 const context={resourceManager:{getRawFileContentSync(name){assert.equal(name,'web/audio/ear-listening/catalog.json');if(options.catalogMissing)throw Error('missing');return options.catalogBytes??fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json'));},async getRawFd(name){assert(name.startsWith('web/audio/'));const local=path.join(root,'public',name.slice(3));assert(fs.existsSync(local));if(options.rawFailure)throw Error('raw');fds.add(name);return{fd:17,offset:3,length:fs.statSync(local).size};},async closeRawFd(name){fds.delete(name);}}};
 const {EarListeningHost}=load('harmony/entry/src/main/ets/media/EarListeningHost.ets'),host=new EarListeningHost(controller,()=>context,()=>active,{snapshot:()=>lease,subscribe:()=>()=>{}});
 host.attach();
 const command=value=>{const text=host.command(JSON.stringify(value));return text?JSON.parse(text):null;};
 async function settled(){await host.pending;await tick();await host.pending;}
 return {host,command,players,sessions,fds,events,outputs,diagnostics,options,settled,get registered(){return registered;},get background(){return background;},setActive(v){active=v;},setFrame(v){frame=v;},setLease(v){lease=v;},advance(ms){now+=ms;for(const[id,t]of timers)if(t.at<=now){timers.delete(id);t.fn();}},async dispose(){host.dispose();await settled();}};
}

test('SDK renderer and interrupt setters use their distinct states before first play',async()=>{
 const h=runtime();h.command({action:'play'});await h.settled();
 assert.equal(h.players[0].state,'playing');assert.equal(h.players[0].playCalls,1);
 assert.deepEqual(h.events.slice(0,3),['renderer:initialized','prepared','interrupt:prepared']);
 assert(!h.command({action:'state'}).error);await h.dispose();
});

test('native media diagnostics expose only fixed stage/state and bounded SDK code',async()=>{
 const privateText='private-owner-token-key-or-asset-path';
 const h=runtime({backgroundFailure:true,failureError:Object.assign(Error(privateText),{code:9800005,path:privateText,uid:privateText})});
 h.command({action:'play'});await h.settled();
 assert.deepEqual(h.diagnostics,[['[LANTERN_EAR] stage=background-start code=9800005 state=prepared']]);
 assert(!JSON.stringify(h.diagnostics).includes(privateText));assert(!h.background);assert.equal(h.fds.size,0);await h.dispose();
 const p=runtime();p.command({action:'play'});await p.settled();
 p.players[0].state=privateText;p.players[0].emit('error',{code:privateText,message:privateText});await p.settled();
 assert.deepEqual(p.diagnostics,[['[LANTERN_EAR] stage=metadata code=0 state=unknown']]);
 assert(!JSON.stringify(p.diagnostics).includes(privateText));await p.dispose();
});
test('selected rawfile catalog contains thirteen numbered scenes and 520 lines bound to actual bytes',()=>{
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json')));
 assert.equal(catalog.playlists.length,13);assert.equal(catalog.playlists.reduce((sum,list)=>sum+list.distinctLines,0),520);
 for(const list of catalog.playlists){
  assert.equal(list.repetitions,1);assert.equal(list.items.length,1);assert.equal(list.distinctLines,40);
  assert.equal(Math.round(list.items.reduce((sum,item)=>sum+item.seconds,0)*1000),Math.round(list.seconds*1000));
  for(const item of list.items){const b=fs.readFileSync(path.join(root,'public',item.source));assert.equal(crypto.createHash('sha256').update(b).digest('hex'),item.sha256);}
 }
});

test('empty, missing and malformed package selections never register a playable host',async()=>{
 const original=JSON.parse(fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json')));
 const invalid=[null,{}, {schemaVersion:1,playlists:[]}, {schemaVersion:2,playlists:original.playlists}];
 for(const mutation of [
  c=>c.playlists[0].items[0].source='https://outside.test/audio.mp3',
  c=>c.playlists[0].items[0].source='/audio/../secret.mp3',
  c=>c.playlists[0].items[0].source='/audio/a%2fb.mp3',
  c=>c.playlists[0].items[0].sha256='bad',
  c=>c.playlists[0].items[0].lines[0].at=-1,
  c=>c.playlists[0].items[0].lines[0].en='',
  c=>c.playlists[0].items[0].lines[0].ukAt=99999,
  c=>c.playlists[0].seconds=1,
  c=>c.playlists[0].distinctLines=1,
   c=>{const list=c.playlists[0];list.repetitions=2;list.items.push({...list.items[0],sha256:'a'.repeat(64)});list.seconds*=2;},
  c=>c.playlists.push(c.playlists[0])
 ]){const c=structuredClone(original);mutation(c);invalid.push(c);}
 for(const options of [{catalogMissing:true},{catalogBytes:Buffer.from([255])},{catalogBytes:Buffer.alloc(524289)},...invalid.map(c=>({catalogBytes:Buffer.from(JSON.stringify(c))}))]){
  const h=runtime(options);assert(!h.registered);assert.equal(h.command({action:'play'}),null);h.host.pause();h.host.stop();await h.settled();
  assert.equal(h.host.state.total,0);assert.equal(h.players.length,0);assert.equal(h.sessions.length,0);assert(!h.background);await h.dispose();
 }
});

test('native queue comes from the selected signed rawfile rather than any compiled private list',async()=>{
 const original=JSON.parse(fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json')));
 const selection={schemaVersion:1,playlists:[original.playlists[1]]};
 const h=runtime({catalogBytes:Buffer.from(JSON.stringify(selection))});
 assert(h.registered);assert.equal(h.command({action:'state'}).total,selection.playlists[0].seconds);
 assert.equal(h.command({action:'play',playlist:1}),null);h.command({action:'play'});await h.settled();
 assert.equal(h.sessions[0].metadata.title,selection.playlists[0].title);assert(h.fds.has('web'+selection.playlists[0].items[0].source));await h.dispose();
 const source=fs.readFileSync(path.join(root,'harmony/entry/src/main/ets/media/EarCatalog.ets'),'utf8');
 assert(!source.includes(original.playlists[0].items[0].lines[0].en));assert(!source.includes(original.playlists[0].items[0].sha256));
});

test('native catalog accepts thirteen numbered scenes and rejects a voice cue crossing the next sentence',async()=>{
 const source=JSON.parse(fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json'))).playlists[0].items[0];
 const lines=Array.from({length:40},(_,i)=>({id:'sentence-'+i,at:i*17,usAt:i*17+1,ukAt:i*17+9,en:'Synthetic sentence '+i,zh:'合成句子'+i}));
 const selection={schemaVersion:1,playlists:Array.from({length:13},(_,i)=>({id:'scene-'+i,title:'合成场景'+i,repetitions:1,
  distinctLines:40,seconds:680,items:[{...source,wordId:undefined,programId:'scene-'+i,seconds:680,lines}]}))};
 const h=runtime({catalogBytes:Buffer.from(JSON.stringify(selection))});
 assert(h.registered);assert.equal(h.command({action:'state'}).total,680);await h.dispose();
 for(const mutate of [line=>line.usAt=0,line=>line.ukAt=18]){
  const changed=structuredClone(selection);mutate(changed.playlists[0].items[0].lines[0]);
  const bad=runtime({catalogBytes:Buffer.from(JSON.stringify(changed))});assert(!bad.registered);await bad.dispose();
 }
});
test('untrusted frame, missing identity and arbitrary queue fields cannot open media',async()=>{
 const h=runtime();h.setFrame('https://evil.example');assert.equal(h.command({action:'play'}),null);h.setFrame('https://lantern.local/');h.setLease(undefined);assert.equal(h.command({action:'play'}),null);
 h.setLease({uid,expiresAtUptimeMs:1000000});assert.equal(h.command({action:'play',playlist:99}),null);assert.equal(h.command({action:'play',playlist:0,item:-1}),null);await h.settled();assert.equal(h.players.length,0);await h.dispose();
});
test('background queue survives foreground suspension and system controls retain exact position',async()=>{
 const h=runtime({catalogBytes:Buffer.from(JSON.stringify(multiItemCatalog()))});h.command({action:'play'});await h.settled();assert.equal(h.players[0].state,'playing');assert(h.background);h.players[0].emit('timeUpdate',1234);
 h.setActive(false);h.players[0].finish();await h.settled();assert.equal(h.players.length,2);assert.equal(h.players[1].state,'playing');assert(h.background);
 h.players[1].emit('timeUpdate',1200);h.sessions[0].emit('pause');await h.settled();assert(!h.background);assert.equal(h.players[1].state,'paused');
 h.sessions[0].emit('play');await h.settled();assert.equal(h.players[2].position,1200);assert(h.background);
 h.setActive(true);const state=h.command({action:'state'});assert.equal(state.item,1);assert.equal(state.position,1.2);assert(state.playing);await h.dispose();assert.equal(h.fds.size,0);
});

test('system resume preserves a long-track pause point through initial player time updates',async()=>{
 const original=JSON.parse(fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json')));
 const dining=original.playlists.find(list=>list.id==='dining-out');assert(dining);assert.equal(dining.seconds,666.678);
 const catalogBytes=Buffer.from(JSON.stringify({schemaVersion:1,playlists:[dining]}));
 for(const stage of ['initialized','prepared','seek','play']){
  const h=runtime({catalogBytes,initialTimeUpdateStage:stage});
  try{
   h.command({action:'play'});await h.settled();h.players[0].emit('timeUpdate',144355);
   h.setActive(false);h.sessions[0].emit('pause');await h.settled();
   assert.equal(h.host.state.position,144.355);assert.equal(h.host.state.elapsed,144.355);assert(!h.background);
   h.sessions[0].emit('play');await h.settled();
   assert.equal(h.players[1].position,144355,stage+' must seek to the captured pause point');
   h.setActive(true);const state=h.command({action:'state'});
   assert.equal(state.position,144.355,stage+' must retain item offset');assert.equal(state.elapsed,144.355);assert(state.playing);assert(h.background);
   assert.equal(h.sessions[0].playback.position.elapsedTime,144355);
   h.players[1].emit('timeUpdate',145330);assert.equal(h.command({action:'state'}).position,145.33);
  }finally{await h.dispose();}
 }
});

test('resume and explicit sentence seek keep item offset and cumulative position during prepare',async()=>{
 const catalog=multiItemCatalog(),firstSeconds=catalog.playlists[0].items[0].seconds;
 const h=runtime({catalogBytes:Buffer.from(JSON.stringify(catalog)),initialTimeUpdateStage:'prepared'});
 try{
  h.command({action:'play',playlist:0,item:1,position:1.2});await h.settled();
  assert.equal(h.players[0].position,1200);assert.equal(h.command({action:'state'}).elapsed,firstSeconds+1.2);
  h.command({action:'pause'});await h.settled();const outputStart=h.outputs.length;
  h.command({action:'play'});await h.settled();
  const states=h.outputs.slice(outputStart).filter(value=>value.startsWith('window.__lanternEarReceive?.(')).map(value=>JSON.parse(value.slice('window.__lanternEarReceive?.('.length,-1)));
  assert(states.length>0);assert(states.every(state=>state.item===1&&state.position===1.2&&state.elapsed===firstSeconds+1.2),'no transient zero-position publication during resume');
  h.command({action:'play',playlist:0,item:1,position:0.75});await h.settled();
  assert.equal(h.players[2].position,750);assert.equal(h.command({action:'state'}).elapsed,firstSeconds+0.75);
 }finally{await h.dispose();}
});

test('explicit sentence seek after natural completion does not inherit the old completed elapsed time',async()=>{
 const h=runtime({initialTimeUpdateStage:'prepared'});
 try{
  h.command({action:'play'});await h.settled();h.players[0].finish();await h.settled();
  const completed=h.command({action:'state'});assert.equal(completed.elapsed,completed.total);assert(!completed.playing);
  h.command({action:'play',playlist:0,item:0,position:12.5});await h.settled();
  assert.equal(h.players[1].position,12500);assert.equal(h.command({action:'state'}).elapsed,12.5);assert(h.command({action:'state'}).playing);
  h.players[1].finish();await h.settled();h.command({action:'play'});await h.settled();
  assert.equal(h.players[2].position,0);assert.equal(h.command({action:'state'}).elapsed,0,'ordinary replay still starts from the beginning');
 }finally{await h.dispose();}
});

test('pause or identity revocation while restoring a position never starts late audio',async()=>{
 for(const revoke of [false,true]){
  const h=runtime({initialTimeUpdateStage:'prepared'}),gate=deferred();
  try{
   h.command({action:'play'});await h.settled();h.players[0].emit('timeUpdate',1200);h.command({action:'pause'});await h.settled();
   h.options.seekGate=gate;h.sessions[0].emit('play');
   for(let i=0;i<50&&h.players[1]?.position!==1200;i++)await tick();
   assert.equal(h.players[1]?.position,1200,'restore reached seek before cancellation');
   if(revoke)h.host.identityChanged();else h.sessions[0].emit('pause');
   gate.resolve();await h.settled();
   assert.equal(h.players[1].playCalls,0);assert(h.players[1].released);assert(!h.background);
   assert.equal(h.command({action:'state'}).position,revoke?0:1.2);
  }finally{gate.resolve();await h.dispose();}
 }
});
test('all queue entries finish once, stop at the complete sentence and do not loop',async()=>{
 const catalog=multiItemCatalog(),h=runtime({catalogBytes:Buffer.from(JSON.stringify(catalog))});h.command({action:'play'});await h.settled();
 for(let index=0;index<catalog.playlists[0].items.length;index++){assert.equal(h.players.length,index+1);h.players[index].finish();await h.settled();}
 const state=h.command({action:'state'});assert.equal(h.players.length,2);assert.equal(state.elapsed,12);assert(!state.playing);assert(!h.background);await h.dispose();
});
test('pause or account change during asynchronous creation never starts late audio',async()=>{
 for(const stop of [false,true]){
  const gate=deferred(),h=runtime({createGate:gate});h.command({action:'play'});await tick();
  if(stop)h.host.identityChanged();else h.command({action:'pause'});
  gate.resolve();await h.settled();assert.equal(h.players[0].playCalls,0);assert(h.players[0].released);assert(!h.background);assert.equal(h.fds.size,0);await h.dispose();
 }
});
test('old player events cannot move or fail a newly selected queue while release is pending',async()=>{
 const h=runtime();h.command({action:'play'});await h.settled();const old=h.players[0];
 h.command({action:'play',playlist:1,item:0,position:6.546});old.emit('timeUpdate',99999);old.finish();old.emit('error',{});
 await h.settled();const state=h.command({action:'state'});assert.equal(state.playlist,1);assert.equal(state.item,0);assert.equal(state.position,6.546);assert(state.playing);assert(!state.error);assert.equal(h.players.length,2);await h.dispose();
});
test('same verified owner preserves queue, changed owner and original deadline remove system capability',async()=>{
 for(const kind of ['different','expiry']){
  const h=runtime();h.command({action:'play'});await h.settled();h.host.identityChanged(uid);assert(h.command({action:'state'}).playing);
  if(kind==='different')h.host.identityChanged('usr_bbbbbbbb-1111-4111-8111-111111111111');else h.advance(1000001);
  await h.settled();assert(!h.background);assert(h.sessions[0].destroyed);h.sessions[0].emit('play');await h.settled();assert.equal(h.players.length,1);assert.equal(h.fds.size,0);await h.dispose();
 }
});
test('focus loss and unplug pause without automatic resume; explicit retry preserves the point',async()=>{
 for(const event of [['audioInterrupt',{hintType:2}],['audioOutputDeviceChangeWithInfo',{changeReason:2}]]){
  const h=runtime();h.command({action:'play'});await h.settled();h.players[0].emit('timeUpdate',1000);h.players[0].emit(...event);await h.settled();assert(!h.background);
  h.players[0].emit('audioInterrupt',{hintType:1});await h.settled();assert.equal(h.players.length,1);
  h.command({action:'play'});await h.settled();assert.equal(h.players[1].position,1000);await h.dispose();
 }
});
test('media or continuous-task denial does not report playing or leave resource/background state',async()=>{
 for(const options of [{rawFailure:true},{prepareFailure:true},{backgroundFailure:true}]){
  const h=runtime(options);h.command({action:'play'});await h.settled();const state=h.command({action:'state'});assert(state.error);assert(!state.playing);assert(!h.background);assert.equal(h.fds.size,0);await h.dispose();
 }
});
test('release uncertainty keeps the player handle and refuses another player until cleanup succeeds',async()=>{
 const h=runtime();h.command({action:'play'});await h.settled();h.options.releaseFailure=true;
 h.command({action:'play',playlist:1});await h.settled();assert.equal(h.players.length,1);assert.equal(h.fds.size,1);assert(h.command({action:'state'}).error);
 h.options.releaseFailure=false;await h.dispose();assert.equal(h.fds.size,0);assert(!h.background);
});
test('auth host preserves bounded media only across lifecycle, but mutation, 401 and document invalidation stop it',async()=>{
 const {hostRuntime,response}=require('./helpers/native-auth-host-runtime.cjs');
 const events=[];let rejected=false;
 const h=hostRuntime({initialToken:'a'.repeat(64),mediaIdentity:id=>events.push(id),dispatch:async()=>rejected?response(401,{code:'unauthenticated'}):response(200,{user:{id:uid,username:'synthetic_a'},capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false},session:{version:2,remainingMs:3600000}})});
 try{
  await h.invoke({version:2,id:'proof',action:'session'});assert.deepEqual(events,[uid]);assert(h.host.trustedOwnerProvider().snapshot());
  h.lifecycle(false);assert.equal(h.host.trustedOwnerProvider().snapshot(),undefined);h.lifecycle(true);assert.deepEqual(events,[uid]);
  await h.invoke({version:2,id:'newproof',action:'session'});assert.deepEqual(events,[uid,uid]);
  rejected=true;await h.invoke({version:2,id:'rejected',action:'session'});assert.equal(events.at(-1),undefined);
  h.host.invalidate();assert.equal(events.at(-1),undefined);
 }finally{h.dispose();}
});
test('native recording start awaits the ear pause and holds mutual-exclusion while waiting',async()=>{
 const {nativeMediaRuntime,defer,until}=require('./helpers/native-media-runtime.cjs'),gate=defer();let calls=0;
 const h=nativeMediaRuntime({beforeCapture:()=>{calls++;return gate.promise;}});
 try{
  const {NativeAacRecorder}=h.load('lib/native-aac-recorder.ts'),capture=new NativeAacRecorder(10,1,()=>true),start=capture.start();
  await until(()=>calls===1);assert(h.host.busy());assert.equal(h.recorders.length,0);
  gate.resolve();await start;assert.equal(h.recorders[0].startCalls,1);assert(h.host.busy());capture.detach();
 }finally{h.dispose();}
});

test('combined offline proof publishes media identity only after durable fence success; local/closure probes do not stop it',async()=>{
 const {hostRuntime,response}=require('./helpers/native-auth-host-runtime.cjs');
 const gate=deferred(),events=[],caseId='aaaaaaaa-1111-4111-8111-111111111111';
 let saveResult=gate.promise,saveCalls=0;
 const h=hostRuntime({initialToken:'a'.repeat(64),mediaIdentity:id=>events.push(id),
  sessionStore:{async load(){return 'a'.repeat(64);},async readForOffline(){return undefined;},async clear(){}},
  offlineFence:{async saveVerified(){saveCalls++;return saveResult;},async markPending(){}},
  dispatch:async url=>url.endsWith('/closure/confirm')?response(200,{caseId,status:'identity-confirmed'}):response(200,{user:{id:uid,username:'synthetic_a'},capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false},session:{version:2,remainingMs:3600000}})});
 try{
  const proof=h.invoke({version:2,id:'fenceproof',action:'session'});await h.settle();
  assert.equal(saveCalls,1);assert.deepEqual(events,[]);gate.resolve(true);assert.equal((await proof).status,200);assert.deepEqual(events,[uid]);
  assert.equal((await h.invoke({id:'localprobe',action:'local-session'})).status,401);assert.deepEqual(events,[uid]);
  assert.equal((await h.invoke({id:'closureprobe',action:'closure-confirm',body:{caseId,challenge:'A'.repeat(43),expectedOwnerId:uid}})).status,200);assert.deepEqual(events,[uid]);assert(h.host.trustedOwnerProvider().snapshot());
  saveResult=Promise.resolve(false);assert.equal((await h.invoke({version:2,id:'rejectedfence',action:'session'})).status,503);
  assert.deepEqual(events,[uid]);assert.equal(h.host.trustedOwnerProvider().snapshot(),undefined);
 }finally{h.dispose();}
});

