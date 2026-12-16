/* Actual MockExamOwner in isolated Chromium with synthetic, read-only repository I/O.
 * This is not a device, real-owner, real-exam, or signed-Shared acceptance test. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..'),fromRoot=createRequire(path.join(root,'package.json'));
const {chromium}=fromRoot('playwright'),syntheticExam=require('../fixtures/synthetic-exam.cjs');
const js=value=>JSON.stringify(value.replaceAll('\\','/'));
async function main(){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lantern-exam-review-')),exam=syntheticExam();
 await fs.symlink(path.join(root,'node_modules'),path.join(dir,'node_modules'),process.platform==='win32'?'junction':'dir');
 // The rendering fixture has no external images or audio; all content is synthetic.
 exam.assets=[];exam.groups.forEach(group=>group.imageIds=[]);
 const group=exam.groups.find(value=>value.part===7&&value.questionNumbers.length===5);
 const [correct,wrong,missing]=group.questionNumbers;
 await fs.writeFile(path.join(dir,'exam.json'),JSON.stringify(exam));
 const source=`import React,{useState} from 'react';
 import {createRoot} from 'react-dom/client';
 import MockExam from ${js(path.join(root,'app/learn/mock-exam.tsx'))};
 import ${js(path.join(root,'app/learn/mock-exam.css'))};
 function App(){const [owner,setOwner]=useState('alice');return <><button onClick={()=>setOwner('bob')}>切换测试账号</button><MockExam ownerId={owner} onClose={()=>{}} cloudEnabled={false}/></>};
 createRoot(document.getElementById('root')).render(<App/>);`;
 await fs.writeFile(path.join(dir,'entry.tsx'),source);
 await fs.writeFile(path.join(dir,'index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/entry.tsx"></script></html>');
 const stub=`import exam from './exam.json';import {createAttempt,gradeAttempt,examKey} from ${js(path.join(root,'lib/exam-model.ts'))};
 const state=window.__examTest={writes:0,reads:0,owners:[]};
 const rows={};for(const owner of ['alice','bob']){let attempt=createAttempt(exam,{id:'attempt-'+owner,ownerId:owner,fingerprint:'sha256:'+'a'.repeat(64),ordinal:1,now:1700000000000});attempt={...attempt,status:'submitted',submittedAt:1700000000000+7200000,submittedReason:'manual',answers:{${correct}:{choice:exam.questions[${correct-1}].answer},${wrong}:{choice:(exam.questions[${wrong-1}].answer+1)%4}}};rows[owner]={attempt,result:gradeAttempt(exam,attempt)}}
 state.before=JSON.stringify(rows);state.snapshot=()=>JSON.stringify(rows);
 export async function openExamRepository(owner){state.owners.push(owner);return {ownerId:owner,close(){},async listPackages(){return [{key:examKey(exam),id:exam.id,version:exam.version,title:exam.title,source:exam.source,bytes:1}]},async listAttempts(){return [structuredClone(rows[owner])]},async getDefinition(){return structuredClone(exam)},async resumeAttempt(){state.reads++;return structuredClone(rows[owner])},async getAssetBlob(){throw Error('unexpected asset')},async select(){state.writes++;throw Error('review must not write')},async markInterrupted(){state.writes++;throw Error('review must not write')}}};`;
 await fs.writeFile(path.join(dir,'storage.ts'),stub);
 await fs.writeFile(path.join(dir,'access.ts'),'export const useLearningAccess=()=>()=>true;');
 await fs.writeFile(path.join(dir,'native.ts'),'export const isNativeForeground=()=>true;export const subscribeNativeState=()=>()=>{};export const registerNativeBack=fn=>{window.__examBack=fn;return()=>{if(window.__examBack===fn)window.__examBack=null;}};');
 const {createServer}=await import(pathToFileURL(fromRoot.resolve('vite')).href),react=(await import(pathToFileURL(fromRoot.resolve('@vitejs/plugin-react')).href)).default;
 const alias={'@/lib/exam-storage':path.join(dir,'storage.ts'),'@/lib/learning-access':path.join(dir,'access.ts'),'@/lib/native-host':path.join(dir,'native.ts'),'@':root};
 const server=await createServer({configFile:false,root:dir,plugins:[react()],resolve:{alias,dedupe:['react','react-dom']},server:{host:'127.0.0.1',port:0,strictPort:false,fs:{strict:false}}});
 let browser;try{
  await server.listen();const port=server.httpServer.address().port,executablePath=process.env.LANTERN_BROWSER_EXECUTABLE||'C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser=await chromium.launch({headless:true,executablePath});const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[],partFit=[];page.on('pageerror',error=>errors.push(error.message));await page.goto(`http://127.0.0.1:${port}/`);
  async function assertPartFits(label){const metrics=await page.getByLabel('选择复盘 Part').evaluate(node=>{const style=getComputedStyle(node),canvas=document.createElement('canvas'),context=canvas.getContext('2d');context.font=style.font;return {text:node.selectedOptions[0].textContent,width:node.clientWidth,textWidth:context.measureText(node.selectedOptions[0].textContent).width,padding:parseFloat(style.paddingLeft)+parseFloat(style.paddingRight),documentWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth};});assert.ok(metrics.width>=metrics.textWidth+metrics.padding+24,`${label}: selected Part option is clipped: ${JSON.stringify(metrics)}`);assert.ok(metrics.documentWidth<=metrics.viewportWidth,`${label}: horizontal overflow: ${JSON.stringify(metrics)}`);partFit.push({label,...metrics});}
  await page.getByRole('button',{name:/考试记录/}).click();await page.getByRole('button',{name:'成绩与复盘'}).click();
  await page.getByRole('button',{name:'复盘 Part 7'}).click();await page.getByRole('button',{name:'错题',exact:true}).click();
  await assertPartFits('390');
  assert.equal(await page.getByRole('status').filter({hasText:'当前 1 题'}).count(),1);
  const wrongButton=page.getByRole('button',{name:`第 ${wrong} 题，答错`});assert.equal(await wrongButton.count(),1);
  await wrongButton.scrollIntoViewIfNeeded();const before=await wrongButton.evaluate(node=>node.getBoundingClientRect().top);await wrongButton.click();
  assert.equal(await page.getByRole('button',{name:'返回复盘',exact:true}).count(),1);
  await page.getByRole('article',{name:`第 ${wrong} 题`}).getByText('本次原答案',{exact:false}).waitFor();
  assert.match(await page.getByRole('article',{name:`第 ${wrong} 题`}).innerText(),/TEST ONLY: synthetic document/);
  await page.getByRole('button',{name:'返回复盘筛选'}).click();await page.waitForFunction(({label,top})=>{const node=[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===label);if(!node)return false;const box=node.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return Math.abs(box.top-top)<=1&&document.activeElement===node&&!!hit&&node.contains(hit);},{label:`第 ${wrong} 题，答错`,top:before});
  assert.equal(await page.getByRole('button',{name:'返回学习',exact:true}).count(),1);
  assert.equal(await page.getByRole('button',{name:'错题',exact:true}).getAttribute('aria-pressed'),'true');
  // A long Part 7 passage back to the short Part 1 stem must restore the same visible target.
  await page.getByLabel('选择复盘 Part').selectOption('1');await page.getByRole('button',{name:'全部',exact:true}).click();const shortButton=page.getByRole('button',{name:'第 1 题，漏答'});await shortButton.scrollIntoViewIfNeeded();const shortTop=await shortButton.evaluate(node=>node.getBoundingClientRect().top);await shortButton.click();await page.getByRole('article',{name:'第 1 题'}).waitFor();await page.getByRole('button',{name:'返回复盘筛选'}).click();await page.waitForFunction(top=>{const node=document.querySelector('button[aria-label="第 1 题，漏答"]');if(!node)return false;const box=node.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return Math.abs(box.top-top)<=1&&document.activeElement===node&&!!hit&&node.contains(hit);},shortTop);
  await page.getByLabel('选择复盘 Part').selectOption('7');
  await page.getByRole('button',{name:'漏答',exact:true}).click();await page.getByRole('button',{name:`第 ${missing} 题，漏答`}).click();
  assert.match(await page.getByRole('article',{name:`第 ${missing} 题`}).innerText(),/本次未答/);
  assert.equal(await page.evaluate(()=>window.__examBack()),true);await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')?.includes('漏答'));
  const record=await page.evaluate(()=>({writes:window.__examTest.writes,before:window.__examTest.before,after:window.__examTest.snapshot(),owners:window.__examTest.owners}));assert.equal(record.writes,0);assert.equal(record.after,record.before);assert.deepEqual(record.owners,['alice']);
  // Hold the question-focus frame, switch owner, then deliver the obsolete callback.
  await page.evaluate(()=>{window.__heldFrames=[];window.__actualRaf=window.requestAnimationFrame;window.requestAnimationFrame=callback=>{window.__heldFrames.push(callback);return 1;};});
  await page.getByRole('button',{name:`第 ${missing} 题，漏答`}).click();assert.ok(await page.evaluate(()=>window.__heldFrames.length>0));
  await page.getByRole('button',{name:'切换测试账号'}).click();
  await page.getByRole('button',{name:/考试记录/}).waitFor();await page.evaluate(()=>{window.requestAnimationFrame=window.__actualRaf;window.scrollTo(0,0);for(const callback of window.__heldFrames)callback(performance.now());});
  assert.equal(await page.evaluate(()=>window.scrollY),0,'A late review callback must not move B');
  await page.getByRole('button',{name:/考试记录/}).click();await page.getByRole('button',{name:'成绩与复盘'}).click();
  assert.equal(await page.getByRole('button',{name:'全部',exact:true}).getAttribute('aria-pressed'),'true');
  await page.setViewportSize({width:840,height:720});await page.getByRole('button',{name:'复盘 Part 7'}).click();await page.getByRole('button',{name:'错题',exact:true}).click();assert.equal(await page.getByRole('button',{name:`第 ${wrong} 题，答错`}).count(),1);await assertPartFits('840');
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{document.documentElement.style.fontSize='32px';});await page.getByRole('button',{name:'漏答',exact:true}).click();await assertPartFits('390@200%');const largeButton=page.getByRole('button',{name:`第 ${missing} 题，漏答`});assert.equal(await largeButton.count(),1);const box=await largeButton.boundingBox();assert.ok(box&&box.width>=44&&box.height>=44);await largeButton.click();assert.match(await page.getByRole('article',{name:`第 ${missing} 题`}).innerText(),/本次未答/);
  // A user interaction after Return must cancel the pending restoration frame.
  await page.evaluate(()=>{window.__returnFrames=new Map();window.__returnRaf=window.requestAnimationFrame;window.__returnCancel=window.cancelAnimationFrame;let next=1;window.requestAnimationFrame=callback=>{const id=next++;window.__returnFrames.set(id,callback);return id;};window.cancelAnimationFrame=id=>window.__returnFrames.delete(id);});
  await page.getByRole('button',{name:'返回复盘筛选'}).click();const still=await page.evaluate(()=>({scroll:window.scrollY,focus:document.activeElement?.textContent,frames:window.__returnFrames.size}));assert.ok(still.frames>0);
  const cancelled=await page.evaluate(()=>{document.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:1}));const remaining=window.__returnFrames.size;for(const callback of window.__returnFrames.values())callback(performance.now());window.requestAnimationFrame=window.__returnRaf;window.cancelAnimationFrame=window.__returnCancel;return {remaining,scroll:window.scrollY,focus:document.activeElement?.textContent};});assert.equal(cancelled.remaining,0);assert.equal(cancelled.scroll,still.scroll);assert.equal(cancelled.focus,still.focus);
  assert.equal((await page.evaluate(()=>window.__examTest.writes)),0);assert.deepEqual(errors,[]);
  const report={scope:'Synthetic submitted exam, actual MockExamOwner and real browser; repository stubbed',correct,wrong,missing,writes:record.writes,owners:['alice','bob'],resultBytesUnchanged:true,viewports:['390x844','840x720','390x844 200%'],partFit,nativeBackRestored:true,lateOwnerFrameIgnored:true,manualInteractionCancelsReturn:true,limitations:['No real exam content, device, ArkWeb or signed Shared','Repository writes are intentionally rejected by this fixture']};
  await fs.writeFile(path.join(dir,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({status:'pass',report:path.join(dir,'report.json')}));
 }finally{await browser?.close();await server.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
