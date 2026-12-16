'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const root=path.resolve(__dirname,'..');
function nodes(tree,predicate){const found=[],queue=[tree];while(queue.length){const n=queue.shift();if(n==null||typeof n==='boolean')continue;if(Array.isArray(n)){queue.push(...n);continue;}if(typeof n==='object'){if(predicate(n))found.push(n);queue.push(n.props?.children);}}return found;}
const text=n=>n==null||typeof n==='boolean'?'':typeof n==='object'?Array.isArray(n)?n.map(text).join(''):text(n.props?.children):String(n);
const memory=()=>{const values=new Map();return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};};
function raw(n,extra={}){const bv='BV'+String(n).padStart(10,'0'),page=extra.page??1;return {bv,page,url:`https://www.bilibili.com/video/${bv}/?p=${page}&tracking=1`,group:extra.group??`group-${n}`,category:'toeic',topic:'listening',title:`合成标题${n}`,publisher:'合成作者',publisherUid:'123',origin:'合成来源',durationSeconds:60,language:'中文讲解',subtitle:'已核字幕',checkedAt:'2026-11-26',recommendationEnabled:true,availability:'available',review:{conclusion:'approved',source:'verified',language:'verified',subtitle:'verified',playback:'verified',reviewedAt:'2026-11-26',reviewer:'fixture',reason:'synthetic review'},...extra};}
function fixture({rows=[],owner='A'}={}){
 const local=memory(),events=new Map(),calls=[],copies=[];let cursor=0,dirty=true,tree,props,access=true;const slots=[],pending=[];
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((value,i)=>Object.is(value,b[i]));
 const react={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;dirty=true;}];},useRef(initial){const i=cursor++;if(!(i in slots))slots[i]={current:initial};return slots[i];},useEffect(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){const prior=slots[i];slots[i]={deps};pending.push(()=>{prior?.cleanup?.();slots[i].cleanup=fn();});}}};
 react.useLayoutEffect=react.useEffect;
 const window={localStorage:local,addEventListener(name,fn){const list=events.get(name)??new Set();list.add(fn);events.set(name,list);},removeEventListener(name,fn){events.get(name)?.delete(fn);}};
 const loader=createSourceLoader({root,imports:{react,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})}},globals:{window,navigator:{clipboard:{async writeText(value){copies.push(value);}}}}});
 const api=loader.load('lib/discovery-bilibili.ts'),items=api.admittedBilibili({schemaVersion:1,items:rows});const component=loader.load('app/learn/discovery-bilibili.tsx').default;
 const permit=()=>access;props={owner,canAccess:permit,isCurrent:permit,active:true,savedOnly:false,query:'',items,onBeforeExternal:item=>{calls.push(item.id);return true;},onLink(){}};
 const render=()=>{let loops=0;do{dirty=false;cursor=0;tree=component(props);while(pending.length)pending.shift()();assert(++loops<12);}while(dirty);return tree;};
 const find=predicate=>{const items=nodes(tree,predicate);assert.equal(items.length,1,'expected one matching control');return items[0];};
 render();return {api,items,local,calls,copies,render,find,get tree(){return tree;},update(next){props={...props,...next};return render();},access(value){access=value;return render();},click(label){const n=find(node=>node.type==='button'&&text(node)===label);n.props.onClick();return render();},unmount(){slots.forEach(slot=>slot?.cleanup?.());}};
}
test('an empty reviewed pool hides recommendations without a fake link or refresh',()=>{
 const h=fixture();try{assert.equal(h.tree,null);h.update({savedOnly:true});assert.equal(h.tree,null);}finally{h.unmount();}
});
test('actual card opens the exact reviewed part, supports copy and rotates distinct groups without recording study',async()=>{
 const h=fixture({rows:[raw(1,{page:2}),raw(1,{page:3}),raw(2)]});try{
  const actions=h.find(n=>n.props?.className==='discovery-bilibili-actions'),controls=nodes(actions,n=>n.type==='a'||n.type==='button');assert.equal(text(controls[0]),'在B站打开');assert.equal(text(controls[1]),'换一条');
  const link=h.find(n=>n.type==='a');assert.match(link.props.href,/\?p=2$/);let prevented=false;link.props.onClick({preventDefault(){prevented=true;}});assert.equal(prevented,false);assert.equal(h.calls.length,1);
  const copy=h.find(n=>n.type==='button'&&text(n)==='复制链接');copy.props.onClick();await Promise.resolve();await Promise.resolve();assert.equal(h.copies[0],link.props.href);
  const first=link.props.href;h.click('换一条');assert.notEqual(h.find(n=>n.type==='a').props.href,first);assert([...h.local.values.keys()].every(key=>key.startsWith('lantern-discovery-bilibili-v1:')));
 }finally{h.unmount();}
});
test('expired favorite is a non-clickable tombstone and account changes or lost access hide old data',()=>{
 const h=fixture({rows:[raw(1)]});try{
  h.click('收藏');h.update({items:[],savedOnly:true});assert.match(text(h.tree),/合成标题1/);assert.match(text(h.tree),/当前不可用/);assert.equal(nodes(h.tree,n=>n.type==='a').length,0);
  h.update({owner:'B'});assert.doesNotMatch(text(h.tree),/合成标题1/);h.update({owner:'A'});assert.match(text(h.tree),/合成标题1/);h.access(false);assert.doesNotMatch(text(h.tree),/合成标题1/);
 }finally{h.unmount();}
});
test('old A-to-B-to-A links cannot open or alter return state; rejected writes keep the original selection',()=>{
 const h=fixture({rows:[raw(1),raw(2)]});try{
  const old=h.find(n=>n.type==='a').props.onClick;h.update({owner:'B'});h.update({owner:'A'});let prevented=false;old({preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(h.calls.length,0);
  const original=h.find(n=>n.type==='a').props.href;h.local.setItem=()=>{throw Error('quota');};h.click('换一条');assert.equal(h.find(n=>n.type==='a').props.href,original);assert.match(text(h.tree),/原记录已保留/);
 }finally{h.unmount();}
});
test('search changes use recent eligible groups without randomising per character or writing storage',()=>{
 const h=fixture({rows:[raw(1,{title:'match12 match13 first'}),raw(2,{title:'match12 second'}),raw(3,{title:'match13 third'})]});try{
  h.click('换一条');const current=h.find(n=>n.type==='a').props.href,keys=[...h.local.values.keys()],before=h.local.values.get(keys[0]);
  const query=current.includes('BV0000000002')?'match13':'match12';h.update({query});const selected=h.find(n=>n.type==='a').props.href;
  assert(!selected.includes('BV0000000001'),'the recent group in the filtered pool is avoided');assert.notEqual(selected,current);assert.equal(h.local.values.get(keys[0]),before,'typing never writes history');
  h.render();assert.equal(h.find(n=>n.type==='a').props.href,selected,'rerender does not randomise the fallback');h.click('换一条');assert.notEqual(h.find(n=>n.type==='a').props.href,selected);
 }finally{h.unmount();}
});
test('cold-start search avoids a different part of the card just shown, even across BVs in the same material group',()=>{
 for(const sameBv of [true,false]){
  const rows=[raw(1,{page:2,group:'shared',title:'alpha'}),raw(sameBv?1:2,{page:3,group:'shared',title:'beta same material'}),raw(3,{group:'other',title:'beta other material'})],h=fixture({rows});try{
   h.update({query:'alpha'});assert.match(h.find(n=>n.type==='a').props.href,/\?p=2$/);assert.equal(h.local.values.size,0);
   h.update({query:'beta'});const selected=h.find(n=>n.type==='a').props.href;assert.match(selected,/BV0000000003/,'the previously displayed material group is excluded');
   h.render();assert.equal(h.find(n=>n.type==='a').props.href,selected,'rerender cannot rotate the deterministic choice');assert.equal(h.local.values.size,0,'search never writes history');
   h.click('换一条');assert.notEqual(h.find(n=>n.type==='a').props.href,selected);
  }finally{h.unmount();}
 }
});
test('search fallback remains available with a single group and shows the truthful empty state with none',()=>{
 const h=fixture({rows:[raw(1,{page:2,group:'shared',title:'alpha'}),raw(1,{page:3,group:'shared',title:'beta'})]});try{
  h.update({query:'alpha'});assert.match(h.find(n=>n.type==='a').props.href,/\?p=2$/);
  h.update({query:'beta'});assert.match(h.find(n=>n.type==='a').props.href,/\?p=3$/);assert.match(text(h.tree),/暂无其他已审核内容/);
  h.update({query:'no match'});assert.equal(nodes(h.tree,n=>n.type==='a').length,0);assert.match(text(h.tree),/当前筛选暂无内容/);assert.ok(h.find(n=>n.type==='select'&&n.props['aria-label']==='B站内容类型'));assert.equal(h.local.values.size,0);
 }finally{h.unmount();}
});
test('search fallback does not return to a persisted current part in the just-shown material group',()=>{
 for(const sameBv of [true,false]){
  const h=fixture({rows:[raw(1,{page:2,group:'shared',title:'alpha'}),raw(sameBv?1:2,{page:3,group:'shared',title:'beta same material'}),raw(3,{group:'other',title:'beta other material'})]});try{
   const original=h.items.find(item=>item.page===3),store=h.api.createBilibiliStore({owner:'A',storage:h.local,canAccess:()=>true,items:h.items});
   assert.equal(store.next(()=>0,new Set([original.id]),original.id).status,'ready');
   const restored=JSON.parse(h.local.values.get(store.key));restored.recent=['other','shared'];h.local.values.set(store.key,JSON.stringify(restored));h.update({owner:'B'});h.update({owner:'A'});
   assert.match(h.find(node=>node.type==='a').props.href,/\?p=3$/,'persisted selection restores at startup');
   const before=h.local.values.get(store.key);h.update({query:'alpha'});assert.match(h.find(node=>node.type==='a').props.href,/\?p=2$/);
   h.update({query:'beta'});const target=h.find(node=>node.type==='a').props.href;assert.match(target,/BV0000000003/,'the current pointer cannot repeat the just-shown group');
   h.render();assert.equal(h.find(node=>node.type==='a').props.href,target);assert.equal(h.local.values.get(store.key),before,'search does not write storage');
   h.click('换一条');assert.match(h.find(node=>node.type==='a').props.href,/\?p=3$/,'one explicit click changes back to the other group');assert.equal(h.local.values.get(store.key),before,'the explicit selection works even if stored bytes are unchanged');
  }finally{h.unmount();}
 }
});
test('a persisted current item remains available when it is the only matching group',()=>{
 const h=fixture({rows:[raw(1,{page:2,group:'shared',title:'alpha'}),raw(1,{page:3,group:'shared',title:'beta'})]});try{
  const original=h.items.find(item=>item.page===3),store=h.api.createBilibiliStore({owner:'A',storage:h.local,canAccess:()=>true,items:h.items});assert.equal(store.next(()=>0,new Set([original.id]),original.id).status,'ready');
  h.update({owner:'B'});h.update({owner:'A'});const before=h.local.values.get(store.key);h.update({query:'alpha'});h.update({query:'beta'});
  assert.match(h.find(node=>node.type==='a').props.href,/\?p=3$/);assert.equal(h.local.values.get(store.key),before);
 }finally{h.unmount();}
});
