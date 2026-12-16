'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const vm=require('node:vm');
const esbuild=require('esbuild');
const entry=path.resolve(__dirname,'../mobile/src/main.tsx');
const sources={
 'react':`export default {StrictMode:'StrictMode',createElement(type,props,...children){return {type,props:props||{},children};}};`,
 'react/jsx-runtime':`export function jsx(type,props){return {type,props:props||{},children:props&&props.children!==undefined?[props.children].flat():[]};}export const jsxs=jsx;`,
 'react-dom/client':`export function createRoot(){__probe.roots++;return {render(view){__probe.views.push(view);}};}`,
 '../../app/style-entry':'',
 '../../app/learn/native-study-wait':`export function NativeStudyWait(){}`,
 '../../lib/native-host':`export function installHarmonyHost(){__probe.events.push('host');}`,
 '../../lib/native-theme':`export function installNativeThemeSync(){__probe.events.push('theme');}`,
 '../../lib/bundled-lesson-audio':`export function installBundledLessonAudio(clips){__probe.events.push('clips');if(clips[0]!=='original-clip')throw Error('clips');}`,
 '../../lib/prepare-study-content':`export function prepareStudyContent(retry){return __probe.prepare(retry);}`,
 '../offline-audio/manifest.json':`export default {clips:['original-clip']};`,
 './NativeAccountRoot':`if(!__probe.ready)throw Error('Root evaluated before admission');__probe.events.push('Root');export default function NativeAccountRoot(){}`,
 '../../app/learn/today-listening-slot':`if(!__probe.ready)throw Error('slot evaluated before admission');__probe.events.push('slot');export const TodayListeningSlot={Provider:'Provider'};`,
 './ear-lessons/EarListeningCard':`if(!__probe.ready)throw Error('ear evaluated before admission');__probe.events.push('ear');export function EarListeningCard(){}`,
 '../../app/learn/legal-pages':`if(!__probe.ready)throw Error('legal evaluated before admission');__probe.events.push('legal');export function PublicInfoBoundary(){}`
};
const compiled=esbuild.build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',jsx:'transform',plugins:[{name:'entry-ports',setup(build){
 build.onResolve({filter:/.*/},args=>{if(args.kind==='entry-point')return;assert.ok(Object.hasOwn(sources,args.path),'unexpected entry dependency '+args.path);return {path:args.path,namespace:'entry-port'};});
 build.onLoad({filter:/.*/,namespace:'entry-port'},args=>({contents:sources[args.path],loader:'js'}));
}}]}).then(value=>value.outputFiles[0].text);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(){
 const waits=[],probe={events:[],views:[],roots:0,ready:false,prepare(retry){this.events.push(['prepare',retry]);return new Promise((resolve,reject)=>waits.push({resolve:()=>{this.ready=true;resolve();},reject}));}};
 vm.runInNewContext(await compiled,{__probe:probe,document:{getElementById:()=>({id:'root'})},console});
 return {probe,waits};
}
function descendants(view){return typeof view==='object'&&view?[view,...view.children.flatMap(descendants)]:[];}
test('private entry installs original native ports once and defers all Root consumers until admission',async()=>{
 const {probe,waits}=await fixture();
 assert.deepEqual(probe.events.slice(0,3),['clips','host','theme']);
 assert.equal(probe.events.filter(x=>typeof x==='string'&&['Root','slot','ear','legal'].includes(x)).length,0);
 assert.equal(probe.views[0].type.name,'NativeStudyWait');
 assert.equal(waits.length,1);assert.equal(probe.events[3][1],false);
 waits[0].resolve();await tick();
 assert.equal(probe.roots,1);assert.deepEqual(probe.events.slice(4).sort(),['Root','ear','legal','slot']);
 assert.equal(probe.views.at(-1).type,'StrictMode');
});
test('admission failure stays visible without importing Root; explicit retry retains the original gate',async()=>{
 const {probe,waits}=await fixture();waits[0].reject(Error('real admission rejected'));await tick();
 assert.equal(probe.events.length,4);assert.equal(probe.views.at(-1).children[0].children[0].children[0],'暂时无法加载学习内容');
 const retry=descendants(probe.views.at(-1)).find(node=>node.type==='button');assert.ok(retry);
 retry.props.onClick();assert.equal(waits.length,2);assert.equal(probe.events.at(-1)[1],true);
 waits[1].resolve();await tick();assert.equal(probe.views.at(-1).type,'StrictMode');
 assert.equal(probe.roots,1);assert.equal(probe.events.filter(x=>x==='host').length,1);
});
