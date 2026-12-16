'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');

test('native launch reads only a neutral device tone before resources on a trusted top-level page',async()=>{
 const {withLaunchScreen}=await import('../mobile/launch-screen.mjs');
 const html=withLaunchScreen(fs.readFileSync(path.resolve(__dirname,'../mobile/index.html'),'utf8'));
 const scripts=Array.from(html.matchAll(/<script>([^]*?)<\/script>/g),m=>m[1]);
 assert.equal(scripts.length,2);
 assert.ok(html.indexOf(scripts[0])<html.indexOf('practice-history-guard.js'));
 for(const [tone,mode,expected] of [
  ['dark','top','night'],['light','top','day'],['hollow','top','day'],[null,'top','day'],
  ['dark','iframe','day'],['dark','foreign','day'],['dark','other-path','day'],['dark','denied','day']
 ]){
  const window={},document={documentElement:{dataset:{uiTheme:'day'},style:{}},querySelector:()=>null};
  window.top=mode==='iframe'?{}:window;
  const location={origin:mode==='foreign'?'https://example.invalid':'https://lantern.local',pathname:mode==='other-path'?'/other':'/'};
  const keys=[],localStorage={getItem(key){keys.push(key);if(mode==='denied')throw Error('blocked');return tone;}};
  const context=vm.createContext({window,location,document,localStorage});
  vm.runInContext(scripts[0],context);
  assert.equal(document.documentElement.dataset.uiTheme,expected);
  document.body={dataset:{}};
  vm.runInContext(scripts[1],context);
  assert.equal(document.body.dataset.uiTheme,expected);
  assert.deepEqual(keys,['top','denied'].includes(mode)?['lantern.launch-tone']:[]);
 }
});
