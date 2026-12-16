const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {IDBFactory,IDBObjectStore}=require('fake-indexeddb');
const loader=require('./helpers/actual-source-loader.cjs').createSourceLoader({root:path.resolve(__dirname,'..')});
const {preparePersonalPlan,goalDate,personalizedDay,personalizedWeek,personalPlanSchema,personalJourneyProgress}=loader.load('lib/personalized-plan.ts');
const {createPersonalPlanStore}=loader.load('lib/personal-plan-store.ts');
const plain=x=>JSON.parse(JSON.stringify(x));
const draft=()=>({lr:{enabled:true,target:650,deadline:{kind:'date',date:'2027-02-01'}},speaking:{enabled:true,target:130,deadline:{kind:'cycle',weeks:8,startDate:'2026-11-23'}},minutes:40,weekdays:[1,2,3,4,5],diagnostic:'skipped'});
const make=()=>preparePersonalPlan(null,draft(),'2026-11-23');
const questions=[{id:'l1',part:3,groupId:'dialogue'},{id:'l2',part:3,groupId:'dialogue'},{id:'l3',part:3,groupId:'dialogue'},{id:'r1',part:6,groupId:'passage'},{id:'r2',part:6,groupId:'passage'},{id:'r3',part:6,groupId:'passage'},{id:'r4',part:6,groupId:'passage'},{id:'single',part:1}];
const input=()=>({today:'2026-11-25',questions,attemptedIds:[],doneTodayIds:[],dueIds:[],activeIds:[],activeRemaining:0,dueWords:0,newWords:null,spentMinutes:0,promptIds:['s1','s2']});

test('explicit independent goals accept skipped diagnostic without inventing ability',()=>{
 const p=make();assert.equal(p.lr.target,650);assert.equal(p.speaking.target,130);assert.equal(p.lr.deadline.date,'2027-02-01');assert.equal(p.diagnostic,'skipped');
 assert.throws(()=>preparePersonalPlan(null,{...draft(),lr:{enabled:false,target:null,deadline:null},speaking:{enabled:false,target:null,deadline:null}},'2026-11-25'));
 assert.throws(()=>preparePersonalPlan(null,{...draft(),lr:{enabled:true,target:null,deadline:null}},'2026-11-25'));
 const only=preparePersonalPlan(null,{...draft(),lr:{enabled:false,target:null,deadline:null}},'2026-11-25');const day=personalizedDay(only,input());assert.equal(day.wordCount,0);assert.equal(day.listeningIds.length+day.readingIds.length,0);assert(day.speakingIds.length>0);
});
test('midweek speaking cycle edit preserves LR fixed date and an unchanged cycle anchor',()=>{
 const original=make(),next=preparePersonalPlan(original,{...draft(),speaking:{...draft().speaking,deadline:{kind:'cycle',weeks:6,startDate:'2026-11-25'}}},'2026-11-25');
 assert.deepEqual(plain(next.lr),plain(original.lr));assert.equal(next.speaking.deadline.startDate,'2026-11-25');assert.equal(goalDate(next.speaking),'2027-01-05');
 const again=preparePersonalPlan(next,{...next,minutes:45},'2026-11-27');assert.equal(again.speaking.deadline.startDate,'2026-11-25');assert.equal(again.createdOn,original.createdOn);
});
test('one shared daily envelope includes words, whole listening/reading, oral and completed time',()=>{
 const p=make(),data=input(),before=JSON.stringify(data);const day=personalizedDay(p,data);assert.equal(JSON.stringify(data),before);assert.equal(day.allocated,Object.values(day.allocation).reduce((a,b)=>a+b,0));assert(day.allocated+day.spent<=day.budget);assert(day.wordCount>0);assert(day.speakingIds.length>0);
 for(const [ids,group] of [[day.listeningIds,['l1','l2','l3']],[day.readingIds,['r1','r2','r3','r4']]])if(ids.some(id=>group.includes(id)))assert(group.every(id=>ids.includes(id)));
 const used=personalizedDay(p,{...data,spentMinutes:39});assert(used.allocated<=1);assert.equal(used.speakingIds.length,0);
});
test('due reviews are retained and reserved first; insufficient budget never splits groups or doubles tomorrow',()=>{
 const p={...make(),minutes:5},d={...input(),dueIds:['l2'],dueWords:4};const small=personalizedDay(p,d);assert.equal(small.reviewIds.length,0);assert(small.deferredReview>0);assert.equal(small.listeningIds.length+small.readingIds.length+small.speakingIds.length,0);
 const normal=personalizedDay(make(),d);assert.deepEqual(plain(normal.reviewIds),['l1','l2','l3']);assert.equal(normal.allocation.review,10);
 const missed=personalizedDay(make(),{...input(),today:'2026-11-26'});assert.equal(missed.budget,40);assert(missed.allocated<=40);const week=personalizedWeek(make(),input());assert.equal(week.length,7);assert(week.every(day=>day.allocated<=Math.max(0,day.budget-day.spent)));
});
test('completed and pending question identities are not selected into new tasks; old vocabulary quota stays visible',()=>{
 const p=make(),d={...input(),attemptedIds:['l1'],doneTodayIds:['r2'],activeIds:['single'],activeRemaining:3,newWords:15};const snapshot=JSON.stringify(d);const day=personalizedDay(p,d);assert.equal(day.listeningIds.length+day.readingIds.length,0);assert.equal(day.wordCount,15);assert.equal(day.allocation.active,6);assert.equal(JSON.stringify(d),snapshot);
 const full=personalizedDay({...p,minutes:5},{...d,newWords:30});assert(full.wordOverrun>0||full.activeOverrun>0);assert(full.allocated<=5);
});
test('invalid dates, targets, duplicated weekdays and unsupported versions fail closed',()=>{
 for(const patch of [{schemaVersion:2},{weekdays:[1,1]},{minutes:0},{lr:{enabled:true,target:651,deadline:{kind:'date',date:'2027-02-01'}}}])assert.equal(personalPlanSchema.safeParse({...make(),...patch}).success,false);
 assert.throws(()=>preparePersonalPlan(null,{...draft(),lr:{enabled:true,target:650,deadline:{kind:'date',date:'2026-02-30'}}},'2026-11-25'));
});

