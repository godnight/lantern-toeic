'use strict';
// Uses learning-plan.cjs's isolated, admitted-content preview; no learner data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const out=path.resolve(process.env.LANTERN_PLAN_QA_OUT||'');
assert(process.env.LANTERN_PLAN_QA_OUT,'Set LANTERN_PLAN_QA_OUT to the active isolated preview');
const {origin}=JSON.parse(fs.readFileSync(path.join(out,'preview.json'),'utf8'));
const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
assert(chrome,'An existing Chrome installation is required');
const themes=['paper','crystal','hollow','silk','whale-bay','whale-moon'];
const conditions=[...themes.flatMap(theme=>[390,840].flatMap(width=>['dialog','inline'].map(view=>({theme,width,font:100,view})))),{theme:'paper',width:320,font:100,view:'dialog'},{theme:'hollow',width:390,font:200,view:'dialog'}];
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:chrome}),results=[];
 try{
  for(const condition of conditions){
   const context=await browser.newContext({viewport:{width:condition.width,height:844}}),page=await context.newPage(),errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(`${origin}/${condition.view==='inline'?'inline.html':''}?theme=${condition.theme}&font=${condition.font}`);
   if(condition.view==='dialog'){await page.getByRole('button',{name:'学习计划',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'调整单词安排',exact:true}).click();}
   const dialog=condition.view==='inline'?page.locator('.phase2-plan-editor'):page.getByRole('dialog');await dialog.waitFor();
   const books=dialog.locator('.v041-plan-books label'),days=dialog.locator('.phase2-weekday-picker label');
   assert.equal(await books.count(),2);assert.equal(await days.count(),7);
   const metrics=await books.evaluateAll(labels=>labels.map(label=>{const span=label.querySelector('span'),r=span.getBoundingClientRect(),ls=getComputedStyle(label),s=getComputedStyle(span);return {w:r.width,h:r.height,outer:parseFloat(ls.borderTopWidth),border:parseFloat(s.borderTopWidth),radius:parseFloat(s.borderRadius),background:s.backgroundColor,shadow:s.boxShadow};}));
   assert(metrics.every(m=>m.w>=44&&m.h>=44&&m.outer===0&&m.border===1&&m.radius>=10&&m.radius<=12),JSON.stringify({condition,metrics}));
   assert.notEqual(metrics[0].background,metrics[1].background,'Selected book has a distinct surface');assert.equal(metrics[0].shadow,'none','Selected book does not add a second border');
   await books.nth(1).click();assert.equal(await books.nth(1).locator('input').isChecked(),true);assert.equal(await books.nth(0).locator('input').isChecked(),false);
   await books.nth(0).locator('input').focus();await page.keyboard.press('ArrowRight');assert.equal(await books.nth(1).locator('input').isChecked(),true);
   const focus=await books.nth(1).locator('span').evaluate(span=>({style:getComputedStyle(span).outlineStyle,width:parseFloat(getComputedStyle(span).outlineWidth)}));assert.notEqual(focus.style,'none');assert(focus.width>=2);
   const sunday=days.nth(6);await sunday.click();assert.equal(await sunday.locator('input').isChecked(),true);await sunday.locator('input').focus();await page.keyboard.press('Space');assert.equal(await sunday.locator('input').isChecked(),false);await page.keyboard.press('Space');assert.equal(await sunday.locator('input').isChecked(),true);
   const dayStyle=await sunday.locator('span').evaluate(el=>({border:parseFloat(getComputedStyle(el).borderTopWidth),shadow:getComputedStyle(el).boxShadow,outline:getComputedStyle(el).outlineStyle,outlineWidth:parseFloat(getComputedStyle(el).outlineWidth),h:el.getBoundingClientRect().height}));assert(dayStyle.border===1&&dayStyle.shadow==='none'&&dayStyle.h>=44&&dayStyle.outline!=='none'&&dayStyle.outlineWidth>=2,JSON.stringify(dayStyle));
   const daily=dialog.getByRole('spinbutton').nth(1),save=dialog.getByRole('button',{name:'保存计划',exact:true});await daily.fill('0');await dialog.getByText('请先修正每日新词量',{exact:true}).waitFor();assert(await save.isDisabled());await daily.fill('3');assert(!(await save.isDisabled()));
   const inputStyle=await daily.evaluate(el=>({radius:parseFloat(getComputedStyle(el).borderRadius),font:parseFloat(getComputedStyle(el).fontSize)})),buttonStyle=await save.evaluate(el=>({radius:parseFloat(getComputedStyle(el).borderRadius),font:parseFloat(getComputedStyle(el).fontSize)}));assert(inputStyle.radius>=10&&inputStyle.radius<=12&&buttonStyle.radius>=10&&buttonStyle.radius<=12);assert.equal(inputStyle.font,buttonStyle.font);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'No page overflow');
   if(condition.view==='dialog'&&(condition.theme==='paper'&&condition.width===390||condition.font===200)){await dialog.screenshot({path:path.join(out,`plan-${condition.theme}-${condition.width}-${condition.font}.png`)});}
   await save.click();await page.waitForFunction(()=>window.__planQA.read().calls.length===1);const saved=await page.evaluate(()=>window.__planQA.read());assert.equal(saved.plan.bookId,'combined-with-supplement-1.2');assert.equal(saved.plan.dailyNew,3);assert(saved.plan.weekdays.includes(7));assert.equal(saved.calls.length,1);assert.deepEqual(errors,[]);
   results.push({condition,metrics,focus,dayStyle,inputStyle,buttonStyle});await context.close();process.stdout.write(`PASS ${condition.theme} ${condition.width} ${condition.font}% ${condition.view}\n`);
  }
  fs.writeFileSync(path.join(out,'vocabulary-plan-controls-report.json'),JSON.stringify({status:'PASS',results,scope:'Isolated Chromium, actual plan component and CSS; synthetic workflow; not ArkWeb or device'},null,2));
 }finally{await browser.close();}
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
