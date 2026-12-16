// Local-only actual React + practice/IDB functional entry test. No release build.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=path.join(root,'reports/lr-goal-v2-browser');
fs.mkdirSync(out,{recursive:true});
(async()=>{
 let server,browserServer,browser;const contexts=[];const report={status:'RUNNING',checks:[],errors:[],externalRequests:[],resourcesClosed:false,sourcePins:{}};
 for(const file of ['lib/lr-goal-v2.ts','lib/lr-goal-v2-adapter.ts','app/learn/lr-goal-v2.tsx'])report.sourcePins[file]=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
 try{
  const {createServer}=await import('vite');
  server=await createServer({configFile:false,root,envFile:false,resolve:{alias:{'@':root}},server:{host:'127.0.0.1',port:0,strictPort:true},logLevel:'error'});await server.listen();
  const address=server.httpServer.address(),origin=`http://127.0.0.1:${address.port}`;
  browserServer=await chromium.launchServer({headless:true});report.ownedBrowserPid=browserServer.process().pid;browser=await chromium.connect(browserServer.wsEndpoint());
  for(const mode of ['web','native']){
   const context=await browser.newContext({viewport:{width:390,height:844}});contexts.push(context);
   await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():(report.externalRequests.push(route.request().url()),route.abort()));
   const page=await context.newPage();page.on('pageerror',e=>report.errors.push(String(e)));
   await page.goto(origin+'/tests/browser/lr-goal-v2.html?mode='+mode,{waitUntil:'networkidle',timeout:30000});
   await page.getByRole('heading',{name:'从听读目标制定路线 · V2独立试行'}).waitFor();
   assert((await page.locator('body').innerText()).includes('150–210'));
   await page.getByRole('spinbutton',{name:'听读目标分',exact:true}).fill('650');await page.getByRole('button',{name:'重新评估路线',exact:true}).click();
   assert((await page.locator('body').innerText()).includes('210–300'));assert((await page.locator('body').innerText()).includes('少 60 分钟'));
   await page.getByLabel('基线场景',{exact:true}).selectOption('large');assert((await page.locator('body').innerText()).includes('300–420'));
   await page.getByLabel('基线场景',{exact:true}).selectOption('unknown');assert((await page.locator('body').innerText()).includes('待摸底'));
   await page.getByRole('button',{name:'开始此组',exact:true}).first().click();
   await page.waitForFunction(()=>window.__lrV2.events.some(e=>e.result));
   const observed=await page.evaluate(async()=>({events:window.__lrV2.events,projection:await window.__lrV2.snapshot()}));
   const fixture=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/lr-goal-v2.json'),'utf8'));
   const expected=fixture.cases.unknown.units.find(u=>u.questionIds.includes(observed.events[0].ids[0]));
   assert.equal(observed.projection.sessions.length,1);assert.deepEqual(observed.events[0].ids,expected.questionIds);assert.deepEqual(observed.projection.sessions[0].questionIds,observed.events[0].ids);
   assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth),true);
   await page.screenshot({path:path.join(out,mode+'-unknown-390.png')});
   report.checks.push({mode,status:'PASS',targetReevaluated:true,unknownVisible:true,completeQueueReachedRealIdb:true,sessionId:observed.projection.sessions[0].id,questionIds:observed.events[0].ids});
   await page.evaluate(()=>window.__lrV2.close());await context.close();
  }
  assert.equal(report.errors.length,0);assert.equal(report.externalRequests.length,0);report.status='PASS';
 }catch(e){report.status='FAIL';report.failure=String(e.stack||e);process.exitCode=1;}
 finally{
  report.cleanupErrors=[];
  for(const context of contexts)try{await context.close();}catch(e){report.cleanupErrors.push(String(e));}
  try{await browser?.close();}catch(e){report.cleanupErrors.push(String(e));}try{await browserServer?.close();}catch(e){report.cleanupErrors.push(String(e));}try{await server?.close();}catch(e){report.cleanupErrors.push(String(e));}
  const child=browserServer?.process();
  report.browserProcessExited=!child||child.exitCode!==null||child.signalCode!==null;
  report.serverListening=!!server?.httpServer?.listening;
  report.resourcesClosed=report.cleanupErrors.length===0&&report.browserProcessExited&&!report.serverListening;
  if(!report.resourcesClosed){report.status='FAIL';process.exitCode=1;}
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
 }
})();
