'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict'),{build}=require('esbuild'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-ear-background-'));
(async()=>{
 await build({absWorkingDir:root,entryPoints:['tests/browser/ear-background.fixture.jsx'],bundle:true,format:'iife',platform:'browser',jsx:'automatic',outfile:path.join(out,'fixture.js'),alias:{'@':root},loader:{'.mp3':'file','.png':'file','.webp':'file','.svg':'file'},logLevel:'silent'});
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{font-family:Arial;background:#f7f5ee;color:#29312b;margin:0}button{min-height:44px}dialog,[role=dialog]{background:white;padding:20px} :root{--ui-surface:#fff;--ui-divider:#ddd;--ui-text-secondary:#647468;--primary:#42644f;--primary-foreground:#fff}</style><div id="root"></div><script src="/fixture.js"></script>');}
  const base=url.pathname.startsWith('/fixture.')?out:path.join(root,'public'),file=path.resolve(base,'.'+url.pathname);
  if(!file.startsWith(base+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  const bytes=fs.readFileSync(file),types={'.mp3':'audio/mpeg','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.json':'application/json'};
  res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
  if(range){const start=+range[1],end=range[2]?Math.min(+range[2],bytes.length-1):bytes.length-1;res.writeHead(206,{'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+end+'/'+bytes.length});return res.end(bytes.subarray(start,end+1));}
  res.end(bytes);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));const localOrigin='http://127.0.0.1:'+server.address().port,origin='https://lantern.local';
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--mute-audio']});
 const context=await browser.newContext({viewport:{width:390,height:844}});
 let external=0;await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!==origin){external++;return route.abort();}const response=await route.fetch({url:localOrigin+url.pathname+url.search});return route.fulfill({response});});
 await context.addInitScript(()=>{window.__audios=[];const Original=window.Audio;window.Audio=function(...args){const a=new Original(...args);window.__audios.push(a);return a;};});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const results=[];
 try{
  await page.goto(origin);const card=page.getByRole('region',{name:'磨耳朵'});await card.waitFor();
  await page.screenshot({path:path.join(out,'home-ready-390.png')});
  await card.getByRole('button',{name:'播放「职场短句」'}).click();
  await page.waitForFunction(()=>window.__earQA.state().playing&&window.__earQA.state().position>0.2);
  assert.equal(await page.evaluate(()=>window.__audios[0].paused),false);
  await page.getByRole('button',{name:'切换页面'}).click();
  const before=await page.evaluate(()=>window.__earQA.state().elapsed);await page.waitForTimeout(350);
  assert(await page.evaluate(()=>window.__earQA.state().elapsed)>before);
  await page.getByRole('button',{name:'切换页面'}).click();await card.waitFor();
  await page.screenshot({path:path.join(out,'home-playing-390.png')});results.push('actual MP3 playing and route unmount/remount retains same player/progress');
  await card.getByRole('button',{name:'暂停「职场短句」'}).click();const paused=await page.evaluate(()=>window.__earQA.state().elapsed);await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>window.__earQA.state().elapsed),paused);
  await card.getByRole('button',{name:'播放「职场短句」'}).click();await page.waitForFunction(()=>window.__earQA.state().playing);
  await page.getByRole('button',{name:'切换页面'}).click();await page.getByRole('button',{name:'播放其他学习音频'}).click();
  assert.equal(await page.evaluate(()=>window.__audios[0].paused),true);results.push('pause/resume and other study audio mutual exclusion');
  await page.getByRole('button',{name:'切换页面'}).click();await card.getByRole('button',{name:'查看本组短句'}).click();
  assert.equal(await page.getByRole('dialog').getByRole('button').filter({has:page.locator('[lang=en]')}).count(),71);
  await page.getByRole('dialog').getByRole('button',{name:/Keep a copy of this document/}).click();await page.waitForFunction(()=>window.__earQA.state().playing);
  await page.evaluate(()=>window.__earQA.owner('synthetic-b'));assert.equal(await page.evaluate(()=>window.__audios[0].paused),true);results.push('71 corresponding translations and account switch stops media');
  // Real browser decoding of every distinct selected file, not timing labels.
  const decoded=await page.evaluate(async()=>{
   const ctx=new AudioContext(),items=[...new Map(window.__earQA.lists.flatMap(x=>x.items).map(x=>[x.source,x])).values()],durations=[];
   for(const item of items){const b=await(await fetch(item.source)).arrayBuffer();const audio=await ctx.decodeAudioData(b);durations.push({source:item.source,seconds:audio.duration,manifest:item.seconds});}
   await ctx.close();return durations;
  });assert.equal(decoded.length,73);for(const item of decoded)assert(Math.abs(item.seconds-item.manifest)<0.1,JSON.stringify(item));results.push('all 73 real MP3 decoded; duration matches frozen metadata within 100 ms');
  await page.setViewportSize({width:320,height:568});await page.screenshot({path:path.join(out,'home-ready-320.png')});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));results.push('320 short screen has no horizontal overflow');
  // Native transport uses callbacks, never a second HTML audio player or lifecycle pause.
  await page.evaluate(()=>{
   window.__earQA.stop();window.__nativeCommands=[];window.__nativeState={playlist:0,item:4,position:1,elapsed:18,total:602.75,playing:true,loading:false,error:false};
   window.LanternEarHost={command(raw){const c=JSON.parse(raw);window.__nativeCommands.push(c);if(c.action==='pause')window.__nativeState.playing=false;if(c.action==='play')window.__nativeState.playing=true;return JSON.stringify(window.__nativeState);}};
   window.__lanternEarReceive(window.__nativeState);
  });
  await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(false));
  assert.equal(await page.evaluate(()=>window.__nativeCommands.some(x=>x.action==='pause')),false);
  await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(true));
  await page.waitForFunction(()=>window.__nativeCommands.some(x=>x.action==='state'));
  assert.equal(await page.evaluate(()=>window.__earQA.state().item),4);
  await page.evaluate(()=>window.dispatchEvent(new Event('lantern-stop-lesson-audio')));
  assert.equal(await page.evaluate(()=>window.__nativeCommands.at(-1).action),'pause');results.push('native callback reconciliation across background and mutual-exclusion command');
  assert.equal(external,0);assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS_SOURCE_COMPONENT_LOCAL_MEDIA',results,decoded,external,limitations:'Native OS media APIs are simulated separately; this browser run is not lock-screen/device acceptance.'},null,2));
  console.log(JSON.stringify({out,results:results.length,decoded:decoded.length}));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

