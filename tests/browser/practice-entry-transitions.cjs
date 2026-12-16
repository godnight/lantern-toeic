'use strict';
// Real NativeAccountRoot + Practice, local IDB and public photos. No network, device or real account.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { build } = require('esbuild'), { chromium } = require('playwright');
const postcss = require('postcss'), tailwind = require('@tailwindcss/postcss');
const root = path.resolve(__dirname, '../..'), origin = 'https://lantern.local';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-practice-entry-'));
// Use the same C paper and directory fields as the public selector.
const paper = require('../../content/formal-release-20261204/exam-c.json');
const item = require('../../content/public-release-selection.json').examPackages.packages.find(p=>p.sha256===paper.packageSha256);
const examFile=path.resolve(root,item.path), examPath='/exams/'+item.sha256+'.json';
const html = '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/main.css"><script src="/practice-history-guard.js"></script></head><body><div id="root"></div><script src="/main.js"></script></body></html>';

async function compile() {
  const {describePublicExam}=await import('../../scripts/select-public-exams.mjs');
  const bytes=fs.readFileSync(examFile);
  assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),item.sha256);
  const {exam,fingerprint,decodedBytes}=await describePublicExam(bytes);
  const bundle = {examId:item.examId,version:item.version,bytes:item.bytes,sha256:item.sha256,path:examPath,title:exam.title,
    displayTitle:paper.displaySource.title,displaySource:paper.displaySource,fingerprint,decodedBytes};
  const result = await build({
    absWorkingDir:root, entryPoints:['mobile/src/main.tsx'], write:false, outdir:out,
    bundle:true, format:'iife', target:'es2022', jsx:'automatic', alias:{'@':root},
    define:{'process.env.NODE_ENV':'"production"'}, logLevel:'error',
    plugins:[{name:'product-css', setup(b) {
      b.onLoad({filter:/[\\/]lib[\\/]bundled-exam-input\.ts$/}, ()=>({
        contents:'export const BUNDLED_EXAMS='+JSON.stringify([bundle])
      }));
      b.onLoad({filter:/[\\/]app[\\/]globals\.css$/}, async ({path:file}) => ({
        loader:'css', contents:(await postcss([tailwind({base:root})]).process(fs.readFileSync(file,'utf8'),{from:file})).css
      }));
      b.onResolve({filter:/^\//}, a => a.kind==='url-token' ? {path:a.path,external:true} : undefined);
    }}]
  });
  return new Map(result.outputFiles.map(f => ['/'+path.basename(f.path), Buffer.from(f.contents)]));
}

function syntheticAccount() {
  const user = {id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_a'};
  const profile = {name:user.username,lrGoal:650,speakingGoal:130,examDate:'2026-12-20',dailyMinutes:25,timezone:'Asia/Shanghai',theme:'paper',weeklyTarget:4,onboarded:true};
  localStorage.setItem('lantern-v1-'+user.id, JSON.stringify({data:{schemaVersion:2,profile,attempts:[],checkins:[],recordings:[],questionMarks:[],resourceTasks:[]}}));
  window.LanternAuthHost = {request(raw) {
    const {id,action,version} = JSON.parse(raw);
    const reply = (status,body) => queueMicrotask(()=>window.__lanternAuthReceive?.({id,status,body,version}));
    if (action==='providers') return reply(200,{huaweiLogin:false,huaweiBinding:false});
    if (action==='session') return reply(200,{user,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},session:{validForMs:3600000}});
    reply(503,{code:'native-auth-unavailable'});
  }};
}

async function measure(page) {
  return page.evaluate(async () => {
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const box = selector => document.querySelector('.listening-practice-page '+selector).getBoundingClientRect();
    const img = document.querySelector('.practice-image-button img');
    return {url:img.getAttribute('src'), width:img.naturalWidth, y:scrollY, header:box('header').bottom,
      head:box('.question-head').top, top:box('.question-image').top, height:box('.question-image').height,
      prompt:box('.question-prompt').top, footer:box('.practice-footer').top};
  });
}

async function mockTransitions(page,tap,record) {
  const entry = page.getByRole('button',{name:/完整听读模考/});
  await entry.waitFor();
  await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
  const position = () => entry.evaluate(b=>({y:scrollY,top:b.getBoundingClientRect().top,focused:b===document.activeElement}));
  const data=record.mock={before:await position()};
  await entry.tap();
  const panel = page.getByRole('region',{name:'完整听读模考'});
  const prepare = panel.getByRole('button',{name:'音频预检与新考试'});
  await prepare.waitFor();
  const url=origin+examPath, alert=panel.getByRole('alert');
  const picker=panel.getByLabel('选择题包 JSON');
  await picker.dispatchEvent('cancel');
  await picker.setInputFiles([]);
  assert.equal(await alert.count(),0);
  const importing=record.viewport.width===390;
  let release;
  const hold = new Promise(resolve=>{release=resolve;});
  await page.route(url,async route=>{
    if(importing)return route.fulfill({path:examFile,contentType:'application/json'});
    await hold;await route.abort().catch(()=>{});
  },{times:1});
  const requested = page.waitForRequest(url);
  await prepare.tap();
  await requested;
  if(importing){
    // Verify ingestion is actually in progress before aborting. Read only this fresh context.
    await page.waitForFunction(()=>new Promise((resolve,reject)=>{
      const open=indexedDB.open('lantern-private-exams-v1');
      open.onupgradeneeded=()=>open.transaction.abort();
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const db=open.result, count=db.transaction('v040ImportChunks').objectStore('v040ImportChunks').count();
        count.onsuccess=()=>resolve(count.result>0);
        count.onerror=()=>reject(count.error);
        db.close();
      };
    }));
  }
  data.cancelPhase=importing?'confirmed-spooled-chunks':'waiting-for-response';
  await tap('取消文件操作');
  await page.locator('.mock-exam[aria-busy="false"]').waitFor();
  release();
  data.cancelAlert=(await alert.allTextContents()).join('');
  data.cancelNotice=await panel.innerText();
  await page.screenshot({path:path.join(out,record.viewport.width+'-cancel.png')});
  await page.route(url,r=>r.fulfill({status:503}),{times:1});
  await prepare.tap();
  await alert.waitFor();
  data.failure=await alert.innerText();
  await tap('返回学习');
  await entry.waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  data.after=await position();
  console.log({before:data.before,after:data.after,cancel:data.cancelAlert,failure:data.failure});
  assert.ok(data.before.y>0);
  assert.equal(data.after.y,data.before.y);
  assert.equal(data.after.top,data.before.top);
  assert.ok(data.after.focused);
  assert.equal(data.cancelAlert,'');
  assert.match(data.cancelNotice,/已取消/);
  assert.match(data.failure,/下载未完成/);
  assert.doesNotMatch(data.failure,/原考试截止|未完成不能视为已保存/);
}

