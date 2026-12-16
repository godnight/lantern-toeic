'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..'),{createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const loader=createSourceLoader({root}),model=loader.load('lib/study-model.ts'),journal=loader.load('lib/study-journal.ts'),backup=loader.load('lib/study-backup.ts'),sync=loader.load('lib/study-sync.ts');
const plain=v=>JSON.parse(JSON.stringify(v)),stamp='2026-11-26T12:00:00.000Z',hash='a'.repeat(64);
const attempt=(extra={})=>({id:randomUUID(),qid:'q1',choice:0,correct:true,createdAt:stamp,seconds:4,mode:'first',...(extra.confidence===undefined?{}:{contentHash:hash}),...extra});
const empty=()=>structuredClone(model.EMPTY_DATA);

test('confidence is optional for historical facts and yields independent confirmation without changing SRS',()=>{
 const old=attempt(),certain=attempt({confidence:'certain'}),uncertain=attempt({confidence:'uncertain'}),wrong=attempt({correct:false,confidence:'uncertain'});
 assert.equal(model.reviewSchedule([old],Date.parse(stamp))[0].confirmationHashes.length,0);
 assert.equal(model.reviewSchedule([certain],Date.parse(stamp))[0].confirmationHashes.length,0);
 assert.equal(model.reviewSchedule([uncertain],Date.parse(stamp))[0].confirmationHashes.includes(hash),true);
 assert.equal(model.reviewSchedule([wrong],Date.parse(stamp))[0].confirmationHashes.length,0);
 const previous=model.reviewSchedule([old],Date.parse(stamp))[0],current=model.reviewSchedule([uncertain],Date.parse(stamp))[0];
 for(const key of ['due','streak','wrong','isDue'])assert.equal(current[key],previous[key]);
 const later=(confidence,correct=true)=>attempt({qid:'q1',mode:'review',confidence,correct,createdAt:'2026-11-26T13:00:00.000Z'});
 assert.equal(model.reviewSchedule([uncertain,later('certain')])[0].confirmationHashes.length,0);
 assert.equal(model.reviewSchedule([uncertain,later('uncertain')])[0].confirmationHashes.includes(hash),true);
 assert.equal(model.reviewSchedule([uncertain,later(undefined)])[0].confirmationHashes.includes(hash),true);
 assert.equal(model.reviewSchedule([uncertain,later('uncertain',false)])[0].confirmationHashes.length,0);
 assert.equal(model.reviewSchedule([uncertain,{...later('certain'),contentHash:'b'.repeat(64)}])[0].confirmationHashes.includes(hash),true);
});

test('canonical journal and backup preserve confidence and reject same-ID differences',()=>{
 const value=attempt({confidence:'uncertain'}),data={...empty(),attempts:[value]},old={...value};delete old.confidence;delete old.contentHash;
 assert.equal(JSON.parse(journal.canonicalStudyEvent('attempt',value)).confidence,'uncertain');
 assert.notEqual(journal.canonicalStudyWireEvent('attempt',old),journal.canonicalStudyWireEvent('attempt',value));
 assert.throws(()=>journal.replayStudyOperations({...empty(),attempts:[old]},[{id:randomUUID(),owner:'A',type:'attempt',data:value}],'A'),/不同内容/);
 assert.throws(()=>model.mergeData({...empty(),attempts:[value]},{...empty(),attempts:[old]}),/把握记录不同/);
 assert.throws(()=>model.mergeData({...empty(),attempts:[value]},{...empty(),attempts:[{...value,confidence:'certain'}]}),/把握记录不同/);
 const imported=backup.parseStudyBackup(JSON.stringify(backup.createStudyBackup(data,stamp)));assert.equal(imported.attempts[0].confidence,'uncertain');
 assert.equal(backup.parseStudyBackup(JSON.stringify(backup.createStudyBackup({...empty(),attempts:[old]},stamp))).attempts[0].confidence,undefined);
 assert.throws(()=>backup.parseStudyBackup({...data,attempts:[{...value,confidence:'wrong'}]}));
});

test('remote pages cannot overwrite a local confidence with a stripped or different value',()=>{
 const a=attempt({confidence:'uncertain'}),old={...a};delete old.confidence;delete old.contentHash;
 const page=row=>({syncProtocol:'pages-v1',schemaVersion:2,owner:'A',hasProfile:false,changes:[{revision:1,kind:'attempt',id:row.id,data:row}],nextCursor:null,checkpoint:null});
 assert.throws(()=>sync.applyStudySyncPage({...empty(),attempts:[a]},page(old)),/内容不同/);
 assert.throws(()=>sync.applyStudySyncPage({...empty(),attempts:[a]},page({...a,confidence:'certain'})),/内容不同/);
 assert.equal(sync.applyStudySyncPage({...empty(),attempts:[a]},page({...a})).attempts[0].confidence,'uncertain');
});

test('question identity is stable for the same content and changes on a different version',()=>{
 const q={id:'q1',part:1,title:'title',prompt:'prompt',options:['A','B'],correctIndex:0,explanation:'why',evidence:'proof',skill:'listening',difficulty:'normal'};
 const first=model.questionContentHash(q);assert.match(first,/^[a-f0-9]{64}$/);assert.equal(model.questionContentHash({...q}),first);
 const changed={...q,options:['B','A']};assert.notEqual(model.questionContentHash(changed),first);assert.notEqual(model.questionContentHash({...q,passage:'new content'}),first);
 const facts=[attempt({confidence:'uncertain',contentHash:first}),attempt({mode:'review',confidence:'certain',contentHash:model.questionContentHash(changed),createdAt:'2026-11-26T13:00:00.000Z'})];
 assert.equal(model.reviewSchedule(facts)[0].confirmationHashes.includes(first),true);assert.equal(model.reviewSchedule(facts)[0].confirmationHashes.includes(model.questionContentHash(changed)),false);
});

test('compaction retains the complete confidence fact and its pending unacknowledged operation',async()=>{
 const a=attempt({confidence:'uncertain'}),data={...empty(),attempts:[a]},key='lantern-v1-alice',rows=new Map(),opId=randomUUID();
 const storage={get length(){return rows.size;},key:i=>[...rows.keys()][i]??null,getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,String(v)),removeItem:k=>rows.delete(k)};
 storage.setItem(key+':op:'+opId,JSON.stringify({id:opId,owner:'alice',type:'attempt',data:a}));
 const result=await journal.compactStudyJournal({storage,key,owner:'alice',readSnapshot:()=>data,withLock:async(_key,fn)=>fn(),createId:randomUUID,threshold:0});
 assert.equal(result.removedOps,0);assert.equal(JSON.parse(storage.getItem(key+':op:'+opId)).data.confidence,'uncertain');
 const conflicting={...a};delete conflicting.confidence;delete conflicting.contentHash;
 await assert.rejects(journal.compactStudyJournal({storage,key,owner:'alice',readSnapshot:()=>({...empty(),attempts:[conflicting]}),withLock:async(_key,fn)=>fn(),createId:randomUUID,threshold:0}),/不同内容/);
 assert.equal(JSON.parse(storage.getItem(key+':op:'+opId)).data.confidence,'uncertain');
 storage.setItem(key+':ack:'+opId,'1');const compacted=await journal.compactStudyJournal({storage,key,owner:'alice',readSnapshot:()=>data,withLock:async(_key,fn)=>fn(),createId:randomUUID,threshold:0});assert.equal(compacted.removedOps,1);
 assert.equal(journal.readStudyCheckpoints(storage,key,'alice',empty()).attempts[0].confidence,'uncertain');
});

