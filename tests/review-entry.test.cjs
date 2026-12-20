'use strict';
// Actual workspace TSX with isolated in-memory workflows, not a device or
// Shared-build acceptance test. No learner store or network is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const root = process.env.LANTERN_REVIEW_ROOT || path.resolve(__dirname, '..');
const loader = require('./helpers/actual-source-loader.cjs').createSourceLoader({root});
const model = loader.load('lib/study-model.ts');
const catalog = loader.load('lib/question-catalog.ts');
const {create} = require('./review-entry-fixture.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function summary(store,onOpen){
 const jsx=(type,props)=>({type,props});
 const hooks={useState:value=>[typeof value==='function'?value():value,()=>{}],useMemo:fn=>fn(),useEffect(){}};
 const icons=new Proxy({},{get:(_,name)=>String(name)});
 const imports={...require('./helpers/prepared-workspace-fixture.cjs').preparedWorkspaceImports(root),react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'lucide-react':icons,'@/lib/use-vocabulary':{useVocabulary:()=>store}};
 Object.assign(imports,{'@/components/ui/dialog':icons,'@/components/ui/select':icons,'./practice':{SpeechPlayer:'SpeechPlayer'},'@/lib/lesson-audio':{},sonner:{toast:{error(){},success(){}}}});
 const fallback=require('./helpers/actual-source-loader.cjs').createSourceLoader({root,imports,permitLearningAccess:true});
 const file='app/learn/vocabulary-library.tsx',source=fs.readFileSync(path.join(root,file),'utf8'),ts=require(path.join(root,'node_modules/typescript'));
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText, exports={};
 vm.runInNewContext(code,{exports,require:name=>Object.hasOwn(imports,name)?imports[name]:fallback.resolve(name,file),Date,Map,Set,Intl},{filename:file});
 return exports.VocabularyReviewSummary({owner:'alice',onOpen});
}
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children);
function fixture({planDue=0, hasPlan=false, active=null, error='', ready=true, attempts=[], events=[], startGroup, practice}={}) {
 const data=structuredClone(model.EMPTY_DATA);data.attempts=attempts;
 const calls={start:[],refresh:0};
 const config={owner:'alice',practice,vocabulary:{ready:true,error:'',events,sync:'local',retry(){}},plan:{ready,error,activeSession:active,projection:hasPlan?{plan:{id:'plan',dailyNew:20,weekdays:[1,2,3,4,5,6,7]},counts:{capacity:20,learned:0,remaining:20,reviewDue:planDue},daily:{newDone:0,reviewDone:0,newRemaining:20,reviewRemaining:planDue,newWordIds:[],reviewWordIds:[]}}:null,
  startGroup:async type=>{calls.start.push(type);return startGroup?startGroup(type):{status:'applied'};},refresh:async()=>{calls.refresh++;}}};
 const h=create({data,ready:true,recordsReadable:true,sync:'local',issues:[],syncNow(){}},config);
 const find=(type,label)=>h.nodes(h.tree).find(node=>node.type===type && text(node).includes(label));
 const button=label=>{const b=find('button',label);assert.ok(b,`Missing ${label}`);return b;};
 return {h,config,calls,find,button};
}

test('actual workspace keys a same-ID practice by owner and scope, but preserves identity on same-owner resume',()=>{
 const q=catalog.QUESTIONS[0],id='practice:same-synthetic-id';
 const practice=options=>{const scopeKey=JSON.stringify([options.nativeMode,options.owner]);const session={id,revision:1,queue:[q],questionIds:[q.id],cursor:0,status:'active',chainId:id,unitIds:['question:'+q.id],steps:[{choice:null,status:'unanswered'}],integrityError:null,settlement:{status:'draft',draft:{minutes:1,load:'刚好',note:''}}};return {scopeKey,ready:true,error:'',busy:false,session,sessions:[session],pendingSettlements:[],refresh:async()=>{},updateTraining:async()=>({status:'updated'}),closeView:async()=>({status:'closed'}),submit:async()=>({status:'applied'}),next:async()=>({status:'applied'})};};
 const f=fixture({practice}),node=()=>{const value=f.h.nodes(f.h.tree).find(n=>n.type==='practice');assert.ok(value);return value;};const alice=node().key;assert.ok(alice);f.h.render();assert.equal(node().key,alice,'same owner/background rerender retains mounted draft');f.h.owner('bob');const bob=node().key;assert.notEqual(bob,alice,'same session id must mount a fresh instance for another owner');f.h.owner('alice');assert.equal(node().key,alice);f.h.unmount();
});

test('词库到期直达 due 词卡；无到期则只查看，返回复习',()=>{
 for(const hasDue of [true,false]){
  const {h}=fixture();h.navigate('review');
  const summary=h.nodes(h.tree).find(n=>n.type==='VocabularyReviewSummary');assert.ok(summary);
  summary.props.onOpen(hasDue);h.render();
  const library=h.nodes(h.tree).find(n=>n.type==='VocabularyLibrary'&&n.props.backLabel==='返回复习');
  assert.ok(library);assert.equal(library.props.initialFilter,'due');assert.equal(library.props.autoStartDue,hasDue);
  library.props.onBack();h.render();assert.equal(h.shell().props.nav,'review');h.unmount();
 }
});