async function run(browser, files, viewport, report, injectFailure=false, material=false) {
  const ctx = await browser.newContext({viewport, hasTouch:true, timezoneId:'Asia/Shanghai'});
  const page = await ctx.newPage(), errors = [];
  const record = {viewport,errors};
  report.push(record);
  page.on('pageerror', e=>errors.push(e.message));
  let release, failNext = false;
  const pending = new Promise(resolve=>{release=resolve;});
  const mime = {'.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.mp3':'audio/mpeg'};
  try {
    await page.addInitScript(syntheticAccount);
    await ctx.route('**/*',async route=>{
      const {origin:site,pathname:name} = new URL(route.request().url());
      if (site!==origin) return route.abort();
      if (name==='/') return route.fulfill({contentType:'text/html',body:html});
      if (/^\/(?:listening[^/]+\/.*\.png|images\/office-practice\.webp)$/.test(name)) {
        await pending;
        if (failNext) {failNext=false;return route.fulfill({status:503,body:''});}
      }
      const publicFile = path.resolve(root,'public','.'+name);
      if (!publicFile.startsWith(path.join(root,'public')+path.sep)) return route.abort();
      const body = files.get(name) ?? (fs.existsSync(publicFile)&&fs.statSync(publicFile).isFile()?fs.readFileSync(publicFile):null);
      return body ? route.fulfill({contentType:mime[path.extname(name)],body}) : route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!!window.__LANTERN_HARMONY__?.onAppState);
    await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(true));
    const tap = (name) => page.getByRole('button',{name,exact:true}).tap();
    await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
    await tap('展开导航');
    await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'练习',exact:true}).tap();
    if (material) {
      await page.locator('.listening-entry').tap();
      await tap('全部听力');
      await page.getByText('按材料选择',{exact:true}).tap();
      await page.locator('#practice-material').selectOption('question:v049-p1x12-01');
      const start=page.getByRole('button',{name:/开始这段材料/});
      await start.scrollIntoViewIfNeeded();
      record.materialScroll=await page.evaluate(()=>window.scrollY);
      assert.ok(record.materialScroll>0);
      await start.tap();
    } else {
      if (!injectFailure) await mockTransitions(page,tap,record);
      await tap(/听力\s*Part 1–4/);
      await tap('听力 · Part 1 · 开始');
    }
    const practice = page.locator('.listening-practice-page'), img = practice.locator('.question-image');
    const radio = practice.getByRole('radio').last();
    await radio.waitFor();
    record.before = await measure(page);
    release();
    await img.evaluate(i=>i.decode());
    record.after = await measure(page);
    await page.evaluate(()=>scrollTo(0,70));
    record.scroll = await measure(page);
    await tap('放大本题配图');
    await page.locator('.practice-image-dialog img').evaluate(i=>i.decode());
    await tap('返回题目');
    await page.locator('.practice-image-dialog').waitFor({state:'hidden'});
    record.returned = await measure(page);
    if(material) {
      for(const frame of [record.before,record.after]) {
        assert.equal(frame.y,0,'a new photo exercise must not inherit the material list offset');
        assert.ok(frame.head>=frame.header&&frame.top+frame.height<=frame.footer);
      }
      assert.equal(record.scroll.y,70);
      assert.equal(record.returned.y,70);
      assert.deepEqual(errors,[]);
      return;
    }
    await radio.tap();
    await tap('确认答案');
    await practice.locator('.answer-feedback').waitFor();
    await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
    record.bottom = await measure(page);
    failNext = injectFailure;
    await tap('下一题');
    await page.waitForFunction(src=>{const i=document.querySelector('.practice-image-button img');return i&&i.getAttribute('src')!==src;},record.after.url);
    if (injectFailure) {
      const alert = practice.getByRole('alert').filter({hasText:'配图暂时无法显示'});
      await alert.waitFor();
      record.failure = await measure(page);
      await page.screenshot({path:path.join(out,'390-failure.png')});
      await radio.tap();
      const confirm = practice.getByRole('button',{name:'确认答案',exact:true});
      assert.equal(await confirm.isDisabled(),true);
      // Leave the retry control visible and stay within both documents' scroll ranges.
      await page.evaluate(()=>scrollTo(0,70));
      await tap('重试加载图片');
      await alert.waitFor({state:'hidden'});
      assert.equal(await radio.getAttribute('aria-checked'),'true');
      assert.equal(await confirm.isEnabled(),true);
      assert.equal((await measure(page)).y,70);
    }
    await img.evaluate(i=>i.decode());
    record.next = await measure(page);
    if (!injectFailure) {
      await page.screenshot({path:path.join(out,viewport.width+'-next.png')});
      await page.evaluate(()=>scrollTo(0,16));
      await practice.locator('.training-question-nav [aria-current="step"]').tap();
      assert.equal((await measure(page)).y,16,'same question navigation retains position');
    }
    console.log(viewport.width, {promptShift:record.after.prompt-record.before.prompt, nextTop:(record.failure??record.next).top, injectFailure});
  } catch (error) {
    console.error('Errors:', errors, (await page.locator('body').innerText()).slice(-700));
    throw error;
  } finally {release();await ctx.close();}
}

