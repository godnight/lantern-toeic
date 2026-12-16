'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module'),{createHash,randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const ts=createRequire(path.join(root,'package.json'))('typescript');
const owner='usr_00000000-0000-4000-8000-000000000001';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function compile(file,imports,timer=setTimeout,globals={}){const exports={};const out=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});vm.runInNewContext(out.outputText,{exports,require:n=>{if(!(n in imports))throw Error('unexpected import '+n);return imports[n];},canIUse:()=>true,Date,JSON,Object,Array,Number,Math,String,Error,Promise,Set,Map,setTimeout:timer,clearTimeout,...globals},{filename:file});return exports;}
function setup(wordRatings=false,groups=false){
 let lease={uid:owner,authEpoch:1,expiresAtUptimeMs:1000}, release,started,ownerChanged,gateWait;let calls=0;const requests=[],drains=[],suspensions=[];
 const entered=new Promise(resolve=>{started=resolve;});
 const http={RequestMethod:{POST:'POST',GET:'GET'},HttpDataType:{STRING:'STRING'},createHttp:()=>({request(url,options){requests.push({url,options});calls++;started();return new Promise(resolve=>{release=resolve;});},destroy(){}})};
 const imports={'@kit.ArkWeb':{},'@ohos.net.http':{__esModule:true,default:http},'@ohos.deviceInfo':{__esModule:true,default:{sdkApiVersion:23}},'../auth/AuthConfiguration':{AUTH_API_ORIGIN:'https://sync.invalid'},'../auth/AuthPolicy':{COOKIE_NAME:'__Host-lantern-session',configuredOrigin:()=>true,trustedFrame:url=>url==='https://lantern.local/',utf8Length:s=>Buffer.byteLength(s)},'../media/VerifiedOwnerLease':{},'./NativeSyncHost':{}};
 const {NativeStudySyncHost}=compile(path.join(root,'harmony/entry/src/main/ets/sync/NativeStudySyncHost.ets'),imports);
 const target={location:{origin:'https://lantern.local'},crypto:{randomUUID}};
 target.top=target;target.self=target;
 let trusted=true;
 const controller={registerJavaScriptProxy(host,name,methods,asyncMethods,permission){
  const rules=JSON.parse(permission).javascriptProxyPermission.methodList.map(rule=>rule.methodName);
  assert.deepEqual(Array.from(methods).sort(),rules.sort());
  target[name]=Object.fromEntries(methods.map(method=>[method,raw=>host[method](raw)]));
 },deleteJavaScriptRegister(){},getLastJavascriptProxyCallingFrameUrl:()=> trusted?'https://lantern.local/':'https://other.invalid/',getUrl:()=> 'https://lantern.local/',async runJavaScript(script){vm.runInNewContext(script,{window:target});}};
 const provider={snapshot:()=>lease,subscribe:fn=>{ownerChanged=fn;return ()=>{};}},gate={async withSession(l,fn){assert.equal(l,lease);if(gateWait)await gateWait;await fn('a'.repeat(64),async()=>{assert.equal(l,lease);suspensions.push(l.uid);});}};
 const host=new NativeStudySyncHost(controller,()=>true,provider,gate,true,false,true,wordRatings,groups);assert.equal(host.attach(),true);assert.equal(host.resumeForOwner(owner),true);
 target.__lanternSyncDrainReceive=ack=>drains.push(ack.id);
 const transport=compile(path.join(root,'lib/native-study-transport.ts'),{}).createNativeStudyTransport(target,'practice');
 return {host,target,transport,requests,entered,drains,suspensions,setTrusted:value=>{trusted=value;},advanceEpoch:()=>{lease={...lease,authEpoch:lease.authEpoch+1};},replaceOwner(uid){lease={...lease,uid,authEpoch:lease.authEpoch+1};ownerChanged();},holdGate(p){gateWait=p;},release:(status=503,body='{}',headers={'content-type':'application/json'})=>release({responseCode:status,header:headers,result:body}),calls:()=>calls,close(){transport.dispose();host.dispose();}};
}

