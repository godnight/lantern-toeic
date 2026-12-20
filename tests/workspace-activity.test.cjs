'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const model=createSourceLoader({root}).load('lib/study-model.ts');
const plain=value=>JSON.parse(JSON.stringify(value));

test('one date conversion per activity, matching the seven-day and today views at local midnight',()=>{
 let conversions=0;
 const {workspaceActivity}=createSourceLoader({root,imports:{'./study-model':{
  ...model,dayKey(...args){conversions++;return model.dayKey(...args);}
 }}}).load('lib/workspace-activity.ts');
 for(const timezone of ['Asia/Shanghai','America/New_York','Europe/Berlin','Pacific/Apia','Asia/Kathmandu']){
  for(const today of ['2024-02-29','2026-03-08','2026-03-29','2026-11-01']){
   const stamp=Date.parse(today+'T00:00:00Z');
   const events=Array.from({length:280},(_,i)=>({id:i,createdAt:new Date(stamp+(i-232)*3600000).toISOString()}));
   const data={profile:{timezone},attempts:events.filter(x=>x.id%3!==0).reverse(),recordings:events.filter(x=>x.id%3===0),
    checkins:[{date:today,minutes:2},{date:today,minutes:17},{date:model.dayOffset(today,-3),minutes:0},{date:model.dayOffset(today,-7),minutes:99}]};
   const before=JSON.stringify(data);
   conversions=0;
   const actual=workspaceActivity(data,today,timezone);
   assert.equal(conversions,events.length);
   const isToday=row=>model.dayKey(row.createdAt,timezone)===today;
   assert.deepEqual(plain(actual),{week:plain(model.getWeek(data,today)),todayAttempts:data.attempts.filter(isToday),
    todayRecordings:data.recordings.filter(isToday),todayMinutes:19});
   assert.equal(JSON.stringify(data),before);
  }
 }
});

test('an empty day differs from a zero-minute check-in and a recording-only day',()=>{
 const {workspaceActivity}=createSourceLoader({root}).load('lib/workspace-activity.ts');
 const rows={attempts:[],recordings:[{createdAt:'2026-12-18T16:00:00.000Z'}],checkins:[{date:'2026-12-18',minutes:0}]};
 const a=workspaceActivity(rows,'2026-12-20','Asia/Shanghai');
 assert.deepEqual(plain(a.week.map(day=>day.started)),[false,false,false,false,true,true,false]);
 assert.equal(a.todayMinutes,0);
 assert.equal(a.todayRecordings.length,0);
 assert.equal(workspaceActivity(rows,'2026-12-19','Asia/Shanghai').todayRecordings[0],rows.recordings[0]);
});
