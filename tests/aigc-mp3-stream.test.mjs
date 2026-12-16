import test from 'node:test';
import assert from 'node:assert/strict';
import {labelAiMedia,validateAigc as validateOriginal} from '../scripts/aigc-media-metadata.mjs';
import {MAX_ID3_BYTES,transformMp3Chunks,validateAigc} from '../lib/exam-stream/aigc-mp3.mjs';

// Synthetic MPEG bytes only: this tests metadata framing and verbatim payload,
// not codec quality, actual exam audio or a device decoder.
const metadata={Label:'1',ContentProducer:'微光英语',ProduceID:'synthetic-mp3-中文-1',ReservedCode1:'',ContentPropagator:'微光英语',PropagateID:'synthetic-mp3-中文-1',ReservedCode2:''};
const audio=Buffer.concat([Buffer.from([255,251,144,0,12,24,36,48]),Buffer.from('verbatim audio ID3 TXXX AIGC payload'),Buffer.from([0,255,1,127])]);
const size=n=>Buffer.from([n>>>21&127,n>>>14&127,n>>>7&127,n&127]);
const readSize=bytes=>bytes[0]*2097152+bytes[1]*16384+bytes[2]*128+bytes[3];
function frame(id,body,version=4,flags=[0,0]){const header=Buffer.alloc(10);header.write(id);if(version===4)size(body.length).copy(header,4);else header.writeUInt32BE(body.length,4);header.set(flags,8);return Buffer.concat([header,body]);}
function tag(version,frames=[],padding=Buffer.alloc(0),payload=audio){const body=Buffer.concat([...frames,padding]);return Buffer.concat([Buffer.from([73,68,51,version,0,0]),size(body.length),body,payload]);}
function text(value,version=4){return version===4?Buffer.concat([Buffer.from([3]),Buffer.from(value)]):Buffer.concat([Buffer.from([1,255,254]),Buffer.from(value,'utf16le')]);}
function txxx(description,value,version=4,flags=[0,0]){return frame('TXXX',version===4?Buffer.concat([Buffer.from([3]),Buffer.from(description+'\0'+value)]):Buffer.concat([Buffer.from([1,255,254]),Buffer.from(description,'utf16le'),Buffer.from([0,0,255,254]),Buffer.from(value,'utf16le')]),version,flags);}
async function* parts(bytes,splitAt=[]){let previous=0;for(const end of [...splitAt,bytes.length]){yield Uint8Array.from(bytes.subarray(previous,end));previous=end;}}
async function* sizedParts(bytes,sizes=[1,2,3,5,7]){let at=0,index=0;yield new Uint8Array(0);while(at<bytes.length){const end=Math.min(bytes.length,at+sizes[index++%sizes.length]);yield Uint8Array.from(bytes.subarray(at,end));at=end;}yield new Uint8Array(0);}
async function collect(chunks){const values=[];for await(const chunk of chunks){assert.ok(chunk instanceof Uint8Array);values.push(Buffer.from(chunk));}return Buffer.concat(values);}
const transform=(bytes,options={},cuts=[])=>collect(transformMp3Chunks(parts(bytes,cuts),metadata,options));

test('stream metadata validation matches the exact seven-field source contract',()=>{
 const reversed=Object.fromEntries(Object.entries(metadata).reverse());
 assert.deepEqual(validateAigc(reversed),validateOriginal(reversed));
 for(const bad of [{...metadata,Label:'0'},{...metadata,Other:'x'},{...metadata,ProduceID:null},{...metadata,PropagateID:''},{...metadata,ReservedCode1:'line\nfeed'},{...metadata,ContentProducer:'x'.repeat(2049)}]){
  assert.throws(()=>validateOriginal(bad));assert.throws(()=>validateAigc(bad));
 }
});

test('no-ID3 output exactly matches the original labeler across every split; removal needs explicit empty-header choice',async()=>{
 const expected=labelAiMedia(audio,'audio/mpeg',metadata).bytes,before=Buffer.from(audio);
 for(let at=0;at<=audio.length;at++)assert.deepEqual(await transform(audio,{},[at]),expected,'label split '+at);
 assert.deepEqual(await collect(transformMp3Chunks(sizedParts(audio),metadata)),expected);
 for(let at=0;at<=expected.length;at++)assert.deepEqual(await transform(expected,{mode:'unlabel',dropEmptyId3:true},[at]),audio,'unlabel split '+at);
 const retained=await transform(expected,{mode:'unlabel'});
 assert.deepEqual(retained,tag(4,[],Buffer.alloc(0),audio));
 assert.deepEqual(await transform(expected),expected,'same-value label is byte-idempotent');
 assert.deepEqual(audio,before,'source buffer is immutable');
 await assert.rejects(transform(audio,{mode:'unlabel'}),/missing AIGC/);
 await assert.rejects(transform(retained,{mode:'unlabel'}),/missing AIGC/);
});

