// Read the actual public-release stage. No Vite server, private mobile/dist, external
// requests, existing browser profile or phone. The native auth host runs with fake
// HTTP/Asset ports. ThemeHost records requests, not the OS status bar's appearance.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
import native from '../helpers/native-auth-host-runtime.cjs';
import {themesForPolicy, sharedIssues} from '../../scripts/check-release-experience.mjs';

const origin='https://lantern.local';
const user={id:'usr_cccccccc-3333-4333-8333-333333333333',username:'release_fixture'};
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json',
  '.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.mp3':'audio/mpeg'};

function nativeSession(signedIn=true){
  const capabilities={passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
  return native.hostRuntime({initialToken:signedIn?'c'.repeat(64):undefined,dispatch:async url=>{
    switch(new URL(url).pathname){
      case '/api/auth/session':return !signedIn?native.response(401,{code:'unauthenticated'}):native.response(200,{user,capabilities,session:{version:2,remainingMs:3600000}});
      case '/api/auth/providers':return native.response(200,{huaweiLogin:false,huaweiBinding:false});
      case '/api/auth/phone/status':return native.response(200,{capabilities:{phoneLogin:false,phoneBinding:false}});
      default:throw Error('Unexpected auth endpoint in formal QA');
    }
  }});
}

// Runs before the real bundle. Sample the target at the instant of the product
// marker, not later when an overly early mark could look like a success.
function observe({cover}){
  window.LanternAuthHost={request:raw=>void window.qaAuth(raw).then(reply=>{
    if(reply)window.__lanternAuthReceive?.(reply);
  })};
  window.LanternThemeHost={apply:theme=>{window.qaTheme=theme;return 'ACCEPTED';}};
  window.qaMarks=[];
  window.qaTarget=()=>{
    const el=document.querySelector('.phase2-today-vocabulary:not([aria-busy="true"]) button.primary:enabled');
    if(!el)return null;
    const rect=el.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    const hit=document.elementFromPoint(x,y);
    return {x,y,label:el.innerText.trim(),covered:hit?.id==='qa-cover',
      ready:!document.hidden&&el.contains(hit)&&!el.closest('[inert],[aria-hidden=true]')&&
        el.checkVisibility({opacityProperty:true,visibilityProperty:true})&&rect.width>0&&rect.height>0};
  };
  const log=console.info;
  console.info=function(...args){
    if(args.length===1&&args[0]==='Lantern today interactive'){
      window.qaMarks.push({ms:performance.now(),...window.qaTarget(),inCourse:new Error().stack.includes('https://lantern.local/assets/course.js:')});
    }
    return Reflect.apply(log,this,args);
  };
  if(cover)document.addEventListener('DOMContentLoaded',()=>{
    const blocker=document.createElement('div');
    blocker.id='qa-cover';
    blocker.style.cssText='position:fixed;inset:0;z-index:2147483647;background:#1118;pointer-events:auto';
    document.body.append(blocker);
  },{once:true});
}

async function nav(page,name){
  const drawer=page.locator('#workspace-drawer');
  if(await drawer.getAttribute('aria-hidden')==='true')await button(page,'展开导航').click();
  await button(drawer,name).click();
}

async function appearance(page,selector){
  const slot=page.locator(selector);
  await slot.scrollIntoViewIfNeeded();
  return slot.evaluate(async el=>{
    const workspace=document.querySelector('.lantern-workspace');
    const before=getComputedStyle(workspace,'::before');
    const img=el.querySelector('img');
    let decoded=false;
    if(img){
      try{await img.decode();decoded=img.complete&&img.naturalWidth>0&&img.naturalHeight>0;}catch{}
    }
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const visible=node=>node.checkVisibility({opacityProperty:true,visibilityProperty:true})&&node.getBoundingClientRect().width>0&&node.getBoundingClientRect().height>0;
    // At 2x only one image-set member is selected. Require a real, decodable
    // resource requested by this document, not a dormant --page-scene variable.
    const backgrounds=[...before.backgroundImage.matchAll(/url\("([^"]+)"\)/g)].map(m=>new URL(m[1],location.href));
    const requested=()=>backgrounds.find(url=>url.origin===location.origin&&performance.getEntriesByName(url.href).length);
    const deadline=performance.now()+3000;
    while(backgrounds.length&&!requested()&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
    const downloaded=requested();
    let background=null;
    if(downloaded){
      const probe=new Image();
      probe.src=downloaded.href;
      try{await probe.decode();if(probe.naturalWidth&&probe.naturalHeight)background=downloaded.pathname;}catch{}
    }
    return {html:document.documentElement.dataset.uiTheme,body:document.body.dataset.uiTheme,
      color:getComputedStyle(document.body).backgroundColor,host:window.qaTheme,
      scene:el.dataset.sceneSource??null,backdrop:workspace.dataset.sceneBackground??null,
      applied:before.content!=='none'&&before.display!=='none'&&before.visibility==='visible'&&Number(before.opacity)>0&&!!background,
      image:img?new URL(img.currentSrc||img.src).pathname:null,
      decoded,visible:visible(el)&&(!img||visible(img)),background};
  });
}

// Inspect the painted footer. Presence in the DOM alone missed the first
// 20097 sheet, where a utility selector kept the notice hidden.
async function pageNotice(page,slot){
  return page.evaluate(slot=>{
    const nodes=document.querySelectorAll('#ai-page-notice');
    const markers=[...document.querySelectorAll('.ai-origin-label')];
    const footer=nodes[0],box=footer?.getBoundingClientRect();
    const style=footer&&getComputedStyle(footer);
    return {slot,count:nodes.length,markers:markers.length,
      visibleInline:markers.filter(m=>m.getClientRects().length).length,
      text:footer?.textContent?.trim(),font:parseFloat(style?.fontSize)||0,
      height:box?.height||0,atBottom:!!box&&Math.abs(box.bottom-innerHeight)<1,
      painted:!!box&&style.visibility==='visible'&&Number(style.opacity)===1&&
        document.elementFromPoint(innerWidth/2,box.top+box.height/2)===footer};
  },slot);
}

async function preview(page,name){
  const dir=process.env.LANTERN_PUBLIC_PREVIEW_DIR;
  if(dir)await page.screenshot({path:path.join(dir,name+'.png'),animations:'disabled'});
}

async function checkBrand(page,selector){
  const logo=page.locator(selector);
  await logo.waitFor();
  const brand=await logo.evaluate(async img=>{
    await img.decode();
    return {url:new URL(img.currentSrc).pathname,width:img.naturalWidth,height:img.naturalHeight};
  });
  assert.deepEqual(brand,{url:'/icons/login-approved.png',width:1024,height:1024});
  return brand;
}

async function checkNewLogin(ctx,report){
  const login=nativeSession(false);
  const page=await ctx.newPage();
  try{
    page.setDefaultTimeout(15000);
    page.on('pageerror',err=>report.errors.push(err.message));
    await page.exposeBinding('qaAuth',async({frame},raw)=>{
      assert.equal(frame,page.mainFrame());
      assert.equal(new URL(frame.url()).origin,origin);
      login.setFrame(frame.url());
      return login.invoke(JSON.parse(raw));
    });
    await page.addInitScript(observe,{cover:false});
    await page.goto(origin);
    await page.waitForFunction(()=>!!window.__LANTERN_HARMONY__?.onAppState);
    await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(true));
    await page.getByRole('heading',{name:'登录微光英语',exact:true}).waitFor();
    report.loginBrand=await checkBrand(page,'img.login-simple-brand');
    await preview(page,'login');
  }finally{await page.close();login.dispose();}
}

async function exercise(ctx,host,report,themes){
  let page,active=false;
  const foreground=host.host.active;
  host.host.active=()=>active&&foreground();
  await ctx.exposeBinding('qaAuth',async({frame},raw)=>{
    assert.equal(frame,page.mainFrame());
    assert.equal(new URL(frame.url()).origin,origin);
    host.setFrame(frame.url());
    if(!active){host.send(raw);return null;}
    return host.invoke(JSON.parse(raw));
  });
  async function open(cover=false){
    if(page){
      active=false;host.lifecycle(false);await page.close();host.lifecycle(true);
    }
    page=await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror',err=>report.errors.push(err.message));
    await page.addInitScript(observe,{cover});
    await page.goto(origin);
    await page.waitForFunction(()=>!!window.__LANTERN_HARMONY__?.onAppState);
    active=true;
    assert.equal(await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(true)),true);
    await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
    assert.equal(host.host.trustedOwnerProvider().snapshot().uid,user.id);
    await page.waitForFunction(covered=>covered?window.qaTarget()?.covered:window.qaTarget()?.ready,cover);
    if(!cover)await page.waitForFunction(()=>window.qaMarks.length>0);
  }
  const marks=()=>page.evaluate(()=>window.qaMarks);
  const tap=async()=>{
    const point=await page.evaluate(()=>window.qaTarget());
    assert(point.ready);
    await page.touchscreen.tap(point.x,point.y);
  };
  await open();
  report.fresh=await marks();
  if(report.loginBrand){
    report.headerBrand=await checkBrand(page,'.workspace-mobile-brand:visible img, .workspace-brand:visible img');
    await preview(page,'today');
  }
  report.pageNotices?.push(await pageNotice(page,'fresh'));
  for(const {choice,token} of themes){
    await nav(page,'主题');
    const choices=page.getByRole('group',{name:'界面主题'});
    await choices.waitFor();
    assert.equal(await choices.locator('[data-theme-choice]').count(),themes.length);
    const card=choices.locator('[data-theme-choice="'+choice+'"]');
    await card.click();
    await page.waitForFunction(t=>document.body.dataset.uiTheme===t&&document.documentElement.dataset.uiTheme===t,token);
    await choices.locator('[data-theme-choice="'+choice+'"][aria-pressed=true]').waitFor();
    if(report.loginBrand&&choice==='paper')await preview(page,'themes');
    const row={choice,selected:await choices.locator('[aria-pressed=true]').count(),
      picker:await appearance(page,'[data-theme-choice="'+choice+'"] .v041-theme-thumb')};
    await nav(page,'今日');
    row.today=await appearance(page,'[data-scene=todayRest]');
    report.pageNotices?.push(await pageNotice(page,choice));
    await nav(page,'复习');
    row.review=await appearance(page,'[data-scene=reviewOverview]');
    row.beforeClose=await marks();
    await open();
    await page.waitForFunction(t=>document.body.dataset.uiTheme===t,token);
    row.reopen=await appearance(page,'[data-scene=todayRest]');
    row.marks=await marks();
    report.themes.push(row);
  }
  if(report.themePolicy==='whale-themes-only'){
    // Use the actual profile just saved by the picker. Change only its old ID
    // in the two local mirrors, then reopen through the ordinary account host.
    const key='lantern-v1-'+user.id;
    report.legacyThemes=[];
    for(const choice of ['hollow','silk']){
      await page.evaluate(({key,choice})=>{
        const snapshot=JSON.parse(localStorage.getItem(key));
        const profile=JSON.parse(localStorage.getItem(key+':profile'));
        snapshot.data.profile.theme=choice;
        profile.theme=choice;
        localStorage.setItem(key,JSON.stringify(snapshot));
        localStorage.setItem(key+':profile',JSON.stringify(profile));
      },{key,choice});
      await open();
      await page.waitForFunction(()=>document.body.dataset.uiTheme==='night'&&window.qaTheme==='crystal');
      const today=await appearance(page,'[data-scene=todayRest]');
      await nav(page,'主题');
      const choices=page.getByRole('group',{name:'界面主题'});
      await choices.waitFor();
      const ids=await choices.locator('[data-theme-choice]').evaluateAll(nodes=>nodes.map(el=>el.dataset.themeChoice));
      assert.deepEqual(ids.sort(),themes.map(t=>t.choice).sort());
      const selected=await choices.locator('[aria-pressed=true]').getAttribute('data-theme-choice');
      const saved=await page.evaluate(key=>({
        stored:JSON.parse(localStorage.getItem(key)).data.profile.theme,
        profile:JSON.parse(localStorage.getItem(key+':profile')).theme
      }),key);
      report.legacyThemes.push({choice,...saved,selected,today,marks:await marks()});
    }
    await nav(page,'今日');
  }
  // Existing plan, real primary action. Touch only this throwaway owner's UI.
  await button(page,'制定单词计划').scrollIntoViewIfNeeded();
  await tap();
  const form=page.getByRole('region',{name:'单词安排编辑器'});
  await form.getByLabel('托业备考',{exact:true}).check();
  await form.getByLabel('总覆盖目标',{exact:false}).fill('1000');
  await form.getByLabel('每日新词',{exact:false}).fill('20');
  for(const day of await form.locator('.phase2-weekday-picker input').all())await day.check();
  await button(form,'保存计划').click();
  await button(page,'开始背词').waitFor();
  await open();
  report.existing=await marks();
  await tap();
  await page.locator('.phase2-word-card').waitFor();
  report.openedCard=true;
  report.pageNotices?.push(await pageNotice(page,'word'));
  await open(true);
  await page.waitForTimeout(540);
  const point=await page.evaluate(()=>window.qaTarget());
  assert(point.covered&&!point.ready);
  await page.touchscreen.tap(point.x,point.y);
  assert.equal(await page.locator('.phase2-word-card').count(),0);
  report.covered=await marks();
  await page.evaluate(()=>document.getElementById('qa-cover').remove());
  await page.waitForFunction(()=>window.qaTarget()?.ready);
  report.unblockedAction=await page.evaluate(()=>window.qaTarget().label);
  await tap();
  await page.locator('.phase2-word-card').waitFor();
  report.afterCover=await marks();
  report.unblocked=true;
}

export async function inspectFormalStage(stage,manifest,manifestSha256){
  const themes=themesForPolicy(manifest.themePolicy);
  const members=new Map(manifest.files.map(row=>[row.path,row]));
  const report={manifestSha256,themePolicy:manifest.themePolicy,themes:[],errors:[],scope:'formal-stage-chromium-synthetic-owner'};
  if(['theme-device-qa','public-release'].includes(manifest.channel))report.pageNotices=[];
  const cache=new Map();
  const imagePins=new Map();
  function asset(url){
    const key='resources/rawfile/web/'+(url==='/'?'index.html':decodeURIComponent(url.slice(1)));
    if(cache.has(key))return cache.get(key);
    const row=members.get(key);
    assert(row&&!key.includes('..')&&!key.includes('\\'),'Missing release asset '+url);
    const bytes=readFileSync(path.join(stage,key));
    assert.equal(bytes.length,row.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256);
    if(mime[path.extname(url)]?.startsWith('image/'))imagePins.set(url,row.sha256);
    cache.set(key,bytes);
    return bytes;
  }
  const ids=new Set(asset('/assets/course.js').toString().match(/public-\d+-[a-f0-9]{16}\b/g));
  assert.equal(ids.size,1,'Missing or ambiguous public build ID');
  report.buildId=[...ids][0];
  const chrome=process.env.LANTERN_BROWSER_EXECUTABLE||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined);
  const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  let host;
  try{
    host=nativeSession();
    const ctx=await browser.newContext({viewport:{width:412,height:883},deviceScaleFactor:2,hasTouch:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      try{
        if(url.origin!==origin)throw Error('External request blocked');
        return route.fulfill({body:asset(url.pathname),contentType:mime[path.extname(url.pathname)]||'text/html'});
      }catch(err){
        report.errors.push(err.message);
        return route.fulfill({status:404,body:''});
      }
    });
    if(manifest.materialReview?.branding?.status==='user-selected-lighthouse')await checkNewLogin(ctx,report);
    await exercise(ctx,host,report,themes);
    await ctx.close();
    for(const row of report.themes){
      for(const state of [row.picker,row.today,row.review,row.reopen]){
        if(state.image)state.sha256=imagePins.get(state.image);
        if(state.background)state.backgroundSha256=imagePins.get(state.background);
      }
    }
  }finally{host?.dispose();await browser.close();}
  report.issues=sharedIssues(report,manifest.themePolicy);
  return report;
}
