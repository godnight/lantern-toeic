import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {labelAiMedia,validateAigc} from './aigc-media-metadata.mjs';
import {FORMAL_ICON_ADAPTATION_DECISION,FORMAL_ICON_DESIGN_DELIVERY,FORMAL_ICON_ADAPTATION_FILE,ORIGINAL_BRANDING_FILES,LIGHTHOUSE_DECISION,readOriginalBrandingChoice,validateOriginalBrandingReview} from './original-branding-choice.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const digest=v=>sha(canonical(v)),web='resources/rawfile/web';
const check=(ok,message)=>{if(!ok)throw Error('AI release metadata: '+message);};
export function localAigc(originalSha256){const id='com.lantern.toeic:sha256:'+originalSha256;return validateAigc({Label:'1',ContentProducer:'微光英语',ProduceID:id,ReservedCode1:'',ContentPropagator:'微光英语',PropagateID:id,ReservedCode2:''});}
function imageAigc(row){return validateAigc({Label:'1',ContentProducer:row.producer,ProduceID:row.productionId,ReservedCode1:'',ContentPropagator:'微光英语',PropagateID:'com.lantern.toeic:sha256:'+row.sha256,ReservedCode2:''});}
function record(sourceSha256,{text=false,audio=false,image=false}={},AIGC=localAigc(sourceSha256)){return {text,audio,image,label:text?'AI 辅助':'AI 生成',...(text?{textLabel:'AI 辅助'}:{}),sourceSha256,AIGC};}
async function readRegistry(root,file,kind){const bytes=await readFile(path.join(root,file)),value=JSON.parse(bytes);check(value.schemaVersion===1&&value.kind===kind,'registry kind');for(const source of value.sources){check(/^(content|public)\/[A-Za-z0-9_./-]+\.json$/.test(source.path)&&!source.path.split('/').includes('..'),'source path');check(sha(await readFile(path.join(root,source.path)))===source.sha256,'changed original provenance '+source.path);}return {value,pin:{path:file,sha256:sha(bytes)}};}

async function adaptedIconProvenance(root,data,registry){
  if(data.materialReview?.branding?.decision?.path!==FORMAL_ICON_ADAPTATION_DECISION.path)return undefined;
  await readOriginalBrandingChoice({bytes:file=>readFile(path.join(root,file))},data.materialReview.branding.decision);
  validateOriginalBrandingReview(data.materialReview,[...data.assets].map(([path,bytes])=>({path,bytes:bytes.length,sha256:sha(bytes)})),'public-release');
  const master=ORIGINAL_BRANDING_FILES[2];
  const matches=registry.images.filter(row=>row.path===master.path&&row.sha256===master.sha256&&row.bytes===master.bytes);
  check(matches.length===1&&matches[0].knownAi===true,'approved icon master generation chain');
  // The resize retains the exact master's generation lineage, not its signed
  // C2PA container. New AIGC metadata identifies these new PNG bytes separately.
  return {...matches[0],...FORMAL_ICON_ADAPTATION_FILE,c2pa:[]};
}

/** Called only after the original public selectors have admitted the exact
 * source bytes. No original URL, teaching snapshot or exam package is edited. */
