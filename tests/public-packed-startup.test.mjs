import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const root=fileURLToPath(new URL('../',import.meta.url));
const {outputFiles}=await build({absWorkingDir:root,entryPoints:['mobile/public-release/packed-course.ts'],
  bundle:true,platform:'browser',format:'iife',globalName:'entry',target:'es2022',write:false});
const text=JSON.stringify([{name:'云 · 学习',words:['A','B','练习','\u0000'],nested:{ok:true}}]);
const packet=[Buffer.byteLength(text),gzipSync(text).toString('base64'),2,createHash('sha256').update(text).digest('hex')];
function runtime(DS){
  const context=vm.createContext({atob,Blob,Response,DecompressionStream:DS,TextDecoder,crypto,Uint8Array});
  vm.runInContext(outputFiles[0].text,context);
  return context.entry;
}

for(const [name,DS] of [['native',DecompressionStream],['legacy',undefined],['partial',class {constructor(){throw new TypeError();}}]]){
  test(name+' table decoding preserves exact JSON, independent objects and bounded lifetime',async()=>{
    const r=runtime(DS);
    assert.throws(()=>r.readCourseTable(0),/unavailable/);
    await r.prepareCourseTables([packet]);
    const first=r.readCourseTable(0);
    assert.equal(JSON.stringify(first),text);
    first[0].words.pop();
    assert.equal(JSON.stringify(r.readCourseTable(0)),text);
    assert.throws(()=>r.readCourseTable(0),/unavailable/);
  });
}

test('incorrect decoded length does not publish any selected table',async()=>{
  const r=runtime(DecompressionStream);
  await assert.rejects(r.prepareCourseTables([packet,[packet[0]+1,...packet.slice(1)]]),/size/);
  assert.throws(()=>r.readCourseTable(0),/unavailable/);
});
test('a fallback cannot accept a different same-length lesson',async()=>{
  const r=runtime(undefined),other=gzipSync(text.replace('A','X')).toString('base64');
  await assert.rejects(r.prepareCourseTables([[packet[0],other,1,packet[3]]]),/hash/);
  assert.throws(()=>r.readCourseTable(0),/unavailable/);
});
