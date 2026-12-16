'use strict';
// Actual frozen anonymous UI; synthetic session discovery only, no credentials.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{createHash}=require('node:crypto'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),stage=path.resolve(process.argv[2]),pin=process.argv[3];
const out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-release-account-copy-')),origin='https://lantern.local';
async function main(){
 const report={stage,pin,checks:[],outside:[],errors:[]};let browser,page;
 try{
  const {verifyPublicStage}=await import(pathToFileURL(path.join(root,'scripts/build-public-release.mjs')));const manifest=await verifyPublicStage(stage,pin);
  const files=new Map(manifest.files.filter(f=>f.path.startsWith('resources/rawfile/web/')).map(f=>[f.path.slice(22),f]));
  browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.addInitScript(()=>{window.LanternAuthHost={request(raw){const op=JSON.parse(raw),discovery=op.action==='providers'||op.action==='phone-status';queueMicrotask(()=>window.__lanternAuthReceive?.({id:op.id,version:op.version,status:discovery?200:401,body:op.action==='providers'?{huaweiLogin:false,huaweiBinding:false}:op.action==='phone-status'?{capabilities:{phoneLogin:false,phoneBinding:false}}:{code:'unauthorized'}}));}};});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin){report.outside.push(url.origin);return route.abort();}const f=files.get(url.pathname==='/'?'index.html':url.pathname.slice(1));if(!f)return route.fulfill({status:404,body:''});const bytes=fs.readFileSync(path.join(stage,f.path));assert.equal(createHash('sha256').update(bytes).digest('hex'),f.sha256);return route.fulfill({body:bytes,contentType:{'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.png':'image/png'}[path.extname(f.path)]||'application/octet-stream'});});
  page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));await page.goto(origin);
  await page.getByRole('button',{name:'帮助',exact:true}).click();await page.getByText('账号规则',{exact:true}).click();
  const help=page.locator('.login-simple-help');await help.waitFor();
  assert.ok(!(await help.innerText()).includes('12 小时'));assert.ok(!(await help.innerText()).includes('12小时'));
  await page.screenshot({path:path.join(out,'login-help-390.png')});report.checks.push('anonymous login help has no obsolete fixed 12-hour expiry');
  await help.getByRole('button',{name:'关闭',exact:true}).click();
  const clean=s=>s.replaceAll('**','').replace(/\s+/g,' ').trim();
  for(const [kind,label] of [['privacy','隐私政策'],['terms','用户协议']]){
   await page.getByRole('link',{name:label,exact:true}).first().click();
   const body=page.locator('[data-public-info-kind="'+kind+'"] .v041-public-info-body').first();await body.waitFor();
   const actual=(await body.locator(':scope > h3, :scope > p').allTextContents()).map(clean);
   const document=JSON.parse(fs.readFileSync(path.join(root,'content/legal',kind+'.json')));
   assert.deepEqual(actual,document.blocks.map(b=>clean(b.text)));
   report.checks.push(kind+' anonymous bundled paragraphs match exact current source ('+actual.length+')');
   if(kind==='privacy')assert.ok(actual.some(t=>t.includes('主动语音输入由设备离线识别')&&t.includes('不上传录音')));
   await page.getByRole('button',{name:'返回',exact:true}).click();await page.getByRole('button',{name:'帮助',exact:true}).waitFor();
  }
  assert.deepEqual(report.outside,[]);assert.deepEqual(report.errors,[]);report.status='PASS_COMPILED_ANONYMOUS_COPY';
 }catch(error){report.status='FAIL';report.failure=error.stack;process.exitCode=1;if(page){await page.screenshot({path:path.join(out,'failure.png')});fs.writeFileSync(path.join(out,'failure-dom.txt'),await page.locator('body').innerText());}}
 finally{await browser?.close();report.limits=['Synthetic unauthenticated discovery; no real login, supplier, permission or legal human approval.'];fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({out,...report}));}
}
main();
