import {createHash} from 'node:crypto';
import {planNumberedEarProgram} from './ear-numbered-program.mjs';
import {verifyNumberedEarAssembly} from './verify-ear-numbered-assembly.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>JSON.stringify(value,null,2)+'\n';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const check=(ok,message)=>{if(!ok)throw Error('Numbered ear metadata: '+message);};
const withoutTranslation=program=>({...program,sentences:program.sentences.map(({zh,...sentence})=>sentence)});
const withoutManifestHash=({manifestSha256,...segment})=>segment;

// A growing batch's final manifest includes more clips than early frozen
// snapshots. Bind that final inventory and reviewed translations without
// encoding audio again. Verify both inventories; speech, timing and MP3 stay
// exact. This produces a new receipt and never mutates its predecessor.
export async function rebindNumberedEarAssembly({originalProgram,originalReport,originalRead,
 program=originalProgram,readPublicAsset,encodedBytes}){
 const original=await verifyNumberedEarAssembly(originalProgram,originalReport,originalRead,encodedBytes);
 check(same(withoutTranslation(originalProgram),withoutTranslation(program)),'only Chinese translations may change');
 const inputs=new Map();
 const plan=await planNumberedEarProgram(program,async source=>{
  if(!inputs.has(source))inputs.set(source,Buffer.from(await readPublicAsset(source)));
  return inputs.get(source);
 });
 check(same(original.plan.segments.map(withoutManifestHash),plan.segments.map(withoutManifestHash)),
  'speech source, voice, order or declared duration changed');
 const next=structuredClone(originalReport);
 next.programSha256=hash(Buffer.from(json(program)));
 next.sourcePins=[...inputs].map(([source,bytes])=>({source,sha256:hash(bytes),bytes:bytes.length}));
 next.segments=next.segments.map((segment,index)=>({...segment,manifestSha256:plan.segments[index].manifestSha256}));
 next.playlist.items[0].lines=next.playlist.items[0].lines.map((line,index)=>({...line,zh:program.sentences[index].zh}));
 next.humanListeningPerformed=false;next.formalAllowed=false;next.publishAllowed=false;
 next.metadataRebind={originalProgramSha256:hash(Buffer.from(json(originalProgram))),
  originalAssemblySha256:hash(Buffer.from(json(originalReport))),audioReencoded:false,
  translationChanges:program.sentences.flatMap((sentence,index)=>sentence.zh===originalProgram.sentences[index].zh?[]:
   [{id:sentence.id,from:originalProgram.sentences[index].zh,to:sentence.zh}])};
 await verifyNumberedEarAssembly(program,next,async source=>inputs.get(source),encodedBytes);
 return next;
}
