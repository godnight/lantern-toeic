'use strict';
// Compile the real formal mobile product using one existing B03 reading item.
// This is a local qualification fixture, not an approved material release.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{createHash}=require('node:crypto');
const {chromium}=require('playwright'),{build}=require('esbuild');
const {hostRuntime,response}=require('../helpers/native-auth-host-runtime.cjs');
const root=path.resolve(__dirname,'../..'),origin='https://lantern.local';
const out=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'lantern-formal-review-browser-')));
const user={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_review'};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const report={status:'RUNNING',source:root,checks:[],cases:[],externalRequests:[],pageErrors:[],
 scope:'Real formal compiler and complete mobile main/NativeAccountRoot in Chromium with real localStorage/IndexedDB; actual ETS authentication host with synthetic HTTP/Asset ports. No phone, production service, model key or provider.'};
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function nav(page,name){const drawer=page.locator('#workspace-drawer');if(await drawer.getAttribute('aria-hidden')==='true')await button(page,'展开导航').click();await button(drawer,name).click();}
async function noAssistantOrDiscovery(page){
 assert.equal(await page.locator('.assistant-home,.assistant-chat,.assistant-settings,[aria-label="输入学习问题"]').count(),0);
 assert.equal(await button(page,'模型设置').count(),0);
 assert.equal(await button(page,'发现').count(),0);
 assert.equal(await page.locator('.discovery-view,.workspace-resource-stage').count(),0);
 const calls=await page.evaluate(()=>window.__assistantProbe);
 assert.deepEqual(calls,{assistantReads:0,assistantCalls:0,speechReads:0,speechCalls:0});
}
async function main(){
 console.log('Report:',out);
 const {buildPublicFrontend,publicCoursePlugin}=await import(pathToFileURL(path.join(root,'mobile/public-release/build.mjs')));
 const q=JSON.parse(fs.readFileSync(path.join(root,'content/questions-v040-b03-r2.json'))).find(q=>q.id==='v040-b03-p5-01');assert.ok(q);
 const input={questions:[q],words:[],clips:[],images:[],attributions:[],brand:false};
 const files=await buildPublicFrontend({root,...input});
 const stage=path.join(out,'compiled');fs.mkdirSync(stage);
 for(const [name,bytes]of files){const target=path.join(stage,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);}
 report.compiled=[...files].map(([file,bytes])=>({file,bytes:bytes.length,sha256:hash(bytes)}));
 const direct=await build({absWorkingDir:root,stdin:{contents:`import {assistantRequest} from '@/lib/learning-assistant';import {startAssistantSpeech} from '@/lib/assistant-speech';window.__directAssistant=async()=>{const result=[];for(const action of ['status','save','clear','test','ask']){try{await assistantRequest('${user.id}',action,{});result.push('unexpected');}catch(e){result.push(e.message);}}try{await startAssistantSpeech('${user.id}',new AbortController().signal,()=>{}).result;result.push('unexpected');}catch(e){result.push(e.message);}return result;};`,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',alias:{'@':root},plugins:[publicCoursePlugin(root,input,{buildId:'isolated-formal-probe',versionName:'test',versionCode:0})]});
 const directJs=direct.outputFiles[0].text;
 const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||(fs.existsSync(chrome)?chrome:undefined),args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 let currentPage;
 try{
  for(const width of [390,840])for(const restored of [false,true]){
   const caseName=`${width}-${restored?'restored':'fresh'}`;
   const ctx=await browser.newContext({viewport:{width,height:844},timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
   const caps={passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
   const host=hostRuntime({initialToken:'a'.repeat(64),dispatch:async(url,req)=>{
    const route=new URL(url).pathname;
    if(route==='/api/auth/session')return response(200,{user,capabilities:caps,session:{version:2,remainingMs:3600000}});
    if(route==='/api/auth/providers')return response(200,{huaweiLogin:false,huaweiBinding:false});
    if(route==='/api/auth/phone/status')return response(200,{capabilities:{phoneLogin:false,phoneBinding:false}});
    throw Error('Unexpected synthetic route '+route);
   }});
   try{
    await ctx.exposeBinding('__formalAuth',async({page,frame},raw)=>{assert.equal(frame,page.mainFrame());assert.equal(new URL(frame.url()).origin,origin);host.setFrame(frame.url());return host.invoke(JSON.parse(raw));});
    await ctx.addInitScript(({owner,restored})=>{
     window.__assistantProbe={assistantReads:0,assistantCalls:0,speechReads:0,speechCalls:0};
     Object.defineProperty(window,'LanternAssistantHost',{get(){window.__assistantProbe.assistantReads++;return {request(){window.__assistantProbe.assistantCalls++;},cancel(){window.__assistantProbe.assistantCalls++;}};}});
     Object.defineProperty(window,'LanternAssistantSpeechHost',{get(){window.__assistantProbe.speechReads++;return {start(){window.__assistantProbe.speechCalls++;},finish(){window.__assistantProbe.speechCalls++;},cancel(){window.__assistantProbe.speechCalls++;}};}});
     window.LanternAuthHost={request(raw){void window.__formalAuth(raw).then(reply=>window.__lanternAuthReceive?.(reply));}};
     const favoriteKey='lantern-discovery-favorites-v1:'+JSON.stringify(owner),returnKey='lantern-discovery-return-v1:'+JSON.stringify(owner);
     const bFavorite='lantern-discovery-favorites-v1:'+JSON.stringify('usr_bbbbbbbb-2222-4222-8222-222222222222');
     if(restored&&!sessionStorage.getItem('__formalReviewSeeded')){
      localStorage.setItem(favoriteKey,JSON.stringify({kind:'lantern-discovery-favorites',schemaVersion:1,owner,ids:['legacy-reviewed-item']}));
      localStorage.setItem(bFavorite,'{"otherOwner":"unchanged-reference"}');
      sessionStorage.setItem(returnKey,JSON.stringify({schemaVersion:1,owner,savedAt:Date.now(),revision:'synthetic-legacy-return',state:{category:'all',query:'',savedOnly:true,scroll:168,entryId:null}}));
      sessionStorage.setItem('__formalReviewSeeded','1');
     }
     window.__retainedKeys={favoriteKey,bFavorite,returnKey};
     window.__retainedBefore={favorite:localStorage.getItem(favoriteKey),otherOwner:localStorage.getItem(bFavorite),returnState:sessionStorage.getItem(returnKey)};
     window.__retainedWrites=[];
     for(const method of ['setItem','removeItem']){const original=Storage.prototype[method];Storage.prototype[method]=function(key,...args){if([favoriteKey,bFavorite,returnKey].includes(key))window.__retainedWrites.push({method,key});return original.call(this,key,...args);};}
    },{owner:user.id,restored});
    await ctx.route('**/*',route=>{
     const u=new URL(route.request().url());if(u.origin!==origin){report.externalRequests.push(u.origin+u.pathname);return route.abort();}
     const key=u.pathname==='/'?'index.html':u.pathname.slice(1),bytes=files.get(key);
     return bytes?route.fulfill({body:bytes,contentType:{'.js':'text/javascript','.css':'text/css','.html':'text/html'}[path.extname(key)]||'application/octet-stream'}):route.fulfill({status:404,body:''});
    });
    const page=await ctx.newPage();currentPage=page;page.setDefaultTimeout(12000);page.on('pageerror',e=>report.pageErrors.push({caseName,message:e.message}));
    await page.goto(origin);await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
    await noAssistantOrDiscovery(page);
    assert.equal(await page.locator('[data-v040-view]').getAttribute('data-v040-view'),'today');
    await page.screenshot({path:path.join(out,caseName+'-today.png')});
    await nav(page,'设置');await page.getByRole('heading',{name:'设置',exact:true}).waitFor();
    await noAssistantOrDiscovery(page);await button(page,'录音历史').waitFor();await button(page,'数据管理').waitFor();
    await page.screenshot({path:path.join(out,caseName+'-settings.png')});
    await button(page,'录音历史').click();assert.equal(await page.locator('[data-v040-view]').getAttribute('data-v040-view'),'train');
    await page.getByRole('tab',{name:'听力与阅读',exact:true}).click();await button(page,'阅读 · Part 5 · 开始').waitFor();
    // A real popstate arriving from the prior release's history cannot reopen
    // a now-empty discovery surface. No business module is replaced.
    await page.evaluate(()=>{history.pushState({lanternWorkspaceView:'resources'},'');dispatchEvent(new PopStateEvent('popstate',{state:history.state}));});
    await page.getByRole('heading',{name:'今日',exact:true}).waitFor();await noAssistantOrDiscovery(page);
    const beforeProofs=host.requests.filter(r=>r.path==='/api/auth/session').length;
    host.lifecycle(false);await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(false));
    await page.locator('[data-v040-view]').waitFor({state:'detached'});
    host.lifecycle(true);await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(true));
    await page.getByRole('heading',{name:'今日',exact:true}).waitFor();await noAssistantOrDiscovery(page);
    assert.ok(host.requests.filter(r=>r.path==='/api/auth/session').length>beforeProofs);
    await page.addScriptTag({content:directJs});const directCodes=await page.evaluate(()=>window.__directAssistant());
    assert.deepEqual(directCodes,['unavailable','unavailable','unavailable','unavailable','unavailable','unavailable']);await noAssistantOrDiscovery(page);
    const retained=await page.evaluate(()=>{const keys=window.__retainedKeys;return {before:window.__retainedBefore,after:{favorite:localStorage.getItem(keys.favoriteKey),otherOwner:localStorage.getItem(keys.bFavorite),returnState:sessionStorage.getItem(keys.returnKey)},writes:window.__retainedWrites};});
    assert.deepEqual(retained.after,retained.before);assert.deepEqual(retained.writes,[]);
    const state=await page.evaluate(async()=>({indexedDBs:(await indexedDB.databases()).map(db=>db.name),probe:window.__assistantProbe,bodyWidth:document.documentElement.scrollWidth,viewport:innerWidth}));
    assert.ok(state.indexedDBs.length>0,'real product persistence initialized');assert.ok(state.bodyWidth<=state.viewport);
    report.cases.push({caseName,width,restored,checks:['today-and-settings-no-assistant','no-empty-discovery','recording-and-practice-entry','legacy-history-normalized','foreground-fresh-v2','direct-transport-closed','favorites-and-return-bytes-preserved'],directCodes,retained,state,authRequests:host.requests});
    console.log('PASS',caseName);
   }catch(error){if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:path.join(out,caseName+'-failure.png')});fs.writeFileSync(path.join(out,caseName+'-failure-dom.txt'),await currentPage.locator('body').innerText());}throw error;
   }finally{host.dispose();await ctx.close();currentPage=null;}
  }
  assert.deepEqual(report.externalRequests,[]);assert.deepEqual(report.pageErrors,[]);
  report.status='PASS';report.checks=['Four full-product cases at 390/840, new and retained discovery state','Actual direct shared transports are closed before reading bridge objects','Real Chromium IDB; old discovery favorites and return records unchanged'];
 }catch(error){report.status='FAIL';report.error=error.stack;if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:path.join(out,'failure.png')});fs.writeFileSync(path.join(out,'failure-dom.txt'),await currentPage.locator('body').innerText());}throw error;
 }finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({out,status:report.status,cases:report.cases.length}));
}
main().catch(error=>{report.status='FAIL';report.error=error.stack;fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.error(error);process.exitCode=1;});
