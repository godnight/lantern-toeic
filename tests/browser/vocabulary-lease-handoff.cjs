'use strict';
// Real controller, React hook, workflow and Chromium IDB. Only transport/catalog
// and delayed delivery of a completed projection are isolated synthetic inputs.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const root=process.env.LANTERN_REVIEW_ROOT||path.resolve(__dirname,'../..');
const {build}=require(path.join(root,'node_modules/esbuild')),{chromium}=require(path.join(root,'node_modules/playwright'));
const out=process.env.LANTERN_LEASE_EVIDENCE||fs.mkdtempSync(path.join(os.tmpdir(),'lantern-vocabulary-lease-'));
fs.mkdirSync(out,{recursive:true});
const entry=`import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {NativeAccountController} from './lib/native-account-controller';
import {LearningAccessContext} from './lib/learning-access';
import {prepareStudyContent} from './lib/prepare-study-content';
import {WORKFLOW_WORDS} from './lib/workflow-catalog';
const A={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_a'};
const caps={passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
const events=new Map(),legacy={readEvents:()=>[...events.values()],readEvent:id=>events.get(id),writeReview:e=>{events.set(e.id,e);return true;},writeCorrection:e=>{events.set(e.id,e);return true;}};
const adapter={ready:true,error:'',events:[],readEvent:legacy.readEvent,reviewEvent:legacy.writeReview,correctReviewEvent:legacy.writeCorrection,backup:()=>({events:[...events.values()]})};
let mounted=0,remoteResolve,useVocabularyWorkflow,createVocabularyWorkflow;
const transport={cancelAll(){},isLocalActive(){return true;},request:async action=>{
 if(action==='local-session')return{status:200,body:{user:A,local:{generation:1,scope:'local-study-only',validForMs:3600000}}};
 if(action==='session')return await new Promise(resolve=>{remoteResolve=resolve;});
 return{status:503,body:{code:'synthetic-unused'}};
}};
const controller=new NativeAccountController(transport,undefined,{localOffline:true});
function Workflow({state}){
 const [catalogs,setCatalogs]=useState(undefined);
 window.__rebuild=()=>setCatalogs([]);
 const value=useVocabularyWorkflow({owner:state.user.id,nativeMode:true,identityReady:true,timezone:'UTC',words:WORKFLOW_WORDS,practiceQuestionCatalogs:catalogs,legacy:adapter});
 window.__value=value;
 useEffect(()=>{mounted++;return()=>{mounted--;};},[]);
 window.__observed={ready:value.ready,refreshing:value.refreshing,error:value.error,scope:state.access.scope,epoch:state.access.epoch,access:state.access.canAccess(),mounted,
  group:value.activeSession?.queue.length??0,saved:value.activeSession?.queue.filter(s=>s.receipt).length??0};
 (window.__views??=[]).push(window.__observed);
 return <output>{JSON.stringify(window.__observed)}</output>;
}
function Root(){const[state,setState]=useState(controller.getSnapshot());
 useEffect(()=>{const off=controller.subscribe(setState);controller.start();return()=>{off();controller.dispose();};},[]);
 return state.status==='ready'&&state.user?<LearningAccessContext.Provider value={state.access}><Workflow key={state.user.id+':'+state.access.epoch} state={state}/></LearningAccessContext.Provider>:<output>{state.status}</output>;
}
async function boot(){
 await prepareStudyContent();({useVocabularyWorkflow}=await import('./lib/use-vocabulary-workflow'));({createVocabularyWorkflow}=await import('./lib/vocabulary-workflow'));
 const seed=await createVocabularyWorkflow({scope:{kind:'harmony-owner',ownerId:A.id},words:WORKFLOW_WORDS,legacy});
 const accepted=r=>{if(!['applied','replayed'].includes(r.status))throw Error('synthetic seed '+r.status);};
 accepted(await seed.savePlan({bookId:'scene',goal:20,dailyNew:20,weekdays:[1,2,3,4,5,6,7]},null,'UTC'));
 accepted(await seed.startGroup('daily','UTC'));
 for(let i=0;i<3;i++){const p=await seed.readProjection('UTC'),s=p.activeSession,t={sessionId:s.id,stepId:s.currentStep.id};accepted(await seed.submitRating('forgotten','UTC',t));if(i<2)accepted(await seed.nextStep('UTC',t));}
 window.__before=JSON.stringify(await seed.exportWorkflow());window.__legacyBefore=JSON.stringify([...events.values()]);seed.close();
 window.__reads=0;window.__gateNext=new URL(location.href).searchParams.get('during')==='1';
 window.__promote=()=>{const local=controller.getSnapshot().access;remoteResolve({status:200,version:2,body:{user:A,capabilities:caps,session:{validForMs:3600000}}});window.__oldAccess=local;};
 window.__check=async()=>({before:window.__before,after:JSON.stringify(await window.__value.exportWorkflow()),legacyBefore:window.__legacyBefore,legacyAfter:JSON.stringify([...events.values()]),oldDenied:!window.__oldAccess.canAccess()});
 createRoot(document.getElementById('root')).render(<Root/>);
}void boot();`;
const catalog=`export const WORKFLOW_WORDS=Array.from({length:20},(_,i)=>({id:'synthetic-'+i,word:'word'+i,pos:'noun',meaning:'synthetic',category:'office',example:'This is synthetic.',translation:'synthetic',collocation:''}));export const getWorkflowCatalog=()=>WORKFLOW_WORDS;export const isWorkflowBookId=id=>id==='scene';export const getCandidateLearningWord=word=>WORKFLOW_WORDS.find(w=>w.id===word.id)??null;export const CANDIDATE_CONTENT_PENDING='Synthetic catalog only';`;
(async()=>{
 const report={status:'RUNNING',scope:'local-to-remote lease handoff with real controller/hook/Chromium IDB',steps:[],external:0,errors:[]};let browser,lastPage;
 try{
 const built=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'vocabulary-lease-fixture.jsx',loader:'jsx'},bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',jsx:'automatic',alias:{'@':root},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'synthetic-catalog-and-delivery-gate',setup(b){
  b.onResolve({filter:/workflow-catalog$/},()=>({path:'catalog',namespace:'synthetic'}));
  b.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:catalog,loader:'js'}));
  b.onLoad({filter:/[\\/]vocabulary-workflow\.ts$/},args=>{let source=fs.readFileSync(args.path,'utf8');const needle='return {repository:repo,readProjection,readLocalWordRatings';assert(source.includes(needle));source=source.replace(needle,'return {repository:repo,readProjection:async(timezone?:string)=>{const result=await readProjection(timezone);const w=window as any;w.__reads=(w.__reads||0)+1;if(w.__gateNext){w.__gateNext=false;await new Promise<void>(resolve=>{w.__releaseRead=resolve;w.__held=true;});}return result;},readLocalWordRatings');return{contents:source,loader:'ts',resolveDir:path.dirname(args.path)};});
 }}],logLevel:'silent'});
 const html='<!doctype html><meta charset="utf-8"><div id="root"></div><script>'+built.outputFiles[0].text+'</script>';
 browser=await chromium.launch({headless:true,executablePath:process.env.LANTERN_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 for(const during of [true,false]){
  const context=await browser.newContext();const page=await context.newPage();lastPage=page;page.setDefaultTimeout(6000);page.on('pageerror',e=>report.errors.push(e.message));
  await context.route('**/*',r=>{const url=new URL(r.request().url());if(url.origin!=='https://lantern.local'){report.external++;return r.abort();}if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:html});const file=path.resolve(root,'public','.'+url.pathname);if(!file.startsWith(path.join(root,'public')+path.sep)||!fs.existsSync(file))return r.abort();return r.fulfill({contentType:'application/json',body:fs.readFileSync(file)});});
  await page.goto('https://lantern.local/?during='+(during?'1':'0'));
  report.phase='wait-initial';await page.waitForFunction(during=>during?window.__held:window.__observed?.ready,during);
  const before=await page.evaluate(()=>({view:window.__observed,reads:window.__reads}));
  await page.evaluate(during=>{window.__views=[];window.__staleSave=window.__value.savePlan;if(!during){window.__gateNext=true;window.__held=false;}window.__promote();},during);
  report.phase='wait-remote';await page.waitForFunction(()=>window.__observed?.scope==='remote');
  let retained;
  if(!during){
   await page.waitForFunction(()=>window.__held&&window.__observed?.refreshing);
   retained=await page.evaluate(async()=>({view:window.__observed,write:await window.__value.nextStep()}));
   assert.equal(retained.view.ready,true);assert.equal(retained.view.saved,3);assert.equal(retained.view.group,20);assert.equal(retained.view.mounted,1);assert.equal(retained.write.status,'blocked');
   await page.evaluate(()=>window.__releaseRead());
  }
  if(during)await page.evaluate(()=>window.__releaseRead());
  report.phase='wait-new-lease-ready';await page.waitForFunction(reads=>window.__observed?.ready&&!window.__observed?.refreshing&&window.__reads>reads,before.reads);
  const after=await page.evaluate(()=>window.__observed),check=await page.evaluate(()=>window.__check());
  assert.equal(after.epoch,before.view.epoch);assert.equal(after.group,20);assert.equal(after.saved,3);assert.equal(after.error,'');assert.equal(after.access,true);assert.equal(check.oldDenied,true);assert.equal(check.after,check.before);assert.equal(check.legacyAfter,check.legacyBefore);
  if(!during){
   assert.equal(await page.evaluate(()=>window.__views.every(v=>v.ready&&v.group===20&&v.saved===3)),true,'valid same-owner handoff must not blank a previously readable group');
   await page.evaluate(()=>{window.__views=[];window.__gateNext=true;window.__held=false;window.__rebuild();});
   await page.waitForFunction(()=>window.__held&&window.__observed.refreshing);
   assert.equal(await page.evaluate(async()=>(await window.__value.nextStep()).status),'blocked','same-access new service cannot write using the previous instance projection');
   assert.equal(await page.evaluate(()=>window.__views.every(v=>v.ready&&v.group===20)),true);
   await page.evaluate(()=>window.__releaseRead());await page.waitForFunction(()=>!window.__observed.refreshing);
   const rebuilt=await page.evaluate(()=>window.__check());assert.equal(rebuilt.after,rebuilt.before);assert.equal(rebuilt.legacyAfter,rebuilt.legacyBefore);
  }
  const stale=await page.evaluate(()=>window.__staleSave({bookId:'scene',goal:20,dailyNew:1,weekdays:[1,2,3,4,5,6,7]}));assert.equal(stale.status,'blocked');
  const reads=await page.evaluate(()=>window.__reads);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(old=>window.__reads>old,reads);
  report.steps.push({duringCompletedProjection: during,before,after,retained,oldLeaseDenied:true,workflowBytesUnchanged:true,legacyBytesUnchanged:true,staleWriteBlocked:true,newLeaseFocusRead:true});
  await context.close();
 }
 assert.equal(report.external,0);assert.deepEqual(report.errors,[]);report.status='PASS';
 }catch(error){report.status='FAIL';report.error=String(error);report.observed=await lastPage?.evaluate(()=>({view:window.__observed,held:window.__held,reads:window.__reads,oldDenied:window.__oldAccess?!window.__oldAccess.canAccess():undefined})).catch(()=>null);process.exitCode=1;}finally{await browser?.close();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({out,status:report.status,steps:report.steps.length,error:report.error,phase:report.phase,observed:report.observed}));}
})();
