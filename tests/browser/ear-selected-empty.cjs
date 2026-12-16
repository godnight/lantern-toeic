'use strict';
// Public selections without ear media must render safely and acquire no audio capability.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict'),{build}=require('esbuild'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-ear-empty-'));
(async()=>{
 await build({absWorkingDir:root,entryPoints:['tests/browser/ear-background.fixture.jsx'],bundle:true,format:'iife',platform:'browser',jsx:'automatic',outfile:path.join(out,'fixture.js'),alias:{'@':root},loader:{'.mp3':'file','.png':'file','.webp':'file','.svg':'file'},logLevel:'silent',
  plugins:[{name:'empty-selected-ear-catalog',setup(b){b.onLoad({filter:/[\\/]public[\\/]audio[\\/]ear-listening[\\/]catalog\.json$/},()=>({contents:JSON.stringify({schemaVersion:1,playlists:[]}),loader:'json'}));}}]});
 const server=http.createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>');}
  if(!['/fixture.js','/fixture.css'].includes(req.url)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript':'text/css');res.end(fs.readFileSync(path.join(out,req.url)));
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));const localOrigin='http://127.0.0.1:'+server.address().port,origin='https://lantern.local';
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--mute-audio']});
 const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[],requests=[];
 await context.route('**/*',async route=>{const url=new URL(route.request().url());requests.push(url.href);if(url.origin!==origin)return route.abort();const response=await route.fetch({url:localOrigin+url.pathname});return route.fulfill({response});});
 await page.addInitScript(()=>{window.__nativeCommands=[];window.LanternEarHost={command(raw){window.__nativeCommands.push(raw);return '';}};window.__audioCreations=0;const Original=window.Audio;window.Audio=function(...args){window.__audioCreations++;return new Original(...args);};});
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.goto(origin);await page.getByRole('button',{name:'切换页面'}).waitFor();
  assert.equal(await page.getByRole('region',{name:'磨耳朵'}).count(),0);
  const state=await page.evaluate(()=>{window.__earQA.play();window.__earQA.play(99);window.__earQA.pause();window.__earQA.stop();window.__earQA.owner('other');window.__LANTERN_HARMONY__.onAppState(false);window.__LANTERN_HARMONY__.onAppState(true);return window.__earQA.state();});
  assert.deepEqual(state,{playlist:0,item:0,position:0,elapsed:0,total:0,playing:false,loading:false,error:false});
  await page.getByRole('button',{name:'切换页面'}).click();await page.getByRole('button',{name:'播放其他学习音频'}).click();await page.getByRole('button',{name:'切换页面'}).click();
  assert.equal(await page.getByRole('region',{name:'磨耳朵'}).count(),0);assert.equal(await page.evaluate(()=>window.__audioCreations),0);assert.deepEqual(await page.evaluate(()=>window.__nativeCommands),[]);
  assert.deepEqual(errors,[]);assert(requests.every(url=>url.startsWith(origin+'/')&&!url.includes('/audio/')));
  await page.screenshot({path:path.join(out,'empty-ear-selection.png')});
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS_EMPTY_SELECTED_CATALOG',checks:['actual React card absent','initial and reset duration zero','play/pause/stop/account/lifecycle safe','no native command or audio creation','no media/external requests','route remount safe'],errors,requests},null,2));
  console.log(JSON.stringify({out,checks:6}));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});