export async function prepareAiReleaseMetadata({root,data,channel}){
  if(channel!=='public-release')return undefined;
  const audio=await readRegistry(root,'content/ai-label-audio-provenance.json','exact-ai-audio-source-registry');
  const content=await readRegistry(root,'content/ai-label-content-provenance.json','exact-ai-content-source-registry');
  const adaptedIcon=await adaptedIconProvenance(root,data,content.value);
  // The old registry describes different image bytes at the same three paths.
  // Never inherit its image lineage on a path match alone.
  const vectorBranding=new Set();
  if(data.materialReview?.branding?.decision?.path===LIGHTHOUSE_DECISION.path){
    const review=await readOriginalBrandingChoice({bytes:file=>readFile(path.join(root,file))},data.materialReview.branding.decision);
    const files=review.branding.files.map(({path})=>{
      const bytes=data.assets.get(path);
      check(bytes,'missing lighthouse image '+path);
      return {path,bytes:bytes.length,sha256:sha(bytes)};
    });
    validateOriginalBrandingReview(data.materialReview,files,channel);
    for(const row of files)vectorBranding.add(row.path);
  }
  const ai={schemaVersion:1,questions:{},words:{},ears:{},exams:{},assets:{}},derivations=[],unresolved=[];
  const originalAssets=new Map(data.assets),selected=new Map(),audioByPath=new Map(audio.value.rows.map(row=>[row.path,row]));
  for(const [name,bytes]of originalAssets){
    if(vectorBranding.has(name))continue;
    const originalSha256=sha(bytes),knownAudio=audioByPath.get(name),knownImage=adaptedIcon?.path===name?adaptedIcon:data.themeReview?.images.get(name)??content.value.images.find(row=>row.path===name);
    let metadata,mime;
    if(knownAudio){check(knownAudio.sha256===originalSha256&&knownAudio.bytes===bytes.length,'audio source mismatch '+name);metadata=localAigc(originalSha256);mime=name.endsWith('.wav')?'audio/wav':'audio/mpeg';}
    if(knownImage){check(knownImage.sha256===originalSha256&&knownImage.bytes===bytes.length,'image source mismatch '+name);if(knownImage.knownAi){metadata=imageAigc(knownImage);mime=name.endsWith('.webp')?'image/webp':'image/png';}else unresolved.push({path:name,sha256:originalSha256,reason:'generation-chain-not-resolved'});}
    if(!metadata)continue;
    const labelled=labelAiMedia(bytes,mime,metadata);data.assets.set(name,labelled.bytes);
    derivations.push({path:name,...labelled.receipt});selected.set(name,{sha256:originalSha256,mime,metadata});
    if(name.startsWith(web+'/'))ai.assets[name.slice(web.length)]=record(originalSha256,{audio:mime.startsWith('audio/'),image:mime.startsWith('image/')},metadata);
  }
  const questionText=new Set(content.value.questionText.map(row=>row.id+':'+row.snapshotSha256));
  for(const q of data.questions){const key=digest(q),text=questionText.has(q.id+':'+key),audioSlot=data.clips.some(c=>c.questionId===q.id&&selected.has(web+'/'+c.path))||data.dailyCourse?.tracks?.some(t=>t.question.id===q.id&&selected.has(web+t.track.url));const image=!!q.image&&!!ai.assets[q.image];if(text||audioSlot||image)ai.questions[key]=record(key,{text,audio:audioSlot,image});}
  const wordText=new Set(content.value.wordText.map(row=>row.id+':'+row.snapshotSha256));
  for(const variant of data.wordProjection?.variants??data.words.map(word=>({word,key:digest(word)}))){const word=variant.word,key=digest(word),text=wordText.has(word.id+':'+key);const hasAudio=data.wordProjection?.bindings?.some(b=>b.snapshotSha256===key&&selected.has(web+'/'+b.path))??data.clips.some(c=>c.wordId===word.id&&selected.has(web+'/'+c.path));if(text||hasAudio)ai.words[key]=record(key,{text,audio:hasAudio});}
  const earMap=JSON.parse(await readFile(path.join(root,'content/formal-release-20261204/rights-evidence/materials/ear-source-map.json')));
  for(const playlist of data.earCatalog?.playlists??[])for(const item of playlist.items){const source=earMap.items.find(row=>row.path===web+item.source&&row.sha256===item.sha256),audioFlag=!!selected.get(web+item.source);if(!source||!audioFlag)continue;const text=source.textAttribution==='LANTERN AI-assisted original candidate; not copied from ETS test materials';ai.ears[digest(item)]=record(digest(item),{text,audio:true});}
  for(const item of data.bundledExams??[]){const original=content.value.exams.find(row=>row.id===item.examId&&row.version===item.version&&row.packageSha256===item.sha256);if(!original)continue;check(sha(originalAssets.get(web+item.path))===original.packageSha256,'exam bytes changed');const assets={};for(const asset of original.assets){if(!asset.knownAi)continue;const AIGC=asset.mime.startsWith('image/')?imageAigc(asset):localAigc(asset.sha256);assets[asset.id]=record(asset.sha256,{audio:asset.mime.startsWith('audio/'),image:asset.mime.startsWith('image/')},AIGC);}
    ai.exams[item.examId+'@'+item.version+':'+item.fingerprint]={...record(item.sha256,{text:original.text,audio:Object.values(assets).some(a=>a.audio),image:Object.values(assets).some(a=>a.image)}),assets};
  }
  data.aiProvenance=ai;
  const receipt={schemaVersion:1,kind:'exact-ai-metadata-derivations',sourceRegistries:[audio.pin,content.pin,...(data.themeReview?[data.themeReview.pin]:[]),...(adaptedIcon?[FORMAL_ICON_ADAPTATION_DECISION,FORMAL_ICON_DESIGN_DELIVERY]:[])],derivations,unresolved,embeddedExamMedia:'original bytes and fingerprints retained; JSON export annotations are separate',c2paSignaturesRevalidated:false};
  data.aiMetadata=receipt;return receipt;
}

export function validateAiDerivations(value,files){
  check(value?.schemaVersion===1&&value.kind==='exact-ai-metadata-derivations'&&Array.isArray(value.derivations)&&Array.isArray(value.unresolved)&&value.c2paSignaturesRevalidated===false,'receipt');const seen=new Set();
  for(const row of value.derivations){check(!seen.has(row.path),'duplicate derived path');seen.add(row.path);const member=files.find(f=>f.path===row.path);check(member&&member.sha256===row.sha256&&member.bytes===row.bytes&&/^[a-f0-9]{64}$/.test(row.originalSha256)&&Number.isSafeInteger(row.originalBytes)&&row.originalBytes>0,'derived member');validateAigc(row.metadata);check(row.mime==='image/webp'?row.path.startsWith(web+'/')&&row.path.endsWith('.webp')&&/^[a-f0-9]{64}$/.test(row.invariants?.nonXmpChunksSha256):row.mime==='image/png'?/^[a-f0-9]{64}$/.test(row.invariants.nonXmpChunksSha256)&&row.invariants.c2paChunksPreserved===true&&row.invariants.c2paSignatureRevalidated===false:row.mime==='audio/mpeg'?/^[a-f0-9]{64}$/.test(row.invariants.mpegPayloadSha256):row.mime==='audio/wav'&&/^[a-f0-9]{64}$/.test(row.invariants.nonAigcChunksSha256),'preservation invariant');}
  return value;
}
