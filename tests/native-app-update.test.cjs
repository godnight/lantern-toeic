'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const settle=async()=>{for(let i=0;i<4;i++)await new Promise(setImmediate);};
function fixture(){
  const calls=[],events=[],registered=[];let active=true,frame='https://lantern.local/',url=frame;
  const pending=[];
  const updateManager={UpdateAvailableCode:{LATER_VERSION_EXIST:1,LATER_VERSION_NOT_EXIST:0},ShowUpdateResultCode:{SHOW_DIALOG_SUCCESS:0,SHOW_DIALOG_FAILURE:1},
    checkAppUpdate(context){calls.push(['check',context]);const p=deferred();pending.push(p);return p.promise;},
    showUpdateDialog(context){calls.push(['show',context]);const p=deferred();pending.push(p);return p.promise;}};
  const controller={registerJavaScriptProxy(...args){registered.push(args);},deleteJavaScriptRegister(){},getLastJavascriptProxyCallingFrameUrl:()=>frame,getUrl:()=>url,
    runJavaScript(js){const detail=JSON.parse(js.match(/detail:(.*)\}\)\);$/)?.[1].replace(/([,{])(id|status):/g,'$1"$2":')||'null');events.push(detail);return Promise.resolve();}};
  const file=path.join(root,'harmony/entry/src/main/ets/update/NativeUpdateHost.ets');
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};vm.runInNewContext(code,{exports,Promise,JSON,RegExp,require:id=>id==='@kit.AppGalleryKit'?{updateManager}:{}},{filename:file});
  const host=new exports.NativeUpdateHost(controller,()=>active,()=>({synthetic:true}));
  return {host,calls,events,pending,registered,setActive:value=>{active=value;},setFrame:value=>{frame=value;},setUrl:value=>{url=value;}};
}
test('SDK is contacted only on explicit trusted request; check does not open a dialog',async()=>{
  const f=fixture();assert.equal(f.calls.length,0);assert.equal(f.host.request('request01','check'),'REJECTED');f.host.attach();
  assert.equal(f.host.request('request01','show'),'REJECTED');
  assert.equal(f.host.request('request01','check'),'ACCEPTED');assert.equal(f.calls.length,1);
  f.pending.shift().resolve({updateAvailable:1});await settle();assert.equal(f.events[0].status,'available');assert.equal(f.calls.length,1);
  assert.equal(f.host.request('request02','show'),'ACCEPTED');f.pending.shift().resolve(0);await settle();
  assert.deepEqual(f.calls.map(x=>x[0]),['check','show']);assert.equal(f.events[1].status,'dialog');
  assert.equal(f.host.request('request03','show'),'REJECTED');
});
test('no update is reported only from SDK no-update; unknown values and failures never become latest',async()=>{
  const f=fixture();f.host.attach();
  for(const [value,expected] of [[0,'current'],[9,'unavailable'],[undefined,'unavailable']]){
    f.host.request('request01','check');f.pending.shift().resolve({updateAvailable:value});await settle();assert.equal(f.events.at(-1).status,expected);
  }
  f.host.request('request01','check');f.pending.shift().reject(Error('private platform error'));await settle();assert.equal(f.events.at(-1).status,'unavailable');
  assert.ok(!JSON.stringify(f.events).includes('private'));
});
test('foreground, document, frame and fixed action are required before any SDK call',()=>{
  const f=fixture();f.host.attach();
  for(const url of ['https://evil.invalid/','https://lantern.local/child','http://lantern.local/','https://lantern.local:8080/']){
    f.setFrame(url);assert.equal(f.host.request('request01','check'),'REJECTED');
  }
  f.setFrame('https://lantern.local/');f.setUrl('https://lantern.local/#other');assert.equal(f.host.request('request01','check'),'REJECTED');
  f.setUrl('https://lantern.local/');f.setActive(false);assert.equal(f.host.request('request01','check'),'REJECTED');f.setActive(true);
  assert.equal(f.host.request('bad"id','check'),'REJECTED');assert.equal(f.host.request('request01','install'),'REJECTED');assert.equal(f.calls.length,0);
  const permission=JSON.parse(f.registered[0][4]).javascriptProxyPermission;assert.deepEqual(permission.methodList.map(x=>x.methodName),['request','cancel']);
});
test('cancel, page invalidation, background and disposal discard delayed results and revoke show',async()=>{
  for(const kind of ['cancel','invalidate','background','dispose']){
    const f=fixture();f.host.attach();f.host.request('request01','check');assert.equal(f.host.request('request02','check'),'REJECTED');
    if(kind==='cancel')f.host.cancel('request01');else if(kind==='background'){f.setActive(false);f.host.invalidate();}else f.host[kind]();
    f.pending.shift().resolve({updateAvailable:1});await settle();f.setActive(true);
    assert.equal(f.events.length,0,kind);assert.equal(f.host.request('request02','show'),'REJECTED',kind);
  }
});
