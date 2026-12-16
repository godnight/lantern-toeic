// The miniature compiler exercise contains no store assets or approval evidence.
// The full compiled entry and theme screens are tested by formal-theme-startup.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {buildPublicFrontend} from '../../mobile/public-release/build.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const options={root,questions:[],words:[],themeScenes:true,pageNotice:true,sceneNotice:true};
await assert.rejects(buildPublicFrontend({...options,pageNotice:false}),/requires/);
await assert.rejects(buildPublicFrontend({...options,themeScenes:false}),/requires/);
const files=await buildPublicFrontend(options);
const html=files.get('index.html').toString();
const chrome=process.env.LANTERN_BROWSER_EXECUTABLE||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined);
const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
const tests=[];
try{
  const page=await browser.newPage({viewport:{width:412,height:883},serviceWorkers:'block'});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='https://lantern.local')return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
    if(url.pathname==='/assets/course.css')return route.fulfill({contentType:'text/css',body:files.get('assets/course.css')});
    return route.abort(); // Just the emitted HTML and CSS, no business app or remote scripts.
  });
  await page.goto('https://lantern.local/');
  assert.equal(await page.locator('html[data-ai-scenes]').count(),1);
  assert.equal(await page.locator('footer#ai-page-notice').count(),1);
  const image='<figure class="v041-theme-scene"><img alt=""></figure>';
  const label='<span class="ai-origin-label">Fixture</span>';
  for(const [name,content,marked,shown] of [
    ['neutral','<div></div>',true,false],
    ['neutral choice','<span class="v041-theme-thumb"></span>',true,false],
    ['unclassified',image,false,false],
    ['text only',label,false,true],
    ['two labels',label+label,true,true],
    ['foreground',image,true,true],
    ['picker','<span class="v041-theme-thumb"><img alt=""></span>',true,true],
    ['backdrop','<div data-selected-scene="fixture"></div>',true,true],
    ['one shared footer',image+label+label,true,true],
    ['navigate away','',true,false]
  ]){
    const values=await page.evaluate(({content,marked})=>{
      const host=document.querySelector('#root');
      document.documentElement.toggleAttribute('data-ai-scenes',marked);
      host.innerHTML=content;
      const el=document.querySelector('#ai-page-notice'),box=el.getBoundingClientRect();
      return {height:box.height,bottom:box.bottom===innerHeight,
        painted:document.elementFromPoint(innerWidth/2,box.top+box.height/2)===el,
        visibleInline:[...host.querySelectorAll('.ai-origin-label')].filter(n=>n.getClientRects().length).length,
        reserve:getComputedStyle(host,'::after').display};
    },{content,marked});
    assert.equal(values.visibleInline,0,name);
    assert.equal(values.painted,shown,name);
    assert.equal(values.height,shown?27:0,name);
    assert.equal(values.reserve,shown?'block':'none',name);
    if(shown)assert(values.bottom,name);
    tests.push({name,...values});
  }
}finally{await browser.close();}
console.log(JSON.stringify({scope:'compiled-html-css-only-synthetic-markup',negativeOptionChecks:2,tests},null,2));
