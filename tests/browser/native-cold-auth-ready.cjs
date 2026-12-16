'use strict';
// node tests/browser/native-cold-auth-ready.cjs [--compare=<frozen-40-hex-commit>]
// Real Root + controller + transport + ETS host. The OS Asset/HTTP, ArkWeb
// callback delivery and post-auth StudyApp/sync workers are isolated ports.
const assert=require('node:assert/strict');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {build}=require('esbuild');
const {chromium}=require('playwright');
const {hostRuntime,response}=require('../helpers/native-auth-host-runtime.cjs');
const root=path.resolve(__dirname,'../..');
const user={id:'usr_00000000-0000-4000-8000-000000000001',username:'alpha'};
const capabilities={passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
const token='a'.repeat(64);
async function compile(compare){
 if(compare)assert.match(compare,/^[a-f0-9]{40}$/);
 const result=await build({
  bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',alias:{'@':root},
  define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'},
  stdin:{resolveDir:root,loader:'jsx',contents:
  "import {createRoot} from 'react-dom/client';import {useEffect} from 'react';"+
  "import Root from './mobile/src/NativeAccountRoot';import {installHarmonyHost} from './lib/native-host';"+
  "installHarmonyHost(); if(window.early!==undefined)window.__LANTERN_HARMONY__.onAppState(window.early);"+
  "function App(){useEffect(()=>{window.mounted=true},[]);return <Root/>}"+
  "createRoot(document.getElementById('root')).render(<App/>);"},
  plugins:[{name:'cold-start-fixture',setup(b){
   if(compare)b.onLoad({filter:/[\\/](NativeAccountRoot\.tsx|native-host\.ts|native-auth-transport\.ts)$/},args=>{
    const file=path.relative(root,args.path).replaceAll('\\','/');
    return {contents:execFileSync('git',['show',compare+':'+file],{cwd:root,encoding:'utf8'}),loader:file.endsWith('tsx')?'tsx':'ts'};
   });
   b.onResolve({filter:/^@\/app\/(study-app|account\/(account-panel|phone-flow)|learn\/guest-data-recovery)$|^\.\/ear-lessons\/ear-player$/},args=>({path:args.path,namespace:'post-auth'}));
   b.onLoad({filter:/.*/,namespace:'post-auth'},()=>({contents:
    "export default function Study({owner,access,practiceTransfer}){if(!access?.canAccess()||owner!==access.owner)throw Error('unverified study');"+
    "window.scope=access.scope;window.transfer=practiceTransfer;return 'study'}"+
    "export const AccountPanel=({state})=>'account:'+state.status;export const GuestDataRecovery=()=>null;"+
    "export function observeEarOwner(){}export function stopEar(){}"}));
   b.onResolve({filter:/^@\/lib\/cloud-sync\/native-account-root$/},()=>({path:'sync',namespace:'workers'}));
   b.onLoad({filter:/.*/,namespace:'workers'},()=>({resolveDir:root,contents:
    "export {hasNativeCheckinSync,hasNativePracticeSync,hasNativeWordRatingSync} from './lib/cloud-sync/native-account-root';"+
    "export const attachNativePracticeSync=()=>()=>{},attachNativeCheckinSync=()=>()=>{};"}));
  }}]
 });
 return result.outputFiles[0].text;
}

async function scenario(browser,source,name) {
 const old=name==='baseline',sync=!['no-signal-timeout','admitted','remote-late'].includes(name);
 let ready=['early','legacy','admitted'].includes(name),lease,release;
 const deferred=new Promise(resolve=>{release=resolve;});
 const local=name==='offline';
 const host=hostRuntime({
  sessionStore:{async load(){return token},async readForOffline(){return {token,expiresAt:Date.now()+120000}}},
  offlineFence:{
   async readLocal(){if(local)return {uid:user.id,username:user.username,verifiedAt:Date.now()-100,expiresAt:Date.now()+120000}},
   async saveVerified(){return true},async markPending(){}
  },
  async dispatch(){
   if(name==='admitted')await deferred;
   if(local)throw Error('isolated offline');
   return response(200,{user,capabilities,session:{version:2,remainingMs:120000}});
  }
 });
 // Index passes active() to the real NativeAuthHost. Reproduce the pageEnd
 // gate independently from a foreground transition (which revokes leases).
 const foreground=host.host.active;
 host.host.active=()=>ready&&foreground();
 const page=await browser.newPage(),errors=[],trace=[],admitted=new Set();
 try{
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',r=>r.request().url()==='https://lantern.local/'?
    r.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}):r.abort());
  await page.exposeFunction('toHost',async(raw,at)=>{
   const input=JSON.parse(raw);
   trace.push({id:input.id,action:input.action,at:Math.round(at),ready});
   if(!ready||admitted.has(input.id)){
    host.send(raw);
    return {};
   }
   admitted.add(input.id);
   const reply=await host.invoke(input);
   if(reply?.body?.local){
    const key=JSON.stringify({uid:reply.body.user.id,generation:reply.body.local.generation});
    assert.equal(host.host.isLocalActive(key),true);lease=key;
   }
   return {reply,lease};
  });
  await page.goto('https://lantern.local/');
  await page.evaluate(({name,sync})=>{
   window.early=name==='early'?true:name==='background'?false:undefined;
   window.startAt=performance.now();window.sent=[];
   window.LanternAuthHost={
    request(raw){
     const at=performance.now()-window.startAt;
     window.sent.push(JSON.parse(raw).action);
     window.toHost(raw,at).then(({reply,lease})=>{
      if(reply){window.approved=lease;window.__lanternAuthReceive?.(reply);}
     });
    },
    reserveIdentity(){return 'waiting'},isLocalActive(key){return key===window.approved}
   };
   if(sync){
    window.LanternSyncHost={drain(){}};
    window.LanternStudySyncHost={requestPractice(){},cancel(){},drain(){}};
    window.LanternLifecycleHost={snapshot(){},hold(){},complete(){},resume(){}};
   }
  },{name,sync});
  await page.addScriptTag({content:source});
  await page.waitForFunction(()=>window.mounted,null,{timeout:3500});
  const state=()=>page.evaluate(()=>({sent:window.sent,text:document.querySelector('#root').innerText,scope:window.scope,transfer:window.transfer,at:Math.round(performance.now()-window.startAt)}));
  const signal=async(value=true)=>{
   ready=true;
   await page.evaluate(v=>{window.__LANTERN_HARMONY__.onAppState(v);window.__LANTERN_HARMONY__.onAppState(v);window.dispatchEvent(new Event('focus'))},value);
  };
  if(['baseline','normal','offline','background'].includes(name)){
   await page.evaluate(()=>{window.__LANTERN_HARMONY__.onAppState('invalid');window.dispatchEvent(new Event('focus'))});
   await page.waitForTimeout(name==='background'?1350:100);
   assert.deepEqual((await state()).sent,old?['local-session']:[]);
   assert.equal(host.replies.length,0);assert.equal(host.requests.length,0);
   await signal();
  }
  if(['late','remote-late','admitted','very-late'].includes(name)){
   await page.waitForFunction(n=>window.sent.length===n,name==='very-late'?2:1,{timeout:name==='very-late'?19000:3000});
   await page.waitForTimeout(100);
   assert.equal(host.replies.length,0);
   await signal();
   release();
  }
  if(name==='no-signal-timeout'){
   await page.waitForFunction(()=>document.body.innerText.includes('account:blocked'),null,{timeout:19000});
   assert.deepEqual((await state()).sent,['session']);
   assert.equal(host.requests.length,0);
  }else{
   if(old){
    await page.waitForTimeout(400);
    assert.deepEqual((await state()).sent,['local-session']);
    assert.equal(host.replies.length,0);
   }
   await page.waitForFunction(()=>document.body.innerText.includes('study'),null,{timeout:old?17600:3500});
   const s=await state();
   if(sync)assert.equal(s.transfer,'practice');
   if(local)assert.equal(s.scope,'local-study-only');
   assert.equal(host.requests.length,1);
   if(old){
    assert.equal(trace[0].ready,false);
    assert.ok(trace[1].at-trace[0].at>=14950);
   }else if(name==='normal'||name==='early')assert.ok(s.at<1200);
   if(['late','remote-late','admitted'].includes(name)){
    assert.equal(trace[0].id,trace[1].id);
    assert.equal(trace[0].action,trace[1].action);
    assert.equal(host.replies.filter(r=>r.id===trace[0].id).length,1);
   }
   if(name==='legacy')assert.ok(trace[0].at>=1180);
   const actions=sync?['local-session','session']:['session'];
   if(['late','remote-late','admitted'].includes(name))actions.unshift(actions[0]);
   if(name==='very-late'){
    assert.equal(trace[1].id,trace[2].id);
    assert.equal(host.replies.length,1);
    actions.push('session');
   }
   assert.deepEqual(s.sent,actions);
   host.lifecycle(false);lease=undefined;
   await signal(false);
   await page.waitForFunction(()=>!document.body.innerText.includes('study'),null,{timeout:1000});
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({name,ok:true,trace:trace.map(({id,...event})=>event),hostHttp:host.requests.length}));
 }catch(e){
  console.error(name,e.message,errors,trace.map(({id,...event})=>event),await page.evaluate(()=>document.body.innerText.slice(0,80)));
  throw e;
 }finally{release();host.dispose();await page.close()}
}
(async()=>{
 const compare=process.argv.find(s=>s.startsWith('--compare='))?.slice('--compare='.length);
 const source=await compile(),before=compare?await compile(compare):undefined;
 const browser=await chromium.launch({headless:true});
 try{
  const names=['normal','early','offline','background','late','remote-late','legacy','admitted','no-signal-timeout','very-late'];
  if(before)names.unshift('baseline');
  const results=await Promise.allSettled(names.map(name=>scenario(browser,name==='baseline'?before:source,name)));
  for(const result of results)if(result.status==='rejected')throw result.reason;
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1;});