test('真实词卡摘要区分到期、零到期、读取中和失败重试',()=>{
 const {h}=fixture();let chosen=[],retries=0;
 const store={ready:true,error:'',sync:'local',events:[{id:'due',wordId:'saved-word',type:'review',grade:'again',createdAt:'2026-01-01T00:00:00.000Z'}],retry(){retries++;}};
 let node=summary(store,value=>chosen.push(value));assert.match(text(node),/1 个到期词卡/);h.nodes(node).find(n=>n.type==='button').props.onClick();assert.deepEqual(chosen,[true]);
 store.events=[];node=summary(store,value=>chosen.push(value));assert.match(text(node),/今天没有到期词卡/);h.nodes(node).find(n=>n.type==='button').props.onClick();assert.deepEqual(chosen,[true,false]);
 store.ready=false;node=summary(store,value=>chosen.push(value));assert.match(text(node),/正在读取词卡记录/);assert.equal(h.nodes(node).find(n=>n.type==='button').props.disabled,true);
 store.ready=true;store.error='暂时无法读取';node=summary(store,value=>chosen.push(value));assert.match(text(node),/词卡记录暂未读入/);h.nodes(node).find(n=>n.type==='button').props.onClick();assert.equal(retries,1);assert.deepEqual(chosen,[true,false]);h.unmount();
});

test('词库直接入口的浏览器历史返回复习页',()=>{
 const {h}=fixture();h.navigate('review');h.nodes(h.tree).find(n=>n.type==='VocabularyReviewSummary').props.onOpen(true);h.render();
 assert.equal(h.shell().props.nav,'vocabulary');h.back();assert.equal(h.shell().props.nav,'review');h.unmount();
});

test('仅计划到期走 review 工作流；已有组继续不新建，未设置计划仅提供查看',async()=>{
 let f=fixture({hasPlan:true,planDue:3});f.h.navigate('review');assert.match(text(f.h.tree),/3 个计划词待复习/);
 f.button('开始计划复习').props.onClick();await tick();f.h.render();assert.deepEqual(f.calls.start,['review']);assert.equal(f.h.shell().props.nav,'vocabulary');f.h.unmount();
 f=fixture({hasPlan:true,planDue:3,active:{id:'existing',status:'active'}});f.h.navigate('review');await f.button('继续当前词组').props.onClick();f.h.render();assert.deepEqual(f.calls.start,[]);assert.equal(f.h.shell().props.nav,'vocabulary');f.h.unmount();
 f=fixture();f.h.navigate('review');assert.match(text(f.h.tree),/尚未设置单词计划/);assert.ok(f.button('查看单词计划'));assert.equal(f.calls.start.length,0);f.h.unmount();
});

test('题目待复习独立显示；计划读取失败提供重试而不启动组',async()=>{
 const q=catalog.QUESTIONS[0],attempt={id:'fixture-attempt',qid:q.id,choice:0,correct:false,createdAt:'2026-01-01T00:00:00.000Z',seconds:1,mode:'first'};
 const f=fixture({attempts:[attempt],error:'计划读取失败'});f.h.navigate('review');
 assert.match(text(f.h.tree),/1 道题待复习/);assert.match(text(f.h.tree),/计划读取失败/);assert.equal(f.calls.start.length,0);
 f.button('重新读取计划').props.onClick();assert.equal(f.calls.refresh,1);assert.equal(f.calls.start.length,0);f.h.unmount();
});

for(const reason of ['navigation','owner']) test(`迟到的计划准备不能越过 ${reason} 切换导航`,async()=>{
 let resolve;const pending=new Promise(done=>{resolve=done;});const f=fixture({hasPlan:true,planDue:1,startGroup:()=>pending});
 f.h.navigate('review');const completion=f.button('开始计划复习').props.onClick();f.h.render();
 if(reason==='navigation')f.h.navigate('today');else f.h.owner('bob');
 const before=f.h.shell().props.nav;resolve({status:'applied'});await completion;await tick();f.h.render();
 assert.equal(f.h.shell().props.nav,before);assert.deepEqual(f.calls.start,['review']);f.h.unmount();
});

test('switching workspace pages reuses history only while the readable snapshot is current',t=>{
 const data=structuredClone(model.EMPTY_DATA);
 data.attempts=Array.from({length:100},(_,id)=>({id:'r'+id,qid:'old'+id,mode:'review',correct:true,createdAt:'2020-01-01T00:00:00.000Z'}));
 const api={data,ready:true,recordsReadable:true,sync:'local',issues:[],syncNow(){}};
 const h=create(api,{owner:'A',vocabulary:{ready:true,error:'',events:[],sync:'local',retry(){}},
  plan:{ready:true,error:'',activeSession:null,projection:null}});
 t.after(()=>h.unmount());
 const original=Intl.DateTimeFormat.prototype.formatToParts;
 let reads=0;
 t.mock.method(Intl.DateTimeFormat.prototype,'formatToParts',function(...args){reads++;return original.apply(this,args);});
 for(const nav of ['train','themes','about','profile','review','progress','vocabulary','today']){
  reads=0;h.navigate(nav);
  assert.ok(reads<10,nav+' should not walk historical dates again: '+reads);
 }
 reads=0;api.data={...data,attempts:data.attempts.slice()};h.render();
 assert.ok(reads>=100&&reads<110,'new snapshot is projected exactly once: '+reads);
 reads=0;api.data={...api.data,profile:{...data.profile,timezone:'America/New_York'}};h.render();
 assert.ok(reads>=100&&reads<110,'a changed time zone invalidates local dates');
 api.recordsReadable=false;reads=0;h.owner('B');
 assert.ok(reads<10,'unreadable owner data is not walked');
 api.recordsReadable=true;reads=0;h.owner('A');
 assert.ok(reads>=100&&reads<110,'returning to the readable owner rebuilds the view');
});
