import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {COMPLETION_ROOT,sha,canonical} from './build-capacity-au-completion.mjs';

export const REVISION='cap01-au-completion-20261203-r2';
export const REVISION_ROOT=COMPLETION_ROOT+'/revisions/r2';
export const PARENT_COMMIT='ee9bc92995392f800638eb0106652188c39dad0a';
export const REVIEW_SHA='4bba2e8aa1cd2f3de305963e9efd7a6f7da082f931027e8ab6b9c636a939e34e';
export const AUDIO_SHA='b046f27e5b834a73144adeec15d4f2d7a5346f7dfaaf07f3b32ea44e2d081d81';
export const PARENT_SELECTION_SHA='66d67ec838dd0f16a7c87be5fb1fdf92436761c1e27ae8073b8ad0a669ed2b43';
export const TARGET_KEYS={'lb2-p4-04':'DAC','lb2-p4-08':'ADB','lb2-p4-12':'CBA'};
const P3='lb2-p3-10',changedCue=P3+'-t03';
const check=(ok,message)=>{if(!ok)throw Error('AU course revision: '+message);};
const same=(a,b)=>canonical(a)===canonical(b),clone=x=>structuredClone(x);
const encode=x=>Buffer.from(JSON.stringify(x,null,2)+'\n');
const newGroup=id=>id+'-r2',newQuestion=q=>newGroup(q.groupId)+q.id.slice(q.groupId.length);