test('practice bridge uses its own feed and accepts only the anchored, versioned grade for the request',async()=>{
 const f=setup(),signal=new AbortController().signal;
 const version='practice-v1:'+'a'.repeat(64),id=randomUUID(),wire={id:randomUUID(),owner,type:'attempt',data:{
  id,confidence:'uncertain',contentHash:'b'.repeat(64),qid:'q-1',choice:1,seconds:31,createdAt:'2026-11-29T00:00:00.000Z',catalogVersion:version,firstAttemptId:id}};
 const graded={...wire.data,mode:'first',correct:true},receipt={ok:true,id:wire.id,owner,attempt:graded};
 try {
  assert.deepEqual(Object.keys(f.target.LanternStudySyncHost),['requestPractice','cancel','drain']);
  for(const bad of [{...wire.data,correct:true},{...wire.data,catalogVersion:'bad'},{...wire.data,firstAttemptId:undefined},{...wire.data,confidence:undefined}]){
   const stop=new AbortController(),p=f.transport.upload({owner,wire:{...wire,data:bad},signal:stop.signal});
   await tick();assert.equal(f.calls(),0);stop.abort();await assert.rejects(p);
  }
  for(const result of [{ok:true},{...receipt,attempt:{...graded,choice:0}},{...receipt,attempt:{...graded,confidence:'certain'}},receipt]){
   const p=f.transport.upload({owner,wire,signal});
   await tick();const req=f.requests.at(-1);
   assert.equal(req.url,'https://sync.invalid/api/study?sync=native-practice-v2');assert.deepEqual(JSON.parse(req.options.extraData),wire);
   f.release(200,JSON.stringify(result));
   if(result===receipt)assert.deepEqual(JSON.parse(JSON.stringify((await p).body)),receipt);
   else await assert.rejects(p);
   await tick();
  }
  for(const [status,body,headers,expected] of [
   [409,{code:'attempt-order-unproven'},{'x-lantern-conflict':'attempt-order'},'NATIVE_ATTEMPT_WAITING'],
   [409,{code:'attempt-order-unproven'},{'x-lantern-conflict':'attempt-first-conflict'},'NATIVE_EVENT_CONFLICT'],
   [422,{code:'unsupported-practice-question'},{},'NATIVE_EVENT_CONFLICT'],
   [422,{code:'unsupported-practice-question',extra:true},{},undefined]
  ]){
   const p=f.transport.upload({owner,wire,signal});await tick();f.release(status,JSON.stringify(body),{'content-type':'application/json',...headers});
   await assert.rejects(p,e=>e.code===expected);await tick();
  }
  const c={id:randomUUID(),date:'2026-11-29',minutes:5,load:'\u8f7b',note:'',createdAt:'2026-11-29T08:00:00+08:00'};
  const changes=[{kind:'attempt',id,data:graded},{kind:'checkin',id:c.id,data:c}];
  const p=f.transport.pull({owner,signal});await tick();
  assert.equal(f.requests.at(-1).url,'https://sync.invalid/api/study?sync=native-practice-v2');
  f.release(200,JSON.stringify({syncProtocol:'native-practice-v2',schemaVersion:2,owner,hasProfile:false,profilePolicy:'preserve-local-when-absent',
   changes,nextCursor:null,checkpoint:'n1.'+'A'.repeat(2086)}));
  assert.deepEqual(JSON.parse(JSON.stringify(await p)).changes,changes);
 }finally{f.close();}
});
function rating(rawRating='known') {
 return {commandId:'vocab:command:'+randomUUID(),rawRating,intent:'new',event:{
  type:'review',id:randomUUID(),wordId:'v-document',createdAt:'2026-11-29T02:03:04.005Z',grade:rawRating==='known'?'remembered':'again'}};
}
test('paired ordinary word ratings use the same receiver with an exact native allowlist and exact receipts',async()=>{
 const f=setup(true),signal=new AbortController().signal;
 const receive=f.target.__lanternStudySyncReceive;
 const known=rating(),fuzzy=rating('fuzzy'),forgotten=rating('forgotten');
 const correction={...known,event:{...known.event,id:randomUUID(),type:'review-correction',grade:'again',reviewId:known.event.id,reviewHash:'c'.repeat(64)}};
 const upload=fact=>f.transport.wordRatingUpload(owner,fact,signal);
 const read=(cursor=null)=>f.transport.wordRatingPull(owner,cursor,signal);
 const body=(status,value,headers)=>f.release(status,JSON.stringify(value),headers);
 try {
  assert.deepEqual(Object.keys(f.target.LanternStudySyncHost).sort(),['cancel','drain','requestPractice','requestWordRating']);
  for(const fact of [known,fuzzy,forgotten,correction]){
   const p=upload(fact);await tick();const req=f.requests.at(-1);
   assert.equal(req.url,'https://sync.invalid/api/vocabulary?sync=word-card-v1');
   assert.equal(req.options.header['X-Lantern-Owner'],owner);
   assert.equal(req.options.header.Cookie,'__Host-lantern-session='+'a'.repeat(64));
   assert.equal(req.options.maxRedirects,0);assert.deepEqual(JSON.parse(req.options.extraData),{owner,fact});
   const ack={ok:true,owner,fact};body(200,ack);
   const result=JSON.parse(JSON.stringify(await p));assert.deepEqual(result,{status:200,body:ack});
   assert.ok(!JSON.stringify(result).includes('a'.repeat(64)));
   await tick();
  }
  const cursor='103.64.'+'Q'.repeat(43);
  const first=read();await tick();
  const rows=Array.from({length:64},()=>rating());body(200,{owner,facts:rows,nextCursor:cursor});
  assert.equal((await first).body.nextCursor,cursor);await tick();
  const last=read(cursor);await tick();assert.equal(f.requests.at(-1).url,'https://sync.invalid/api/vocabulary?sync=word-card-v1&cursor='+cursor);
  assert.equal(f.requests.at(-1).options.extraData,undefined);
  body(200,{owner,facts:[correction],nextCursor:null});assert.equal((await last).body.facts[0].event.reviewId,known.event.id);await tick();
  for(const invalid of [{ok:true},{ok:true,owner,fact:{...known,intent:'due-review'}},
      {ok:true,owner,fact:{...known,event:{...known.event,createdAt:forgotten.event.createdAt.replace('29','28')}}},
      {ok:true,owner,fact:known,token:'unexpected'}]){
   const p=upload(known);await tick();body(200,invalid);await assert.rejects(p);await tick();
  }
  for(const [status,code] of [[401,'unauthenticated'],[409,'review-required'],[409,'event-payload-conflict'],[409,'owner-mismatch'],[422,'invalid-word-fact']]){
   const p=upload(known);await tick();body(status,{code});
   assert.deepEqual(JSON.parse(JSON.stringify(await p)),{status,body:{code}});await tick();
  }
  for(const [status,payload,headers] of [[200,{owner,facts:[{...known,token:'unexpected'}],nextCursor:null}],
     [200,{owner:owner+'x',facts:[],nextCursor:null}],[409,{code:'event-payload-conflict',detail:'private'}],
     [200,{owner,facts:[],nextCursor:null},{'content-type':'application/json','set-cookie':'synthetic'}]]){
   const p=read();await tick();body(status,payload,headers);await assert.rejects(p);await tick();
  }
  for(const [action,fields] of [['upload',{fact:{...known,rawRating:'other'}}],['upload',{wire:{type:'profile'}}],
    ['pull',{cursor:'/api/auth/session'}],['pull',{cursor:null,url:'/unapproved'}]]){
   const count=f.calls();f.host.requestWordRating(JSON.stringify({id:randomUUID(),owner,action,...fields}));await tick();assert.equal(f.calls(),count);
  }
  const rejected=read();await tick();body(403,{});assert.equal((await rejected).status,401);await tick();
  const unavailable=read();await tick();body(503,{});await assert.rejects(unavailable);await tick();
  assert.deepEqual(f.suspensions,[owner,owner,owner],'only 401, owner-mismatch and 403 suspend the grant');
  assert.equal(f.target.__lanternStudySyncReceive,receive);
 }finally{f.close();}
 const other=setup();try{assert.equal(other.transport.wordRatingPull,undefined);assert.equal(other.transport.wordRatingUpload,undefined);}finally{other.close();}
});

