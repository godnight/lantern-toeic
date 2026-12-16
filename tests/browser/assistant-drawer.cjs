'use strict';
// Narrow real-artifact regression: drawer must receive ordinary pointer clicks
// above the fixed assistant. All identity/config responses are synthetic.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),{pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),stage=path.resolve(process.argv[2]),pin=process.argv[3],expectedBlocked=process.argv.includes('--expect-blocked');
const out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-assistant-drawer-')),origin='https://lantern.local';
const owner={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_drawer'};
async function main(){
 const report={stage,pin,source:require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),checks:[],errors:[],external:[],screenshots:[]};let browser,page;
 try{
  const {verifyPublicStage}=await import(pathToFileURL(path.join(root,'scripts/build-public-release.mjs')));const manifest=await verifyPublicStage(stage,pin);
  const files=new Map(manifest.files.filter(f=>f.path.startsWith('resources/rawfile/web/')).map(f=>[f.path.slice(22),f]));
  browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});const context=await browser.newContext({viewport:{width:320,height:568},serviceWorkers:'block'});
  await context.addInitScript(owner=>{
   window.LanternAuthHost={request(raw){const op=JSON.parse(raw);const body=op.action==='session'?{user:owner,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},session:{validForMs:3600000}}:op.action==='providers'?{huaweiLogin:false,huaweiBinding:false}:{capabilities:{phoneLogin:false,phoneBinding:false}};queueMicrotask(()=>window.__lanternAuthReceive?.({id:op.id,version:op.version,status:200,body}));}};
   window.LanternAssistantHost={request(raw){const op=JSON.parse(raw);queueMicrotask(()=>window.__LANTERN_ASSISTANT_REPLY__?.({version:1,id:op.id,ok:true,config:{provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',hasKey:false}}));},cancel(){}};
  },owner);
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin){report.external.push(url.origin);return route.abort();}const name=url.pathname==='/'?'index.html':url.pathname.slice(1),file=files.get(name);if(!file)return route.fulfill({status:404,body:''});const bytes=fs.readFileSync(path.join(stage,file.path));assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);return route.fulfill({body:bytes,contentType:{'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.png':'image/png','.mp3':'audio/mpeg','.wav':'audio/wav'}[path.extname(name)]||'application/octet-stream'});});
  page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));await page.goto(origin);await page.getByRole('heading',{name:'今日',exact:true}).waitFor();await page.getByRole('button',{name:'制定单词计划',exact:true}).waitFor();
  const question=()=>page.getByRole('textbox',{name:'输入学习问题'}),button=name=>page.getByRole('button',{name,exact:true});
  await question().fill('保留这条草稿');
  report.fixedAncestors=await question().evaluate(el=>{const rows=[];for(let p=el.closest('.learning-assistant-home').parentElement;p;p=p.parentElement){const style=getComputedStyle(p);rows.push({tag:p.tagName,class:p.className,transform:style.transform,perspective:style.perspective,filter:style.filter,contain:style.contain});}return rows;});
  await button('展开导航').click();await page.evaluate(async()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));
  report.hit=await button('设置').evaluate(el=>{const r=el.getBoundingClientRect();return {button:r.toJSON(),topAtCenter:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML,ancestors:[el.closest('.v040-workspace-shell'),document.querySelector('.learning-assistant-home')].map(e=>({class:e.className,isolation:getComputedStyle(e).isolation,zIndex:getComputedStyle(e).zIndex}))};});
  const shot=path.join(out,'drawer-320.png');await page.screenshot({path:shot});report.screenshots.push(shot);
  let clickError;try{await button('设置').click({timeout:1800});}catch(error){clickError=error.message;}
  if(expectedBlocked){assert.ok(clickError?.includes('intercepts pointer events'));assert.ok(report.hit.topAtCenter.includes('textarea'));report.status='PASS_REPRODUCED_COMPILED_LAYER_DEFECT';report.failure=clickError;return;}
  assert.equal(clickError,undefined);await button('关于微光英语').waitFor();report.checks.push('320 short-screen drawer settings receives real click');
  await button('关于微光英语').click();await page.getByRole('button',{name:'检查更新',exact:true}).waitFor();report.checks.push('drawer to About official-update entry');
  await button('微光英语，返回今日').click();await question().waitFor();assert.equal(await question().inputValue(),'保留这条草稿');report.checks.push('navigation preserves same assistant draft');
  await button('发送问题').click();await page.getByRole('heading',{name:'模型设置',exact:true}).waitFor();await button('关闭模型设置').click();await page.getByRole('heading',{name:'学习助手',exact:true}).waitFor();await button('返回首页').click();assert.equal(await question().inputValue(),'保留这条草稿');report.checks.push('settings and chat portals return to same draft');
  await page.setViewportSize({width:390,height:844});await button('展开导航').click();await button('设置').click();await button('关于微光英语').waitFor();report.checks.push('390 drawer settings receives real click');
  assert.equal(report.external.length,0);assert.deepEqual(report.errors,[]);report.status='PASS_COMPILED_DRAWER_ASSISTANT_DELTA';
 }catch(error){report.status='FAIL';report.failure=error.stack;process.exitCode=1;if(page){await page.screenshot({path:path.join(out,'failure.png')});fs.writeFileSync(path.join(out,'failure-dom.txt'),await page.locator('body').innerText());}}
 finally{await browser?.close();report.limits=['Same supplied compiled product, synthetic identity/configuration only; no phone, model request or algorithm/CAP rerun.'];fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({out,status:report.status,checks:report.checks,failure:report.failure}));}
}
main();
