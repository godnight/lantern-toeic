'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),api={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'mobile/src/ear-lessons/ear-transcript.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:api});
const catalog=JSON.parse(fs.readFileSync(path.join(root,'public/audio/ear-listening/catalog.json'),'utf8'));
test('current sentence follows exact media item through both 71-sentence rounds',()=>{
 // Keep the legacy file-per-sentence case independent of today's playlists.
 const items=Array.from({length:71},(_,i)=>({seconds:5,lines:[{at:0,en:String(i),zh:''}]}));
 const list={repetitions:2,items:[...items,...items]};assert.equal(api.earTranscriptRows(list).length,71);
 for(let item=0;item<142;item++){
  const current=api.earTranscriptPosition(list,item,Math.max(0,list.items[item].seconds-.001));
  assert.equal(current.index,item%71);assert.equal(current.round,Math.floor(item/71)+1);
 }
});
test('short combined US/UK recording changes row at the next sentence, not the second accent',()=>{
 const short={repetitions:1,seconds:40,items:[{seconds:40,lines:Array.from({length:4},(_,i)=>({at:i*10,ukAt:i*10+5}))}]};
 for(const list of [short,...catalog.playlists]){
  const lines=list.items[0].lines;
  const count=list===short?4:40;
  assert.equal(lines.length,count);assert.equal(api.earTranscriptRows(list).length,count);
  for(let index=0;index<lines.length;index++){
   assert.equal(api.earTranscriptPosition(list,0,lines[index].at).index,index);
   if(list!==short)assert.equal(api.earTranscriptPosition(list,0,lines[index].usAt).index,index);
   assert.equal(api.earTranscriptPosition(list,0,lines[index].ukAt).index,index);
   if(index>0)assert.equal(api.earTranscriptPosition(list,0,lines[index].at-.001).index,index-1);
  }
  assert.equal(api.earTranscriptPosition(list,0,list.seconds).index,count-1);
 }
});
test('multiple sentences per item and repeated rounds keep one ordered transcript',()=>{
 const a={seconds:5,lines:[{at:0,en:'One',zh:'一'},{at:2,en:'Two',zh:'二'}]},b={seconds:6,lines:[{at:0,en:'Three',zh:'三'}]},list={repetitions:2,items:[a,b,a,b]};
 assert.equal(api.earTranscriptRows(list).length,3);
 assert.equal(api.earTranscriptPosition(list,2,2).index,1);
 assert.equal(api.earTranscriptPosition(list,3,5).index,2);
 assert.equal(api.earTranscriptPosition(list,3,5).round,2);
});
test('unknown media coordinates produce no current row',()=>{
 const list=catalog.playlists[0];
 for(const [item,position] of [[-1,0],[142,0],[0,-1],[0,NaN]])assert.equal(api.earTranscriptPosition(list,item,position),null);
});

test('number, American and British speech remain one highlighted sentence until the next number',()=>{
 const list={repetitions:1,items:[{seconds:24,lines:[
  {id:'one',at:0,usAt:1.5,ukAt:6,en:'First',zh:'第一句'},
  {id:'two',at:12,usAt:13.5,ukAt:18,en:'Second',zh:'第二句'}]}]};
 assert.equal(api.earTranscriptRows(list).length,2);
 for(const p of [0,1.49,1.5,6,11.999])assert.equal(api.earTranscriptPosition(list,0,p).index,0);
 for(const p of [12,13.5,18,24])assert.equal(api.earTranscriptPosition(list,0,p).index,1);
});
