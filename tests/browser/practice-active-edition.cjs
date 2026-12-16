'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const {hostRuntime,response}=require('../helpers/native-auth-host-runtime.cjs');
const root=path.resolve(__dirname,'../..'),out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-active-edition-browser-'));
const origin='https://lantern.local',user={id:'usr_cccccccc-1212-4121-8121-111111111111',username:'edition_test'},token=crypto.randomBytes(32).toString('hex');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const old=JSON.parse(fs.readFileSync(path.join(root,'content/candidates/cap01-reading-12w/questions.json')))[0];
const next={...old,id:old.id+'-browser-r2',groupId:old.groupId+'-browser-r2',options:[...old.options].reverse(),correctIndex:old.options.length-1-old.correctIndex};
const report={status:'RUNNING',checks:[],errors:[],missing:[],outside:[],humanReviewed:false,formalAllowed:false};
let browser,page;
(async()=>{try{
 const {buildPublicFrontend}=await import(pathToFileURL(path.join(root,'mobile/public-release/build.mjs')));
 const previous=await buildPublicFrontend({root,questions:[old],words:[]});
 const current=await buildPublicFrontend({root,questions:[old,next],words:[],compatibleCatalogs:[[old]],activeQuestionIds:[next.id]});
 report.builds=[previous,current].map(files=>[...files].map(([path,b])=>({path,bytes:b.length,sha256:sha(b)})));
 let files=previous;
 const host=hostRuntime({initialToken:token,dispatch:async(url,req)=>{
  const pathname=new URL(url).pathname;
  if(pathname==='/api/auth/session'&&req.header.Cookie==='__Host-lantern-session='+token)return response(200,{user,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},session:{version:2,remainingMs:3600000}});
  if(pathname==='/api/auth/providers')return response(200,{huaweiLogin:false,huaweiBinding:false});
  if(pathname==='/api/auth/phone/status')return response(200,{capabilities:{phoneLogin:false,phoneBinding:false}});
  throw Error('Unexpected synthetic route '+pathname);
 }});
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.exposeBinding('__editionAuth',async({page:p,frame},raw)=>{assert.equal(frame,p.mainFrame());host.setFrame(frame.url());return host.invoke(JSON.parse(raw));});
 await context.addInitScript(()=>{window.LanternAuthHost={request(raw){void window.__editionAuth(raw).then(reply=>window.__lanternAuthReceive?.(reply));},reserveIdentity(id,action){const r=new XMLHttpRequest();r.open('POST','/__admit',false);r.send(JSON.stringify([id,action]));return r.responseText;}};});
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());if(u.origin!==origin){report.outside.push(u.origin);return route.abort();}
  if(u.pathname==='/__admit')return route.fulfill({body:host.host.reserveIdentity(...route.request().postDataJSON())});
  const name=u.pathname==='/'?'index.html':u.pathname.slice(1),b=files.get(name);
  if(!b){report.missing.push(name);return route.fulfill({status:404,body:''});}
  return route.fulfill({body:b,contentType:{'.html':'text/html','.css':'text/css','.js':'text/javascript'}[path.extname(name)]||'application/octet-stream'});
 });
 page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>report.errors.push(String(e)));
 const button=(name)=>page.getByRole('button',{name,exact:true});
 async function practice(){await page.goto(origin);await page.getByRole('heading',{name:'今日',exact:true}).waitFor();await button('展开导航').click();await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'练习',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#workspace-drawer').getBoundingClientRect().right<=1);}
 const facts=()=>page.evaluate(owner=>Object.keys(localStorage).filter(k=>k.startsWith('lantern-v1-'+owner+':op:')).map(k=>JSON.parse(localStorage.getItem(k))).filter(r=>r.type==='attempt'),user.id);
 await practice();await button('阅读 · Part 5 · 开始').click();
 let dialog=page.locator('.practice-dialog');await dialog.getByRole('radio').nth(old.correctIndex).click();await dialog.getByRole('button',{name:'确认答案',exact:true}).click();
 await button('完成本组答题').click();await page.getByText('本组答题已记录。',{exact:true}).waitFor();
 const before=await facts();assert.equal(before.length,1);assert.equal(before[0].data.qid,old.id);assert.equal(before[0].data.correct,true);const oldBytes=JSON.stringify(before[0]);
 report.checks.push('original compiled product saves the old selected option and one answer');
 files=current;await practice();assert.equal(JSON.stringify((await facts())[0]),oldBytes);
 const row=page.locator('.v041-task-row').filter({has:page.getByText(/^Part 5 ·/)});await row.getByText('1题',{exact:true}).waitFor();
 await page.screenshot({path:path.join(out,'active-count-390.png')});
 report.checks.push('updated compiled product keeps the old fact but counts only one active edition');
 await button('阅读 · Part 5 · 开始').click();dialog=page.locator('.practice-dialog');
 await dialog.getByRole('radio').nth(next.correctIndex).click();await dialog.getByRole('button',{name:'确认答案',exact:true}).click();
 await button('完成本组答题').click();await page.getByText('本组答题已记录。',{exact:true}).waitFor();
 const after=await facts();assert.equal(after.length,2);assert.equal(JSON.stringify(after.find(f=>f.data.qid===old.id)),oldBytes);assert.equal(after.find(f=>f.data.qid===next.id).data.correct,true);
 report.checks.push('new practice uses the revised ID and option order without overwriting the old answer');
 await practice();await button('练习记录').click();await page.getByRole('tab',{name:'已结束',exact:true}).click();assert.equal(await page.locator('[data-practice-record]').count(),2);
 await page.screenshot({path:path.join(out,'both-editions-history-390.png')});
 report.checks.push('both completed editions remain in real IndexedDB history after reload');
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.missing,[]);assert.deepEqual(report.outside,[]);report.status='PASS_COMPILED_ACTIVE_EDITION_AND_HISTORY';
}catch(error){report.error=String(error.stack||error);if(page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw error;
}finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(out);if(browser)await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