(async()=>{
  const report = [], files = await compile();
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({executablePath:fs.existsSync(chrome)?chrome:undefined, args:['--mute-audio']});
  try {
    await run(browser,files,{width:432,height:768},report,false,true);
    for (const viewport of [{width:460,height:760},{width:390,height:844}]) await run(browser,files,viewport,report);
    await run(browser,files,{width:390,height:844},report,true);
    for (const {before,after,scroll,returned,bottom,failure,next,errors,materialScroll} of report) {
      assert.deepEqual(errors,[]);
      assert.equal(before.width,0);
      assert.equal(after.width,1536);
      assert.ok(Math.abs(before.prompt-after.prompt)<=1,'delayed photo must not move the prompt');
      assert.ok(scroll.y>0 && scroll.y===returned.y,'same question keeps its scroll after zoom');
      if(materialScroll)continue;
      assert.ok(bottom.y>after.top,'previous explanation was read to the bottom');
      assert.equal(next.width,1536);
      assert.notEqual(next.url,after.url);
      const first = failure??next;
      assert.ok(first.head>=first.header && first.top+first.height<=first.footer,'new question and photo start in view');
    }
    console.log('PASS mock return, cancellation vs failure, Part 1 image geometry, zoom, next and retry');
  } finally {
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
    console.log(out);
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