test('ratings share practice admission, drain and account-generation cancellation',async()=>{
 const f=setup(true),aStop=new AbortController();
 try{
  let p=f.transport.wordRatingPull(owner,null,aStop.signal);await tick();
  await assert.rejects(f.transport.pull({owner,signal:aStop.signal}),e=>e.code==='NATIVE_BUSY');
  const drainId=randomUUID();f.host.drain(drainId);assert.deepEqual(f.drains,[]);
  f.release(200,JSON.stringify({owner,facts:[],nextCursor:null}));await p;await tick();assert.deepEqual(f.drains,[drainId]);
  await assert.rejects(f.transport.wordRatingPull(owner,null,aStop.signal),e=>e.code==='NATIVE_BUSY');
  assert.equal(f.host.resumeForOwner(owner),true);
  p=f.transport.wordRatingPull(owner,null,aStop.signal);await tick();f.replaceOwner('usr_'+randomUUID());
  f.release(401,JSON.stringify({code:'unauthenticated'}));await tick();assert.deepEqual(f.suspensions,[]);
  aStop.abort();await assert.rejects(p,/cancelled/);
 }finally{f.close();}
 const g=setup(true),stop=new AbortController();
 try{
  let go;g.holdGate(new Promise(resolve=>{go=resolve;}));
  const p=g.transport.wordRatingUpload(owner,rating(),stop.signal);await tick();
  g.replaceOwner('usr_'+randomUUID());go();await tick();assert.equal(g.calls(),0);
  stop.abort();await assert.rejects(p,/cancelled/);
 }finally{g.close();}
});

