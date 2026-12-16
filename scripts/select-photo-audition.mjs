import {createHash} from 'node:crypto';
import {createSourceReader} from './public-materials-preflight.mjs';
import {selectPublicInputs,selectedPhotoPath} from './select-public-release-inputs.mjs';
import {readAuditionWordExample,readAuditionWordHeadword} from './audition-word-example.mjs';

const packId='v040-natural-572f7490ce71';
const packPath='public/audio/natural/'+packId+'/';
const documents={
  'content/questions-v041-part1-twelve.json':'cc279c8e50a7ccce4d3f90b0b756b2fcd8acb571d8e82dcafafaa9fa10086e2d',
  'content/questions-v041-part1-twelve-gate.json':'255d4cc5bffe249a7476f1884777efdbd26d4563263daa89c5c3c727833d5bfb',
  'content/questions-v041-part1-twelve-media.json':'a5dcbc5e6b7eee90a2096c22b0b7082d109260706413c1f42712a694f8f2a98d',
  [packPath+'manifest.json']:'d98fdf118ceddd926b37e70a52b5765fb3d4ef7eef072d50a52ab399e4bf7b5c',
  [packPath+'admission.json']:'f8bfcd86548b37778cf5a4a55e4764248bf15f4866ff9762222c14500aa20b05',
};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const web='resources/rawfile/web/';
function check(ok,detail){if(!ok)throw Error('Photo audition input mismatch: '+detail);}

async function edition(io,path){
  const raw=await io.bytes(path),text=new TextDecoder('utf-8',{fatal:true}).decode(raw);
  check(digest(text.replace(/\r\n/g,'\n'))===documents[path],path);
  return JSON.parse(text);
}

