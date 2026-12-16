const test=require('node:test');
const assert=require('node:assert/strict');
const {IDBFactory}=require('fake-indexeddb');
require('tsx/cjs');
const {checkRecordingFile,recordingDownloadName,recordingRestoreMessage,restoreMissingAudio}=require('../lib/recording-file-restore.ts');

const recording={id:'5096f9fd-e018-4d0c-bae5-d8c635631ffd',createdAt:'2026-01-16T13:14:15.000Z',mime:'audio/wav'};
function wave(text=''){
 const b=Buffer.alloc(48);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVE',8);b.write(text,44,4);
 return new Blob([b],{type:'audio/wav'});
}
function setup(){
 const factory=new IDBFactory();
 const open=()=>new Promise((resolve,reject)=>{
  const req=factory.open('lantern-audio',1);req.onupgradeneeded=()=>req.result.createObjectStore('audio');
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 });
 const get=async key=>{const db=await open();try{return await new Promise((resolve,reject)=>{
  const req=db.transaction('audio').objectStore('audio').get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 });}finally{db.close();}};
 return {open,get,restore:(k,b,signal=new AbortController().signal,guard=()=>{})=>restoreMissingAudio(open,k,b,signal,guard)};
}
test('recognizes original container bytes, common old MIME aliases and untyped files',async()=>{
 const wav=wave();const w=await checkRecordingFile(new File([wav],'download',{type:'audio/x-wav'}),recording);
 assert.equal(w.type,'audio/wav');assert.deepEqual(await w.arrayBuffer(),await wav.arrayBuffer());
 const m=Buffer.alloc(32);m.writeUInt32BE(24);m.write('ftypM4A ',4);
 const m4a=await checkRecordingFile(new File([m],'download',{type:''}),{...recording,mime:'audio/mp4'});
 assert.equal(m4a.type,'audio/mp4');assert.deepEqual(Buffer.from(await m4a.arrayBuffer()),m);
 for(const [mime,header] of [['audio/ogg',Buffer.from('OggS')],['audio/webm;codecs=opus',Buffer.from([26,69,223,163])]]){
  assert.equal((await checkRecordingFile(new Blob([header,Buffer.alloc(32)]),{...recording,mime})).type,mime);
 }
});
test('refuses empty, oversized, truncated or mislabeled input before any write',async()=>{
 for(const f of [new Blob([]),new Blob([new Uint8Array(12000001)]),new Blob(['RIFFxxxxWAVE']),new Blob(['unrelated']),new File([wave()],'original.wav',{type:'audio/mp4'})]){
  await assert.rejects(checkRecordingFile(f,recording));
 }
 await assert.rejects(checkRecordingFile(wave(),{...recording,mime:'audio/webm'}));
});
test('concurrent same-file restores commit once and different bytes preserve the winner',async()=>{
 const s=setup(),a=wave('a'),b=wave('b');
 const outcomes=await Promise.all([s.restore('A:id',a),s.restore('A:id',a)]);
 assert.deepEqual(outcomes.sort(),['identical','restored']);
 await assert.rejects(s.restore('A:id',b),/不同/);
 assert.deepEqual(await (await s.get('A:id')).arrayBuffer(),await a.arrayBuffer());
 const results=await Promise.allSettled([s.restore('B:id',a),s.restore('B:id',b)]);
 assert.equal(results.filter(v=>v.status==='fulfilled'&&v.value==='restored').length,1);
 assert.equal(results.filter(v=>v.status==='rejected').length,1);
});
test('a cancelled request or invalidated scope cannot attach even after add succeeds before transaction completion',async()=>{
 const s=setup(),abort=new AbortController();abort.abort();
 await assert.rejects(s.restore('A:id',wave(),abort.signal),{name:'AbortError'});
 const controller=new AbortController();let checks=0;
 await assert.rejects(s.restore('A:id',wave(),controller.signal,()=>{
  if(++checks===4)controller.abort(); // add.onsuccess, while the transaction can still roll back
 }));
 assert.equal(await s.get('A:id'),undefined);
 let live=true;
 const delayedOpen=async()=>{const db=await s.open();live=false;return db;};
 await assert.rejects(restoreMissingAudio(delayedOpen,'A:id',wave(),new AbortController().signal,()=>{if(!live)throw Error('changed');}),/changed/);
 assert.equal(await s.get('A:id'),undefined);
});
test('download names distinguish the recording and include the original date and format',()=>{
 const a=recordingDownloadName(recording);
 assert.match(a,/2026-01-16T/);assert(a.includes(recording.id));assert(a.endsWith('.wav'));
 assert.notEqual(a,recordingDownloadName({...recording,id:'different'}));
 assert(recordingDownloadName({...recording,mime:'audio/mp4'}).endsWith('.m4a'));
});
test('storage and file errors offer a retry in Chinese while preserving explicit conflicts',()=>{
 assert.match(recordingRestoreMessage(new DOMException('The quota has been exceeded.','QuotaExceededError')),/空间不足.*未写入.*重试/);
 assert.match(recordingRestoreMessage(new DOMException('failed','NotReadableError')),/无法读取所选文件/);
 assert.match(recordingRestoreMessage(new DOMException('aborted','AbortError')),/原记录与练习时间保留/);
 assert.equal(recordingRestoreMessage(Error('已有不同的原音频')),'已有不同的原音频');
});