test('opt-in handoff bridge shares one owner lease and drain with ordinary practice',async()=>{
 const f=setup(false,true);
 const domain=compile(path.join(root,'lib/domain-command.ts'),{},setTimeout,{TextEncoder});
 const shared=compile(path.join(root,'lib/practice-group-transfer.ts'),{'./request-body':{},'./domain-command':domain});
 const api=compile(path.join(root,'lib/native-practice-group-channel.ts'),{'./practice-group-transfer':shared},setTimeout,{window:f.target});
 const stop=new AbortController();let active=true;
 const channel=api.createNativePracticeGroupChannel(owner,()=>active,stop.signal);
 const device=randomUUID(),source={id:'practice:'+randomUUID(),chainId:randomUUID(),catalogVersion:'practice-v1:'+'a'.repeat(64),
  questionIds:['q1','q2'],unitIds:['question:q1','question:q2'],steps:[0,1].map(()=>({stepId:randomUUID(),attemptId:randomUUID(),
   commandId:'practice-answer:'+randomUUID(),initialSeen:false})),cursor:1,answered:1,startedAt:'2026-11-29T10:00:00.000Z',
  timezone:'Asia/Shanghai',checkinId:randomUUID(),settlementCommandId:'practice-settlement:'+randomUUID(),label:'Reading'};
 const offer={action:'offer',group:source,device,baseRevision:0};
 const claim={action:'claim',groupId:source.id,device,baseRevision:1};
 const groupReply=(body)=>f.release(200,JSON.stringify(body));
 try{
  assert.equal(api.nativePracticeGroupAvailable(),true);
  assert.ok(Object.keys(f.target.LanternStudySyncHost).includes('requestGroup'));
  f.setTrusted(false);
  f.target.LanternStudySyncHost.requestGroup(JSON.stringify({id:randomUUID(),owner,action:'group-list',after:null}));
  f.setTrusted(true);
  f.target.LanternStudySyncHost.requestGroup(JSON.stringify({id:randomUUID(),owner,action:'group-list',after:null,url:'https://other.invalid/'}));
  assert.equal(f.calls(),0);
  const open=channel.list();await tick();
  assert.equal(f.requests[0].url,'https://sync.invalid/api/study?sync=practice-group-v1');
  assert.equal(f.requests[0].options.method,'GET');assert.equal(f.requests[0].options.maxRedirects,0);
  assert.equal(f.requests[0].options.header['X-Lantern-Owner'],owner);
  assert.ok(f.requests[0].options.header.Cookie.startsWith('__Host-lantern-session='));
  const competing=f.transport.pull({owner,signal:stop.signal});
  await assert.rejects(competing,{code:'NATIVE_BUSY'});assert.equal(f.calls(),1);
  groupReply({owner,groups:[{group:source,revision:1,claimedBy:null}],next:null});
  assert.deepEqual(JSON.parse(JSON.stringify(await open)),[{group:source,revision:1,claimedBy:null}]);await tick();
  const pages=channel.list();await tick();
  const beforeNext=f.calls();
  groupReply({owner,groups:[{group:source,revision:1,claimedBy:null}],next:source.id});
  for(let i=0;i<100 && f.calls()===beforeNext;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(f.requests.at(-1).url,'https://sync.invalid/api/study?sync=practice-group-v1&after='+encodeURIComponent(source.id));
  groupReply({owner,groups:[],next:null});assert.equal((await pages).length,1);await tick();
  for(const [wire,claimedBy] of [[offer,null],[claim,device]]){
   const writing=channel.write(wire);await tick();
   const options=f.requests.at(-1).options;
   assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.extraData),{owner,...wire});
   groupReply({ok:true,owner,revision:wire.baseRevision+1,groupId:source.id,claimedBy});
   assert.equal((await writing).claimedBy,claimedBy);await tick();
  }
  for(const unsafe of [{owner:'usr_'+randomUUID(),groups:[],next:null},{owner,groups:[],next:null,token:'bad'}]){
   const reading=channel.list();await tick();groupReply(unsafe);await assert.rejects(reading);await tick();
  }
  const terminal={...offer,baseRevision:2,group:{...source,cursor:2,answered:2}};
  const finish=channel.write(terminal);await tick();assert.deepEqual(JSON.parse(f.requests.at(-1).options.extraData).group,terminal.group);
  groupReply({ok:true,owner,revision:3,groupId:source.id,claimedBy:null});assert.equal((await finish).revision,3);await tick();
  const proof={code:'group-offer-first-conflict',owner,groupId:source.id,device,baseRevision:0,
   groupHash:createHash('sha256').update(JSON.stringify(source)).digest('hex'),conflicts:[{qid:'q2',firstAttemptId:randomUUID()}]};
  const expectProof=async(wire,expected)=>{
   const conflict=channel.write(wire);await tick();f.release(409,JSON.stringify(expected));
   await assert.rejects(conflict,e=>{
    assert.equal(e.code,expected.code);assert.deepEqual(JSON.parse(JSON.stringify(e.proof)),expected);return true;
   });await tick();
  };
  await expectProof(offer,proof);
  const many={...offer,group:{...source,cursor:0,answered:0}};
  const both={...proof,groupHash:createHash('sha256').update(JSON.stringify(many.group)).digest('hex'),
   conflicts:[{qid:'q1',firstAttemptId:randomUUID()},...proof.conflicts]};
  await expectProof(many,both);
  const qids=Array.from({length:200},(_,i)=>'question-'+i+'-'+'x'.repeat(40));
  const max={...offer,group:{...source,questionIds:qids,unitIds:qids.map(q=>'question:'+q),
   steps:qids.map(()=>({stepId:randomUUID(),attemptId:randomUUID(),commandId:'practice-answer:'+randomUUID(),initialSeen:false})),
   cursor:0,answered:0}};
  const maxProof={...proof,groupHash:createHash('sha256').update(JSON.stringify(max.group)).digest('hex'),
   conflicts:qids.map(q=>({qid:q,firstAttemptId:randomUUID()}))};
  assert.ok(Buffer.byteLength(JSON.stringify(maxProof))>8192);
  await expectProof(max,maxProof);
  const first=proof.conflicts[0],other=both.conflicts[0],oldProof={...proof,...first};delete oldProof.conflicts;
  for(const [wire,bad,headers] of [
   [offer,{...proof,owner:'usr_'+randomUUID()}],[offer,{...proof,device:randomUUID()}],[offer,{...proof,baseRevision:1}],
   [offer,{...proof,groupId:'practice:'+randomUUID()}],[offer,{...proof,conflicts:[other]}],[offer,{...proof,conflicts:[]}],
   [offer,{...proof,conflicts:[{...first,qid:'absent'}]}],[offer,{...proof,conflicts:[{...first,firstAttemptId:source.steps[1].attemptId}]}],
   [many,{...both,conflicts:[first,other]}],[many,{...both,conflicts:[first,first]}],
   [many,{...both,conflicts:[other,{...first,firstAttemptId:other.firstAttemptId}]}],
   [many,{...both,conflicts:[other,{...first,extra:'not-allowed'}]}],
   [offer,{...proof,groupHash:'b'.repeat(64)}],[offer,oldProof],[offer,{...proof,extra:'never-forward'}],
   [offer,proof,{'content-type':'application/json','set-cookie':'test'}],[claim,proof]]){
   const request=channel.write(wire);await tick();f.release(409,JSON.stringify(bad),headers);
   await assert.rejects(request,e=>e.code==='group-conflict' && !e.proof);await tick();
  }
  const lostClaim=channel.write(claim);await tick();f.release(409,JSON.stringify({code:'group-revision-conflict'}));
  await assert.rejects(lostClaim,{code:'group-conflict'});await tick();
  const rotated=channel.list();await tick();f.release(200,JSON.stringify({owner,groups:[],next:null}),{'content-type':'application/json','set-cookie':'ignored'});
  await assert.rejects(rotated);await tick();
  const pending=channel.list();await tick();let drained=false;
  f.target.__lanternSyncDrainReceive=()=>{drained=true;};f.host.drain(randomUUID());
  assert.equal(drained,false);f.advanceEpoch();active=false;stop.abort();
  await assert.rejects(pending);groupReply({owner,groups:[],next:null});await tick();
  assert.equal(drained,true);assert.equal(f.target.__lanternPracticeGroupReceive,undefined);
 }finally{stop.abort();f.close();}
});