test('ID3v2.3 UTF16 BOM and v2.4 UTF8 preserve title, TSSE, unrelated TXXX, padding and audio at all boundaries',async()=>{
 for(const version of [3,4]){
  const title=frame('TIT2',text('原题标题 · 中文',version),version),encoder=frame('TSSE',text('synthetic-encoder',version),version);
  const unrelated=txxx('REFERENCE','Keep this value',version),padding=Buffer.alloc(17),input=tag(version,[title,encoder,unrelated],padding);
  const before=Buffer.from(input),expected=labelAiMedia(input,'audio/mpeg',metadata).bytes;
  for(let at=0;at<=input.length;at++)assert.deepEqual(await transform(input,{},[at]),expected,`v${version} label ${at}`);
  for(let at=0;at<=expected.length;at++)assert.deepEqual(await transform(expected,{mode:'unlabel'},[at]),input,`v${version} unlabel ${at}`);
  assert.deepEqual(await collect(transformMp3Chunks(sizedParts(expected),metadata)),expected);
  assert.ok(expected.includes(title));assert.ok(expected.includes(encoder));assert.ok(expected.includes(unrelated));
  assert.equal(expected[3],version);assert.deepEqual(expected.subarray(-audio.length),audio);
  assert.equal(readSize(expected.subarray(6,10)),expected.length-10-audio.length);
  assert.deepEqual(input,before);
  if(version===3)assert.ok(expected.includes(Buffer.from('微光英语','utf16le')));
  await assert.rejects(transform(expected,{mode:'unlabel',dropEmptyId3:true}),/nonempty original ID3/);
 }
});

test('only one exact AIGC value may be kept or removed; lookalikes and ambiguous tags are not guessed',async()=>{
 for(const version of [3,4]){
  const original=JSON.stringify(validateOriginal(metadata));
  const one=txxx('AIGC',original,version),changed=txxx('AIGC',JSON.stringify({...metadata,ProduceID:'different'}),version);
  for(const mode of ['label','unlabel']){
   await assert.rejects(transform(tag(version,[changed]),{mode}),/conflicting/);
   await assert.rejects(transform(tag(version,[one,one]),{mode}),/duplicate/);
   await assert.rejects(transform(tag(version,[txxx('AIGC',original,version,[0,1])]),{mode}),/flags/);
  }
  const lookalike=tag(version,[txxx('aigc',original,version),txxx('AIGC-reference',original,version)]);
  await assert.rejects(transform(lookalike,{mode:'unlabel'}),/missing AIGC/);
  assert.deepEqual(await transform(lookalike),labelAiMedia(lookalike,'audio/mpeg',metadata).bytes);
 }
});

test('unsupported headers, malformed frame lengths, padding and non-byte streams fail without repaired output',async()=>{
 const cases=[];
 for(const version of [2,5])cases.push(tag(version));
 for(const flag of [1,16,64,128]){const bytes=tag(4);bytes[5]=flag;cases.push(bytes);}
 const revision=tag(4);revision[4]=1;cases.push(revision);
 const unsafe=tag(4);unsafe[6]=128;cases.push(unsafe);
 cases.push(Buffer.from('ID3'));
 cases.push(Buffer.concat([Buffer.from([73,68,51,4,0,0]),size(5),Buffer.alloc(2)]));
 cases.push(tag(4,[Buffer.from('TIT2')]));
 const tooLong=frame('TIT2',text('x'));size(999).copy(tooLong,4);cases.push(tag(4,[tooLong]));
 const badSynchsafe=frame('TIT2',text('x'));badSynchsafe[4]=128;cases.push(tag(4,[badSynchsafe]));
 const badId=frame('bad!',text('x'));cases.push(tag(4,[badId]));
 cases.push(tag(4,[],Buffer.from([0,0,1])));
 cases.push(Buffer.from('not MPEG audio'));
 for(const [index,bytes]of cases.entries())await assert.rejects(transform(bytes,{},[1,2,3].filter(n=>n<=bytes.length)),undefined,'bad metadata '+index);
 await assert.rejects(collect(transformMp3Chunks((async function*(){yield 'not bytes';})(),metadata)),/byte chunks/);
 await assert.rejects(transform(audio,{mode:'other'}),/mode/);
});

