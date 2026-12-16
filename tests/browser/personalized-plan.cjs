'use strict';
// Actual mobile entry and source CSS. Isolated synthetic owners/storage only.
// This starts Vite's development server, never an install or release build.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const WEB=process.argv.includes('--web'),PLATFORM=WEB?'web':'native';
const A={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_plan_a'};
const B={id:'usr_bbbbbbbb-2222-4222-8222-222222222222',username:'synthetic_plan_b'};
const BASE_TIME='2026-11-23T04:00:00.000Z',PLAN_TIME='2026-11-25T04:00:00.000Z',EDIT_TIME='2026-11-25T05:00:00.000Z';
const ORIGIN=WEB?'https://plan-web.test':'https://lantern.local',FIXED_EXAM='2027-02-01';
const ENTRY=WEB?ORIGIN+'/@fs/'+root.replaceAll('\\','/')+'/tests/browser/personalized-plan-web.html':ORIGIN;
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const stable=value=>JSON.stringify(value);

/** Read only the isolated page's actual persisted facts. No writes or database creation. */
async function readLearningSnapshot(page,ownerId){
  return page.evaluate(async uid=>{
    const sort=rows=>rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const primary=JSON.parse(localStorage.getItem('lantern-v1-'+uid)||'null');
    const localVocabulary={},prefix='lantern-vocab-v1:owner:'+encodeURIComponent(uid)+':';
    for(const key of Object.keys(localStorage).sort())if(key.startsWith(prefix)){const raw=localStorage.getItem(key);try{localVocabulary[key]=JSON.parse(raw);}catch{localVocabulary[key]=raw;}}
    const workflow={};
    if((await indexedDB.databases()).some(db=>db.name==='lantern-workflow-v1')){
      const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('lantern-workflow-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
      try{await new Promise((resolve,reject)=>{const names=[...db.objectStoreNames].sort(),tx=db.transaction(names,'readonly');for(const name of names){const r=tx.objectStore(name).getAll();r.onsuccess=()=>{workflow[name]=sort(r.result.filter(row=>typeof row.scopeKey==='string'&&row.scopeKey.includes(uid)));};}tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});}finally{db.close();}
    }
    return {study:primary?.data??null,localVocabulary,workflow};
  },ownerId);
}
async function readPersonalPlan(page,ownerId,platform=PLATFORM){
  return page.evaluate(async({uid,platform})=>{
    if(!(await indexedDB.databases()).some(db=>db.name==='lantern-personal-plan-v1'))return null;
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('lantern-personal-plan-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    try{return await new Promise((resolve,reject)=>{const tx=db.transaction('plans','readonly'),r=tx.objectStore('plans').get(platform+':'+uid);let value=null;r.onsuccess=()=>{value=r.result??null;};tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});}finally{db.close();}
  },{uid:ownerId,platform});
}
async function navigate(page,name){
  const nav=page.getByRole('navigation',{name:'主导航',exact:true}),button=nav.getByRole('button',{name,exact:true});
  if(!await button.isVisible())await page.getByRole('button',{name:'展开导航',exact:true}).click();
  await button.click();
  if(name==='今日')await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
}
async function openEditor(page){
  await page.locator('section[aria-label="今日个性化安排"]').getByRole('button',{name:'设置个性化目标',exact:true}).click();
  const editor=page.locator('section[aria-label="个性化目标编辑器"]');
  await editor.waitFor();
  // The dialog and its nested editor both have headings. Scope all form actions.
  await page.locator('.lp-dialog-header').getByRole('heading',{name:'个性化目标',exact:true}).waitFor();
  await editor.getByRole('button',{name:'保存个性化计划',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('section[aria-label="个性化目标编辑器"] fieldset')?.disabled);
  return editor;
}
async function assertBlank(editor){
  for(const name of ['听读','口语']){
    assert.equal(await editor.getByLabel('开启'+name+'目标',{exact:true}).isChecked(),false);
    assert.equal(await editor.getByLabel(name+'目标分数',{exact:true}).inputValue(),'');
    assert.equal(await editor.getByLabel(name+'考试日期',{exact:true}).inputValue(),'');
  }
}
async function createUnfinishedPractice(page,ownerId){
  await navigate(page,'练习');
  await page.getByRole('button',{name:'阅读 · Part 5 · 开始',exact:true}).click();
  const dialog=page.locator('.practice-dialog');await dialog.waitFor();
  await dialog.getByRole('radio').first().click();
  await dialog.getByRole('button',{name:'确认答案',exact:true}).click();
  await dialog.locator('.answer-feedback').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('heading',{name:'暂时退出练习？',exact:true}).waitFor();
  await page.getByRole('button',{name:'保存并返回',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const snapshot=await readLearningSnapshot(page,ownerId);
  const row=(snapshot.workflow.sessions??[]).find(item=>item.value?.kind==='practice-session'&&item.value.status==='active');
  assert.ok(row,'Real UI created an unfinished practice session');
  assert.ok(row.value.questionIds.length>1,'The practice was not a completed single-question fixture');
  assert.equal(row.value.steps.filter(step=>step.status==='applied').length,1);
  assert.equal(snapshot.study.attempts.length,1,'The real answer reached the ordinary study journal');
  return row;
}
async function createDueVocabulary(page,ownerId){
  await navigate(page,'今日');
  await page.locator('.phase2-today-vocabulary').getByRole('button',{name:'制定单词计划',exact:true}).click();
  const editor=page.locator('section[aria-label="单词安排编辑器"]');await editor.waitFor();
  await editor.getByLabel('总覆盖目标',{exact:false}).fill('5');
  await editor.getByLabel('每日新词',{exact:false}).fill('3');
  const weekdays=editor.locator('.phase2-weekday-picker input');
  for(let index=0;index<await weekdays.count();index++)await weekdays.nth(index).check();
  await editor.getByRole('button',{name:'保存计划',exact:true}).click();await editor.waitFor({state:'hidden'});
  await page.locator('.phase2-today-vocabulary').getByRole('button',{name:/^(开始背词|开始今日词组)$/}).click();
  const card=page.locator('.phase2-word-card');await card.waitFor();
  const word=await card.locator('.phase2-current-word').innerText();
  await card.getByRole('button',{name:'认识',exact:true}).click();
  await card.locator('.phase2-word-meaning').waitFor();
  const before=await readLearningSnapshot(page,ownerId);
  const row=(before.workflow.sessions??[]).find(item=>item.id.startsWith('vocab:session:')&&item.value?.status==='active');
  assert.ok(row,'The actual vocabulary group remains active');
  assert.ok(row.value.queue.some(step=>step.receipt),'The vocabulary answer has its actual durable receipt');
  await navigate(page,'今日');
  // Change only the synthetic wall clock. Do not fast-forward application timers,
  // rewrite an event timestamp, or fabricate a due-state row.
  await page.clock.setSystemTime(new Date(PLAN_TIME));
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
  await page.locator('section[aria-label="今日个性化安排"]').getByRole('button',{name:'设置个性化目标',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('section[aria-label="今日个性化安排"]')?.textContent.includes('正在读取本机计划'));
  return {word,sessionId:row.id,savedAt:BASE_TIME,dueObservedAt:PLAN_TIME,mechanism:'Real UI rating, then isolated clock.setSystemTime and reload; due projection is checked after saving the personal plan'};
}
async function inspectEditor(page,editor,width,out,report){
  await page.evaluate(()=>document.fonts.ready);
  const geometry={width,controls:[],screenshots:[]};
  for(const label of ['开启听读目标','听读目标分数','听读安排方式','听读考试日期','开启口语目标','口语目标分数','口语安排方式','口语周期周数','每天共享可用分钟','周一','周日']){
    const control=editor.getByLabel(label,{exact:true});if(!await control.count())continue;
    if(await control.isDisabled()){geometry.controls.push({label,disabled:true});continue;}
    await control.scrollIntoViewIfNeeded();
    const value=await control.evaluate(el=>{const target=el.type==='checkbox'?el.closest('label')||el:el,r=target.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {x:r.x,y:r.y,width:r.width,height:r.height,hit:!!hit&&(target===hit||target.contains(hit)),type:el.type};});
    assert.ok(value.width>0&&value.height>0&&value.hit,'Reachable field '+label+' at '+width);
    assert.ok(value.x>=-1&&value.x+value.width<=width+1,'Field stays within viewport '+label);
    if(value.type!=='checkbox')assert.ok(value.height>=43.5,'Input touch height '+label);
    geometry.controls.push({label,...value});
  }
  for(const name of ['返回','保存个性化计划']){
    const button=editor.getByRole('button',{name,exact:true});await button.scrollIntoViewIfNeeded();
    const value=await button.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {x:r.x,y:r.y,width:r.width,height:r.height,hit:!!hit&&(hit===el||el.contains(hit))};});
    assert.ok(value.height>=43.5&&value.hit,'Footer touch target '+name+' at '+width);geometry.controls.push({label:name,...value});
  }
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth,viewport:innerWidth,dialog:document.querySelector('.lp-dialog')?.scrollWidth,dialogClient:document.querySelector('.lp-dialog')?.clientWidth}));
  assert.ok(overflow.document<=overflow.viewport+1,'No document horizontal overflow');
  assert.ok(overflow.dialog<=overflow.dialogClient+1,'No editor horizontal overflow');geometry.overflow=overflow;
  for(const [suffix,locator] of [['top',editor.getByLabel('开启听读目标',{exact:true})],['shared',editor.getByLabel('每天共享可用分钟',{exact:true})],['actions',editor.getByRole('button',{name:'保存个性化计划',exact:true})]]){
    await locator.scrollIntoViewIfNeeded();const file='editor-'+width+'-'+suffix+'.png';await page.screenshot({path:path.join(out,file),animations:'disabled'});geometry.screenshots.push(file);report.screenshots.push(file);
  }
  return geometry;
}
function assertLearningUnchanged(before,after,label){
  assert.equal(stable(after),stable(before),label+' preserves profile, answers, vocabulary facts and all existing workflow records');
}

async function main(){
  const out=path.join(root,'reports/personalized-plan-browser',new Date().toISOString().replace(/[:.]/g,'-'));
  const report={status:'RUNNING',mode:PLATFORM,scope:WEB?'Actual Web StudyApp + useProductSession + Vite source runtime; synthetic same-origin HTTP session proof':'Actual mobile/src/main.tsx + Vite source runtime, desktop installed Chrome, isolated synthetic native identity',clock:{initial:BASE_TIME,firstSave:PLAN_TIME,edit:EDIT_TIME,operation:'clock.setSystemTime only; no timer fast-forward'},cases:[],screenshots:[],pageErrors:[],blockedRequests:[],sessionRequests:[],unexpectedAPIRequests:[],cleanupErrors:[],resourcesClosed:false,limitations:['No release build, cloud account, remote service, real user storage, device or audio-quality acceptance.','Synthetic clock changes only establish the existing due-review contract; event timestamps are not edited.','Checkbox label rectangles and center hit tests are recorded; the 44px minimum is asserted for normal fields and footer actions.']};
  let server,browser,lastPage;const contexts=[];
  fs.mkdirSync(path.dirname(out),{recursive:true});fs.mkdirSync(out);
  const saveJSON=(name,value)=>fs.writeFileSync(path.join(out,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  try{
    const {createServer}=await import('vite');
    server=await createServer({configFile:path.join(root,'mobile/vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[path.join(root,'mobile'),path.join(root,'tests/browser')]}},logLevel:'error'});await server.listen();
    const localOrigin='http://127.0.0.1:'+server.httpServer.address().port;
    const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
    assert.ok(chrome,'An already installed Chrome is required; this script never installs one');
    browser=await chromium.launch({headless:true,executablePath:chrome,args:['--mute-audio']});report.browser=browser.version();
    report.sourcePins=[WEB?'tests/browser/personalized-plan-web.tsx':'mobile/src/main.tsx','app/learn/personalized-plan.tsx','app/learn/personalized-journey.tsx','lib/personalized-plan.ts','lib/personal-plan-store.ts','lib/use-personal-plan.ts'].map(file=>({file,sha256:sha(fs.readFileSync(path.join(root,file)))}));
    async function setup(owner,width=390){
      const context=await browser.newContext({viewport:{width,height:width===320?640:844},timezoneId:'Asia/Shanghai',serviceWorkers:'block'});contexts.push(context);
      await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());
        if(WEB&&url.origin===ORIGIN&&url.pathname==='/api/auth/session'){
          const proof=request.headers()['x-lantern-session-proof']??null;report.sessionRequests.push({owner:owner.id,method:request.method(),proof});
          if(request.method()!=='GET'||proof!==null&&proof!=='2'){report.unexpectedAPIRequests.push({path:url.pathname,method:request.method(),proof});return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({code:'invalid-synthetic-proof-request'})});}
          return route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({user:owner,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},...(proof==='2'?{session:{version:2,remainingMs:3600000}}:{})})});
        }
        if(WEB&&url.origin===ORIGIN&&url.pathname.startsWith('/api/')){report.unexpectedAPIRequests.push({path:url.pathname,method:request.method()});return route.abort();}
        if(url.origin===ORIGIN)return route.fulfill({response:await route.fetch({url:localOrigin+url.pathname+url.search})});report.blockedRequests.push(url.origin+url.pathname);return route.abort();});
      await context.addInitScript(({owner,web})=>{
        const key='lantern-v1-'+owner.id,marker='personal-plan-browser-fixture:'+owner.id;
        // First navigation only. Reload must never overwrite a saved answer.
        if(localStorage.getItem(marker)===null){if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({data:{schemaVersion:2,profile:{name:owner.username,lrGoal:650,speakingGoal:130,examDate:'2027-02-01',dailyMinutes:25,timezone:'Asia/Shanghai',theme:'paper',weeklyTarget:4,onboarded:true},attempts:[],checkins:[],recordings:[],questionMarks:[],resourceTasks:[]}}));localStorage.setItem(marker,'synthetic only');}
        window.__planQAOwner=owner;window.__personalPlanFixture={microphoneCalls:0,actions:[]};
        if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>{window.__personalPlanFixture.microphoneCalls++;return Promise.reject(new DOMException('Microphone forbidden in plan QA','NotAllowedError'));}});
        if(!web)window.LanternAuthHost={request(raw){const x=JSON.parse(raw);window.__personalPlanFixture.actions.push(x.action);const reply=(status,body)=>queueMicrotask(()=>window.__lanternAuthReceive?.({id:x.id,status,body,...x.version?{version:x.version}:{}}));if(x.action==='providers')return reply(200,{huaweiLogin:false,huaweiBinding:false});if(x.action==='session')return reply(200,{user:owner,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},session:{validForMs:3600000}});return reply(503,{code:'native-auth-unavailable'});}};
      },{owner,web:WEB});
      const page=await context.newPage();lastPage=page;page.setDefaultTimeout(25000);page.on('pageerror',error=>report.pageErrors.push(error.stack||error.message));
      await page.clock.install({time:new Date(BASE_TIME)});
      await page.goto(ENTRY,{waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
      return {context,page};
    }
    const {page}=await setup(A);
    let editor=await openEditor(page);await assertBlank(editor);assert.equal(await readPersonalPlan(page,A.id),null);await editor.getByRole('button',{name:'返回',exact:true}).click();await editor.waitFor({state:'hidden'});
    report.cases.push({name:'A blank goals ignore legacy Profile scores',status:'PASS'});
    const practice=await createUnfinishedPractice(page,A.id),vocabulary=await createDueVocabulary(page,A.id);
    const before=await readLearningSnapshot(page,A.id);saveJSON('learning-before.json',before);assert.ok(before.study.attempts.length>0);assert.ok(Object.keys(before.localVocabulary).length>0);
    report.learningFixtures={practiceId:practice.id,practiceApplied:practice.value.steps.filter(step=>step.status==='applied').length,vocabulary};
    editor=await openEditor(page);await assertBlank(editor);
    await editor.getByLabel('开启听读目标',{exact:true}).check();await editor.getByLabel('听读目标分数',{exact:true}).fill('650');await editor.getByLabel('听读考试日期',{exact:true}).fill(FIXED_EXAM);
    await editor.getByLabel('开启口语目标',{exact:true}).check();await editor.getByLabel('口语目标分数',{exact:true}).fill('130');await editor.getByLabel('口语安排方式',{exact:true}).selectOption('cycle');await editor.getByLabel('口语周期周数',{exact:true}).fill('6');
    await editor.getByLabel('每天共享可用分钟',{exact:true}).fill('60');for(const day of ['周一','周二','周三','周四','周五','周六','周日'])await editor.getByLabel(day,{exact:true}).check();
    await editor.getByRole('button',{name:'跳过摸底',exact:true}).click();assert.match(await editor.innerText(),/已跳过摸底，未生成能力分数/);
    assert.equal(await readPersonalPlan(page,A.id),null,'Filling and skipping a diagnostic do not write a plan');
    report.cases.push({name:'390 actual editor geometry',status:'PASS',geometry:await inspectEditor(page,editor,390,out,report)});
    await editor.getByRole('button',{name:'保存个性化计划',exact:true}).click();await editor.waitFor({state:'hidden'});
    const first=await readPersonalPlan(page,A.id);assert.equal(first.scope,PLATFORM+':'+A.id);assert.equal(first.value.revision,1);assert.deepEqual(first.value.lr,{enabled:true,target:650,deadline:{kind:'date',date:FIXED_EXAM}});assert.deepEqual(first.value.speaking,{enabled:true,target:130,deadline:{kind:'cycle',weeks:6,startDate:'2026-11-25'}});assert.equal(first.value.minutes,60);assert.deepEqual(first.value.weekdays,[1,2,3,4,5,6,7]);assert.equal(first.value.diagnostic,'skipped');saveJSON('personal-first.json',first);
    assertLearningUnchanged(before,await readLearningSnapshot(page,A.id),'First personal-plan save');
    const journey=page.locator('section[aria-label="今日个性化安排"]');await journey.getByText(/今日可用 60 分钟/).waitFor();
    const reviewLine=await journey.locator('li').filter({hasText:'复习优先：'}).innerText(),dueCount=Number(reviewLine.match(/复习优先：\s*(\d+)\s*词/)?.[1]);assert.ok(dueCount>=1,'An actual saved vocabulary review is now due');
    report.cases.push({name:'A committed dual goals preserve existing active practice and due vocabulary',status:'PASS',dueWords:dueCount,journey:await journey.innerText()});await page.screenshot({path:path.join(out,'today-saved-390.png'),animations:'disabled'});report.screenshots.push('today-saved-390.png');
    await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'今日',exact:true}).waitFor();await page.locator('section[aria-label="今日个性化安排"]').getByText(/今日可用 60 分钟/).waitFor();assert.deepEqual(await readPersonalPlan(page,A.id),first);assertLearningUnchanged(before,await readLearningSnapshot(page,A.id),'Reload');
    await page.clock.setSystemTime(new Date(EDIT_TIME));await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'今日',exact:true}).waitFor();editor=await openEditor(page);assert.equal(await editor.getByLabel('听读考试日期',{exact:true}).inputValue(),FIXED_EXAM);assert.equal(await editor.getByLabel('口语周期周数',{exact:true}).inputValue(),'6');await editor.getByLabel('口语周期周数',{exact:true}).fill('8');await editor.getByRole('button',{name:'保存个性化计划',exact:true}).click();await editor.waitFor({state:'hidden'});
    const edited=await readPersonalPlan(page,A.id);assert.equal(edited.value.revision,2);assert.deepEqual(edited.value.lr,first.value.lr,'Changing speaking weeks preserves the entire listening goal');assert.equal(edited.value.speaking.deadline.weeks,8);assert.equal(edited.value.speaking.deadline.startDate,'2026-11-25');for(const key of ['minutes','weekdays','diagnostic','createdOn'])assert.deepEqual(edited.value[key],first.value[key]);saveJSON('personal-edited.json',edited);
    const after=await readLearningSnapshot(page,A.id);saveJSON('learning-after.json',after);assertLearningUnchanged(before,after,'Midweek speaking-only edit');
    const dueAfter=await page.locator('section[aria-label="今日个性化安排"] li').filter({hasText:'复习优先：'}).innerText();assert.equal(Number(dueAfter.match(/复习优先：\s*(\d+)\s*词/)?.[1]),dueCount);report.cases.push({name:'Reload and speaking-only 6-to-8-week edit',status:'PASS',lrUnchanged:true,learningSnapshotSha256:sha(stable(after)),dueWords:dueCount});
    await page.setViewportSize({width:320,height:640});editor=await openEditor(page);report.cases.push({name:'320 actual editor geometry',status:'PASS',geometry:await inspectEditor(page,editor,320,out,report)});await editor.getByRole('button',{name:'返回',exact:true}).click();await editor.waitFor({state:'hidden'});assert.deepEqual(await readPersonalPlan(page,A.id),edited);assertLearningUnchanged(before,await readLearningSnapshot(page,A.id),'Read-only 320 geometry');
    const {page:other}=await setup(B,390);editor=await openEditor(other);await assertBlank(editor);assert.equal(await readPersonalPlan(other,B.id),null);assert.equal(await readPersonalPlan(other,A.id),null,'Independent B context contains no A plan');const otherFacts=await readLearningSnapshot(other,B.id);assert.equal(otherFacts.study.attempts.length,0);assert.equal((otherFacts.workflow.sessions??[]).length,0);await other.screenshot({path:path.join(out,'owner-b-empty-390.png'),animations:'disabled'});report.screenshots.push('owner-b-empty-390.png');report.cases.push({name:'B independent context has no personal plan or A learning data',status:'PASS'});
    for(const context of contexts)for(const candidate of context.pages()){const telemetry=await candidate.evaluate(()=>window.__personalPlanFixture);assert.equal(telemetry.microphoneCalls,0,'No microphone was requested');assert.ok(telemetry.actions.every(action=>['session','providers'].includes(action)),'Only synthetic read-only native identity calls');}
    if(WEB){assert.ok(report.sessionRequests.some(request=>request.proof==='2'),'The actual Web controller requested the HTTP v2 session proof');assert.deepEqual(report.unexpectedAPIRequests,[]);}
    assert.deepEqual(report.pageErrors,[]);report.status='PASS';
  }catch(error){report.status='FAIL';report.failure=String(error.stack||error);process.exitCode=1;if(lastPage&&!lastPage.isClosed())try{await lastPage.screenshot({path:path.join(out,'failure.png'),animations:'disabled'});report.screenshots.push('failure.png');report.failurePage={url:lastPage.url(),text:(await lastPage.locator('body').innerText()).slice(-8000)};}catch(captureError){report.failureCaptureError=String(captureError);}}
  finally{
    for(const context of contexts)try{await context.close();}catch(error){report.cleanupErrors.push(String(error));}
    if(browser)try{await browser.close();}catch(error){report.cleanupErrors.push(String(error));}
    if(server)try{await server.close();}catch(error){report.cleanupErrors.push(String(error));}
    report.resourcesClosed=report.cleanupErrors.length===0&&(!browser||!browser.isConnected())&&(!server?.httpServer||!server.httpServer.listening);
    if(!report.resourcesClosed){report.status='FAIL';process.exitCode=1;}report.finishedAt=new Date().toISOString();saveJSON('report.json',report);console.log(JSON.stringify({status:report.status,output:out,cases:report.cases.length,resourcesClosed:report.resourcesClosed,failure:report.failure},null,2));
  }
}
module.exports={readLearningSnapshot,readPersonalPlan,navigate,openEditor,createUnfinishedPractice,createDueVocabulary,inspectEditor};
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