export function reviseAuCompletion({questions,tracks,cueGroups,review,audio}){
 check(questions.length===61&&tracks.groups.length===35,'parent inventory');
 check(review.reviewedQuestionCount===61&&same(review.reviewedQuestionIds,questions.map(q=>q.id))&&review.humanApproved===false&&review.audioListened===false,'review scope');
 const editorial=review.issues.find(x=>x.id==='P3_10_PAGE_REFERENCE_LOGIC'),chinese=review.issues.find(x=>x.id==='P4_CHINESE_EXPLANATIONS_MISSING')?.suggestedChinese;
 check(editorial&&Object.keys(chinese||{}).length===9,'accepted text changes');
 check(audio.id===P3&&audio.status==='TECHNICAL_DELTA_READY_HUMAN_PENDING'&&audio.revisedCueId===changedCue&&audio.sampleRateHz===24000&&audio.asrEdits===0&&audio.humanApproved===false&&audio.publishAllowed===false,'audio delivery');
 check(audio.sourceText===editorial.suggestion&&audio.spokenText===editorial.suggestion&&audio.sourceTextSha256===sha(editorial.suggestion)&&audio.spokenTextSha256===sha(editorial.suggestion),'spoken revised text');
 check(audio.seconds===audio.output.seconds&&audio.seconds===audio.output.frames/24000&&audio.timeStretchApplied===false,'audio frame duration');
 const newQuestions=[],newTracks=[],sourceGroups=[],oldToNewQuestions=[],oldToNewGroups=[],trackInheritance=[];
 for(const original of tracks.groups.filter(g=>g.id===P3||Object.hasOwn(TARGET_KEYS,g.id))){
  const oldId=original.id,id=newGroup(oldId),source=cueGroups.groups.find(g=>g.groupId===oldId)?.document;
  check(source&&source.id===oldId&&same(source.questions.map(q=>q.id),original.questionIds),'source group');
  const isP3=oldId===P3,group=clone(source),sourceQuestions=questions.filter(q=>q.groupId===oldId);
  check(sourceQuestions.length===3,'complete three-question group');
  if(isP3){
   check(group.script.split(editorial.original).length===2&&group.cues.find(c=>c.id===changedCue)?.spokenText===editorial.original,'exact old spoken text');
   group.script=group.script.replace(editorial.original,editorial.suggestion);
   const cue=group.cues.find(c=>c.id===changedCue);cue.sourceText=editorial.suggestion;cue.spokenText=editorial.suggestion;cue.voice=audio.voiceId;
  }else{
   check(group.cues.length===4&&group.cues.filter(c=>c.kind==='body').length===1&&group.cues.filter(c=>c.kind==='prompt').length===3&&group.cues.every(c=>['body','prompt'].includes(c.kind)),'spoken options prevent audio reuse');
   for(const q of sourceQuestions){const c=group.cues.find(c=>c.questionId===q.id);check(c?.sourceText===q.prompt&&c.spokenText===`Question ${sourceQuestions.indexOf(q)+1}. ${q.prompt}`,'question-only narration');}
  }
  const questionIds=new Map();
  for(let i=0;i<sourceQuestions.length;i++){
   const old=sourceQuestions[i],q=clone(old),raw=group.questions.find(x=>x.id===old.id),target=isP3?old.correctIndex:'ABCD'.indexOf(TARGET_KEYS[oldId][i]);
   check(raw&&same(raw.options,old.options)&&raw.correctIndex===old.correctIndex,'source original answer');
   const newToOld=isP3?[0,1,2,3]:[0,1,2,3].filter(x=>x!==old.correctIndex);if(!isP3)newToOld.splice(target,0,old.correctIndex);
   const oldToNew=[0,1,2,3].map(x=>newToOld.indexOf(x));
   q.id=newQuestion(old);q.groupId=id;q.options=newToOld.map(x=>old.options[x]);q.correctIndex=target;q.transcript=group.script;
   if(!isP3)q.explanation=chinese[old.id];
   else if(i===1)q.explanation=editorial.chineseExplanationAdjustment.replace(/^q2解释可改为：/,'');
   check(typeof q.explanation==='string'&&q.explanation.length>0&&q.options[target]===old.options[old.correctIndex]&&old.evidence.split('\n').every(e=>q.transcript.includes(e)),'correct content or evidence drift');
   const changes=isP3?['new-identity','transcript-one-cue',...(i===1?['chinese-explanation']:[])]:['new-identity','fixed-option-order','chinese-explanation'];
   oldToNewQuestions.push({oldId:old.id,newId:q.id,oldGroupId:oldId,newGroupId:id,part:q.part,originalQuestionSha256:sha(canonical(old)),revisedQuestionSha256:sha(canonical(q)),newToOld,oldToNew,oldCorrectIndex:old.correctIndex,newCorrectIndex:target,correctText:old.options[old.correctIndex],changes});
   questionIds.set(old.id,q.id);newQuestions.push(q);
   raw.id=q.id;raw.groupId=id;raw.options=[...q.options];raw.correctIndex=target;raw.explanation=q.explanation;
   raw.distractors=raw.distractors.map(d=>({...d,optionIndex:oldToNew[d.optionIndex]})).sort((a,b)=>a.optionIndex-b.optionIndex);
  }
  group.id=id;for(const c of group.cues){
   if(c.questionId)c.questionId=questionIds.get(c.questionId);
   c.voice=original.track.cues.find(row=>row.id===c.id).voice;c.status='ASSEMBLED_PENDING_LISTENING';
  }
  group.sourceEvidence={originalGroupId:oldId,originalCueGroupSha256:original.groupSha256,originalSourcePath:original.sourcePath,parentCommit:PARENT_COMMIT,
   originalStatus:group.status,originalMissingCues:clone(group.missingCues)};
  group.status='ASSEMBLED_PENDING_LISTENING';group.missingCues=[];
  sourceGroups.push(group);
  const row=clone(original);row.id=id;row.questionIds=original.questionIds.map(q=>questionIds.get(q));row.inheritedFromGroupId=oldId;
  row.originalGroupSha256=original.groupSha256;row.groupSha256=sha(canonical(group));row.sourcePath=REVISION_ROOT+'/sources/revised-groups.json';
  row.sourceEvidence={originalMetadataSha256:sha(canonical(original)),originalSourcePath:original.sourcePath,originalGroupSha256:original.groupSha256,originalTrackSha256:original.track.sha256,parentCommit:PARENT_COMMIT};
  row.revision={id:REVISION,reviewSha256:REVIEW_SHA,audioChanged:isP3,humanReviewed:false,humanListeningPerformed:false,formalAllowed:false,publishAllowed:false};
  if(isP3){
   check(same(audio.questionIds,original.questionIds)&&audio.cues.length===original.track.cues.length&&audio.voiceId===original.track.cues.find(c=>c.id===changedCue).voice,'audio identity');
   let frame=0;const windows=[];
   row.track.cues=audio.cues.map((c,i)=>{
    const before=original.track.cues[i];check(c.cueId===before.id&&Number.isSafeInteger(c.startFrame)&&Number.isSafeInteger(c.endFrame)&&c.startFrame===frame&&c.endFrame>frame&&c.gapFrames===before.gapFrames,'cue timeline');
    if(c.cueId!==changedCue)check(c.textSha256===before.textSha256&&c.sourceSha256===before.sourceSha256&&c.pcmSha256===before.pcmSha256&&c.endFrame-c.startFrame===before.endFrame-before.startFrame,'reused cue changed');
    else check(c.textSha256===sha(editorial.suggestion)&&c.sourceSha256!==before.sourceSha256&&c.pcmSha256!==before.pcmSha256,'changed cue binding');
    frame=c.endFrame+c.gapFrames;if(before.questionId)windows.push({questionId:before.questionId,startFrame:c.endFrame,endFrame:frame});
    return {...before,...Object.fromEntries(['textSha256','sourceSha256','pcmSha256','startFrame','endFrame','gapFrames'].map(k=>[k,c[k]])),fromSecond:c.startFrame/24000,toSecond:c.endFrame/24000};
   });
   check(frame===audio.output.frames&&same(windows,audio.windows)&&windows.every(w=>w.endFrame-w.startFrame===120000),'full response windows');
   row.track={...row.track,path:REVISION_ROOT+'/media/'+id+'.mp3',sha256:audio.output.sha256,bytes:audio.output.bytes,frames:audio.output.frames,seconds:audio.seconds,
    answerWindows:audio.windows.map(w=>({...w,fromSecond:w.startFrame/24000,toSecond:w.endFrame/24000}))};
  }else row.track.path=COMPLETION_ROOT+'/'+original.track.path;
  row.track.cues=row.track.cues.map(c=>({...c,questionId:c.questionId?questionIds.get(c.questionId):c.questionId}));
  row.track.answerWindows=row.track.answerWindows.map(w=>({...w,questionId:questionIds.get(w.questionId)}));
  newTracks.push(row);
  oldToNewGroups.push({oldGroupId:oldId,newGroupId:id,part:row.part,oldUnitId:`group:${row.part}:${oldId}`,newUnitId:`group:${row.part}:${id}`,oldQuestionIds:original.questionIds,newQuestionIds:row.questionIds,revisedSource:row.sourcePath});
  trackInheritance.push({oldGroupId:oldId,newGroupId:id,originalPath:COMPLETION_ROOT+'/'+original.track.path,originalSha256:original.track.sha256,path:row.track.path,sha256:row.track.sha256,bytes:row.track.bytes,seconds:row.track.seconds,frames:row.track.frames,audioChanged:isP3,
   reusedCues:isP3?8:original.track.cues.length,newlyRecordedCues:isP3?1:0});
 }
 check(newQuestions.length===12&&newTracks.length===4&&new Set(newQuestions.map(q=>q.id)).size===12,'revision count');
 return {newQuestions,newTracks,sourceGroups,mapping:{schemaVersion:1,revisionId:REVISION,parentCommit:PARENT_COMMIT,parentSelectionSha256:PARENT_SELECTION_SHA,formalAllowed:false,humanReviewed:false,humanListeningPerformed:false,publishAllowed:false,
  counts:{originalNewQuestions:61,appendedRevisionQuestions:12,compatibleNewQuestions:73,activeNewQuestions:61,compatibleDailyQuestions:467,activeDailyQuestions:376,withPrior37CompatibleQuestions:504,withPrior37ActiveQuestions:413},
  oldToNewQuestions,oldToNewGroups,excludedOldUnitIds:oldToNewGroups.map(g=>g.oldUnitId),trackInheritance,keySequences:TARGET_KEYS,
  integration:'Append 12 identities to the existing 61 completion and 394 prior daily identities; retain all previous questions and track mappings for history. Replace only these four active groups and their plan references. Reuse three exact prior MP3s and add one newly assembled P3 track. No runtime option randomization.'}};
}

