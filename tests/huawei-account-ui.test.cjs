const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('typescript');
const root=path.resolve(__dirname,'..');
const source=ts.transpileModule(fs.readFileSync(path.join(root,'mobile/src/NativeAccountRoot.tsx'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const A={id:'usr_aaaaaaaa-1111-4111-8111-111111111111',username:'synthetic_a'};
const ready=user=>({status:'ready',user,capabilities:{passwordLogin:true,phoneLogin:false},unavailable:false,message:'',access:{owner:user?.id??null,epoch:1,canAccess:()=>true,assertAccess:()=>true}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};

// Runs the actual root component with controlled React scheduling and external
// controller/lifecycle ports. No authentication or SDK result is fabricated in
// the product; these tests exercise only the UI's use of verified outcomes.
function harness(initial=ready(null)){
 let cursor=0,instance,nativeListener,backHandler,output;
 const cells=[],effects=[],windowEvents=new Map(),documentEvents=new Map(),calls=[],providers=deferred();
 const bind=map=>({addEventListener:(name,fn)=>{const set=map.get(name)??new Set();set.add(fn);map.set(name,set);},removeEventListener:(name,fn)=>map.get(name)?.delete(fn)});
 const target={...bind(windowEvents),clearTimeout,setTimeout},document={...bind(documentEvents),visibilityState:'visible',documentElement:{dataset:{uiTheme:'day'},style:{colorScheme:'light'}}};
 class Controller{
  constructor(){instance=this;this.state=initial;this.listeners=new Set();this.pending=deferred();}
  getSnapshot=()=>this.state;
  subscribe=fn=>{this.listeners.add(fn);return()=>this.listeners.delete(fn);};
  emit(state){this.state=state;for(const listener of this.listeners)listener(state,true);}
  start(){calls.push('start');this.emit(this.state);}
  getProviders(){calls.push('providers');return providers.promise;}
  getPhoneCapabilities(){calls.push('phone-status');return Promise.resolve({phoneLogin:true,phoneBinding:true});}
  reserveIdentity(action){calls.push('admission:'+action);return !this.hostBusy;}
  mutate(action){calls.push('mutation:'+action);return Promise.resolve(false);}
  mutatePhone(purpose){calls.push('phone-'+purpose);return this.pending.promise;}
  mutateHuawei(purpose){calls.push(purpose);return this.pending.promise;}
  suspend(...args){calls.push(['suspend',...args]);}
  resume(){calls.push('resume');}
  dispose(){calls.push('dispose');}
 }
 const StudyApp=()=>null,AccountPanel=()=>null;
 const React={useState(initial){const index=cursor++;if(!cells[index])cells[index]={value:initial};return [cells[index].value,value=>{cells[index].value=typeof value==='function'?value(cells[index].value):value;}];},useRef(initial){const index=cursor++;if(!cells[index])cells[index]={current:initial};return cells[index];},useCallback:fn=>fn,useEffect(fn,deps){const index=cursor++,old=cells[index];if(!old||deps.some((dep,i)=>!Object.is(dep,old.deps[i])))effects.push(()=>{old?.cleanup?.();cells[index]={deps,cleanup:fn()};});}};
 const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
 const imports={react:React,'react/jsx-runtime':jsx,'react-dom':{flushSync:fn=>fn()},'@/app/study-app':{default:StudyApp},'@/app/account/account-panel':{AccountPanel},'@/app/account/phone-flow':{default:()=>null},'@/app/learn/guest-data-recovery':{GuestDataRecovery:()=>null},'@/lib/native-host':{awaitingNativePageState:()=>false,subscribeNativeState:fn=>{nativeListener=fn;return()=>{nativeListener=null;};},registerNativeBack:(fn,priority)=>{assert.equal(priority,100);backHandler=fn;return()=>{backHandler=null;};}},'@/lib/native-auth-transport':{createNativeAuthTransport:()=>({})},'@/lib/native-account-controller':{INITIAL_NATIVE_ACCOUNT_STATE:{status:'checking',message:''},NativeAccountController:Controller},'@/lib/ui-theme':{applyDocumentTheme(){}},'@/lib/native-workspace-resume':require('./helpers/actual-source-loader.cjs').createSourceLoader({root}).load('lib/native-workspace-resume.ts')};
 imports['@/lib/cloud-sync/native-account-root']={hasNativePracticeSync:()=>false,hasNativeCheckinSync:()=>false};
 // Media hardware is outside this account UI fixture; keep the actual root's
 // owner/stop boundary observable instead of loading or starting an OS player.
 imports['./ear-lessons/ear-player']={observeEarOwner:owner=>calls.push({earOwner:owner}),stopEar:()=>calls.push('ear-stop')};
 imports['@/app/learn/native-study-wait']={NativeStudyWait:'NativeStudyWait'};
 imports['@/lib/native-theme']={permitCurrentNativeTheme:check=>{calls.push({themePermit:check});return()=>{};},revokeNativeTheme:()=>calls.push('theme-revoke')};
 const exports={};vm.runInNewContext(source,{exports,require:name=>{assert(Object.hasOwn(imports,name),'Unexpected UI dependency '+name);return imports[name];},window:target,document},{filename:'mobile/src/NativeAccountRoot.tsx'});
 const render=()=>{cursor=0;output=exports.default();while(effects.length)effects.shift()();return output;};
 const fire=(map,name)=>{for(const listener of map.get(name)??[])listener();};
 render();render();
 return {render,providers,calls,back:()=>backHandler(),StudyApp,AccountPanel,get controller(){return instance;},hide(){document.visibilityState='hidden';fire(documentEvents,'visibilitychange');},pagehide(){fire(windowEvents,'pagehide');},native(active){nativeListener(active);},unmount(){for(const cell of cells)cell?.cleanup?.();},panel(){const tree=render();assert.equal(tree.type,AccountPanel);return tree.props;}};
}

test('passive checks do not flash the login panel, but explicit authorization and failure do render it',()=>{
 const h=harness({status:'checking',passive:true,message:'正在核对账号会话。'});
 try{
  assert.equal(h.render().type,'NativeStudyWait');
  h.controller.emit({status:'blocked',passive:true,message:'账号身份待重新核对，学习分区已暂停。'});
  assert.equal(h.render().props.className,'native-study-wait');
  h.controller.emit({status:'checking',message:'华为账号授权进行中，旧学习分区已暂停。'});
  assert.equal(h.render().type,h.AccountPanel);
  h.controller.emit({status:'blocked',message:'账号操作结果未确认，分区已锁定。请显式重新核对账号。'});
  assert.equal(h.render().type,h.AccountPanel);
  h.controller.emit(ready(null));assert.equal(h.render().type,h.AccountPanel);
 }finally{h.unmount();}
});

test('only a confirmed anonymous session can authorize the account page theme',()=>{
 const h=harness({status:'checking',message:''});try{
  assert.equal(h.calls.filter(x=>x?.themePermit).length,0);
  h.controller.emit({...ready(null),unavailable:true});
  assert.equal(h.calls.filter(x=>x?.themePermit).length,0,'503 is not confirmed anonymous');
  h.controller.emit(ready(null));
  const permit=h.calls.filter(x=>x?.themePermit).at(-1).themePermit;
  assert.equal(permit(),true);
  h.controller.emit({status:'blocked',message:''});assert.equal(permit(),false);
  h.controller.emit(ready(A));assert.equal(h.calls.filter(x=>x?.themePermit).length,1,'an owner requires a loaded profile');
 }finally{h.unmount();}
});

test('native UI discovers providers once and only publishes successful discovery',async()=>{
 const h=harness();try{
  assert.equal(h.panel().huawei.login,false);assert.equal(h.panel().huawei.binding,false);
  h.providers.resolve({huaweiLogin:true,huaweiBinding:true});await tick();
  assert.equal(h.panel().huawei.login,true);assert.equal(h.panel().huawei.binding,true);
  h.native(false);h.native(true);h.render();assert.equal(h.calls.filter(call=>call==='providers').length,1);
 }finally{h.unmount();}
 const failed=harness();try{failed.providers.reject(new Error('Unavailable'));await tick();assert.equal(failed.panel().huawei.login,false);}finally{failed.unmount();}
});

test('Huawei login enters learning only after successful verified controller outcome',async()=>{
 for(const success of [true,false]){
  const h=harness();try{
   h.providers.resolve({huaweiLogin:true,huaweiBinding:true});await tick();h.panel().huawei.onLogin();assert.equal(h.render().type,h.AccountPanel);
   h.controller.emit(ready(A));assert.equal(h.render().type,h.AccountPanel,'A live snapshot alone cannot finish an in-flight UI action');
   h.controller.pending.resolve(success);await tick();assert.equal(h.render().type,success?h.StudyApp:h.AccountPanel);
  }finally{h.unmount();}
 }
 const noIdentity=harness();try{noIdentity.providers.resolve({huaweiLogin:true,huaweiBinding:true});await tick();noIdentity.panel().huawei.onLogin();noIdentity.controller.pending.resolve(true);await tick();assert.equal(noIdentity.render().type,noIdentity.AccountPanel);}finally{noIdentity.unmount();}
});

test('binding remains in account management and retains an explicit return to the same owner',async()=>{
 const h=harness(ready(A));try{
  h.render().props.onAccount();h.render();h.providers.resolve({huaweiLogin:true,huaweiBinding:true});await tick();const panel=h.panel();assert.equal(typeof panel.onBack,'function');
  panel.huawei.onBind();h.controller.emit(ready(A));h.controller.pending.resolve(true);await tick();
  const bound=h.panel();assert.equal(typeof bound.onBack,'function');bound.onBack();assert.equal(h.render().type,h.StudyApp);
 }finally{h.unmount();}
});

test('native and visibility suspension preserve SDK interaction while page departure invalidates it',()=>{
 const h=harness();try{
  h.hide();h.native(false);h.pagehide();
  assert.deepEqual(h.calls.filter(Array.isArray),[['suspend',true,true],['suspend',true,true],['suspend',true,false]]);
 }finally{h.unmount();}
 assert(h.calls.includes('dispose'));
});

test('provider discovery retries after blocked session rechecks to anonymous ready',async()=>{
 const blocked={status:'blocked',message:'暂时无法确认账号'};const h=harness(blocked);try{
  assert.equal(h.calls.filter(call=>call==='providers').length,0);
  h.controller.emit(ready(null));h.render();assert.equal(h.calls.filter(call=>call==='providers').length,1);
  h.providers.resolve({huaweiLogin:true,huaweiBinding:false});await tick();assert.equal(h.panel().huawei.login,true);
 }finally{h.unmount();}
});

test('late provider discovery cannot reopen capabilities after the session becomes blocked',async()=>{
 const h=harness();try{
  h.controller.emit({status:'blocked',message:'账号需要核对'});h.render();
  h.providers.resolve({huaweiLogin:true,huaweiBinding:true});await tick();
  assert.equal(h.panel().huawei.login,false);assert.equal(h.panel().huawei.binding,false);
 }finally{h.unmount();}
});

test('phone login selects learning only after the SMS operation and a fresh usable account agree',async()=>{
 for(const accepted of [true,false]){
  const h=harness();try{
   assert.equal(h.panel().phone.login,false);
   h.providers.resolve({huaweiLogin:false,huaweiBinding:false});await tick();
   h.panel().phone.onOpen('login');let form=h.panel().phone.form;
   const challenge={purpose:'login',challengeId:'s'.repeat(32),phone:'+8613800000100'};
   form.props.onChallenge(challenge);form=h.panel().phone.form;
   const pending=form.props.onMutation('login',{...challenge,code:'123456'});
   assert(h.calls.includes('phone-login'));h.controller.emit(ready(A));assert.equal(h.render().type,h.AccountPanel);
   h.controller.pending.resolve({status:accepted?200:409,code:accepted?'submitted':'conflict'});await pending;
   assert.equal(h.render().type,accepted?h.StudyApp:h.AccountPanel);
  }finally{h.unmount();}
 }
});

test('phone binding is offered from the verified account and returns to that owner',async()=>{
 const h=harness(ready(A));try{
  h.render().props.onAccount();h.render();h.providers.resolve({huaweiLogin:true,huaweiBinding:true});await tick();
  h.panel().phone.onOpen('bind');const form=h.panel().phone.form;
  const challenge={purpose:'bind',challengeId:'s'.repeat(32),phone:'+8613800000100'};
  form.props.onChallenge(challenge);
  const pending=h.panel().phone.form.props.onMutation('bind',{...challenge,code:'123456'});
  h.controller.emit(ready(A));h.controller.pending.resolve({status:200,code:'submitted'});await pending;
  const bound=h.panel();assert.equal(bound.phone.form,null);bound.onBack();assert.equal(h.render().type,h.StudyApp);
 }finally{h.unmount();}
});

test('native Back dismisses the phone form before leaving account management',async()=>{
 const h=harness(ready(A));try{
  h.render().props.onAccount();h.render();h.providers.resolve({huaweiLogin:false,huaweiBinding:false});await tick();
  h.panel().phone.onOpen('bind');assert(h.panel().phone.form);assert.equal(h.back(),true);
  assert.equal(h.panel().phone.form,null);assert.equal(h.back(),true);assert.equal(h.render().type,h.StudyApp);
 }finally{h.unmount();}
});

test('an unadmitted password submission never follows the user back into learning',async()=>{
 const h=harness(ready(A));try{
  h.render().props.onAccount();const panel=h.panel();
  const pending=panel.onSubmit('login',{username:'synthetic_b',password:'synthetic-only'});
  panel.onBack();assert.equal(h.render().type,h.StudyApp);
  h.providers.resolve({huaweiLogin:true,huaweiBinding:true});await tick();await pending;
  assert(!h.calls.includes('mutation:login'));assert.equal(h.render().type,h.StudyApp);
 }finally{h.unmount();}
});
