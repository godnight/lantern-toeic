'use strict';
// Actual mobile entry and source CSS; synthetic identity only. No release build,
// user storage, phone, live account API, or live MIIT response is exercised.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=path.join(root,'reports/first-release-branding',new Date().toISOString().replace(/[:.]/g,'-'));
const signedOutOnly=process.argv.includes('--signed-out-only');
const owner={id:'usr_bbbbbbbb-2222-4222-8222-222222222222',username:'synthetic_branding'};
const report={scope:'Actual mobile entry, desktop Chromium, source runtime; no release or phone',mode:signedOutOnly?'signed-out-only':'all',cases:[],errors:[],blockedRequests:[],resourcesClosed:false};
async function main(){
  const {createServer}=await import('vite');
  let server,browser;
  const contexts=[];
  try{
    server=await createServer({configFile:path.join(root,'mobile/vite.config.ts'),server:{host:'127.0.0.1',port:0},logLevel:'error'});
    await server.listen();
    const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
    const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
    assert.ok(chrome,'Use an already installed browser; do not download one');
    browser=await chromium.launch({headless:true,executablePath:chrome,args:['--mute-audio']});
    fs.mkdirSync(out,{recursive:true});
    async function setup(width,height,fontSize,authenticated){
      const context=await browser.newContext({viewport:{width,height},timezoneId:'Asia/Shanghai'});contexts.push(context);
      const destinations=[];
      await context.route('**/*',async route=>{
        const u=new URL(route.request().url());
        if(u.origin==='https://beian.miit.gov.cn'){
          destinations.push(u.href);
          return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Controlled filing destination</title><p>Navigation target fixture; not the live MIIT website.</p>'});
        }
        if(u.origin==='https://lantern.local')return route.fulfill({response:await route.fetch({url:origin+u.pathname+u.search})});
        report.blockedRequests.push(u.origin+u.pathname);return route.abort();
      });
      await context.addInitScript(({owner,authenticated,fontSize})=>{
        if(authenticated)localStorage.setItem('lantern-v1-'+owner.id,JSON.stringify({data:{schemaVersion:2,profile:{name:owner.username,lrGoal:650,speakingGoal:130,examDate:'2026-12-20',dailyMinutes:25,timezone:'Asia/Shanghai',theme:'paper',weeklyTarget:4,onboarded:true},attempts:[],checkins:[],recordings:[],questionMarks:[],resourceTasks:[]}}));
        window.LanternAuthHost={request(raw){const x=JSON.parse(raw),reply=(status,body)=>queueMicrotask(()=>window.__lanternAuthReceive?.({id:x.id,status,body,...x.version?{version:x.version}:{}}));
          if(x.action==='providers')return reply(200,{huaweiLogin:false,huaweiBinding:false});
          if(x.action==='session')return reply(200,{user:authenticated?owner:null,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},session:{validForMs:3600000}});
          return reply(503,{code:'native-auth-unavailable'});
        }};
        addEventListener('DOMContentLoaded',()=>{document.documentElement.style.fontSize=fontSize+'px';});
      },{owner,authenticated,fontSize});
      const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>report.errors.push(error.message));
      await page.goto('https://lantern.local');
      return {context,page,destinations};
    }
    async function inspectRegistration(page,container){
      const registration=container.locator('.v041-app-registration');
      await registration.getByText('浙ICP备2026102851号-1A',{exact:true}).waitFor();
      await registration.scrollIntoViewIfNeeded();
      await page.evaluate(()=>document.fonts.ready);
      const link=registration.getByRole('link',{name:'工信部备案查询',exact:true});
      const geometry=await link.evaluate(el=>{const r=el.getBoundingClientRect(),p=el.previousElementSibling.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,numberBottom:p.bottom,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),href:el.href,target:el.target,rel:el.rel};});
      assert.equal(geometry.href,'https://beian.miit.gov.cn/');
      assert.equal(geometry.target,'_blank');assert.match(geometry.rel,/noopener/);
      assert.ok(geometry.height>=44&&geometry.hit,'Query link is a real reachable touch target');
      assert.ok(geometry.y>=geometry.numberBottom-.5,'Query is below the full App filing number');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'No document horizontal overflow');
      return geometry;
    }
    if(!signedOutOnly)for(const size of [{width:390,height:844,font:16},{width:320,height:640,font:16},{width:320,height:640,font:32}]){
      const {context,page,destinations}=await setup(size.width,size.height,size.font,true);
      await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
      assert.equal(await page.title(),'微光英语');
      await page.getByRole('button',{name:'展开导航',exact:true}).click();
      await page.locator('.workspace-sidebar-bottom').getByRole('button',{name:'设置',exact:true}).click();
      await page.getByRole('button',{name:'关于微光英语',exact:true}).click();
      const about=page.locator('[data-v040-page="about"]');
      await about.getByRole('heading',{name:'关于微光英语',exact:true}).waitFor();
      const geometry=await inspectRegistration(page,about);
      const screenshot=`about-${size.width}-root${size.font}.png`;
      await page.screenshot({path:path.join(out,screenshot)});
      // The actual Harmony shared entry retargets HTTPS anchors to _self.
      // Keep that behavior; do not demand a desktop popup or modify the host.
      await Promise.all([page.waitForURL('https://beian.miit.gov.cn/'),about.getByRole('link',{name:'工信部备案查询',exact:true}).click()]);
      await page.waitForLoadState('domcontentloaded');
      assert.equal(page.url(),'https://beian.miit.gov.cn/');
      assert.deepEqual(destinations,['https://beian.miit.gov.cn/']);
      report.cases.push({kind:'authenticated-about',...size,geometry,screenshot,queryClick:'actual shared entry navigated to expected URL; destination response is controlled fixture'});
      await context.close();
    }
    const {context,page}=await setup(390,844,16,false);
    // With all external providers disabled, the real anonymous entry can show
    // service-unavailable guidance. Public policy access must still work.
    await page.locator('.workspace-account').waitFor();
    assert.equal(await page.getByRole('heading',{name:'今日',exact:true}).count(),0);
    await page.getByRole('link',{name:'隐私政策',exact:true}).click();
    const reader=page.locator('.v041-public-info-dialog');
    await reader.getByText('微光英语在提供英语学习功能时',{exact:false}).waitFor();
    const geometry=await inspectRegistration(page,reader);
    await page.screenshot({path:path.join(out,'signed-out-public-filing-390.png')});
    assert.equal(await page.evaluate(()=>localStorage.getItem('lantern-v1-'+ 'usr_bbbbbbbb-2222-4222-8222-222222222222')),null);
    report.cases.push({kind:'signed-out-public-policy',geometry,screenshot:'signed-out-public-filing-390.png',learningStorageUntouched:true});
    await context.close();
    assert.deepEqual(report.errors,[]);
    report.status='PASS';
  }catch(error){report.status='FAIL';report.failure=String(error.stack||error);process.exitCode=1;}
  finally{
    for(const context of contexts)await context.close().catch(()=>{});
    if(browser)await browser.close();if(server)await server.close();report.resourcesClosed=true;
    fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({output:out,...report},null,2));
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