export async function loadAuRevisionInputs(root){
 const pins=[],read=async(name,digest)=>{const bytes=await readFile(path.join(root,name));if(digest)check(sha(bytes)===digest,'input pin '+name);pins.push({path:name,bytes:bytes.length,sha256:sha(bytes)});return JSON.parse(bytes);};
 const selection=await read(COMPLETION_ROOT+'/selection.json',PARENT_SELECTION_SHA);
 const materials=await read(selection.reviewPath,selection.reviewSha256);
 for(const item of materials.items){const b=await readFile(path.join(root,item.path));check(b.length===item.bytes&&sha(b)===item.sha256&&selection.inputs[item.path]===item.sha256,'parent member pin');}
 const questions=await read(COMPLETION_ROOT+'/new-questions.json'),tracks=await read(COMPLETION_ROOT+'/completed-tracks.json'),cueGroups=await read(COMPLETION_ROOT+'/sources/cue-groups.json');
 const review=await read(REVISION_ROOT+'/sources/review.json',REVIEW_SHA),audio=await read(REVISION_ROOT+'/sources/audio-delivery.json',AUDIO_SHA);
 for(const [name,ref]of [['assembly-report.json',audio.assemblyReport],['asr-report.json',audio.asrReport]])await read(REVISION_ROOT+'/sources/'+name,ref.sha256);
 return {inputs:{questions,tracks,cueGroups,review,audio},pins};
}

