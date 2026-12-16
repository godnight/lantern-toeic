'use strict';
// Actual AccountPanel + product CSS + applyDocumentTheme in desktop Chromium.
// Only account states/callbacks are synthetic. No credentials, service or device.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ROOT=path.resolve(process.env.LANTERN_REVIEW_ROOT||path.join(__dirname,'../..'));
const {build}=require(path.join(ROOT,'node_modules/esbuild')),{chromium}=require(path.join(ROOT,'node_modules/playwright'));
const OUT=process.env.LANTERN_ACCOUNT_THEME_OUT||fs.mkdtempSync(path.join(os.tmpdir(),'lantern-account-recovery-theme-'));
const postcss=require(path.join(ROOT,'node_modules/postcss')),tailwind=require(require.resolve('@tailwindcss/postcss',{paths:[ROOT]}));
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const themes=['paper','crystal','hollow','silk','whale-bay','whale-moon'];
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';
import './app/style-entry';import {AccountPanel} from './app/account/account-panel';
import {applyDocumentTheme,UI_THEME_BY_PERSISTED,UI_THEME_PALETTES} from './lib/ui-theme';
const params=new URL(location.href).searchParams,theme=params.get('theme')||'paper',kind=params.get('state')||'checking';
applyDocumentTheme(theme);window.__theme={id:UI_THEME_BY_PERSISTED[theme],palette:UI_THEME_PALETTES[UI_THEME_BY_PERSISTED[theme]]};
const ready={status:'ready',user:null,capabilities:{passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false},unavailable:false,message:'',access:{owner:null,epoch:1,canAccess:()=>true,assertAccess:()=>true}};
const states={checking:{status:'checking',message:'正在核对账号会话。'},expired:{status:'blocked',message:'会话有效期已结束，原数据保留。请联网重新核对账号。'},password:ready,help:ready,notice:{...ready,message:'华为账号授权已取消。'},error:{...ready,message:'账号操作未获确认。'}};
const noop=()=>{};window.__submitted=0;
createRoot(document.getElementById('root')).render(<AccountPanel simplified state={states[kind]} initialMode="login" onSubmit={async()=>{window.__submitted++;}} onRecheck={noop} onLogout={noop} onEnter={noop} onLegacy={noop} huawei={{login:true,binding:false,onLogin:noop,onBind:noop}}/>);`;
const report={status:'RUNNING',root:ROOT,scope:'Source-compiled actual AccountPanel and product CSS; synthetic account states, desktop Chromium, no HTTP auth/native device',cases:[],errors:[],outside:[]};
let browser,currentPage;
(async()=>{try{
 fs.mkdirSync(OUT,{recursive:true});
 const built=await build({stdin:{contents:entry,resolveDir:ROOT,sourcefile:'account-recovery-theme.fixture.jsx',loader:'jsx'},bundle:true,write:false,outfile:path.join(OUT,'fixture.js'),format:'iife',platform:'browser',target:'es2022',jsx:'automatic',alias:{'@':ROOT},define:{'process.env.NODE_ENV':'"production"'},metafile:true,plugins:[{name:'original-css-url',setup(b){b.onLoad({filter:/\.css$/},args=>{if(args.path.includes('node_modules'))return;const sheet=postcss.parse(fs.readFileSync(args.path,'utf8'),{from:args.path});sheet.walkAtRules('import',rule=>{if(['\"tailwindcss\"','\"tw-animate-css\"'].includes(rule.params))rule.remove();});return{loader:'css',contents:sheet.toString(),resolveDir:path.dirname(args.path)};});b.onResolve({filter:/^\//},args=>args.kind==='url-token'?{path:args.path,external:true}:undefined);}}],logLevel:'silent'});
 report.inputs=Object.keys(built.metafile.inputs).filter(file=>file!=='account-recovery-theme.fixture.jsx'&&!file.includes('node_modules')).map(file=>{const absolute=path.resolve(ROOT,file),raw=fs.readFileSync(absolute);return{file:path.relative(ROOT,absolute).replaceAll('\\','/'),bytes:raw.length,sha256:hash(raw)};});
 for(const pin of report.inputs){const target=path.resolve(OUT,'source-inputs',pin.file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.resolve(ROOT,pin.file),target);}
 for(const file of built.outputFiles){let bytes=file.contents;if(file.path.endsWith('.css')){const candidates=report.inputs.filter(pin=>pin.file.endsWith('.tsx')).map(pin=>'@source \"'+path.resolve(ROOT,pin.file).replaceAll('\\','/')+'\";');const sheet=await postcss([tailwind({base:ROOT,optimize:{minify:true}})]).process(['@import \"tailwindcss\" source(none);','@import \"tw-animate-css\";',...candidates,Buffer.from(bytes).toString()].join('\n'),{from:path.join(ROOT,'account-recovery-preview.css')});bytes=Buffer.from(sheet.css);}fs.writeFileSync(file.path,bytes,{flag:'wx'});}report.cssPipeline='Product-style esbuild cascade followed by Tailwind PostCSS with actual component candidates';
 fs.writeFileSync(path.join(OUT,'entry.jsx'),entry);report.fixture={js:hash(fs.readFileSync(path.join(OUT,'fixture.js'))),css:hash(fs.readFileSync(path.join(OUT,'fixture.css')))};
 const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body><div id="root"></div><script src="/fixture.js"></script></body></html>';
 browser=await chromium.launch({headless:true,executablePath:process.env.LANTERN_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'});report.browser=browser.version();
 for(const theme of themes)for(const width of [390,840])for(const state of ['checking','expired','password','help','notice','error']){
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!=='https://lantern.local'){report.outside.push(url.origin);return route.abort();}if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:html});const file=url.pathname.startsWith('/fixture.')?path.resolve(OUT,url.pathname.slice(1)):path.resolve(ROOT,'public','.'+url.pathname);if(!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});return route.fulfill({body:fs.readFileSync(file),contentType:{'.js':'application/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'}[path.extname(file)]||'application/octet-stream'});});
  const page=await context.newPage();currentPage=page;page.setDefaultTimeout(6000);page.on('pageerror',error=>report.errors.push(error.message));
  await page.goto('https://lantern.local/?theme='+theme+'&state='+state);await page.locator('main.login-simple').waitFor();
  if(state==='password')await page.getByRole('button',{name:'账号密码登录',exact:true}).click();
  if(state==='help')await page.getByRole('button',{name:'帮助',exact:true}).click();
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  const observed=await page.evaluate(()=>{
   const read=(selector,pseudo)=>{const node=document.querySelector(selector);if(!node)return null;const style=getComputedStyle(node,pseudo),rect=node.getBoundingClientRect();return{background:style.backgroundColor,color:style.color,border:style.borderColor,borderTop:style.borderTopColor,outline:style.outlineColor,width:rect.width,height:rect.height};};
   const palette=window.__theme.palette,expected=Object.fromEntries(Object.entries(palette).map(([key,color])=>{const el=document.createElement('span');el.style.color=color;document.body.append(el);const result=getComputedStyle(el).color;el.remove();return[key,result];}));
   const backdrop=document.createElement('span');backdrop.style.backgroundColor='color-mix(in srgb,var(--ui-canvas) 27%,transparent)';document.body.append(backdrop);const expectedBackdrop=getComputedStyle(backdrop).backgroundColor;backdrop.remove();
   return{theme:window.__theme.id,title:document.querySelector('h1').textContent,main:read('main.login-simple'),primary:read('.login-simple-primary'),input:read('input[name=password]'),eye:read('.login-simple-eye'),spinner:read('.login-simple-spinner'),dialog:read('dialog'),backdrop:read('dialog','::backdrop'),notice:read('.login-simple-notice'),expected,expectedBackdrop,overflow:document.documentElement.scrollWidth-innerWidth,submitted:window.__submitted};
  });
  const e=observed.expected;assert.equal(observed.main.background,e.canvas);assert.equal(observed.main.color,e.text);assert(observed.overflow<=1,JSON.stringify({theme,width,state,overflow:observed.overflow}));assert.equal(observed.submitted,0);
  if(observed.primary){assert.equal(observed.primary.background,e.primary);assert.equal(observed.primary.color,e.onPrimary);}
  if(state==='checking'){assert.equal(observed.spinner.borderTop,e.primary);assert.equal(await page.getByRole('status').innerText(),'正在核对账号');}
  if(state==='expired'){assert.equal(observed.title,'登录已过期');assert.equal(await page.getByRole('button',{name:'重新核对',exact:true}).count(),1);}
  if(state==='password'){
   assert.equal(observed.input.background,e.surface);assert.equal(observed.input.color,e.text);assert.equal(observed.input.border,e.controlBorder);assert.equal(observed.eye.color,e.textSecondary);
   await page.getByRole('button',{name:'显示密码',exact:true}).click();assert.equal(await page.locator('input[name=password]').getAttribute('type'),'text');
   await page.getByRole('button',{name:'隐藏密码',exact:true}).click();assert.equal(await page.locator('input[name=password]').getAttribute('type'),'password');
  }
  if(state==='help'){assert.equal(observed.dialog.background,e.surface);assert.equal(observed.dialog.color,e.text);assert.equal(observed.dialog.border,e.divider);assert.equal(observed.backdrop.background,observed.expectedBackdrop);assert.equal(await page.locator('dialog[open]').count(),1);}
  if(state==='notice')assert.equal(observed.notice.color,e.textSecondary);
  if(state==='error')assert.equal(observed.notice.color,e.danger);
  let screenshot;
  if(width===390&&['paper','crystal'].includes(theme)&&['checking','password','help','expired'].includes(state)){screenshot=path.join(OUT,observed.theme+'-'+state+'-'+width+'.png');await page.screenshot({path:screenshot,fullPage:true});}
  let inputError;
  if(state==='password'){await page.getByRole('button',{name:'登录',exact:true}).click();inputError=await page.locator('[role=alert]').first().evaluate(node=>({text:node.textContent,color:getComputedStyle(node).color}));assert.equal(inputError.color,e.danger);assert.equal(await page.evaluate(()=>window.__submitted),0);}
  report.cases.push({theme,width,state,observed,inputError,screenshot});await context.close();
 }
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.outside,[]);report.inputsUnchanged=report.inputs.every(pin=>hash(fs.readFileSync(path.resolve(ROOT,pin.file)))===pin.sha256);assert(report.inputsUnchanged);report.status='PASS';
 }catch(error){report.status='FAIL';report.error=String(error.stack||error);if(currentPage&&!currentPage.isClosed()){report.failureBody=await currentPage.locator('body').innerText().catch(()=>'');await currentPage.screenshot({path:path.join(OUT,'failure.png'),fullPage:true}).catch(()=>{});}process.exitCode=1;}
 finally{await browser?.close();fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({out:OUT,status:report.status,cases:report.cases.length,error:report.error}));}
})();
