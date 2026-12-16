'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {chromium}=require('playwright'),{hostRuntime,response}=require('../helpers/native-auth-host-runtime.cjs');
const root=path.resolve(__dirname,'../..'),buildRoot=path.resolve(process.argv[2]),build=JSON.parse(fs.readFileSync(path.join(buildRoot,'report.json')));
const stage=build.artifacts.with.directory,manifest=JSON.parse(fs.readFileSync(path.join(stage,'material-manifest.json'))),prefix='resources/rawfile/web/';
const files=new Map(manifest.files.filter(f=>f.path.startsWith(prefix)).map(f=>[f.path.slice(prefix.length),f]));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');assert.equal(hash(fs.readFileSync(path.join(stage,'material-manifest.json'))),build.artifacts.with.manifestSha256);
const model=JSON.parse(fs.readFileSync(path.join(buildRoot,'catalogs.json'))),questions=model.catalogs[1].questions;
const who={id:'usr_dddddddd-2111-4111-8111-111111111111',username:'capacity_public_test'},token=crypto.randomBytes(32).toString('hex'),origin='https://lantern.local';
const out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-capacity-browser-')),report={status:'RUNNING',sourceRoot:root,stage,manifestSha256:build.artifacts.with.manifestSha256,checks:[],errors:[],missing:[],outside:[]};
const caps={passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
const host=hostRuntime({initialToken:token,dispatch:async(url,r)=>{
 const p=new URL(url).pathname;
 if(p==='/api/auth/session'&&r.header.Cookie==='__Host-lantern-session='+token)return response(200,{user:who,capabilities:caps,session:{version:2,remainingMs:3600000}});
 if(p==='/api/auth/providers')return response(200,{huaweiLogin:false,huaweiBinding:false});
 if(p==='/api/auth/phone/status')return response(200,{capabilities:{phoneLogin:false,phoneBinding:false}});
 throw Error('unexpected auth '+p);
}});
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true}),types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.mp3':'audio/mpeg','.wav':'audio/wav','.svg':'image/svg+xml'};
let browser,page;
(async()=>{try{
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await ctx.exposeBinding('__localAuth',async({page:p,frame},raw)=>{assert.equal(frame,p.mainFrame());host.setFrame(frame.url());return host.invoke(JSON.parse(raw));});
 await ctx.addInitScript(()=>{
  window.LanternAuthHost={request(raw){void window.__localAuth(raw).then(reply=>window.__lanternAuthReceive?.(reply));},reserveIdentity(id,action){const x=new XMLHttpRequest();x.open('POST','/__admit',false);x.send(JSON.stringify([id,action]));return x.responseText;}};
  window.__playback=[];for(const type of ['playing','ended','seeking','ratechange','error'])document.addEventListener(type,e=>{const a=e.target;if(a instanceof HTMLMediaElement)window.__playback.push({type,source:a.currentSrc,time:a.currentTime,duration:Number.isFinite(a.duration)?a.duration:null,rate:a.playbackRate,wall:Date.now(),spans:Array.from({length:a.played.length},(_,i)=>[a.played.start(i),a.played.end(i)])});},true);
 });
 await ctx.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.origin!==origin){report.outside.push(u.origin);return route.abort();}
  if(u.pathname==='/__admit')return route.fulfill({body:host.host.reserveIdentity(...route.request().postDataJSON())});
  const name=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)),f=files.get(name);
  if(!f){report.missing.push(name);return route.fulfill({status:404,body:''});}
  const bytes=fs.readFileSync(path.join(stage,f.path));assert.equal(hash(bytes),f.sha256);
  const range=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/),contentType=types[path.extname(name)]||'application/octet-stream';
  if(range){const a=Number(range[1]),b=range[2]?Number(range[2]):bytes.length-1;return route.fulfill({status:206,contentType,headers:{'Accept-Ranges':'bytes','Content-Range':`bytes ${a}-${b}/${bytes.length}`},body:bytes.subarray(a,b+1)});}
  return route.fulfill({contentType,body:bytes});
 });
 page=await ctx.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>report.errors.push(String(e)));
 async function homePractice(){await page.goto(origin);await page.getByRole('heading',{name:'今日',exact:true}).waitFor();await btn(page,'展开导航').click();await btn(page.getByRole('navigation',{name:'主导航'}),'练习').click();}
 const facts=()=>page.evaluate(id=>Object.keys(localStorage).filter(k=>k.startsWith('lantern-v1-'+id+':op:')).map(k=>JSON.parse(localStorage.getItem(k))).filter(r=>r.type==='attempt'),who.id);
 await homePractice();
 const reading=page.getByRole('region',{name:'按日阅读',exact:true});await reading.waitFor();await reading.locator('summary').click();
 await reading.getByRole('combobox',{name:'阅读材料',exact:true}).selectOption('rb1-p5-001');
 await btn(reading,'Sample inspection · 开始这组').click();
 let q=questions.find(q=>q.id==='rb1-p5-001-q1')||questions.find(q=>q.groupId==='rb1-p5-001');assert(q);
 const box=page.getByRole('dialog');await box.getByRole('radio').nth(q.correctIndex).click();await btn(box,'确认答案').click();
 await btn(box,'完成本组答题').click();await page.getByText('本组答题已记录。',{exact:true}).waitFor();
 await page.screenshot({path:path.join(out,'reading-completed.png')});
 let saved=await facts();assert.equal(saved.length,1);assert.equal(saved[0].data.qid,q.id);assert.equal(saved[0].data.correct,true);
 report.checks.push('actual selected reading entry saves one original answer');
 await homePractice();await page.locator('button.listening-entry').click();
 const listening=page.getByRole('region',{name:'按日听力',exact:true});await listening.waitFor();await listening.getByRole('combobox',{name:'周次',exact:true}).selectOption('2');
 await listening.getByRole('combobox',{name:'听力时段',exact:true}).selectOption('Monday');
 await listening.getByText('待补澳音',{exact:false}).first().waitFor();
 await btn(listening,'Printed visitor badges · 开始这组').click();
 const hearing=page.locator('.listening-practice-page');await hearing.getByRole('radio').first().waitFor();
 await btn(hearing,'听本题').click();await page.waitForFunction(()=>window.__playback.some(x=>x.type==='ended'&&x.source.includes('/audio/cap01-daily/')),{},{timeout:30000});
 const events=await page.evaluate(()=>window.__playback.filter(x=>x.source.includes('/audio/cap01-daily/'))),start=events.find(x=>x.type==='playing'),end=events.find(x=>x.type==='ended');
 assert(start&&end);assert.equal(end.rate,1);assert(end.time>=11.7&&end.time<=12);assert(end.wall-start.wall>=10500);assert(!events.some(x=>x.type==='error'||x.type==='seeking'&&x.time>.1));
 q=questions.find(q=>q.id==='lb1-p2-01-q1');await hearing.getByRole('radio').nth(q.correctIndex).click();await btn(hearing,'确认答案').click();await btn(hearing,'完成本组答题').click();await page.getByText('本组答题已记录。',{exact:true}).waitFor();
 await page.screenshot({path:path.join(out,'listening-completed.png')});saved=await facts();assert.equal(saved.length,2);const before=JSON.stringify(saved);
 await homePractice();assert.equal(JSON.stringify(await facts()),before);await btn(page,'练习记录').click();await page.getByRole('tab',{name:'已结束',exact:true}).click();await page.getByText('已完成',{exact:false}).first().waitFor();assert.equal(await page.locator('[data-practice-record]').count(),2);
 report.checks.push('original 11.8-second WAV naturally ended at 1x; no seek or replacement','missing AU remains unplayable','both actual answer facts persist byte-for-byte after reload');
 report.playback=events;assert.deepEqual(report.errors,[]);assert.deepEqual(report.missing,[]);assert.deepEqual(report.outside,[]);report.status='PASS_SELECTED_CAPACITY_PRODUCT';
}catch(e){report.error=String(e.stack||e);if(page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;
}finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(out);if(browser)await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