export async function buildAuRevision(root){
 const {inputs,pins}=await loadAuRevisionInputs(root),result=reviseAuCompletion(inputs),outputs=new Map();
 const add=(name,x)=>outputs.set(REVISION_ROOT+'/'+name,Buffer.isBuffer(x)?x:encode(x));
 add('new-questions.json',result.newQuestions);add('completed-tracks.json',{schemaVersion:1,revisionId:REVISION,humanReviewed:false,formalAllowed:false,publishAllowed:false,groups:result.newTracks});
 add('mapping.json',result.mapping);add('sources/revised-groups.json',{schemaVersion:1,revisionId:REVISION,humanReviewed:false,formalAllowed:false,publishAllowed:false,groups:result.sourceGroups});
 for(const name of ['review.json','audio-delivery.json','assembly-report.json','asr-report.json'])add('sources/'+name,await readFile(path.join(root,REVISION_ROOT,'sources',name)));
 const newAudio=await readFile(inputs.audio.output.path);check(newAudio.length===inputs.audio.output.bytes&&sha(newAudio)===inputs.audio.output.sha256,'new audio bytes');add('media/'+P3+'-r2.mp3',newAudio);
 const inherited=[];
 for(const row of result.newTracks.filter(r=>r.inheritedFromGroupId!==P3)){const b=await readFile(path.join(root,row.track.path));check(b.length===row.track.bytes&&sha(b)===row.track.sha256,'inherited audio bytes');inherited.push({path:row.track.path,bytes:b.length,sha256:sha(b),kind:'audio',inherited:true});}
 const materials={schemaVersion:1,revisionId:REVISION,formalAllowed:false,publicAllowed:false,publishAllowed:false,humanReviewed:false,humanReviewPerformed:false,humanListeningPerformed:false,
  scope:'Four immutable group revisions: nine Part4 option orders/Chinese explanations, and one Part3 line with a real replacement cue. AI review is not human approval.',
  inputs:pins,parent:{commit:PARENT_COMMIT,selectionPath:COMPLETION_ROOT+'/selection.json',selectionSha256:PARENT_SELECTION_SHA},
  items:[...[...outputs].map(([p,b])=>({path:p,bytes:b.length,sha256:sha(b),kind:p.endsWith('.mp3')?'audio':'text'})),...inherited]};
 check(materials.items.filter(x=>x.kind==='audio').length===4,'four actual audio assets');
 add('materials.json',materials);add('selection.json',{schemaVersion:1,revisionId:REVISION,reviewPath:REVISION_ROOT+'/materials.json',reviewSha256:sha(outputs.get(REVISION_ROOT+'/materials.json')),inputs:Object.fromEntries(materials.items.map(x=>[x.path,x.sha256]))});
 for(const [p,b]of outputs){await mkdir(path.dirname(path.join(root,p)),{recursive:true});await writeFile(path.join(root,p),b);}
 return {result,outputs,materials};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const root=fileURLToPath(new URL('../',import.meta.url));const {result,outputs,materials}=await buildAuRevision(root);
 console.log(JSON.stringify({revisionId:REVISION,filesWritten:outputs.size,materialMembers:materials.items.length,actualAudioAssets:4,addedAudioFiles:1,...result.mapping.counts,selectionSha256:sha(outputs.get(REVISION_ROOT+'/selection.json'))}));
}
