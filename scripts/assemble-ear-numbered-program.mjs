import {readFile,writeFile,mkdir,stat,rm} from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {planNumberedEarProgram} from './ear-numbered-program.mjs';
import {createSourceReader} from './public-materials-preflight.mjs';

const rate=24000;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>JSON.stringify(value,null,2)+'\n';
function run(ffmpeg,args){
 const result=spawnSync(ffmpeg,['-v','error','-nostdin',...args],{maxBuffer:192*1024*1024,timeout:120000,windowsHide:true});
 if(result.error||result.status!==0)throw Error('ear-audio-codec-failed');
 return result.stdout;
}
function wav(pcm){
 const header=Buffer.alloc(44);header.write('RIFF');header.writeUInt32LE(36+pcm.length,4);header.write('WAVE',8);
 header.write('fmt ',12);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
 header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);
 header.write('data',36);header.writeUInt32LE(pcm.length,40);return Buffer.concat([header,pcm]);
}
const decode=(ffmpeg,file)=>run(ffmpeg,['-i',file,'-map','0:a:0','-vn','-ac','1','-ar',String(rate),'-f','s16le','pipe:1']);

// Explicit inter-utterance pauses, never padding to a target playlist length.
export async function assembleNumberedEarProgram({program,readPublicAsset,outDir,ffmpeg='ffmpeg',phaseGapSeconds=.18,sentenceGapSeconds=.65}){
 for(const value of [phaseGapSeconds,sentenceGapSeconds])if(!Number.isFinite(value)||value<0||value>2)throw Error('invalid speech gap');
 const inputs=new Map();
 const plan=await planNumberedEarProgram(program,async source=>{
  if(!inputs.has(source))inputs.set(source,Buffer.from(await readPublicAsset(source)));
  return inputs.get(source);
 });
 if(await stat(outDir).then(()=>true,err=>{if(err.code==='ENOENT')return false;throw err;}))throw Error('output already exists');
 await mkdir(outDir,{recursive:true});
 const sourceDir=path.join(outDir,'source-audio');await mkdir(sourceDir);
 const decoded=new Map(),parts=[],segments=[],lines=[];
 let frames=0;
 try{
  for(const [index,segment] of plan.segments.entries()){
   if(!decoded.has(segment.sha256)){
    const file=path.join(sourceDir,segment.sha256+'.mp3');
    await writeFile(file,inputs.get(segment.source),{flag:'wx'});
    const pcm=decode(ffmpeg,file);
    if(!pcm.length||pcm.length%2||pcm.length/2>rate*120||!pcm.some(byte=>byte!==0))throw Error('empty or invalid speech PCM');
    decoded.set(segment.sha256,pcm);
   }
   const pcm=decoded.get(segment.sha256),startFrame=frames;
   if(segment.phase==='number'){
    const input=program.sentences[segment.number-1];
    lines.push({id:input.id,en:input.en,zh:input.zh,at:frames/rate,usAt:0,ukAt:0});
   }else lines.at(-1)[segment.phase==='us'?'usAt':'ukAt']=frames/rate;
   parts.push(pcm);frames+=pcm.length/2;
   const gap=index===plan.segments.length-1?0:Math.round(rate*(segment.phase==='uk'?sentenceGapSeconds:phaseGapSeconds));
   segments.push({...segment,declaredSourceSeconds:segment.seconds,start:startFrame/rate,end:frames/rate,seconds:pcm.length/2/rate,
    startFrame,frames:pcm.length/2,endFrame:frames,gapAfterFrames:gap});
   if(gap){parts.push(Buffer.alloc(gap*2));frames+=gap;}
   if(frames>rate*3600)throw Error('program exceeds native one-hour limit');
  }
  const pcm=Buffer.concat(parts),masterPath=path.join(outDir,'master.wav');
  await writeFile(masterPath,wav(pcm),{flag:'wx'});
  const encoded=path.join(outDir,'encoded.mp3');
  run(ffmpeg,['-i',masterPath,'-map','0:a:0','-ac','1','-ar',String(rate),'-c:a','libmp3lame','-b:a','96k',encoded]);
  const bytes=await readFile(encoded),roundTrip=decode(ffmpeg,encoded);
  if(roundTrip.length!==pcm.length)throw Error('encoded frame count changed');
  const digest=sha(bytes),file=`scene-${program.id}-${digest.slice(0,20)}.mp3`;
  await writeFile(path.join(outDir,file),bytes,{flag:'wx'});
  const item={programId:program.id,source:'/audio/ear-listening/'+file,sha256:digest,seconds:frames/rate,lines};
  const playlist={id:program.id,title:program.title,repetitions:1,distinctLines:lines.length,seconds:frames/rate,items:[item]};
  const report={schemaVersion:1,status:'ASSEMBLED_PENDING_LISTENING_AND_RIGHTS',id:program.id,
   sequence:plan.sequence,programSha256:sha(Buffer.from(json(program))),sampleRate:rate,channels:1,pcmBits:16,
   sourcePins:[...inputs].map(([source,data])=>({source,bytes:data.length,sha256:sha(data)})),
   gaps:{phaseGapSeconds,sentenceGapSeconds},segments,frames,seconds:frames/rate,
   master:{file:'master.wav',sha256:sha(wav(pcm)),bytes:pcm.length+44},
   encoded:{file,sha256:digest,bytes:bytes.length,decodedFrames:roundTrip.length/2},
   playlist,humanListeningPerformed:false,formalAllowed:false,publishAllowed:false};
  await writeFile(path.join(outDir,'program.json'),json(program),{flag:'wx'});
  await writeFile(path.join(outDir,'assembly.json'),json(report),{flag:'wx'});
  await writeFile(path.join(outDir,'playlist.json'),json(playlist),{flag:'wx'});
  await rm(encoded);
  return report;
 }catch(error){
  await writeFile(path.join(outDir,'failure.json'),json({status:'INCOMPLETE',detail:String(error.message),publicAllowed:false}),{flag:'wx'});
  throw error;
 }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const values={};
 for(let i=2;i<process.argv.length;i+=2){
  const key=process.argv[i],value=process.argv[i+1];
  if(!['--program','--public-root','--out'].includes(key)||!value||values[key])throw Error('expected --program --public-root --out');
  values[key]=value;
 }
 if(Object.keys(values).length!==3)throw Error('expected --program --public-root --out');
 const program=JSON.parse(await readFile(values['--program'],'utf8'));
 const io=await createSourceReader(values['--public-root']);
 const result=await assembleNumberedEarProgram({program,outDir:path.resolve(values['--out']),readPublicAsset:source=>io.bytes(source.slice(1))});
 process.stdout.write(json({status:result.status,id:result.id,seconds:result.seconds,bytes:result.encoded.bytes,lines:result.playlist.distinctLines}));
}
