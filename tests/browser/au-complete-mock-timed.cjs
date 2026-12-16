'use strict';
// Natural wall-clock endurance of the actual MockExam React page and IndexedDB.
// No virtual clock, time injection, audio seek, personal profile, phone or network service.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');
const esbuild = require('esbuild');
const ROOT = path.resolve(__dirname, '../..');
const OWNER = 'synthetic-au-natural-a';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const pin = file => ({path:file, bytes:fs.statSync(file).size, sha256:sha(fs.readFileSync(file))});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let page, browser, server, out;
const report = {status:'PREPARING', processId:process.pid, startedAt:new Date().toISOString(),
  scope:'Actual MockExam/ExamRepository/HTMLAudio in isolated Chromium; synthetic owner access seam; natural 1x wall clock',
  limits:['No human hearing/accent/material approval', 'Not ArkWeb/phone acceptance', 'Synthetic access context, no production authentication', 'Automated preflight acknowledgement is only a test prerequisite, not human attestation'],
  errors:[], blockedExternal:[], steps:[], checkpoints:[], mediaEvents:[], assertions:[]};
function write(name, value) {fs.writeFileSync(path.join(out, name), JSON.stringify(value,null,2)+'\n');}
function checkpoint(label, value) {const row={label, observedAt:new Date().toISOString(), ...value}; report.checkpoints.push(row); fs.appendFileSync(path.join(out,'progress.jsonl'),JSON.stringify(row)+'\n'); write('report.json',report); console.log(JSON.stringify(row));}
async function eventually(fn, message, timeout=30000) {const end=Date.now()+timeout; let last; do {try {const value=await fn();if(value)return value;}catch(e){last=e;} await sleep(200);}while(Date.now()<end);throw Error(message+(last?' : '+last.message:''));}
async function stored() {return page.evaluate(()=>new Promise((resolve,reject)=>{const open=indexedDB.open('lantern-private-exams-v1');open.onupgradeneeded=()=>{open.transaction.abort();reject(Error('database absent'));};open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction(['attempts','catalog'],'readonly'),ar=tx.objectStore('attempts').getAll(),cr=tx.objectStore('catalog').getAll();tx.oncomplete=()=>{db.close();resolve({attempts:ar.result,catalog:cr.result.map(x=>({key:x.key,id:x.id,version:x.version,fingerprint:x.fingerprint,ownerId:x.ownerId}))});};tx.onerror=()=>{db.close();reject(tx.error);};};}));}
async function attempt() {const s=await stored();assert.equal(s.attempts.length,1);return s.attempts[0].attempt;}
async function snapshot() {const a=await attempt();return {attempt:a, audio:await page.locator('.mock-audio audio').evaluate(e=>({duration:e.duration,currentTime:e.currentTime,playbackRate:e.playbackRate,paused:e.paused,ended:e.ended,readyState:e.readyState,error:e.error?.code??null})),timer:await page.getByRole('timer').textContent().catch(()=>null),question:await page.locator('article.mock-paper-content').getAttribute('aria-label').catch(()=>null)};}
async function gotoQuestion(number) {const details=page.locator('.mock-answer-card details');if(!await details.evaluate(e=>e.open))await details.locator('summary').click();await page.getByRole('button',{name:new RegExp('^第 '+number+' 题，')}).click();await page.getByRole('article',{name:'第 '+number+' 题',exact:true}).waitFor();}
async function answer(number, choice) {const article=page.getByRole('article',{name:'第 '+number+' 题',exact:true});await article.getByRole('radio').nth(choice).click();await eventually(async()=>{const a=await attempt();return a.answers[number]?.choice===choice;},'answer not durably saved');}
async function verifyQuestion(candidate, number, screenshot=false) {
  await gotoQuestion(number); const q=candidate.questions.find(q=>q.number===number),g=candidate.groups.find(g=>g.id===q.groupId);
  const article=page.getByRole('article',{name:'第 '+number+' 题',exact:true});
  assert.equal((await article.locator('.mock-prompt').textContent()).trim(),q.prompt||'Question '+number);
  const passages=await article.locator('.mock-passage').allTextContents();assert.deepEqual(passages,g.passages.filter(x=>x.trim()));
  const imgs=article.locator('.mock-scan img');await eventually(async()=>await imgs.count()===g.imageIds.length,'question image leases not ready');
  const imageRows=[];
  for(let i=0;i<g.imageIds.length;i++){await eventually(()=>imgs.nth(i).evaluate(e=>e.complete&&e.naturalWidth>0),'question image not decoded');const actual=await imgs.nth(i).evaluate(async e=>{const b=await(await fetch(e.currentSrc)).arrayBuffer();return {bytes:b.byteLength,sha256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).map(v=>v.toString(16).padStart(2,'0')).join(''),width:e.naturalWidth,height:e.naturalHeight};});const source=candidate.assets.find(a=>a.id===g.imageIds[i]);assert.equal(actual.sha256,sha(Buffer.from(source.base64,'base64')));imageRows.push({id:source.id,...actual});}
  const row={number,groupId:g.id,passagesMatch:true,images:imageRows};report.steps.push({pageMaterial:row});if(screenshot)await page.screenshot({path:path.join(out,'question-'+number+'.png'),fullPage:true});return row;
}
async function main() {
  const declaration=path.resolve(process.argv[2]);out=path.resolve(process.argv[3]);
  assert.ok(!fs.existsSync(out),'output must be a new directory');fs.mkdirSync(out,{recursive:true});
  const d=json(declaration),candidatePath=d.candidate.input.path;assert.equal(pin(candidatePath).sha256,d.candidate.input.sha256);
  const candidate=json(candidatePath);assert.equal(candidate.id,'original-mock-a');assert.equal(candidate.version,2);assert.equal(candidate.listeningDurationMs,2656000);assert.equal(candidate.questions.length,200);
  report.input=pin(candidatePath);report.declaration=pin(declaration);report.harness=pin(__filename);
  const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import './app/globals.css';import './app/learn/mock-exam.css';import './app/learn/ui-theme.css';import MockExam from './app/learn/mock-exam';import {LearningAccessContext} from './lib/learning-access';const owner=${JSON.stringify(OWNER)};const access={owner,canAccess:()=>true,assertAccess:()=>true};createRoot(document.getElementById('root')).render(<LearningAccessContext.Provider value={access}><main className="mock-shell"><MockExam ownerId={owner} cloudEnabled={false} onClose={()=>{document.title='Exam closed'}}/></main></LearningAccessContext.Provider>);`;
  const build=await esbuild.build({stdin:{contents:entry,resolveDir:ROOT,loader:'tsx',sourcefile:'au-natural-entry.tsx'},bundle:true,platform:'browser',format:'iife',jsx:'automatic',conditions:['style'],external:['/images/*'],define:{'process.env.NODE_ENV':'"production"'},outfile:path.join(out,'app.js'),metafile:true,tsconfig:path.join(ROOT,'tsconfig.json'),logLevel:'warning'});
  report.sourceFiles=Object.keys(build.metafile.inputs).filter(x=>!x.includes('node_modules')&&!x.includes('au-natural-entry')).map(x=>pin(path.resolve(ROOT,x)));write('report.json',report);
  server=http.createServer((req,res)=>{const route=new URL(req.url,'http://localhost').pathname;const file=route==='/app.js'?'app.js':route==='/app.css'?'app.css':null;if(route==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script src="/app.js"></script></body></html>');}if(file){res.writeHead(200,{'Content-Type':file.endsWith('css')?'text/css':'text/javascript'});return fs.createReadStream(path.join(out,file)).pipe(res);}res.writeHead(404);res.end();});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;report.origin=origin;
  browser=await chromium.launch({headless:true,args:['--autoplay-policy=no-user-gesture-required','--mute-audio','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  const context=await browser.newContext({viewport:{width:1000,height:900},locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();report.blockedExternal.push(route.request().url());return route.abort();});
  page=await context.newPage();page.setDefaultTimeout(30000);page.on('pageerror',e=>{report.errors.push(e.message);checkpoint('PAGE_ERROR',{error:e.message});});
  await page.exposeFunction('captureMediaEvent',event=>{report.mediaEvents.push(event);fs.appendFileSync(path.join(out,'media-events.jsonl'),JSON.stringify(event)+'\n');});
  await page.addInitScript(()=>{for(const type of ['play','playing','pause','ended','seeking','seeked','ratechange','error','waiting','loadedmetadata'])document.addEventListener(type,e=>{if(e.target instanceof HTMLAudioElement)window.captureMediaEvent({type,at:Date.now(),currentTime:e.target.currentTime,rate:e.target.playbackRate,duration:Number.isFinite(e.target.duration)?e.target.duration:null,paused:e.target.paused,ended:e.target.ended});},true);});
  await page.goto(origin);await page.getByRole('button',{name:'导入题包 JSON',exact:true}).waitFor();
  await page.getByLabel('选择题包 JSON',{exact:true}).setInputFiles(candidatePath);
  const card=page.locator('.mock-catalog article').filter({has:page.getByRole('heading',{name:candidate.title,exact:true})});await card.waitFor({timeout:120000});
  await card.getByRole('button',{name:'音频预检与新考试',exact:true}).click();
  await page.getByText('全部题图已通过本机解码预检。',{exact:true}).waitFor();
  const audio=page.locator('.mock-audio audio');await eventually(()=>audio.evaluate(a=>a.readyState>=2&&!a.error&&a.duration>2655&&a.duration<2656),'actual master metadata unavailable');
  const box=await audio.boundingBox();assert.ok(box&&box.width>50&&box.height>20);await audio.click({position:{x:25,y:box.height/2}});
  await eventually(()=>audio.evaluate(a=>!a.paused&&a.currentTime>0),'native preview click failed');
  await page.getByRole('checkbox').check();report.steps.push({preflight:{allImagesDecoded:true,realDuration:await audio.evaluate(a=>a.duration),acknowledgement:'Automated synthetic prerequisite only; human NOT_RUN'}});
  await page.getByRole('button',{name:'开始新考试 · 立即计时',exact:true}).click();
  await eventually(async()=>{try{return (await attempt()).status==='listening';}catch{return false;}},'real start failed');
  const initial=await attempt();assert.equal(initial.listeningDeadline-initial.startedAt,2656000);assert.equal(initial.readingDeadline-initial.listeningDeadline,4500000);
  report.initialAttempt=initial;report.monotonicStartNs=process.hrtime.bigint().toString();report.status='RUNNING_NATURAL_LISTENING';checkpoint('NATURAL_START',{attemptId:initial.id,startedAt:initial.startedAt,listeningDeadline:initial.listeningDeadline,readingDeadline:initial.readingDeadline});
  await eventually(()=>audio.evaluate(a=>!a.paused&&a.playbackRate===1),'complete track did not start');
  for(const n of [1,2,3,4,5,6,41,53,65,71,77])await verifyQuestion(candidate,n,[1,41,77].includes(n));
  await gotoQuestion(1);await answer(1,0);report.savedListeningAnswer=(await attempt()).answers['1'];await gotoQuestion(100);
  let progressAt=0,readingReloaded=false;
  while(true){
    const now=Date.now(),s=await snapshot();assert.equal(s.attempt.id,initial.id);assert.equal(s.attempt.startedAt,initial.startedAt);assert.equal(s.attempt.listeningDeadline,initial.listeningDeadline);assert.equal(s.attempt.readingDeadline,initial.readingDeadline);assert.equal(s.attempt.clockRollback,false);assert.equal(s.audio.playbackRate,1);assert.equal(s.audio.error,null);
    if(s.attempt.status==='listening'){assert.ok(now<initial.listeningDeadline+5000);if(s.audio.paused&&!s.audio.ended)throw Error('complete audio paused during natural listening');const drift=Math.abs(s.audio.currentTime-(now-initial.startedAt)/1000);assert.ok(drift<3,'audio drift exceeds 3s: '+drift);}
    if(now-progressAt>=300000){checkpoint('NATURAL_PROGRESS',s);progressAt=now;}
    if(s.attempt.status==='reading'&&!readingReloaded){
      assert.ok(now>=initial.listeningDeadline);assert.equal(s.attempt.activeQuestion,101);assert.ok(report.mediaEvents.some(e=>e.type==='ended'&&e.at>=initial.startedAt),'complete audio end event missing');
      report.status='RUNNING_NATURAL_READING';checkpoint('NATURAL_Q101',s);await page.screenshot({path:path.join(out,'natural-q101.png'),fullPage:true});
      await answer(101,1);const before=await attempt();await page.reload();const resume=page.getByRole('button',{name:'继续考试',exact:true});await resume.waitFor();await resume.click();await page.getByRole('article',{name:'第 101 题',exact:true}).waitFor();
      const after=await attempt();for(const k of ['id','ownerId','examId','examVersion','startedAt','listeningDeadline','readingDeadline'])assert.deepEqual(after[k],before[k]);assert.deepEqual(after.answers,before.answers);readingReloaded=true;report.readingReload={before,after,observedAt:new Date().toISOString()};checkpoint('REAL_RELOAD_PRESERVED_DEADLINES',{id:after.id,answers:after.answers,listeningDeadline:after.listeningDeadline,readingDeadline:after.readingDeadline});
      for(const n of [101,131,147,176,200])await verifyQuestion(candidate,n,[131,176].includes(n));await gotoQuestion(101);
    }
    if(s.attempt.status==='submitted'){
      assert.ok(readingReloaded);assert.equal(s.attempt.submittedReason,'timeout');assert.equal(s.attempt.submittedAt,initial.readingDeadline);assert.ok(Date.now()>=initial.readingDeadline);assert.deepEqual(s.attempt.answers['1'],report.savedListeningAnswer);
      await page.getByRole('heading',{name:'这一次，已交卷并保存。',exact:true}).waitFor();const final=await stored();assert.ok(final.attempts[0].result);assert.equal(final.attempts[0].result.total,200);assert.equal(final.attempts[0].result.unanswered,198);assert.equal(report.errors.length,0);assert.equal(report.blockedExternal.length,0);
      report.finalStorage=final;report.resultText=await page.locator('.mock-results').innerText();report.naturalElapsedMs=Number((process.hrtime.bigint()-BigInt(report.monotonicStartNs))/1000000n);assert.ok(report.naturalElapsedMs>=7156000-3000);report.status='PASS_REAL_PAGE_NATURAL_TIMING_HUMAN_PENDING';report.completedAt=new Date().toISOString();await page.screenshot({path:path.join(out,'natural-submitted.png'),fullPage:true});checkpoint('NATURAL_COMPLETE',s);break;
    }
    await sleep(Math.min(30000,Math.max(500,(s.attempt.status==='listening'?initial.listeningDeadline:initial.readingDeadline)-Date.now()+1000)));
  }
}
main().catch(async error=>{report.status='FAIL';report.failure={message:error.message,stack:error.stack};if(out){try{if(page){report.failure.pageText=await page.locator('body').innerText();await page.screenshot({path:path.join(out,'failure.png'),fullPage:true});}}catch{}write('report.json',report);}console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());if(out)write('report.json',report);});
