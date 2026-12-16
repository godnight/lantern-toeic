'use strict';
// Actual About React component and web bridge, synthetic SDK transport only.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {build}=require('esbuild'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
(async()=>{
  const out=await fs.mkdtemp(path.join(os.tmpdir(),'lantern-app-update-'));
  const entry=path.join(out,'entry.tsx');
  await fs.writeFile(entry,`import React from 'react';import {createRoot} from 'react-dom/client';import {AboutSettings} from ${JSON.stringify(path.join(root,'app/learn/personal-settings'))};import {installHarmonyHost} from ${JSON.stringify(path.join(root,'lib/native-host'))};import ${JSON.stringify(path.join(root,'app/v040-interface.css'))};
  installHarmonyHost();window.renderAbout=(native=true)=>createRoot(document.getElementById('root')).render(<AboutSettings version="0.4.14" versionCode={20085} nativeMode={native} onSources={()=>{}} onInstall={()=>{}}/>);window.renderAbout();`);
  await build({entryPoints:[entry],outfile:path.join(out,'app.js'),bundle:true,platform:'browser',jsx:'automatic',alias:{'@':root},nodePaths:[path.join(root,'node_modules')],define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
  const executable=process.env.LANTERN_BROWSER_EXECUTABLE||'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser=await chromium.launch({headless:true,executablePath:executable});
  const checks=[];
  try{
    for(const width of [390,320]){
      const context=await browser.newContext({viewport:{width,height:700}}),page=await context.newPage();const external=[];
      await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://lantern.local'){external.push(u.origin);return route.abort();}
        const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
        if(name==='index.html')return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><style>:root{--ui-divider:#ccc;--ui-text-secondary:#55635b}body{margin:0;background:#f5f5f5;color:#252626;font:16px sans-serif}button{font:inherit}.v040-page{max-width:100%;box-sizing:border-box}</style><div id="root"></div><script src="/app.js"></script>'});
        if(!['app.js','app.css'].includes(name))return route.fulfill({status:404,body:''});return route.fulfill({contentType:name.endsWith('js')?'application/javascript':'text/css',body:await fs.readFile(path.join(out,name))});});
      await page.addInitScript(()=>{window.updateRequests=[];window.updateCancelled=[];window.LanternUpdateHost={request(id,action){window.updateRequests.push({id,action});return 'ACCEPTED';},cancel(id){window.updateCancelled.push(id);return 'ACCEPTED';}};});
      await page.goto('https://lantern.local/');
      const check=page.getByRole('button',{name:'检查更新',exact:true});await check.waitFor();assert.equal(await page.evaluate(()=>window.updateRequests.length),0);
      const box=await check.boundingBox();assert.ok(box.height>=44);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await check.click();assert.equal(await page.getByRole('button',{name:'正在检查…'}).isDisabled(),true);
      await page.evaluate(()=>{const x=window.updateRequests.at(-1);window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:x.id+'wrong',status:'current'}}));});
      assert.equal(await page.getByRole('button',{name:'正在检查…'}).count(),1);
      await page.evaluate(()=>{const x=window.updateRequests.at(-1);window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:x.id,status:'available'}}));});
      await page.getByText('发现新版本',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.updateRequests.length),1);
      await page.getByRole('button',{name:'查看更新',exact:true}).click();assert.equal(await page.evaluate(()=>window.updateRequests.at(-1).action),'show');
      await page.evaluate(()=>{const x=window.updateRequests.at(-1);window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:x.id,status:'dialog'}}));});
      await page.getByText('请按华为应用市场提示操作',{exact:true}).waitFor();
      await check.click();await page.evaluate(()=>{const x=window.updateRequests.at(-1);window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:x.id,status:'unavailable'}}));});
      await page.getByText('暂时无法检查，请稍后重试',{exact:true}).waitFor();
      await check.click();await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(false));
      await check.waitFor();assert.equal(await page.evaluate(()=>window.updateCancelled.length),1);
      await page.evaluate(()=>{const x=window.updateRequests.at(-1);window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:x.id,status:'current'}}));window.__LANTERN_HARMONY__.onAppState(true);});
      assert.equal(await page.getByText('已是最新版本',{exact:true}).count(),0);
      await check.click();await page.evaluate(()=>{const x=window.updateRequests.at(-1);window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:x.id,status:'current'}}));});
      await page.getByText('已是最新版本',{exact:true}).waitFor();
      await page.screenshot({path:path.join(out,`about-${width}.png`),fullPage:true});assert.equal(external.length,0);checks.push({width,pass:true,requests:await page.evaluate(()=>window.updateRequests.map(x=>x.action)),externalRequests:0});await context.close();
    }
    await fs.writeFile(path.join(out,'report.json'),JSON.stringify({status:'PASS_SOURCE_BROWSER_UPDATE',checks,scope:'Actual About component and web bridge; mocked native responses. Not SDK/device/store acceptance.'},null,2));console.log(out);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