test('real progress adapter counts all saved groups and avoids adding word estimates twice to a checkin',()=>{
 const sessions=[{questionIds:['l1','l2','l3'],steps:[{status:'applied'},{status:'unanswered'},{status:'unanswered'}]},{questionIds:['r1','r2','r3','r4'],steps:[{status:'pending'},{status:'unanswered'},{status:'unanswered'},{status:'unanswered'}]}];
 const data=personalJourneyProgress(30,600,0,8,2,sessions);assert.equal(data.spentMinutes,30);assert.equal(data.activeRemaining,6);assert.deepEqual(plain(data.activeIds),['l1','l2','l3','r1','r2','r3','r4']);
 const snapshot=JSON.stringify(sessions),day=personalizedDay(make(),{...input(),...data});assert.equal(day.allocated,10);assert.equal(day.activeOverrun,2);assert.equal(day.listeningIds.length+day.readingIds.length+day.speakingIds.length,0);assert.equal(JSON.stringify(sessions),snapshot);
 assert.equal(personalJourneyProgress(0,600,0,8,2,[]).spentMinutes,20);
 assert.equal(personalJourneyProgress(0,0,0,0,0,sessions,['l1','l2']).activeRemaining,7,'Due answered material stays reserved without counting a pending question twice');
});

test('future word estimates use the saved quota, learning weekdays and remaining goal, never todays depleted quota',()=>{
 const week=personalizedWeek({...make(),minutes:120,weekdays:[1,2,3,4,5,6,7]},{...input(),newWords:0,wordPlan:{dailyNew:10,weekdays:[1,2,3,4,5],remaining:16}});
 assert.equal(week[0].wordCount,0);assert.equal(week[1].wordCount,10);assert.equal(week[2].wordCount,6);assert.equal(week[3].wordCount,0);assert.equal(week[4].wordCount,0);assert.equal(week[5].wordCount,0);
 assert.throws(()=>personalizedDay(make(),{...input(),dueWords:NaN}));
});
test('real IDB save, reopen, isolated owners and revision CAS preserve the committed plan',async t=>{
 const factory=new IDBFactory(),store=createPersonalPlanStore(factory);t.after(()=>store.close());const p=make();assert.equal(await store.read('native:A',()=>true),null);assert.equal((await store.save('native:A',p,0,()=>true)).status,'committed');assert.equal(await store.read('native:B',()=>true),null);
 const changes=preparePersonalPlan(p,{...draft(),minutes:35},'2026-11-25');const [a,b]=await Promise.all([store.save('native:A',changes,1,()=>true),store.save('native:A',changes,1,()=>true)]);assert.deepEqual([a.status,b.status].sort(),['committed','conflict']);await store.close();assert.equal((await store.read('native:A',()=>true)).minutes,35);assert.equal((await store.read('native:A',()=>true)).lr.deadline.date,p.lr.deadline.date);
});
test('owner loss before get and signal abort during put leave no rows or success receipt',async t=>{
 const factory=new IDBFactory(),store=createPersonalPlanStore(factory);t.after(()=>store.close());await assert.rejects(store.save('native:A',make(),0,()=>false));
 let calls=0;await assert.rejects(store.save('native:A',make(),0,()=>++calls<3));assert.equal(await store.read('native:A',()=>true),null);
 const controller=new AbortController(),original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){const request=original.apply(this,args);request.addEventListener('success',()=>controller.abort(),{once:true});return request;};
 try{await assert.rejects(store.save('native:A',make(),0,()=>true,controller.signal));}finally{IDBObjectStore.prototype.put=original;}
 assert.equal(await store.read('native:A',()=>true),null);assert.equal(await store.read('native:B',()=>true),null);
});
test('corrupt persisted plan is an error, never a zero state that can be overwritten',async t=>{
 const factory=new IDBFactory(),store=createPersonalPlanStore(factory);t.after(()=>store.close());await store.read('web:A',()=>true);const db=await new Promise((resolve,reject)=>{const r=factory.open('lantern-personal-plan-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 await new Promise((resolve,reject)=>{const tx=db.transaction('plans','readwrite');tx.objectStore('plans').put({scope:'web:A',value:{...make(),schemaVersion:9}});tx.oncomplete=resolve;tx.onabort=reject;});db.close();await assert.rejects(store.read('web:A',()=>true));await assert.rejects(store.save('web:A',make(),0,()=>true));
});

test('a synchronous IDB open denial remains an error and explicit retry can recover',async t=>{
 const factory=new IDBFactory(),original=factory.open.bind(factory);let calls=0;factory.open=(...args)=>{if(++calls===1)throw Error('Synthetic open failure');return original(...args);};
 const store=createPersonalPlanStore(factory);t.after(()=>store.close());await assert.rejects(store.read('web:A',()=>true),/Synthetic open failure/);assert.equal(await store.read('web:A',()=>true),null);assert.equal(calls,2);
});
