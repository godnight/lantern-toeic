'use strict';
// One actual compiled Shared, real local media, Root/Host and isolated IDB.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {chromium}=require('playwright'),{hostRuntime,response}=require('../helpers/native-auth-host-runtime.cjs');
const root=path.resolve(__dirname,'../..'),buildRoot=path.resolve(process.argv[2]),build=JSON.parse(fs.readFileSync(path.join(buildRoot,'report.json')));
assert.equal(build.status,'PASS_COMPILED_CONTENT_CONVERGENCE_HUMAN_PENDING');
const stage=build.artifacts.with.directory,manifest=JSON.parse(fs.readFileSync(path.join(stage,'material-manifest.json'))),prefix='resources/rawfile/web/';
const files=new Map(manifest.files.filter(f=>f.path.startsWith(prefix)).map(f=>[f.path.slice(prefix.length),f]));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');assert.equal(hash(fs.readFileSync(path.join(stage,'material-manifest.json'))),build.artifacts.with.manifestSha256);
const model=JSON.parse(fs.readFileSync(path.join(buildRoot,'catalogs.json'))),questions=model.catalogs.at(-1).questions,daily=JSON.parse(fs.readFileSync(path.join(buildRoot,'daily-input.json')));
assert.equal(questions.length,504);assert.equal(model.activeQuestionIds.length,413);
const catalog=JSON.parse(fs.readFileSync(path.join(stage,prefix,'audio/ear-listening/catalog.json'))),who={id:'usr_eeeeeeee-2111-4111-8111-111111111111',username:'content_convergence_test'};
const token=crypto.randomBytes(32).toString('hex'),origin='https://lantern.local';
const out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-content-browser-')),report={status:'RUNNING',sourceRoot:root,stage,manifestSha256:build.artifacts.with.manifestSha256,checks:[],errors:[],missing:[],outside:[],humanApproved:false};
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
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--mute-audio','--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await ctx.exposeBinding('__localAuth',async({page:p,frame},raw)=>{assert.equal(frame,p.mainFrame());host.setFrame(frame.url());return host.invoke(JSON.parse(raw));});
 await ctx.addInitScript(()=>{
  window.LanternAuthHost={request(raw){void window.__localAuth(raw).then(reply=>window.__lanternAuthReceive?.(reply));},reserveIdentity(id,action){const x=new XMLHttpRequest();x.open('POST','/__admit',false);x.send(JSON.stringify([id,action]));return x.responseText;}};
  window.__media=[];window.__playback=[];const play=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(){if(!window.__media.includes(this))window.__media.push(this);return play.call(this);};
  for(const type of ['playing','ended','seeking','pause','ratechange','error'])document.addEventListener(type,e=>{const a=e.target;if(a instanceof HTMLMediaElement)window.__playback.push({type,source:a.currentSrc,time:a.currentTime,duration:Number.isFinite(a.duration)?a.duration:null,rate:a.playbackRate,wall:Date.now()});},true);
 });
 await ctx.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.origin!==origin){report.outside.push(u.origin);return route.abort();}
  if(u.pathname==='/__admit')return route.fulfill({body:host.host.reserveIdentity(...route.request().postDataJSON())});
  const name=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)),f=files.get(name);
  if(!f){report.missing.push(name);return route.fulfill({status:404,body:''});}
  const bytes=fs.readFileSync(path.join(stage,f.path));assert.equal(hash(bytes),f.sha256);
  const range=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/),contentType=types[path.extname(name)]||'application/octet-stream';
  if(range){const a=Number(range[1]),b=range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;return route.fulfill({status:206,contentType,headers:{'Accept-Ranges':'bytes','Content-Range':`bytes ${a}-${b}/${bytes.length}`},body:bytes.subarray(a,b+1)});}
  return route.fulfill({contentType,body:bytes});
 });
 page=await ctx.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>report.errors.push(String(e)));
 const facts=()=>page.evaluate(id=>Object.keys(localStorage).filter(k=>k.startsWith('lantern-v1-'+id+':op:')).map(k=>JSON.parse(localStorage.getItem(k))).filter(r=>r.type==='attempt'),who.id);
 async function home(){await page.goto(origin);await page.getByRole('heading',{name:'今日',exact:true}).waitFor();}
 async function practice(listening=false){await home();await btn(page,'展开导航').click();await btn(page.getByRole('navigation',{name:'主导航'}),'练习').click();if(listening)await page.locator('button.listening-entry').click();}
 async function selectGroup(subject,group){
  const panel=page.getByRole('region',{name:'按日'+subject,exact:true});await panel.waitFor();
  await panel.locator('summary').click();await panel.getByRole('combobox',{name:subject+'材料',exact:true}).selectOption(group.id);
  await btn(panel.locator('details'),group.label+' · 开始这组').click();
 }
 const reading=daily.reading.groups.find(g=>g.id.endsWith('-r2')&&g.questions.length===1);assert(reading);
 await practice();await selectGroup('阅读',reading);
 let q=reading.questions[0],box=page.getByRole('dialog');await box.getByRole('radio').nth(q.correctIndex).click();await btn(box,'确认答案').click();
 await btn(box,'完成本组答题').click();await page.getByText('本组答题已记录。',{exact:true}).waitFor();
 assert.equal((await facts())[0].data.qid,q.id);assert.equal((await facts())[0].data.correct,true);
 await page.screenshot({path:path.join(out,'revised-reading-completed.png'),animations:'disabled'});report.checks.push('new reading selection saves its revised ID and correct answer');
 const missing=JSON.parse(fs.readFileSync(path.join(root,'content/candidates/cap01-au-completion-20261203/new-questions.json'))).find(q=>q.part===2);
 const p2=daily.listening.groups.find(g=>g.questions.some(q=>q.id===missing.id));assert(p2);
 await practice(true);await selectGroup('听力',p2);
 let hearing=page.locator('.listening-practice-page');await hearing.getByRole('radio').first().waitFor();
 const track=daily.tracks.find(t=>t.question.id===missing.id).track.url;
 await btn(hearing,'听本题').click();await page.waitForFunction(source=>window.__playback.some(x=>x.type==='ended'&&x.source.endsWith(source)),track,{timeout:45000});
 const played=await page.evaluate(source=>window.__playback.filter(x=>x.source.endsWith(source)),track),start=played.find(x=>x.type==='playing'),end=played.find(x=>x.type==='ended');
 assert(start&&end);assert.equal(end.rate,1);assert(end.time>5);assert(end.wall-start.wall>=(end.time-.5)*1000);assert(!played.some(x=>x.type==='error'||x.type==='seeking'&&x.time>.1));
 await hearing.getByRole('radio').nth(missing.correctIndex).click();await btn(hearing,'确认答案').click();await btn(hearing,'完成本组答题').click();await page.getByText('本组答题已记录。',{exact:true}).waitFor();
 report.playback=played;report.checks.push('formerly missing AU Part 2 plays to its natural end at 1x and saves one answer');
 await practice(true);
 const p3=daily.listening.groups.find(g=>g.id==='lb2-p3-10-r2');assert(p3);await selectGroup('听力',p3);hearing=page.locator('.listening-practice-page');
 q=p3.questions[0];await hearing.getByRole('radio').nth(q.correctIndex).click();await btn(hearing,'确认答案').click();
 await page.waitForFunction(({owner,qid})=>Object.keys(localStorage).filter(k=>k.startsWith('lantern-v1-'+owner+':op:')).some(k=>{const r=JSON.parse(localStorage.getItem(k));return r.type==='attempt'&&r.data.qid===qid;}),{owner:who.id,qid:q.id});
 const before=JSON.stringify(await facts());assert.equal((await facts()).length,3);
 await home();assert.equal(JSON.stringify(await facts()),before);report.checks.push('revised Part 3 and two completed facts persist byte-for-byte after full page reload');
 const card=page.getByRole('region',{name:'磨耳朵'});await card.waitFor();await btn(card,'选集').click();
 assert.equal(await page.getByRole('dialog').locator('.ear-list-item').count(),13);await page.keyboard.press('Escape');
 const lesson=catalog.playlists[0],lines=lesson.items[0].lines,source=lesson.items[0].source;
 await btn(card,'播放「'+lesson.title+'」').click();await btn(card,'查看本组短句').click();
 assert.equal(await page.locator('.ear-transcript [lang=en]').count(),40);
 const current=()=>page.locator('.ear-transcript [aria-current=true]');
 for(const at of [.15,lines[0].usAt+.1,lines[0].ukAt+.1,lines[1].at+.1]){
  await page.waitForFunction(({source,at})=>window.__media.some(a=>a.currentSrc.endsWith(source)&&!a.paused&&a.currentTime>=at),{source,at},{timeout:45000});
  const expected=at>=lines[1].at?lines[1].en:lines[0].en;
  await page.waitForFunction(text=>document.querySelector('.ear-transcript [aria-current=true]')?.textContent.includes(text),expected,{timeout:1200});
  assert((await current().innerText()).includes(expected));
 }
 await page.screenshot({path:path.join(out,'bilingual-follow-390.png'),animations:'disabled'});
 await page.locator('.ear-transcript').hover();await page.mouse.wheel(0,850);await btn(page,'回到当前句').click();
 assert(await current().evaluate(el=>{const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();return a.top>=b.top-1&&a.bottom<=b.bottom+1;}));
 await page.locator('.ear-transcript .ear-line-item').nth(37).click();await btn(card,'查看本组短句').click();
 await page.waitForFunction(({source,at})=>window.__media.some(a=>a.currentSrc.endsWith(source)&&!a.paused&&a.currentTime>at+.3),{source,at:lines[37].at});
 assert((await current().innerText()).includes(lines[37].en));await page.keyboard.press('Escape');await btn(card,'暂停「'+lesson.title+'」').click();
 await page.setViewportSize({width:320,height:568});await btn(card,'查看本组短句').click();
 await page.getByRole('dialog').waitFor();assert.equal(await page.locator('.ear-transcript [lang=en]').count(),40);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'number-38-paused-320.png'),animations:'disabled'});
 assert.equal(JSON.stringify(await facts()),before);report.checks.push('13 real playlists; number/US/UK share the current lyric, next sentence advances, manual browse returns, selected line 38 and narrow layout remain usable without writing learning facts');
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.missing,[]);assert.deepEqual(report.outside,[]);
 report.status='PASS_COMPILED_CONTENT_AND_BILINGUAL_DELTA';
 report.limitations='Synthetic account and actual compiled browser with IDB/local MP3. No SDK, phone, human accent approval or production sync. Part 2 ends naturally; scene test uses real initial phases plus explicit user line selection, not a second full-scene duration test.';
}catch(e){report.status='FAIL';report.error=String(e.stack||e);if(page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;
}finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(out);if(browser)await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
