import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {buildPwaOfflineCandidate,CANDIDATE_SCOPE} from '../scripts/build-pwa-offline-candidate.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const browserPath='C:/Program Files/Google/Chrome/Application/chrome.exe';
const chrome=await fs.stat(browserPath).then(()=>browserPath,()=>undefined);
async function fixture(){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lantern-pwa-static-')),entryDir=path.join(root,'entry');await fs.mkdir(entryDir);
 const compiled=await build({stdin:{contents:"import {queryStaticCacheStatus,checkStaticCache} from './lib/pwa-cold-offline/static-cache';window.staticStatus=queryStaticCacheStatus;window.staticReady=checkStaticCache;document.querySelector('h1').textContent='Synthetic static shell';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'iife',platform:'browser'});
 const contents={'index.html':Buffer.from('<!doctype html><meta charset="utf-8"><title>Static candidate</title><h1></h1><script src="./entry.js"></script>'),'entry.js':Buffer.from(compiled.outputFiles[0].contents)};
 const files=[];for(const [name,bytes] of Object.entries(contents)){await fs.writeFile(path.join(entryDir,name),bytes);files.push({path:name,bytes:bytes.length,sha256:hash(bytes),contentType:name.endsWith('.html')?'text/html':'text/javascript'});}
 return {root,entryDir,manifest:{schemaVersion:1,entryPath:'index.html',files}};
}

test('explicit candidate rejects changed/missing/unsafe members before output; defaults never publish',async t=>{
 const f=await fixture();t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
 const mutate=fn=>{const m=structuredClone(f.manifest);fn(m);return m;};
 for(const bad of [mutate(m=>m.files[0].sha256='a'.repeat(64)),mutate(m=>m.files[0].path='../index.html'),mutate(m=>m.files[0].path='api/session.html'),mutate(m=>m.files.push({...m.files[0]})),mutate(m=>m.files[0].path='missing.html'),mutate(m=>m.files.pop())]){
  const outDir=path.join(f.root,'rejected');await assert.rejects(buildPwaOfflineCandidate({entryDir:f.entryDir,manifest:bad,outDir}));await assert.rejects(fs.stat(outDir),{code:'ENOENT'});
 }
 const original=await fs.readFile(path.join(f.entryDir,'entry.js')),missing=Buffer.from("import './absent-chunk.js';");
 await fs.writeFile(path.join(f.entryDir,'entry.js'),missing);
 const missingGraph=mutate(m=>Object.assign(m.files[1],{bytes:missing.length,sha256:hash(missing)}));
 await assert.rejects(buildPwaOfflineCandidate({...f,manifest:missingGraph,outDir:path.join(f.root,'missing-graph')}));
 await assert.rejects(fs.stat(path.join(f.root,'missing-graph')),{code:'ENOENT'});await fs.writeFile(path.join(f.entryDir,'entry.js'),original);
 const outDir=path.join(f.root,'out'),output=await buildPwaOfflineCandidate({...f,outDir});assert.equal(output.readyForRelease,false);assert.equal(output.materialsGate,'PENDING');assert.equal(output.scope,CANDIDATE_SCOPE);
 const second=await buildPwaOfflineCandidate({...f,manifest:{...f.manifest,files:[...f.manifest.files].reverse()},outDir:path.join(f.root,'second')});assert.equal(second.manifestDigest,output.manifestDigest);
 await assert.rejects(buildPwaOfflineCandidate({...f,outDir}));
});

test('actual SW cache survives whole-browser cold navigation; changed/missing assets lock readiness and API stays uncached',{timeout:60000},async t=>{
 const f=await fixture(),outDir=path.join(f.root,'out');const built=await buildPwaOfflineCandidate({...f,outDir});
 const requests=[];let corrupt=false;const server=http.createServer(async(req,res)=>{
  requests.push({path:req.url,cookie:req.headers.cookie??null});
  if(req.url==='/api/auth/session'){res.setHeader('Content-Type','application/json');res.end('{"synthetic":true}');return;}
  if(!req.url.startsWith(CANDIDATE_SCOPE)){res.writeHead(404);res.end();return;}
  const name=req.url.slice(CANDIDATE_SCOPE.length)||'index.html';
  if(!/^[A-Za-z0-9._-]+$/.test(name)){res.writeHead(404);res.end();return;}
  try{let bytes=await fs.readFile(path.join(outDir,name));if(corrupt&&name==='entry.js'){if(corrupt==='missing'){res.writeHead(404);res.end();return;}bytes=Buffer.from('broken');}res.setHeader('Content-Type',name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.json')?'application/json':'text/javascript');res.end(bytes);}catch{res.writeHead(404);res.end();}
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,profile=path.join(f.root,'profile');let context;
 t.after(async()=>{await context?.close();await new Promise(resolve=>server.close(()=>resolve()));await fs.rm(f.root,{recursive:true,force:true});});
 const launch=()=>chromium.launchPersistentContext(profile,{executablePath:chrome,headless:true});
 context=await launch();await context.addCookies([{name:'synthetic_session',value:'never-cache',url:origin}]);let page=await context.newPage();await page.goto(origin+CANDIDATE_SCOPE);
 requests.length=0;
 await page.evaluate(async()=>{await navigator.serviceWorker.register('/offline-candidate/sw.js',{scope:'/offline-candidate/'});await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 assert.deepEqual(await page.evaluate(()=>window.staticStatus()),{manifestDigest:built.manifestDigest,resourcesReady:true});
 assert.equal(await page.evaluate(d=>window.staticReady(d),built.manifestDigest),true);assert.equal(await page.evaluate(()=>window.staticReady('0'.repeat(64))),false);
 for(const r of requests.filter(x=>['/offline-candidate/index.html','/offline-candidate/entry.js'].includes(x.path)))assert.equal(r.cookie,null);
 await page.evaluate(()=>fetch('/api/auth/session',{credentials:'same-origin'}).then(r=>r.json()));
 const keys=await page.evaluate(async()=>{const result=[];for(const name of await caches.keys())for(const r of await(await caches.open(name)).keys())result.push(new URL(r.url).pathname);return result;});
 assert.deepEqual(keys.sort(),['/offline-candidate/entry.js','/offline-candidate/index.html']);
 for(const mode of ['corrupt','missing']){
  corrupt=mode;const badContext=await chromium.launchPersistentContext(path.join(f.root,mode),{executablePath:chrome,headless:true});
  try{const badPage=await badContext.newPage();await badPage.goto(origin+CANDIDATE_SCOPE);
   const state=await badPage.evaluate(async()=>{const registration=await navigator.serviceWorker.register('/offline-candidate/sw.js',{scope:'/offline-candidate/'});const worker=registration.installing;return await new Promise(resolve=>{if(!worker||worker.state==='redundant')return resolve('redundant');worker.addEventListener('statechange',()=>{if(worker.state==='redundant'||worker.state==='activated')resolve(worker.state);});});});
   assert.equal(state,'redundant');assert.deepEqual(await badPage.evaluate(()=>caches.keys()),[]);
  }finally{await badContext.close();corrupt=false;}
 }
 await context.close();context=null;await new Promise(resolve=>server.close(resolve));
 context=await launch();page=await context.newPage();const response=await page.goto(origin+CANDIDATE_SCOPE);assert.equal(response.status(),200);await page.waitForFunction(()=>typeof window.staticStatus==='function');
 assert.equal(await page.locator('h1').textContent(),'Synthetic static shell');assert.equal((await page.evaluate(()=>window.staticStatus())).resourcesReady,true);
 assert.equal(await page.evaluate(()=>fetch('/api/auth/session').then(()=>true,()=>false)),false);
 await page.evaluate(async d=>{const cache=await caches.open('lantern-pwa-static-v1:'+d);await cache.put('/offline-candidate/entry.js',new Response('broken',{headers:{'Content-Type':'text/javascript'}}));},built.manifestDigest);
 assert.equal((await page.evaluate(()=>window.staticStatus())).resourcesReady,false);
 assert.equal((await page.reload()).status(),503);
 // The message transport remains usable from the same scope even when the
 // rejected navigation contains no application JS.
 const status=await page.evaluate(()=>new Promise(resolve=>{const c=new MessageChannel();c.port1.onmessage=e=>resolve(e.data);navigator.serviceWorker.controller.postMessage({type:'lantern:pwa-static-status'},[c.port2]);}));assert.equal(status.resourcesReady,false);
 await page.evaluate(async d=>{await(await caches.open('lantern-pwa-static-v1:'+d)).delete('/offline-candidate/index.html');},built.manifestDigest);
 assert.equal((await page.reload()).status(),503);
});