function harness(storage=new Map(),options={}){
 let slots=[],cursor=0,effects=[],owner='alice',online=false;const requests=[];
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
 const react={useState(v){const i=cursor++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],n=>slots[i]=typeof n==='function'?n(slots[i]):n];},useRef(v){const i=cursor++;if(!(i in slots))slots[i]={current:v};return slots[i];},useCallback(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps))slots[i]={value:fn,deps};return slots[i].value;},useEffect(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){const old=slots[i];slots[i]={deps};effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}}};
 const localStorage={get length(){return storage.size;},key:i=>[...storage.keys()][i]??null,getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 const hook=createSourceLoader({root,imports:{react,sonner:{toast:{error(){}}},'./learning-access':{useLearningAccess:()=>()=>true}},globals:{localStorage,navigator:{get onLine(){return online;}},window:{addEventListener(){},removeEventListener(){}},setTimeout:()=>1,clearTimeout(){},fetch:async(url,init)=>{requests.push({url,init});return init?.method==='POST'?Response.json({ok:true}):Response.json({...empty(),owner:'alice',hasProfile:false});}}}).load('lib/use-study.ts');
 const render=(nextOwner=owner)=>{owner=nextOwner;cursor=0;const api=hook.useStudy(owner,true);const batch=effects;effects=[];batch.forEach(fn=>fn());return api;};render();
 return {render,storage,requests,online(value){online=value;}};
}

test('actual local hook retains confidence and withholds unsupported events without blocking legacy uploads',async()=>{
 const h=harness(),api=h.render(),fresh=attempt({confidence:'uncertain'}),legacy=attempt({qid:'q2'});
 assert.equal(api.addAttempt(fresh),true);assert.equal(api.addAttempt(fresh),true);assert.equal(api.addAttempt({...fresh,confidence:'certain'}),false);
 assert.equal(api.addAttempt(legacy),true);assert.equal(api.readAttempt(fresh.id).confidence,'uncertain');
 h.online(true);await h.render().syncNow();const posts=h.requests.filter(x=>x.init?.method==='POST').map(x=>JSON.parse(x.init.body));
 assert.deepEqual(posts.map(x=>x.data.id),[legacy.id]);const op=[...h.storage].find(([key,value])=>key.startsWith('lantern-v1-alice:op:')&&JSON.parse(value).data.id===fresh.id);assert.ok(op);const opId=JSON.parse(op[1]).id;
 assert.equal(h.storage.has('lantern-v1-alice:ack:'+opId),false);assert.match(JSON.parse(h.storage.get('lantern-v1-alice:sync:op:'+opId)).reason,/暂不支持/);
 h.render('bob');assert.equal(h.render('bob').data.attempts.some(item=>item.id===fresh.id),false);
});
