'use strict';
// Two actual worker versions and Chromium tabs, on a fresh loopback origin.
// No production registration, content endpoint, user data or hosted deployment.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {chromium}=require('playwright'),ts=require('typescript');
const ROOT=path.resolve(__dirname,'../..'),OUT=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-web-update-coordinator-')),COMMIT_ONLY=process.argv.includes('--commit-race-only');
const sha=b=>createHash('sha256').update(b).digest('hex');
const core=ts.transpileModule(fs.readFileSync(path.join(ROOT,'lib/web-update-coordinator.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
function app(version){return `import {openWebUpdateStore,createWebUpdateCoordinator,WEB_UPDATE_PROTOCOL} from '/versions/${version}/core.js';
const version=${JSON.stringify(version)},protocol=WEB_UPDATE_PROTOCOL;
const rpc=(worker,data,timeout=8000)=>new Promise((resolve,reject)=>{if(!worker)return reject(Error('no-waiting-worker'));const c=new MessageChannel(),timer=setTimeout(()=>reject(Error('worker-timeout')),timeout);c.port1.onmessage=e=>{clearTimeout(timer);e.data.ok?resolve(e.data.value):reject(Error(e.data.error));};worker.postMessage(data,[c.port2]);});
navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='census')e.ports[0]?.postMessage({protocol,version});if(e.data?.type==='authorized')window.authorized=e.data;});
const registration=await navigator.serviceWorker.getRegistration();
if(!navigator.serviceWorker.controller){document.body.textContent='uncontrolled';window.booted=true;}
else {
 const info=await rpc(navigator.serviceWorker.controller,{type:'identity'});let store=await openWebUpdateStore(indexedDB,'lantern-web-update-browser');
 const scope={owner:'synthetic-a',epoch:'1'};
 const bridge={verifyCandidate:c=>rpc(registration.waiting,{type:'verify',candidate:c}),clients:()=>rpc(registration.waiting,{type:'clients'}),activate:ticket=>rpc(registration.waiting,{type:'activate',ticket},window.activateTimeoutMs??8000)};
 const make=()=>createWebUpdateCoordinator({enabled:true,store,client:{id:info.id,version,protocol},scope,bridge,reload(){sessionStorage.setItem('reloadCount',String(Number(sessionStorage.getItem('reloadCount')||0)+1));location.replace('/versions/b/index.html');}});let c=make();
 const started=performance.now();for(;;){try{await c.join();break;}catch(e){if(e.message!=='update-activation-pending'||performance.now()-started>8000)throw e;await new Promise(r=>requestAnimationFrame(r));}}
 await c.setBlockers([]);window.coordinator=c;window.ledger=()=>store.transact(s=>structuredClone(s));window.currentVersion=version;
 window.controllerFacts=[];navigator.serviceWorker.addEventListener('controllerchange',async()=>{const next=await rpc(navigator.serviceWorker.controller,{type:'identity'});const fact={version:next.version,handled:false};window.controllerFacts.push(fact);fact.reload=await c.controllerChanged(next.version);fact.handled=true;});
 window.workerControl=data=>rpc(registration.waiting,data);
 window.reopenCoordination=async()=>{store.close();store=await openWebUpdateStore(indexedDB,'lantern-web-update-browser');c=make();window.coordinator=c;};
 window.beginSave=async()=>{await c.setBlockers(['saving']);window.saving=true;};
 window.finishSave=async()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('synthetic-learning',1);r.onupgradeneeded=()=>r.result.createObjectStore('facts');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});await new Promise((resolve,reject)=>{const tx=db.transaction('facts','readwrite');tx.objectStore('facts').add({id:'answer-one',choice:2},'answer-one');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();await c.setBlockers([]);window.saving=false;};
 window.readFacts=async()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('synthetic-learning',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const rows=await new Promise((resolve,reject)=>{const r=db.transaction('facts').objectStore('facts').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();return rows;};
 document.querySelector('#update').onclick=()=>c.requestUpdate(window.candidate).catch(e=>window.lastError=e.message);
 document.querySelector('#version').textContent=version;window.booted=true;
}
`;}
const files=new Map(),manifests=new Map();
for(const version of ['a','b','bad']){
 const root='/versions/'+version;
 const members=[[root+'/core.js',core,'text/javascript'],[root+'/app.js',app(version),'text/javascript'],[root+'/index.html',`<!doctype html><meta charset="utf-8"><p id="version"></p><button id="update">刷新更新</button><script type="module" src="${root}/app.js"></script>`,'text/html'],[root+'/marker.txt','immutable '+version,'text/plain']];
 const manifest={version,assets:members.map(([url,body,type])=>({url,bytes:Buffer.byteLength(body),sha256:version==='bad'?'0'.repeat(64):sha(body),type}))};
 const body=JSON.stringify(manifest);manifests.set(version,{body,digest:sha(body)});for(const [url,body,type] of members)files.set(url,{body,type});files.set(root+'/manifest.json',{body,type:'application/json'});
}
function worker(version){return `import {openWebUpdateStore,authorizeWebUpdate} from '/versions/${version}/core.js';
const V=${JSON.stringify(version)},DIGEST=${JSON.stringify(manifests.get(version).digest)},CACHE='synthetic-public-'+V;
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
let manifest,holdActivation=false,dropActivationReply=false,activationGate,releaseActivation;
async function verify(network){const cache=await caches.open(CACHE),url='/versions/'+V+'/manifest.json';const r=network?await fetch(url,{cache:'no-store'}):await cache.match(url);if(!r||!r.ok)throw Error('missing-manifest');const bytes=await r.arrayBuffer();if(await hash(bytes)!==DIGEST)throw Error('bad-manifest');const m=JSON.parse(new TextDecoder().decode(bytes));if(m.version!==V||m.assets.length!==4)throw Error('bad-identity');
 for(const a of m.assets){if(!a.url.startsWith('/versions/'+V+'/'))throw Error('outside-version');const r=network?await fetch(a.url,{cache:'no-store'}):await cache.match(a.url);if(!r||!r.ok)throw Error('missing-resource');const bytes=await r.arrayBuffer();if(bytes.byteLength!==a.bytes||await hash(bytes)!==a.sha256)throw Error('bad-resource');if(network)await cache.put(a.url,new Response(bytes,{headers:{'Content-Type':a.type}}));}
 if(network)await cache.put(url,new Response(bytes,{headers:{'Content-Type':'application/json'}}));manifest=m;return true;}
self.addEventListener('install',e=>e.waitUntil(verify(true)));
self.addEventListener('activate',e=>{if(V==='a')e.waitUntil(self.clients.claim());});
async function census(){const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});return Promise.all(clients.map(c=>new Promise(resolve=>{const p=new MessageChannel(),timer=setTimeout(()=>resolve({id:c.id,version:'unknown',protocol:''}),1000);p.port1.onmessage=e=>{clearTimeout(timer);resolve({id:c.id,version:e.data.version,protocol:e.data.protocol});};c.postMessage({type:'census'},[p.port2]);})));}
self.addEventListener('message',e=>e.waitUntil((async()=>{const reply=value=>e.ports[0]?.postMessage({ok:true,value});try{switch(e.data.type){
 case 'identity':reply({id:e.source.id,version:V});break;
 case 'clients':reply(await census());break;
 case 'verify':if(e.data.candidate.version!==V||e.data.candidate.digest!==DIGEST)throw Error('wrong-candidate');reply(await verify(false));break;
 case 'test-hold':holdActivation=true;dropActivationReply=e.data.dropReply===true;activationGate=new Promise(resolve=>{releaseActivation=resolve;});reply(true);break;
 case 'test-release':releaseActivation?.();reply(true);break;
 case 'activate':{await verify(false);if(e.data.ticket.candidate.version!==V||e.data.ticket.candidate.digest!==DIGEST)throw Error('wrong-ticket');const store=await openWebUpdateStore(indexedDB,'lantern-web-update-browser');try{await authorizeWebUpdate(store,e.data.ticket,await census());if(holdActivation){e.source.postMessage({type:'authorized',ticketId:e.data.ticket.id});await activationGate;}await self.skipWaiting();if(!dropActivationReply)reply(true);}finally{store.close();}break;}
 default:throw Error('unknown-operation');}}catch(error){e.ports[0]?.postMessage({ok:false,error:error.message});}})()));
self.addEventListener('fetch',e=>{const url=new URL(e.request.url);if(url.origin!==location.origin||e.request.method!=='GET'||!url.pathname.startsWith('/versions/')||url.search)return;e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request)));});`;
}
async function main(){
 let served='a',browser;const report={scope:'Actual compiled coordinator; synthetic immutable bundles and localhost workers. No Hosted/App registration or public-content approval.',checks:[],errors:[]};
 const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://local');let file=files.get(u.pathname);if(u.pathname==='/update-worker.js')file={body:worker(served),type:'text/javascript'};if(u.pathname==='/setup'||u.pathname==='/legacy')file={body:'<!doctype html><title>isolated setup</title>',type:'text/html'};if(!file){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':file.type,'Cache-Control':u.pathname.startsWith('/versions/')?'public,max-age=31536000,immutable':'no-store'});res.end(file.body);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 try{
  const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);assert(chrome);
  browser=await chromium.launch({headless:true,executablePath:chrome,args:['--no-proxy-server']});
  if(!COMMIT_ONLY){const context=await browser.newContext();
  context.on('page',p=>p.on('pageerror',e=>report.errors.push(e.message)));
  const a=await context.newPage();await a.goto(origin+'/setup');await a.evaluate(async()=>{await navigator.serviceWorker.register('/update-worker.js',{type:'module',updateViaCache:'none'});await navigator.serviceWorker.ready;});
  await a.goto(origin+'/versions/a/index.html');await a.waitForFunction(()=>window.booted&&window.coordinator);
  const b=await context.newPage();await b.goto(origin+'/versions/a/index.html');await b.waitForFunction(()=>window.booted&&window.coordinator);
  await b.evaluate(()=>window.beginSave());served='b';await a.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();});
  await a.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();if(!r.waiting)await new Promise((resolve,reject)=>{const w=r.installing;if(!w)return reject(Error('no-update'));const ready=()=>{if(w.state==='installed')resolve();else if(w.state==='redundant')reject(Error('failed-install'));};w.addEventListener('statechange',ready);ready();});});
  const candidate={version:'b',digest:manifests.get('b').digest};await a.evaluate(c=>{window.candidate=c;},candidate);
  await a.getByRole('button',{name:'刷新更新'}).click();await a.waitForFunction(()=>window.lastError==='update-activity-pending');
  assert.equal(await a.evaluate(()=>window.currentVersion),'a');assert.equal(await b.evaluate(()=>window.currentVersion),'a');
  assert.equal(await a.evaluate(()=>sessionStorage.getItem('reloadCount')),null);report.checks.push('actual waiting worker stays waiting while another tab is saving');
  await b.evaluate(()=>window.finishSave());
  const legacy=await context.newPage();await legacy.goto(origin+'/legacy');await a.evaluate(()=>{window.lastError=null;});
  await a.getByRole('button',{name:'刷新更新'}).click();await a.waitForFunction(()=>window.lastError==='update-client-unmanaged');await legacy.close();
  report.checks.push('actual window census includes and blocks a legacy tab');
  await a.getByRole('button',{name:'刷新更新'}).click();await Promise.all([a.waitForURL('**/versions/b/index.html'),b.waitForURL('**/versions/b/index.html')]);
  await Promise.all([a.waitForFunction(()=>window.booted&&window.coordinator),b.waitForFunction(()=>window.booted&&window.coordinator)]);
  assert.equal(await a.evaluate(()=>sessionStorage.getItem('reloadCount')),'1');assert.equal(await b.evaluate(()=>sessionStorage.getItem('reloadCount')),'1');
  assert.deepEqual(await a.evaluate(()=>window.readFacts()),[{id:'answer-one',choice:2}]);report.checks.push('save completes once; both pages actually navigate to complete version b exactly once');
  await context.setOffline(true);assert.equal(await a.evaluate(async()=>await(await fetch('/versions/a/marker.txt')).text()),'immutable a');assert.equal(await b.evaluate(async()=>await(await fetch('/versions/b/marker.txt')).text()),'immutable b');
  report.checks.push('version a and b exact resources remain available offline; no cache or learning-store deletion');await context.setOffline(false);
  served='bad';await a.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();const w=r.installing;if(w)await new Promise(resolve=>{if(w.state==='redundant')return resolve();w.addEventListener('statechange',()=>{if(w.state==='redundant')resolve();});});});
  assert.equal(await a.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting),false);assert.equal(await a.evaluate(()=>window.currentVersion),'b');
  report.checks.push('corrupt actual next bundle fails install; current b and saved fact remain');
  await context.close();}
  report.commitScenarios=[];
  for(const loseAck of [false,true]){
   served='a';const context=await browser.newContext();context.on('page',p=>p.on('pageerror',e=>report.errors.push(e.message)));
   try{
    const a=await context.newPage();await a.goto(origin+'/setup');await a.evaluate(async()=>{await navigator.serviceWorker.register('/update-worker.js',{type:'module',updateViaCache:'none'});await navigator.serviceWorker.ready;});
    await a.goto(origin+'/versions/a/index.html');await a.waitForFunction(()=>window.booted&&window.coordinator);
    const b=await context.newPage();await b.goto(origin+'/versions/a/index.html');await b.waitForFunction(()=>window.booted&&window.coordinator);
    await b.evaluate(async()=>{await window.beginSave();await window.finishSave();});const facts=await a.evaluate(()=>window.readFacts());
    served='b';await a.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();});
    await a.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();if(!r.waiting)await new Promise((resolve,reject)=>{const w=r.installing;if(!w)return reject(Error('no-update'));const ready=()=>{if(w.state==='installed')resolve();else if(w.state==='redundant')reject(Error('failed-install'));};w.addEventListener('statechange',ready);ready();});});
    await a.evaluate(async({candidate,loseAck})=>{window.candidate=candidate;if(loseAck)window.activateTimeoutMs=1200;await window.workerControl({type:'test-hold',dropReply:loseAck});},{candidate:{version:'b',digest:manifests.get('b').digest},loseAck});
    await a.getByRole('button',{name:'刷新更新'}).click();await a.waitForFunction(()=>window.authorized);
    const committed=await a.evaluate(()=>window.ledger());assert.equal(committed.ticket.phase,'committed');assert.equal(committed.ticket.id,await a.evaluate(()=>window.authorized.ticketId));
    if(loseAck){await a.waitForFunction(()=>window.lastError==='worker-timeout');await a.evaluate(()=>window.reopenCoordination());assert.deepEqual(await a.evaluate(()=>window.ledger()),committed);assert.equal(await a.evaluate(()=>window.coordinator.join().then(()=>null,e=>e.message)),'update-activation-pending');}
    await a.evaluate(()=>window.coordinator.later());assert.equal(await a.evaluate(()=>window.coordinator.state),'awaiting-controller');
    for(const page of [a,b]){assert.equal(await page.evaluate(()=>window.beginSave().then(()=>null,e=>e.message)),'update-activation-pending');assert.equal(await page.evaluate(()=>Boolean(window.saving)),false);}
    assert.deepEqual(await a.evaluate(()=>window.readFacts()),facts);const cancelled=await a.evaluate(()=>window.ledger());assert.equal(cancelled.ticket.phase,'committed');assert.equal(cancelled.ticket.reloadCancelled.length,1);
    await a.evaluate(()=>window.workerControl({type:'test-release'}));
    await a.waitForFunction(()=>window.controllerFacts.some(f=>f.version==='b'&&f.handled));await b.waitForURL('**/versions/b/index.html');await b.waitForFunction(()=>window.booted&&window.coordinator);
    assert.equal(await a.evaluate(()=>window.currentVersion),'a');assert.equal(new URL(a.url()).pathname,'/versions/a/index.html');assert.equal(await a.evaluate(()=>sessionStorage.getItem('reloadCount')),null);assert.equal(await b.evaluate(()=>sessionStorage.getItem('reloadCount')),'1');
    const actualControllers=await a.evaluate(()=>window.controllerFacts);assert.deepEqual(actualControllers,[{version:'b',handled:true,reload:false}]);
    await a.evaluate(()=>window.beginSave());assert.equal(await a.evaluate(()=>window.saving),true);await a.evaluate(()=>window.coordinator.setBlockers([]));
    assert.deepEqual(await a.evaluate(()=>window.readFacts()),facts);await context.setOffline(true);assert.equal(await a.evaluate(async()=>await(await fetch('/versions/a/marker.txt')).text()),'immutable a');await context.setOffline(false);
    report.commitScenarios.push({loseAck,committed,cancelled,actualControllers,facts,requestHandleIsNotAnAck:true,registrationVersion:'b',cancelledPageVersion:'a',reloadCounts:[0,1]});
    report.checks.push(loseAck?'committed ACK loss and reopened IDB retain fence until actual controller; cancellation never admits saving early':'authorize then cancel fences both live pages until actual controller; cancelled page does not reload');
   }finally{await context.close();}
  }
  assert.deepEqual(report.errors,[]);report.status='PASS';report.sourceSha256=sha(fs.readFileSync(path.join(ROOT,'lib/web-update-coordinator.ts')));
 }catch(e){report.status='FAIL';report.failure=e.stack;throw e;}
 finally{fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2));await browser?.close();await new Promise(r=>server.close(r));console.log(path.join(OUT,'report.json'));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
