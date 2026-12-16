'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),provenanceRoot=process.env.LANTERN_AI_PROVENANCE_ROOT||root;
const out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-ai-label-ui-')),stage=path.join(out,'fixture'),posix=s=>s.replaceAll('\\','/');
let activePage;
const report={scope:'Actual UI/source CSS and exact-hash provenance getter; synthetic provenance rows and workflow/native ports, no phone or Shared build',checks:[],errors:[],external:0,output:out};
(async()=>{
 fs.mkdirSync(stage);const data=path.join(stage,'ai-data.js');
 fs.writeFileSync(data,'export const AI_CONTENT_PROVENANCE={schemaVersion:1,questions:{},words:{},ears:{},exams:{},assets:{}};');
 fs.writeFileSync(path.join(stage,'index.html'),'<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/entry.jsx"></script></html>');
 fs.writeFileSync(path.join(stage,'entry.jsx'),`import '${posix(path.join(root,'tests/browser/ai-origin-label.fixture.jsx'))}';`);
 const fileUrl=name=>JSON.stringify(pathToFileURL(require.resolve(name)).href),literal=s=>JSON.stringify(posix(s));
 const config=path.join(stage,'vite.config.mjs');fs.writeFileSync(config,`import react from ${fileUrl('@vitejs/plugin-react')};import tailwind from ${fileUrl('@tailwindcss/postcss')};export default {root:${literal(stage)},publicDir:false,cacheDir:${literal(path.join(stage,'cache'))},plugins:[react()],css:{postcss:{plugins:[tailwind()]}},resolve:{alias:[{find:'@/lib/ai-content-provenance',replacement:${literal(path.join(provenanceRoot,'lib/ai-content-provenance.ts'))}},{find:'./ai-content-provenance-data',replacement:${literal(data)}},{find:'__QA_AI_DATA__',replacement:${literal(data)}},{find:'@',replacement:${literal(root)}},{find:/^react$/,replacement:${literal(require.resolve('react'))}},{find:/^react\\/jsx-runtime$/,replacement:${literal(require.resolve('react/jsx-runtime'))}},{find:/^react-dom\\/client$/,replacement:${literal(require.resolve('react-dom/client'))}}],dedupe:['react','react-dom']},build:{target:'esnext',outDir:'dist',emptyOutDir:true,copyPublicDir:false}};`);
 if(process.env.LANTERN_AI_UI_DIST){fs.cpSync(process.env.LANTERN_AI_UI_DIST,path.join(stage,'dist'),{recursive:true});report.reusedFixture=process.env.LANTERN_AI_UI_DIST;}else{const {build}=await import(pathToFileURL(require.resolve('vite')).href);await build({configFile:config,configLoader:'native',logLevel:'warn'});}
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--mute-audio']});
 try{
  for(const width of [320,390]){
   const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();activePage=page;
   await context.route('**/*',route=>{
    const url=new URL(route.request().url());if(url.origin!=='https://lantern.local'){report.external++;return route.abort();}
    const isPublic=/^\/(audio|images|art|content)\//.test(url.pathname),base=isPublic?path.join(root,'public'):path.join(stage,'dist'),file=path.resolve(base,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if(!file.startsWith(base+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
    return route.fulfill({body:fs.readFileSync(file),contentType:{'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.mp3':'audio/mpeg','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'}[path.extname(file)]||'application/octet-stream'});
   });
   page.on('pageerror',e=>report.errors.push(e.message));await page.goto('https://lantern.local/');await page.locator('.v045-stable-word-card').waitFor({timeout:60000});
   assert.equal(await page.locator('.ai-word-corner').innerText(),'语音 AI 生成');
   const geometry=()=>page.evaluate(()=>{const selectors=['.v045-stable-word-card','.phase2-word-header','.phase2-word-controls'];return selectors.map(s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};});});
   const before=await geometry();await page.getByRole('button',{name:'认识',exact:true}).click();await page.locator('.phase2-next-word').waitFor();
   assert.deepEqual(await geometry(),before);assert.deepEqual(await page.evaluate(()=>window.__aiQA.calls.ratings),['known']);
   await page.locator('[data-audio-mode=word] button').click();await page.waitForFunction(()=>document.querySelector('[data-audio-mode=word]')?.getAttribute('data-audio-state')==='playing');await page.locator('[data-audio-mode=word] button').click();assert.deepEqual(await geometry(),before);
   await page.screenshot({path:path.join(out,`word-${width}.png`)});
   await page.evaluate(()=>window.__aiQA.mutate());await page.waitForFunction(()=>!document.querySelector('.ai-word-corner'));
   report.checks.push({width,check:'word rating/reveal keeps card/header/actions geometry; actual word MP3 play/pause; audio-only exact snapshot; changed example removes label'});
   // Fresh unmixed fixture state for the long-word case.
   await page.goto('https://lantern.local/?mode=long');await page.locator('.ai-word-corner').waitFor();
   assert.equal(await page.locator('.ai-word-corner').innerText(),'例句 AI 辅助生成 · 语音 AI 生成');
   const long=await page.evaluate(()=>{const label=document.querySelector('.ai-word-corner').getBoundingClientRect(),node=document.querySelector('.phase2-current-word'),range=document.createRange();range.selectNodeContents(node);const text=range.getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,label:{left:label.left,right:label.right,bottom:label.bottom},text:{top:text.top,left:text.left,right:text.right},overlap:label.left<text.right&&label.right>text.left&&label.bottom>text.top};});
   report.longObservation=long;await page.screenshot({path:path.join(out,`long-${width}.png`)});assert.equal(long.overflow,false);assert.equal(long.overlap,false);report.checks.push({width,check:'long word and mixed-source label remain readable without text overlap',geometry:long});
   await page.evaluate(()=>window.__aiQA.show('ear'));await page.getByRole('heading',{name:'磨耳朵',exact:true}).waitFor();
   await page.locator('.ear-transport').click();assert.equal(await page.evaluate(()=>window.__aiQA.state().playing),true);
   await page.getByRole('button',{name:'查看本组短句',exact:true}).click();await page.locator('.ear-transcript-tools .ai-origin-label').waitFor();
   await page.evaluate(()=>window.__aiQA.setEar(35));await page.waitForFunction(()=>document.querySelector('.ear-transcript [aria-current=true]')?.querySelector('.ear-line-number')?.textContent.includes('2'));
   assert.equal(await page.locator('.ear-transcript [aria-current=true]').count(),1);
   await page.locator('.ear-transcript').hover();await page.mouse.wheel(0,600);await page.getByRole('button',{name:'回到当前句',exact:true}).waitFor();
   assert.equal(await page.locator('.ear-transcript-tools').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
   await page.screenshot({path:path.join(out,`ear-${width}.png`)});await page.getByRole('button',{name:'回到当前句',exact:true}).click();
   await page.keyboard.press('Escape');await page.locator('.ear-transport').click();assert.equal(await page.evaluate(()=>window.__aiQA.state().playing),false);
   report.checks.push({width,check:'ear label, current sentence, manual scroll/return and play/pause retain original behavior'});
   await page.evaluate(()=>window.__aiQA.show('practice'));await page.locator('.question-head .ai-origin-label').waitFor();
   assert.equal(await page.locator('.question-head .ai-origin-label').innerText(),'题文 AI 辅助生成');
   await page.getByRole('radio').first().click();await page.getByRole('button',{name:'确认答案',exact:true}).click();
   await page.waitForFunction(()=>window.__aiQA.calls.attempts.length===1);assert.equal(await page.evaluate(()=>window.__aiQA.calls.attempts.length),1);await page.screenshot({path:path.join(out,`practice-${width}.png`)});
   report.checks.push({width,check:'practice one actual choice/submit invokes the original attempt callback once'});
   await page.evaluate(()=>window.__aiQA.show('picture'));await page.locator('.practice-image-button .ai-image-label').waitFor();await page.getByRole('button',{name:'放大本题配图',exact:true}).click();await page.locator('.practice-image-dialog .ai-image-label').waitFor();
   const zoom=await page.locator('.practice-image-dialog .ai-image-surface').evaluate(el=>{const r=el.querySelector('img').getBoundingClientRect(),m=el.querySelector('.ai-image-label');return {min:Math.min(r.width,r.height)*.05,font:parseFloat(getComputedStyle(m).fontSize)};});assert.ok(zoom.font>=zoom.min);await page.waitForTimeout(300);await page.screenshot({path:path.join(out,`image-zoom-${width}.png`)});await page.getByRole('button',{name:'返回题目',exact:true}).click();report.checks.push({width,check:'practice image notice survives original zoom/return and scales to displayed short edge',zoom});
   await page.evaluate(()=>window.__aiQA.show('exam'));await page.locator('.ai-image-label').waitFor();
   const image=await page.locator('.ai-image-surface').evaluate(el=>{const img=el.querySelector('img'),mark=el.querySelector('.ai-image-label'),r=img.getBoundingClientRect(),m=mark.getBoundingClientRect();return {minimum:Math.min(r.width,r.height)*.05,font:parseFloat(getComputedStyle(mark).fontSize),inside:m.left>=r.left&&m.top>=r.top&&m.right<=r.right&&m.bottom<=r.bottom,source:img.getAttribute('src')};});
   assert.ok(image.font>=image.minimum);assert.equal(image.inside,true);await page.getByRole('radio').first().check();assert.deepEqual(await page.evaluate(()=>window.__aiQA.calls.exam),[0]);
   await page.screenshot({path:path.join(out,`exam-${width}.png`)});report.checks.push({width,check:'exam image corner is at least 5% of short edge; original source and choice remain',image});
   await page.evaluate(()=>window.__aiQA.show('library'));await page.locator('.word-open').first().click();await page.locator('.vocab-detail .ai-word-library').waitFor();assert.equal(await page.locator('.vocab-detail .ai-word-library').innerText(),'语音 AI 生成');await page.screenshot({path:path.join(out,`library-${width}.png`)});await page.getByRole('button',{name:'返回结果',exact:true}).click();await page.getByRole('button',{name:/词卡自测/}).click();await page.locator('.word-flashcard .ai-word-library').waitFor();await page.getByRole('button',{name:'查看释义与例句',exact:true}).click();await page.getByRole('button',{name:/记住了/}).waitFor();await page.screenshot({path:path.join(out,`legacy-card-${width}.png`)});report.checks.push({width,check:'library detail and original flashcard show the same exact-snapshot notice; reveal remains usable'});
   await context.close();
  }
  assert.deepEqual(report.errors,[]);assert.equal(report.external,0);report.status='PASS';
 }catch(error){if(activePage&&!activePage.isClosed()){report.lastPage=await activePage.locator('body').innerText();await activePage.screenshot({path:path.join(out,'failure.png')});}throw error;}finally{await browser.close();}
})().catch(error=>{report.status='FAIL';report.failure=error.stack;process.exitCode=1;}).finally(()=>{report.sourcePins=['app/learn/ai-origin-label.tsx','app/learn/ai-origin-label.css','app/learn/vocabulary-plan.tsx','app/learn/vocabulary-library.tsx','app/learn/practice.tsx','app/learn/mock-exam.tsx','mobile/src/ear-lessons/EarListeningCard.tsx','mobile/src/ear-lessons/EarTranscript.tsx','mobile/src/ear-lessons/ear-listening.css','tests/browser/ai-origin-label.fixture.jsx'].map(file=>{const b=fs.readFileSync(path.join(root,file));return {path:file,bytes:b.length,sha256:require('node:crypto').createHash('sha256').update(b).digest('hex')};});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output:out,status:report.status,checks:report.checks.length,failure:report.failure}));});
