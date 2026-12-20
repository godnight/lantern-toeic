'use strict';
// Component event seam only: actual hook/controller/store/planner execute below.
// This small hook renderer does not implement DOM layout, browser storage or ArkWeb.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {IDBFactory}=require('fake-indexeddb');
const {createSourceLoader}=require('./actual-source-loader.cjs');
const root=path.resolve(__dirname,'../..'),ts=require(path.join(root,'node_modules/typescript'));
const plain=value=>JSON.parse(JSON.stringify(value));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function nodes(tree,predicate=()=>true){const found=[],pending=[tree];while(pending.length){const node=pending.shift();if(Array.isArray(node))pending.push(...node);else if(node&&typeof node==='object'){if(predicate(node))found.push(node);pending.push(node.props?.children);}}return found;}
function text(tree){return tree==null||typeof tree==='boolean'?'':Array.isArray(tree)?tree.map(text).join(''):typeof tree==='object'?text(tree.props?.children):String(tree);}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
const question=(id,part,groupId)=>({id,part,...(groupId?{groupId}:{}),title:'Synthetic '+id,prompt:'Synthetic fixture only.',options:['One','Two','Three','Four'],correctIndex:0,explanation:'Synthetic evidence.',evidence:'One',skill:'detail',difficulty:'basic'});
function questions(){return Array.from({length:10},(_,i)=>[3,7].flatMap(part=>['a','b','c'].map(letter=>question((part===3?'l':'r')+(i+1)+letter,part,(part===3?'l':'r')+'group-'+i)))).flat();}
function hookRenderer(){
 let active=null,dirty=true,rootComponent,rootProps={},tree,mounted=true,proof=null;
 const instances=new Map(),types=new WeakMap();let nextType=0,pendingEffects=[];
 const jsx=(type,props,key)=>({type,props:props??{},key});
 const react={
  createElement(type,props,...children){const {key,...rest}=props??{};return jsx(type,{...rest,...(children.length?{children:children.length===1?children[0]:children}:{})},key);},
  useState(initial){const frame=active,index=frame.cursor++;if(!(index in frame.slots))frame.slots[index]=typeof initial==='function'?initial():initial;return [frame.slots[index],value=>{if(!mounted||!instances.has(frame.id))return;const next=typeof value==='function'?value(frame.slots[index]):value;if(!Object.is(next,frame.slots[index])){frame.slots[index]=next;dirty=true;}}];},
  useRef(initial){const frame=active,index=frame.cursor++;return frame.slots[index]??(frame.slots[index]={current:initial});},
  useContext(){active.cursor++;return proof;},
  useEffect(fn,deps){const frame=active,index=frame.cursor++,old=frame.slots[index];if(!old||!deps||deps.length!==old.deps?.length||deps.some((value,i)=>!Object.is(value,old.deps?.[i]))){pendingEffects.push(()=>{old?.cleanup?.();frame.slots[index]={deps,cleanup:fn()};});}},
 };
 function expand(node,location,visited){
  if(Array.isArray(node))return node.map((child,index)=>expand(child,location+'/'+index,visited));
  if(!node||typeof node!=='object')return node;
  if(typeof node.type==='function'){
   if(!types.has(node.type))types.set(node.type,++nextType);const id=location+'#'+types.get(node.type)+':'+(node.key??'');visited.add(id);
   let frame=instances.get(id);if(!frame){frame={id,slots:[],cursor:0};instances.set(id,frame);}frame.cursor=0;
   const previous=active;active=frame;let child;try{child=node.type(node.props);}finally{active=previous;}
   return expand(child,id+'/child',visited);
  }
  return {...node,props:{...node.props,children:expand(node.props?.children,location+'/children',visited)}};
 }
 const render=()=>{assert(mounted,'Cannot render an unmounted event harness');for(let turn=0;turn<40;turn++){
  dirty=false;pendingEffects=[];const visited=new Set();tree=expand(jsx(rootComponent,rootProps),'root',visited);
  for(const [id,frame] of instances)if(!visited.has(id)){for(const slot of frame.slots)slot?.cleanup?.();instances.delete(id);}
  const effects=pendingEffects;pendingEffects=[];effects.forEach(fn=>fn());if(!dirty)return tree;
 }throw Error('Actual component did not stabilize in the hook seam');};
 const view={react,jsx,get tree(){return tree;},get text(){return text(tree);},get dirty(){return dirty;},setProof(value){proof=value;},mount(Component,props={}){rootComponent=Component;rootProps=props;return render();},render,
  button(label,index=0){return nodes(tree,node=>node.type==='button'&&text(node).trim()===label)[index];},
  click(label,index=0){const node=view.button(label,index);assert(node,'Missing actual button '+label);assert.notEqual(node.props.disabled,true,'Disabled actual button '+label);node.props.onClick?.();render();return node;},
  field(label){const node=nodes(tree,node=>node.type==='input'&&node.props['aria-label']===label)[0];assert(node,'Missing actual input '+label);return node;},
  change(label,value){view.field(label).props.onChange({target:{value}});render();},
  submit(){const form=nodes(tree,node=>node.type==='form')[0];assert(form,'Missing actual form');const result=form.props.onSubmit({preventDefault(){}});render();return result;},
  async flush(){for(let turn=0;turn<8;turn++){await tick();render();}},
  async until(predicate,message='Actual component did not reach expected state'){for(let turn=0;turn<100;turn++){render();if(predicate())return;await tick();}assert.fail(message);},
  unmount(){if(!mounted)return;mounted=false;for(const frame of instances.values())for(const slot of frame.slots)slot?.cleanup?.();instances.clear();},
 };
 return view;
}
function entryHarness(options={}){
 const renderer=hookRenderer(),factory=options.factory??new IDBFactory(),events=[],calls={practice:[],continue:[],words:[],review:[],leave:0,pending:[]};
 const live={owner:'synthetic-A',platform:'web',today:'2026-11-26',access:true,epoch:1,context:null,legacy:options.legacy??null,...options.live};
 let sessionAbort=new AbortController();const timers=new Map();let timerId=0;
 const timerSeam=options.fakeTimers?{setTimeout:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)}:{};
 const imports={react:renderer.react,'react/jsx-runtime':{jsx:renderer.jsx,jsxs:renderer.jsx,Fragment:'fragment'},'lucide-react':{Check:'synthetic-icon'},'./learning-access':{LearningAccessContext:{}},'@/lib/learning-access':{LearningAccessContext:{}}};
 const loader=createSourceLoader({root,imports,globals:{...timerSeam,indexedDB:factory,requestAnimationFrame:fn=>{fn();return 1;},document:{activeElement:null},HTMLElement:class ElementSeam{}}});
 const storeModule=loader.load('lib/lr-goal-v2-store.ts'),actualCreateStore=storeModule.createLrGoalStore;
 storeModule.createLrGoalStore=(...args)=>{const store=actualCreateStore(...args);return {...store,read:async(...readArgs)=>{if(options.beforeRead)await options.beforeRead(readArgs);return store.read(...readArgs);},save:async(...saveArgs)=>{events.push({kind:'save-enter',requestId:saveArgs[3]});if(options.beforeSave)await options.beforeSave(saveArgs);const outcome=await store.save(...saveArgs);events.push({kind:'save-durable',status:outcome.status});return outcome;}};};
 const sourceQuestions=options.questions??questions(),installed=loader.load('lib/lr-goal-v2-adapter.ts').installedLrUnitsV2(sourceQuestions,[sourceQuestions]);
 live.context=options.context??{today:live.today,usage:'installed-candidate',installedCatalogIdentity:installed.identity,units:installed.units,evidence:[],calibrations:[],diagnostics:[]};
 const {useLrGoalV2}=loader.load('lib/use-lr-goal-v2.ts'),{LrGoalPersistentEntry}=loader.load('app/learn/lr-goal-persistent-entry.tsx');
 let controller;const backRef={current:null};
 function Host(){
  controller=useLrGoalV2(live.owner,()=>live.access,live.today,live.platform);
  return renderer.jsx(LrGoalPersistentEntry,{controller,context:live.context,legacy:live.legacy,backRef,onLeave:()=>calls.leave++,onPendingChange:pending=>calls.pending.push(pending),
   current:()=>({scopeKey:live.platform+':'+(live.owner??'guest-device'),canAccess:live.access,context:live.context}),
   onPractice:async(ids,requestId)=>{const call={ids:[...ids],requestId};calls.practice.push(call);events.push({kind:'practice',...call});return options.onPractice?options.onPractice(ids,requestId):{status:'applied'};},
   onContinue:async id=>{calls.continue.push(id);return options.onContinue?options.onContinue(id):{status:'applied'};},onWords:count=>calls.words.push(count),onReview:ids=>calls.review.push([...ids])},live.platform+':'+live.owner);
 }
 function proof(){renderer.setProof({owner:live.owner,epoch:live.epoch,sessionSignal:sessionAbort.signal});}
 proof();renderer.mount(Host);
 return Object.assign(renderer,{factory,loader,live,calls,events,sourceQuestions,backRef,fireTimers(ms=15000){assert(options.fakeTimers,'Timer seam must be explicitly requested');let fired=0;for(const [id,timer] of [...timers])if(timer.ms<=ms){timers.delete(id);timer.fn();fired++;}renderer.render();return fired;},getController:()=>controller,
  async ready(){await renderer.until(()=>controller.ready,'Actual useLrGoalV2 did not load');},
  switchOwner(owner){sessionAbort.abort();sessionAbort=new AbortController();live.owner=owner;live.epoch++;proof();renderer.render();},
  revoke(){live.access=false;sessionAbort.abort();renderer.render();},
 });
}
function workspaceDeclarations(names,bindings){
 if(names.includes('lrContext')){
  // Project the same synthetic questions as the active catalog and evaluate
  // the real attempt projection alongside the real plan-unit selector.
  const {activePlanUnits}=createSourceLoader({root}).load('lib/practice-active-catalog.ts');
  const activeQuestionIds=new Set(bindings.installedLrCatalog.units.flatMap(unit=>unit.questionIds));
  bindings={activePlanUnits,activeQuestionIds,attempts:bindings.data.attempts,owner:'fixture',useMemo:compute=>compute(),...bindings};
  names=['attemptedIds',...names];
 }
 const source=fs.readFileSync(path.join(root,'app/study-workspace.tsx'),'utf8'),ast=ts.createSourceFile('study-workspace.tsx',source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX),declarations=new Map();
 function visit(node){if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&names.includes(node.name.text)){assert(!declarations.has(node.name.text),'Ambiguous actual variable '+node.name.text);declarations.set(node.name.text,node);}ts.forEachChild(node,visit);}visit(ast);
 const code=names.map(name=>{const node=declarations.get(name);assert(node?.initializer,'Missing actual workspace declaration '+name);return (node.parent.flags&ts.NodeFlags.Const?'const ':'let ')+name+'='+node.initializer.getText(ast)+';';}).join('\n')+'\nexports.value={'+names.join(',')+'};';
 const compiled=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};vm.runInNewContext(compiled,{exports,JSON,Map,Set,Date,Math,...bindings},{filename:'actual-workspace-declarations.ts'});return exports.value;
}
async function rows(factory,name,store){const db=await new Promise((resolve,reject)=>{const r=factory.open(name);r.onupgradeneeded=()=>{r.transaction.abort();reject(Error('Inspection refuses to create a missing database'));};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{return await new Promise((resolve,reject)=>{const tx=db.transaction(store,'readonly'),request=tx.objectStore(store).getAll();let value;request.onsuccess=()=>{value=plain(request.result);};tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error);});}finally{db.close();}}
module.exports={root,plain,tick,nodes,text,deferred,questions,hookRenderer,entryHarness,workspaceDeclarations,rows};