test('simultaneous opt-ins return group and rating replies to the initiating channel', async()=>{
 const f=setup(true,true), stop=new AbortController();
 const domain=compile(path.join(root,'lib/domain-command.ts'),{},setTimeout,{TextEncoder});
 const shared=compile(path.join(root,'lib/practice-group-transfer.ts'),{'./request-body':{},'./domain-command':domain});
 const api=compile(path.join(root,'lib/native-practice-group-channel.ts'),{'./practice-group-transfer':shared},setTimeout,{window:f.target});
 const channel=api.createNativePracticeGroupChannel(owner,()=>true,stop.signal);
 const studyReceive=f.target.__lanternStudySyncReceive;
 try {
  assert.deepEqual(Object.keys(f.target.LanternStudySyncHost).sort(),['cancel','drain','requestGroup','requestPractice','requestWordRating']);
  const groups=channel.list();
  await tick();
  await assert.rejects(f.transport.wordRatingPull(owner,null,stop.signal),{code:'NATIVE_BUSY'});
  assert.equal(f.calls(),1);
  f.release(200,JSON.stringify({owner,groups:[],next:null}));
  assert.equal((await groups).length,0);
  assert.equal(f.target.__lanternPracticeGroupReceive,undefined);
  await tick();
  const word=f.transport.wordRatingPull(owner,null,stop.signal);
  await tick();
  const groupResponses=[];
  // The native host reports this collision before any group HTTP request starts.
  f.target.__lanternPracticeGroupReceive=reply=>groupResponses.push(reply);
  const busyId=randomUUID();
  f.target.LanternStudySyncHost.requestGroup(JSON.stringify({id:busyId,action:'group-list',owner,after:null}));
  assert.equal(f.calls(),2);
  assert.deepEqual(JSON.parse(JSON.stringify(groupResponses)),[{id:busyId,status:503,body:{code:'busy'}}]);
  delete f.target.__lanternPracticeGroupReceive;
  assert.equal(f.requests[1].url,'https://sync.invalid/api/vocabulary?sync=word-card-v1');
  f.release(200,JSON.stringify({owner,facts:[],nextCursor:null}));
  assert.equal((await word).body.facts.length,0);
  assert.equal(f.target.__lanternStudySyncReceive,studyReceive);
 } finally {stop.abort();f.close();}
});