test('unsupported TXXX UTF16BE encodings fail closed instead of hiding or guessing an AIGC value',async()=>{
 const utf16be=value=>Buffer.from(value,'utf16le').swap16();
 const value=JSON.stringify(validateOriginal(metadata));
 for(const version of [3,4]){
  const unsupported=[
   Buffer.concat([Buffer.from([2]),utf16be('AIGC\0'+value)]),
   Buffer.concat([Buffer.from([1,254,255]),utf16be('AIGC'),Buffer.from([0,0,254,255]),utf16be(value)])
  ];
  for(const body of unsupported)for(const mode of ['label','unlabel']){
   const input=tag(version,[frame('TXXX',body,version)]),before=Buffer.from(input);
   for(const split of [0,1,9,10,19,20,21,22,input.length-1])await assert.rejects(transform(input,{mode},[split]),/unsupported TXXX encoding/);
   assert.deepEqual(input,before);
  }
 }
});

test('the one-MiB tag-body bound accepts exactly the limit and rejects growth or oversized declarations before reading the body',async()=>{
 assert.equal(MAX_ID3_BYTES,1024*1024);
 const aigc=txxx('AIGC',JSON.stringify(validateOriginal(metadata))),padding=Buffer.alloc(MAX_ID3_BYTES-aigc.length);
 const exact=tag(4,[aigc],padding);
 assert.equal(readSize(exact.subarray(6,10)),MAX_ID3_BYTES);
 assert.deepEqual(await collect(transformMp3Chunks(sizedParts(exact,[65537,3,4096]),metadata)),exact);
 assert.deepEqual(await transform(exact,{mode:'unlabel'}),tag(4,[],padding));
 const fullOriginal=tag(4,[],Buffer.alloc(MAX_ID3_BYTES));
 await assert.rejects(transform(fullOriginal),/bounded limit/);
 let bodyReads=0,closed=false;
 const oversized=(async function*(){try{yield Uint8Array.from(Buffer.concat([Buffer.from([73,68,51,4,0,0]),size(MAX_ID3_BYTES+1)]));bodyReads++;yield new Uint8Array(1);}finally{closed=true;}})();
 await assert.rejects(collect(transformMp3Chunks(oversized,metadata)),/bounded limit/);
 assert.equal(bodyReads,0);assert.equal(closed,true);
});

test('abort and consumer cancellation close the source and do not continue pulling audio',async()=>{
 const controller=new AbortController(),reason=new Error('synthetic-stop');controller.abort(reason);
 let calls=0;
 const unopened={async *[Symbol.asyncIterator](){calls++;yield Uint8Array.from(audio);}};
 await assert.rejects(collect(transformMp3Chunks(unopened,metadata,{signal:controller.signal})),error=>error===reason);assert.equal(calls,0);
 const source=labelAiMedia(tag(4,[frame('TIT2',text('bounded title'))]),'audio/mpeg',metadata).bytes;
 for(const mode of ['label','unlabel']){
  let pulls=0,closed=false;const aborter=new AbortController();
  async function* input(){try{for(const chunk of [source.subarray(0,-audio.length),audio.subarray(0,8),audio.subarray(8)]){pulls++;yield Uint8Array.from(chunk);}}finally{closed=true;}}
  const stream=transformMp3Chunks(input(),metadata,{mode,signal:aborter.signal});
  const first=await stream.next();assert.equal(first.done,false);const before=pulls;
  aborter.abort(reason);await assert.rejects(stream.next(),error=>error===reason);
  assert.equal(pulls,before);assert.equal(closed,true);
 }
 let pulled=0,closed=false;
 async function* input(){try{yield Uint8Array.from(audio);pulled++;yield new Uint8Array(4096);}finally{closed=true;}}
 const stream=transformMp3Chunks(input(),metadata);await stream.next();await stream.return();assert.equal(pulled,0);assert.equal(closed,true);
});

test('cancel during an awaited source read rejects the pending result before any transformed chunk escapes',async()=>{
 const controller=new AbortController(),reason=new Error('cancel-during-read');let release,closed=false;
 async function* input(){try{await new Promise(resolve=>release=resolve);yield Uint8Array.from(audio);}finally{closed=true;}}
 const stream=transformMp3Chunks(input(),metadata,{signal:controller.signal}),pending=stream.next();
 await new Promise(resolve=>setImmediate(resolve));controller.abort(reason);release();
 await assert.rejects(pending,error=>error===reason);assert.equal(closed,true);
});
