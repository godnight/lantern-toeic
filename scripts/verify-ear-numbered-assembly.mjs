import {createHash} from 'node:crypto';
import {planNumberedEarProgram} from './ear-numbered-program.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const check=(ok,message)=>{if(!ok)throw Error('Numbered ear assembly: '+message);};

// Selection rechecks the pinned preparation inputs and actual delivered MP3.
// This is a timing/provenance check, never a listening or rights approval.
export async function verifyNumberedEarAssembly(program,report,readPublicAsset,encodedBytes){
 const inputs=new Map();
 const plan=await planNumberedEarProgram(program,async source=>{
  if(!inputs.has(source))inputs.set(source,Buffer.from(await readPublicAsset(source)));
  return inputs.get(source);
 });
 const rate=24000;
 check(report?.schemaVersion===1&&report.id===program.id&&report.sequence===plan.sequence&&
  report.status==='ASSEMBLED_PENDING_LISTENING_AND_RIGHTS'&&report.sampleRate===rate&&report.channels===1&&report.pcmBits===16&&
  report.programSha256===hash(Buffer.from(JSON.stringify(program,null,2)+'\n')),'program identity');
 check(Array.isArray(report.sourcePins)&&report.sourcePins.length===inputs.size,'source inventory');
 const seen=new Set();
 for(const row of report.sourcePins){
  const bytes=inputs.get(row.source);
  check(bytes&&!seen.has(row.source)&&row.sha256===hash(bytes)&&row.bytes===bytes.length,'source bytes');seen.add(row.source);
 }
 check(report.gaps&&[report.gaps.phaseGapSeconds,report.gaps.sentenceGapSeconds].every(v=>Number.isFinite(v)&&v>=0&&v<=2),'speech gaps');
 check(Array.isArray(report.segments)&&report.segments.length===plan.segments.length,'segment count');
 let frame=0;
 const lines=[];
 for(const [index,expected]of plan.segments.entries()){
  const segment=report.segments[index];
  for(const key of ['sentenceId','number','phase','source','sha256','bytes','locale','voiceProfileId','text','manifestPath','manifestSha256','cacheKey'])
   check(segment?.[key]===expected[key],'segment '+key);
  check(segment.declaredSourceSeconds===expected.seconds&&Number.isSafeInteger(segment.frames)&&segment.frames>0&&segment.frames<=rate*120&&
   segment.startFrame===frame&&segment.endFrame===frame+segment.frames&&segment.start===frame/rate&&
   segment.end===segment.endFrame/rate&&segment.seconds===segment.frames/rate,'decoded segment timing');
  if(segment.phase==='number'){
   const input=program.sentences[segment.number-1];lines.push({id:input.id,en:input.en,zh:input.zh,at:frame/rate,usAt:0,ukAt:0});
  }else lines.at(-1)[segment.phase==='us'?'usAt':'ukAt']=frame/rate;
  const gap=index===plan.segments.length-1?0:Math.round(rate*(segment.phase==='uk'?report.gaps.sentenceGapSeconds:report.gaps.phaseGapSeconds));
  check(segment.gapAfterFrames===gap,'gap or end padding');frame+=segment.frames+gap;
 }
 check(report.frames===frame&&report.seconds===frame/rate&&frame/rate<=3600,'complete duration');
 check(report.encoded?.decodedFrames===frame&&report.encoded.bytes===encodedBytes.length&&report.encoded.sha256===hash(encodedBytes)&&
  report.encoded.file===`scene-${program.id}-${report.encoded.sha256.slice(0,20)}.mp3`,'delivered audio');
 const playlist={id:program.id,title:program.title,repetitions:1,distinctLines:lines.length,seconds:frame/rate,items:[{
  programId:program.id,source:'/audio/ear-listening/'+report.encoded.file,sha256:report.encoded.sha256,seconds:frame/rate,lines
 }]};
 check(same(report.playlist,playlist),'playlist or cue drift');
 return {playlist,plan,inputs};
}
