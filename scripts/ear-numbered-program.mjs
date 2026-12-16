import path from 'node:path';
import {createHash} from 'node:crypto';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const ones=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
export function spokenSentenceNumber(value) {
 if(!Number.isInteger(value)||value<1||value>500)throw Error('sentence number out of range');
 const words=n=>n<20?ones[n]:n<100?tens[Math.floor(n/10)]+(n%10?'-'+ones[n%10]:''):ones[Math.floor(n/100)]+' hundred'+(n%100?' '+words(n%100):'');
 return 'Number '+words(value);
}

/** Offline preparation only. Reads existing manifest fields and exact MP3 bytes.
 * A plan neither generates audio nor authorizes material selection/publication.
 * The eventual joined recording must be decoded and its cue timing verified
 * before it can replace a selected product catalog. */
export async function planNumberedEarProgram(program,readPublicAsset) {
 if(!program||typeof program.id!=='string'||!/^[a-z0-9-]+$/.test(program.id)||
  typeof program.title!=='string'||!program.title.trim()||!Array.isArray(program.sentences)||
  program.sentences.length<1||program.sentences.length>500)throw Error('invalid program');
 const manifests=new Map(),clips=new Map(),seen=new Set(),segments=[],lines=[];
 let seconds=0;
 const rounded=value=>Number(value.toFixed(6));
 async function resolve(ref,text,locale) {
  if(!ref||typeof ref.manifestPath!=='string'||!/^\/audio\/(?:[a-zA-Z0-9_-]+\/)+manifest\.json$/.test(ref.manifestPath)||
   typeof ref.cacheKey!=='string'||!ref.cacheKey)throw Error('missing audio reference');
  if(!manifests.has(ref.manifestPath)) {
   const bytes=await readPublicAsset(ref.manifestPath),value=JSON.parse(bytes.toString('utf8'));
   if(!Array.isArray(value.clips))throw Error('invalid audio manifest');
   manifests.set(ref.manifestPath,{value,sha256:digest(bytes)});
  }
  const manifest=manifests.get(ref.manifestPath),matches=manifest.value.clips.filter(clip=>clip.cacheKey===ref.cacheKey);
  if(matches.length!==1)throw Error('audio reference is missing or ambiguous');
  const clip=matches[0];
  if(clip.text!==text||clip.locale!==locale||
   (manifest.value.locale!==undefined&&manifest.value.locale!==locale)||
   typeof clip.voiceProfileId!=='string'||!clip.voiceProfileId||
   !Number.isFinite(clip.durationSeconds)||clip.durationSeconds<=0||clip.durationSeconds>120||
   typeof clip.sha256!=='string'||!/^[a-f0-9]{64}$/.test(clip.sha256)||
   (manifest.value.knownAssetSha256Hold??[]).includes(clip.sha256))throw Error('audio text, accent, duration or availability mismatch');
  const source=path.posix.dirname(ref.manifestPath)+'/'+clip.sha256+'.mp3';
  if(!clips.has(source)) {
   const bytes=await readPublicAsset(source);
   if(digest(bytes)!==clip.sha256||bytes.length!==clip.bytes)throw Error('audio bytes mismatch');
   clips.set(source,bytes.length);
  }
  return {source,sha256:clip.sha256,bytes:clip.bytes,seconds:clip.durationSeconds,locale,
   voiceProfileId:clip.voiceProfileId,text,manifestPath:ref.manifestPath,manifestSha256:manifest.sha256,cacheKey:ref.cacheKey};
 }
 for(const [index,sentence]of program.sentences.entries()) {
  if(typeof sentence.id!=='string'||!sentence.id||seen.has(sentence.id)||
   typeof sentence.en!=='string'||!sentence.en.trim()||typeof sentence.zh!=='string'||!sentence.zh.trim())throw Error('invalid or duplicate sentence');
  seen.add(sentence.id);
  const number=await resolve(sentence.number,spokenSentenceNumber(index+1),'en-US');
  const us=await resolve(sentence.us,sentence.en,'en-US'),uk=await resolve(sentence.uk,sentence.en,'en-GB');
  if(us.sha256===uk.sha256||us.voiceProfileId===uk.voiceProfileId)throw Error('US and UK require distinct recordings and profiles');
  const line={id:sentence.id,en:sentence.en,zh:sentence.zh,at:seconds,usAt:0,ukAt:0};
  for(const [phase,clip]of [['number',number],['us',us],['uk',uk]]) {
   if(phase==='us')line.usAt=seconds;
   if(phase==='uk')line.ukAt=seconds;
   const start=seconds;seconds=rounded(seconds+clip.seconds);
   segments.push({sentenceId:sentence.id,number:index+1,phase,start,end:seconds,...clip});
  }
  lines.push(line);
 }
 return {schemaVersion:1,status:'AUDIO_ASSEMBLY_PLAN',publicAllowed:false,id:program.id,title:program.title,
  distinctLines:lines.length,seconds,sequence:'number-us-uk-per-sentence',
  uniqueAssets:[...clips].map(([source,bytes])=>({source,bytes})),uniqueAudioBytes:[...clips.values()].reduce((sum,bytes)=>sum+bytes,0),segments,lines};
}