export async function selectPhotoAuditionInputs(root,selection){
  const isPhoto=id=>typeof id==='string'&&id.startsWith('v049-p1x12-');
  const photoQuestions=selection.questions.filter(q=>isPhoto(q.id));
  const photoImages=selection.images.filter(image=>isPhoto(image.questionId));
  const photoTracks=selection.clips.filter(clip=>isPhoto(clip.questionId));
  const isNaturalWord=clip=>!Object.hasOwn(clip,'questionId')&&['example','headword'].includes(clip.role);
  const examples=selection.clips.filter(isNaturalWord);
  check(new Set(examples.map(clip=>clip.wordId+':'+clip.role)).size===examples.length,'duplicate natural word role');
  check(!examples.some(clip=>clip.role==='headword'&&selection.clips.some(old=>old.wordId===clip.wordId&&old.role==='word')),'multiple headword recordings selected');
  check([photoQuestions,photoImages,photoTracks].every(rows=>rows.length===12),'expected twelve selected photographs and recordings');
  // The established selector verifies every reading, word, brand and other selected entry.
  const readingSelection={...selection,questions:selection.questions.filter(q=>!isPhoto(q.id)),
    images:selection.images.filter(image=>!isPhoto(image.questionId)),clips:selection.clips.filter(clip=>!isPhoto(clip.questionId)&&!isNaturalWord(clip))};
  const data=await selectPublicInputs({root,selection:readingSelection,qualification:true});
  const io=await createSourceReader(root);
  const readingGate=await io.json('content/questions-v040-b03-r2-gates.json');
  check(data.questions.length===25&&data.questions.every(q=>readingGate.readingQuestionIds.includes(q.id)),'full B03 reading selection');
  const rows=await edition(io,'content/questions-v041-part1-twelve.json');
  const images=await edition(io,'content/questions-v041-part1-twelve-gate.json');
  const media=await edition(io,'content/questions-v041-part1-twelve-media.json');
  const pack=await edition(io,packPath+'manifest.json'),admission=await edition(io,packPath+'admission.json');
  const catalog=await io.json('content/natural-audio-catalog-v1.json');
  check(images.formalAllowed===false&&media.publishAllowed===false&&media.humanListeningPerformed===false&&
    pack.packId===packId&&pack.humanAccepted===false&&admission.packId===packId,'private review edition');
  const sourceSha=digest(await io.bytes('content/questions-v041-part1-twelve.json')),imageSource=digest(await io.bytes('content/questions-v041-part1-twelve-gate.json')),audioSource=digest(await io.bytes('content/questions-v041-part1-twelve-media.json'));
  for(const [i,q] of rows.entries()){
    const image=images.questions[i],unit=media.units[i],audio=unit.body;
    const clip=pack.clips.find(c=>c.sha256===audio.mp3Sha256);
    const ref=admission.entries.find(e=>e.materialId===q.id&&e.segmentId==='body');
    const selected=photoQuestions.find(r=>r.id===q.id),selectedImage=photoImages.find(r=>r.questionId===q.id),selectedClip=photoTracks.find(r=>r.questionId===q.id);
    check(selected?.sourceSha256===sourceSha&&selected.sha256===digest(JSON.stringify(q))&&
      selectedImage?.sourceSha256===imageSource&&selectedImage.sha256===image.image.sha256&&
      selectedClip?.sourceSha256===audioSource&&selectedClip.sha256===audio.mp3Sha256&&selectedClip.role==='body','selected review manifest for '+q.id);
    const transcript=q.options.map((s,i)=>'ABCD'[i]+'. '+s.trim()).join(' ');
    check(q.id==='v049-p1x12-'+String(i+1).padStart(2,'0')&&q.part===1&&q.options.length===4&&
      image.qid===q.id&&unit.qid===q.id&&unit.packId===packId&&image.image.url===q.image&&
      q.image==='/listening12/'+image.image.sha256+'.png','photograph for '+q.id);
    check(clip&&ref&&audio.text===transcript&&q.transcript.replace(/\s+/g,' ')===transcript&&
      ref.textSha256===digest(transcript)&&ref.contextHash===unit.contextHash&&ref.encodedSha256===audio.mp3Sha256&&
      ![audio.mp3Sha256,audio.sourceWavSha256].some(sha=>pack.knownAssetSha256Hold.includes(sha)||catalog.blockedAssetSha256.includes(sha))&&
      !catalog.blockedContexts.some(([id,context])=>id===q.id&&context===unit.contextHash),'natural recording for '+q.id);
    const png=await io.bytes('public'+q.image),mp3=await io.bytes(packPath+audio.mp3Sha256+'.mp3');
    check(png.length===image.image.bytes&&digest(png)===image.image.sha256&&
      mp3.length===clip.bytes&&digest(mp3)===audio.mp3Sha256,'actual media for '+q.id);
    const pngPath=selectedPhotoPath(q,image.image.sha256),audioFile=audio.mp3Sha256.slice(0,20)+'.mp3',audioPath='audio/offline/'+audioFile;
    check(!data.assets.has(web+pngPath)&&!data.assets.has(web+audioPath),'duplicate '+q.id);
    data.questions.push(q);
    data.assets.set(web+pngPath,png);data.images.push({questionId:q.id,path:pngPath,sha256:image.image.sha256});
    data.assets.set(web+audioPath,mp3);const sourceId=clip.legacySourceId??'natural:'+pack.packId+':'+clip.cacheKey+':'+clip.sha256;
    data.clips.push({questionId:q.id,role:'body',text:transcript,file:audioFile,path:audioPath,sha256:audio.mp3Sha256,sourceId});
  }
  data.attributions.push('12 道原创看图听力，题稿 part1-original12-20261122-v1，项目生成原图与自然语音包 '+packId+'。仅用于本机审读与试听，公开使用权与具名人审待核。');
  for(const example of examples){
    const selectedWord=data.words.find(word=>word.id===example.wordId);
    const read=example.role==='headword'?readAuditionWordHeadword:readAuditionWordExample;
    const {clip,bytes,sourceId}=await read(io,selectedWord,example);
    check(!data.assets.has(web+clip.path),'duplicate example recording');
    data.clips.push({...clip,sourceId});data.assets.set(web+clip.path,bytes);
    data.attributions.push('v-document '+(clip.role==='headword'?'单词':'例句')+'声音来源：Kokoro-82M / am_michael，v040-natural-d6b00608bbf5，仅供本机试听。');
  }
  return data;
}
