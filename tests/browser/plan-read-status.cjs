'use strict';
// Source entry in isolated Chromium. Native session is simulated, storage and UI are real.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright');
const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');
const root=path.resolve(__dirname,'../..'),origin='https://lantern.local';

async function compile(){
  const result=await build({
    absWorkingDir:root,entryPoints:['mobile/src/main.tsx'],write:false,outdir:root,
    bundle:true,format:'iife',target:'es2022',jsx:'automatic',alias:{'@':root},
    define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',
    plugins:[{name:'styles',setup(b){
      b.onLoad({filter:/[\\/]app[\\/]globals\.css$/},async ({path:file})=>({
        loader:'css',contents:(await postcss([tailwind({base:root})]).process(fs.readFileSync(file,'utf8'),{from:file})).css
      }));
      b.onResolve({filter:/^\//},a=>a.kind==='url-token'?{path:a.path,external:true}:undefined);
    }}]
  });
  return new Map(result.outputFiles.map(f=>['/'+path.basename(f.path),f.contents]));
}

function testAccount(){
  const user={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_a'};
  const profile={name:user.username,lrGoal:650,speakingGoal:130,examDate:'2026-12-20',dailyMinutes:25,timezone:'Asia/Shanghai',theme:'paper',weeklyTarget:4,onboarded:true};
  window.key='lantern-v1-'+user.id;
  if(localStorage.getItem(window.key)===null)localStorage.setItem(window.key,JSON.stringify({data:{schemaVersion:2,profile,attempts:[],checkins:[],recordings:[],questionMarks:[],resourceTasks:[]}}));
  window.LanternAuthHost={request(raw){
    const {id,action,version}=JSON.parse(raw);
    const reply=(status,body)=>queueMicrotask(()=>window.__lanternAuthReceive?.({id,status,body,version}));
    if(action==='providers')return reply(200,{huaweiLogin:false,huaweiBinding:false});
    if(action==='session')return reply(200,{user,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},session:{validForMs:3600000}});
    reply(503,{code:'native-auth-unavailable'});
  }};
  if(sessionStorage.holdRead){
    const open=IDBFactory.prototype.open,jobs=[];
    let hold=true;
    window.waiting=()=>jobs.length;
    window.unlockRead=()=>{hold=false;jobs.splice(0).forEach(run=>run());};
    IDBFactory.prototype.open=function(...args){
      const request=open.apply(this,args);
      if(args[0]==='lantern-workflow-v1'&&hold)Object.defineProperty(request,'onsuccess',{
        set(fn){request.addEventListener('success',e=>hold?jobs.push(()=>fn(e)):fn(e));}
      });
      return request;
    };
  }
}

(async()=>{
  const files=await compile(),chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser=await chromium.launch({executablePath:fs.existsSync(chrome)?chrome:undefined,args:['--mute-audio']});
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,timezoneId:'Asia/Shanghai'});
  const page=await ctx.newPage(),errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const settings=async()=>{
    await button('展开导航').tap();
    await page.locator('#workspace-drawer').getByRole('button',{name:'设置',exact:true}).tap();
    await page.locator('.v040-profile').waitFor();
  };
  const value=page.locator('.v040-settings-row').filter({hasText:'学习计划'}).locator('.v040-setting-value');
  const panel=page.locator('.workspace-backups .panel').filter({hasText:'计划文本'}).first();
  const exportPlan=button('导出计划文本');
  const delayedRead=async()=>{
    await page.evaluate(()=>{sessionStorage.holdRead='1';});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.waiting()>0);
    await settings();
    assert.equal(await value.innerText(),'读取中…');
  };
  try{
    await ctx.addInitScript(testAccount);
    await ctx.route('**/*',route=>{
      const {origin:site,pathname:name}=new URL(route.request().url());
      if(site!==origin)return route.abort();
      if(name==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/main.css"><script src="/practice-history-guard.js"></script></head><body><div id="root"></div><script src="/main.js"></script></body></html>'});
      if(files.has(name))return route.fulfill({contentType:name.endsWith('.js')?'application/javascript':'text/css',body:Buffer.from(files.get(name))});
      const file=path.resolve(root,'public','.'+name);
      return file.startsWith(path.join(root,'public')+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await button('制定单词计划').tap();
    await page.getByLabel('每日新词').fill('100');
    for(const input of await page.locator('.phase2-weekday-picker input').all())await input.check();
    await button('保存计划').click();
    await button('开始背词').waitFor();
    await delayedRead();
    await page.evaluate(()=>window.unlockRead());
    await page.getByText('每天 100 词',{exact:true}).waitFor();
    console.log('PASS Settings shows pending then 100 words');
    await delayedRead();
    await button('数据管理').tap();
    await panel.getByText('正在读取单词计划…').waitFor();
    assert.ok(await exportPlan.isDisabled());
    const box=async()=>page.getByRole('heading',{name:'学习记录',exact:true}).evaluate(async node=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return node.getBoundingClientRect().top+scrollY;
    });
    const before=await box();
    await page.evaluate(()=>window.unlockRead());
    await panel.getByText('可阅读，不用于恢复。').waitFor();
    assert.ok(await exportPlan.isEnabled());
    const after=await box();
    assert.ok(Math.abs(after-before)<=1,'lower panel moved');
    console.log('PASS Data management switches pending to exportable; record position delta',after-before);
    await page.evaluate(()=>{delete sessionStorage.holdRead;sessionStorage.valid=localStorage.getItem(window.key);localStorage.setItem(window.key,'{invalid');});
    await page.reload({waitUntil:'domcontentloaded'});
    await settings();
    assert.equal(await value.innerText(),'暂时无法读取');
    await button('数据管理').tap();
    await panel.getByText('学习记录暂时无法读取').waitFor();
    for(const control of [exportPlan,button('备份学习进度'),button('恢复学习进度')])assert.ok(await control.isDisabled());
    assert.equal(await page.locator('.v041-vocabulary-data .v041-word-read-status').count(),0);
    assert.equal(await page.evaluate(()=>localStorage.getItem(window.key)),'{invalid');
    await page.evaluate(()=>localStorage.setItem(window.key,sessionStorage.valid));
    await Promise.all([page.waitForEvent('domcontentloaded'),button('重新读取计划').tap()]);
    await settings();
    await page.getByText('每天 100 词',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS Unreadable bytes remain intact and explicitly repaired records recover via retry');
  }catch(e){
    console.error(errors.slice(0,3), (await page.locator('body').innerText({timeout:1500}).catch(()=>'' )).slice(0,550));
    throw e;
  }finally{await browser.close();}
})().catch(e=>{console.error(e.message.slice(0,950));process.exitCode=1;});
