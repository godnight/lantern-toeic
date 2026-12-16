'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const api=createSourceLoader({root:path.resolve(__dirname,'..')}).load('lib/discovery-bilibili.ts');
const memory=()=>{const values=new Map();return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};};
const raw=(n,options={})=>{const bv='BV'+String(n).padStart(10,'0'),page=options.page??1;return {bv,page,url:`https://www.bilibili.com/video/${bv}/?p=${page}&share_source=fixture`,group:options.group??`group-${n}`,category:options.category??'toeic',topic:options.topic??'listening',title:`合成标题${n}`,publisher:'合成作者',publisherUid:'123',origin:'合成来源',durationSeconds:60,language:'中文讲解',subtitle:'字幕已审核',checkedAt:'2026-11-26',recommendationEnabled:true,availability:'available',review:{conclusion:'approved',source:'verified',language:'verified',subtitle:'verified',playback:'verified',reviewedAt:'2026-11-26',reviewer:'fixture',reason:'synthetic review'},...options};};
const admitted=items=>api.admittedBilibili({schemaVersion:1,items});
const ready=result=>{assert.equal(result.status,'ready');return result.state;};
test('only individually approved, currently available entries can enter the pool; production seed is empty',()=>{
 const first=raw(1),held=raw(2,{recommendationEnabled:false}),removed=raw(3,{availability:'removed'}),unreviewed=raw(4,{review:{conclusion:'approved'}});
 assert.equal(api.REVIEWED_BILIBILI.length,0);const items=admitted([first,held,removed,unreviewed]);assert.equal(items.length,1);assert.equal(items[0].language,'中文讲解');assert.match(items[0].url,/\?p=1$/);
});
test('only exact Bilibili HTTPS video URLs with a legal reviewed part are accepted',()=>{
 for(const value of ['http://www.bilibili.com/video/BV1234567890','https://bilibili.com/video/BV1234567890','https://www.bilibili.com.evil.test/video/BV1234567890','https://user@www.bilibili.com/video/BV1234567890','https://www.bilibili.com:443/video/BV1234567890','https://www.bilibili.com/video/BV1234567890/?p=0','https://www.bilibili.com/video/BV1234567890/?p=1&p=2','https://www.bilibili.com/video/BV123456789/'])assert.equal(api.safeBilibiliUrl(value),null,value);
 assert.equal(api.safeBilibiliUrl('https://www.bilibili.com/video/BV1234567890/?p=2&share_id=123#foo').url,'https://www.bilibili.com/video/BV1234567890/?p=2');
 assert.notEqual(api.bilibiliId('BVabcdef1234',1),api.bilibiliId('BVABCDEF1234',1),'case-sensitive BV identity is preserved');
});
test('zero, one, two and six distinct groups handle selection without recent repeats',()=>{
 for(const count of [0,1,2,6]){
  const items=admitted(Array.from({length:count},(_,i)=>raw(i+1))),storage=memory(),store=api.createBilibiliStore({owner:'A',storage,canAccess:()=>true,items});
  let state=ready(store.read());const prior=[];
  for(let i=0;i<12;i++){state=ready(store.next(()=>0));if(!count){assert.equal(state.current.toeic,undefined);continue;}const selected=items.find(item=>item.id===state.current.toeic);assert.ok(selected);if(count>1&&prior.length)assert.notEqual(selected.group,prior.at(-1));if(count===6&&prior.length>=5)assert(!prior.slice(-5).includes(selected.group));prior.push(selected.group);}
 }
});
test('same material parts share a group and changing filters preserves eligible recent history',()=>{
 const items=admitted([raw(1,{group:'first',page:1}),raw(1,{group:'first',page:2}),raw(2,{group:'second'}),raw(3,{group:'third',topic:'speaking'})]);const storage=memory(),store=api.createBilibiliStore({owner:'A',storage,canAccess:()=>true,items});
 let state=ready(store.filter('toeic','listening',()=>0));const selected=items.find(row=>row.id===state.current.toeic);assert.equal(selected.group,'second');
 const unchanged=storage.values.get(store.key);state=ready(store.filter('toeic','listening',()=>0));assert.equal(storage.values.get(store.key),unchanged,'clicking the active filter does not rotate');
 state=ready(store.filter('toeic','all',()=>0));assert.equal(items.find(row=>row.id===state.current.toeic).group,'third');
 state=ready(store.filter('toeic','listening',()=>0));assert.equal(items.find(row=>row.id===state.current.toeic).group,'first','the newest applicable group stays excluded');
 state=ready(store.filter('toeic','speaking',()=>0));assert.equal(items.find(row=>row.id===state.current.toeic).group,'third','a single group remains available');
 state=ready(store.filter('toeic','reading',()=>0));assert.equal(state.topic,'reading','an empty filter stays empty without inventing an item');
 assert.equal(items.filter(row=>row.group==='first').length,2);
});
test('search fallback excludes recent groups within the current pool without writing state',()=>{
 const items=admitted([raw(1),raw(2),raw(3)]),storage=memory(),store=api.createBilibiliStore({owner:'A',storage,canAccess:()=>true,items});
 const state=ready(store.next(()=>0)),prior=storage.values.get(store.key),pool=[items[0],items[2]];
 assert.equal(items.find(row=>row.id===state.current.toeic).group,'group-2');assert.equal(api.suggestBilibili(pool,state.recent).group,'group-3');assert.equal(storage.values.get(store.key),prior);
 const next=ready(store.next(()=>0,new Set(pool.map(item=>item.id)),items[2].id));assert.equal(items.find(row=>row.id===next.current.toeic).group,'group-1');
});
test('removed favorites retain their original public reference without creating an actionable URL or crossing owner scope',()=>{
 const items=admitted([raw(1)]),storage=memory(),a=api.createBilibiliStore({owner:'A',storage,canAccess:()=>true,items}),b=api.createBilibiliStore({owner:'B',storage,canAccess:()=>true,items});
 const state=ready(a.toggle(items[0].id)),ref=state.favorites[0];assert.equal(ready(b.read()).favorites.length,0);assert.equal(api.availableFavorite(ref,[]),null);assert.equal(Object.hasOwn(ref,'url'),false);assert.equal(ref.title,items[0].title);assert.equal(ref.origin,items[0].origin);
 let active=false;const stale=api.createBilibiliStore({owner:'A',storage,canAccess:()=>true,isCurrent:()=>active,items});const before=storage.values.get(a.key);assert.equal(stale.toggle(items[0].id).status,'blocked');assert.equal(storage.values.get(a.key),before);
});
test('future or malformed owner storage remains untouched and never activates a saved reference',()=>{
 const items=admitted([raw(1)]),storage=memory(),store=api.createBilibiliStore({owner:'A',storage,canAccess:()=>true,items});
 ready(store.toggle(items[0].id));const original=storage.values.get(store.key),state=JSON.parse(original);
 for(const change of [{schemaVersion:2},{unknownFutureField:true},{owner:'B'},{recent:['bad group']}]){
  const bytes=JSON.stringify({...state,...change});storage.values.set(store.key,bytes);assert.equal(store.read().status,'blocked');assert.equal(store.next(()=>0).status,'blocked');assert.equal(storage.values.get(store.key),bytes);
 }
});
