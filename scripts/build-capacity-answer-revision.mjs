import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const REVISION='cap01-answer-revision-20261203-r2';
export const REVISION_DIR='content/candidates/cap01-answer-revision-20261203';
export const ORIGINALS=[
 {name:'p6-p5.json',source:'content/candidates/reading-batch1-20261126/p6-p5.json',sha256:'5b05b0b78e50c3af19ade3cb2e1dfee14991236283bee68909a16b415bc37a5c'},
 {name:'p6-p5-supplement.json',source:'content/candidates/reading-batch1-20261126/p6-p5-supplement.json',sha256:'d2415df2da4c0b66921074754fa6563000e1e2d1cb1787a0ed0f78c041aebca3'},
 {name:'p4-supplement.json',source:'content/candidates/listening-batch1-20261126/p4-supplement.json',sha256:'d3b80ca4f0c8c47f366bfd308be57fa1f99c6c288141c1bb874460277e803fb7'},
];
export const BASE_FILES=[
 'content/candidates/cap01-reading-12w/questions.json',
 'content/candidates/cap01-reading-12w/schedule.json',
 'content/candidates/cap01-reading-12w/source.json',
 'content/candidates/cap01-listening-12w/questions.json',
 'content/candidates/cap01-listening-12w/schedule.json',
 'content/candidates/cap01-listening-12w/tracks.json',
];
const BASE_SHA256=[
 '7d16a15bfdbf286feb5bd571da061c49abfda4303a351a22513a0475cefa45fc',
 '8bb8ae3e29f8c13a09b1ac99cad6acf88077f53110c0d24a3c6c1282121b6c69',
 '99b4adba42830ebf54f3769fcb4c68a923526251e8db800dd936b4c7303a6124',
 'ea57e9b76c9055281160a10d6dd6673e4308999b1df623978b6faea62fcb07d9',
 '4d8364a57e8dabc7823c0cd2db68da78864ae7190b69bdd8e97dadbe147b8fd9',
 'b8f1557602c18123341ab1b639cb343ba3c5b549358529b40429966830f5eac1',
];
export const sha=b=>createHash('sha256').update(b).digest('hex');
export const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
export const version=q=>'practice-v1:'+sha(canonical(q));
const clone=x=>structuredClone(x);
const check=(condition,message)=>{if(!condition)throw Error('CAP answer revision: '+message);};
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const letter=i=>'ABCD'[i];
const selected=g=>(g.id.startsWith('rb1-p5-')&&Number(g.id.split('-')[2])>=9)||g.id.startsWith('rb2-p5-')||/^lb2-p4-(01|02|03|05|06|07|09|10|11)$/.test(g.id);

// A build-time, fixed revision only. No run-time answer/option randomization.
// Balanced bags are shuffled independently; reject short repeated blocks and
// duplicated Part 4 three-question keys before choosing the frozen sequence.
export function hasRepeatedBlock(keys){
 for(let p=1;p<=9;p++)for(let i=0;i+3*p<=keys.length;i++){
  const a=keys.slice(i,i+p).join('');
  if(a===keys.slice(i+p,i+2*p).join('')&&a===keys.slice(i+2*p,i+3*p).join(''))return true;
 }
 return false;
}
function targetKeys(name,count,prefix=[]){
 for(let trial=0;trial<10000;trial++){
  const keys=Array.from({length:count},(_,i)=>({key:i%4,rank:sha(`${REVISION}/${name}/${trial}/${i}`)}))
   .sort((a,b)=>cmp(a.rank,b.rank)).map(x=>x.key);
  if(hasRepeatedBlock([...prefix,...keys]))continue;
  if(name==='lb2-p4'&&new Set(Array.from({length:count/3},(_,i)=>keys.slice(i*3,i*3+3).join(''))).size!==count/3)continue;
  return {keys,trial};
 }
 throw Error('no non-periodic sequence');
}
function permutation(q,target){
 const wrong=[0,1,2,3].filter(i=>i!==q.correctIndex).sort((a,b)=>cmp(sha(`${REVISION}/${q.id}/${a}`),sha(`${REVISION}/${q.id}/${b}`)));
 const order=Array.from({length:4},(_,i)=>i===target?q.correctIndex:wrong.shift());
 if(order.every((v,i)=>v===i)){const i=order.map((_,i)=>i).filter(i=>i!==target);[order[i[0]],order[i[1]]]=[order[i[1]],order[i[0]]];}
 return order;
}
function relabel(text,oldToNew){
 return text.replace(/\b([Oo]ption|[Aa]nswer|[Cc]hoice)(\s+)([A-D])\b/g,(_,p,s,l)=>p+s+letter(oldToNew['ABCD'.indexOf(l)]))
  .replace(/(^|\n)([A-D])([：:、])/g,(_,p,l,s)=>p+letter(oldToNew['ABCD'.indexOf(l)])+s);
}
function replaceValues(value,mapping){
 if(typeof value==='string')return mapping.get(value)??value;
 if(Array.isArray(value))return value.map(x=>replaceValues(x,mapping));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,replaceValues(v,mapping)]));
 return value;
}

export function reviseCapacity({drafts,reading,readingSchedule,readingSource,listening,listeningSchedule,tracks}){
 const oldQuestions=[...clone(reading),...clone(listening)],oldById=new Map(oldQuestions.map(q=>[q.id,q]));
 check(oldQuestions.length===315&&oldById.size===315,'base 315 identity');
 const batches=[['rb1-p5',22,reading.filter(q=>/^rb1-p5-00[1-8]-q1$/.test(q.id)).map(q=>q.correctIndex)],['rb2-p5',30,[]],['lb2-p4',27,[]]];
 const keyPlans=Object.fromEntries(batches.map(([name,count,prefix])=>[name,targetKeys(name,count,prefix)]));
 const cursor=Object.fromEntries(batches.map(([name])=>[name,0])),mappings=[],groupMappings=[],rawGroups=new Map(),revisedDrafts=[];
 for(let f=0;f<drafts.length;f++){
  const draft=clone(drafts[f]),changed=[];
  for(const group of draft.groups){
   if(!selected(group))continue;
   const oldGroupId=group.id,newGroupId=oldGroupId+'-r2';
   const groupMap={oldGroupId,newGroupId,part:group.part,oldUnitId:`group:${group.part}:${oldGroupId}`,newUnitId:`group:${group.part}:${newGroupId}`,source:ORIGINALS[f].source,revisedSource:`${REVISION_DIR}/sources/${ORIGINALS[f].name}`};
   groupMappings.push(groupMap);group.id=newGroupId;
   for(const q of group.questions){
    const old=oldById.get(q.id);check(old&&canonical(old.options)===canonical(q.options)&&old.correctIndex===q.correctIndex,'draft/runtime mismatch '+q.id);
    const oldId=q.id,newId=newGroupId+oldId.slice(oldGroupId.length),batch=oldGroupId.slice(0,6);
    const target=keyPlans[batch].keys[cursor[batch]++],newToOld=permutation(q,target),oldToNew=[0,1,2,3].map(i=>newToOld.indexOf(i));
    const oldOptions=[...q.options],oldCorrectIndex=q.correctIndex;
    q.id=newId;q.groupId=newGroupId;q.options=newToOld.map(i=>oldOptions[i]);q.correctIndex=target;
    q.explanation=relabel(q.explanation,oldToNew);
    q.distractors=q.distractors.map(d=>({...d,optionIndex:oldToNew[d.optionIndex],reason:relabel(d.reason,oldToNew)})).sort((a,b)=>a.optionIndex-b.optionIndex);
    check(q.distractors.map(d=>d.optionIndex).join(',')===[0,1,2,3].filter(i=>i!==target).join(','),'distractor bijection '+newId);
    mappings.push({oldId,newId,oldGroupId,newGroupId,part:q.part,oldCorrectIndex,newCorrectIndex:target,correctText:oldOptions[oldCorrectIndex],newToOld,oldToNew,originalQuestionSha256:sha(canonical(old)),revisedSource:groupMap.revisedSource});
    changed.push({oldId,newId});
   }
   rawGroups.set(newGroupId,group);
  }
  draft.packId+='-answer-r2-20261203';
  draft.revision={id:REVISION,originalSource:ORIGINALS[f].source,originalSha256:ORIGINALS[f].sha256,changedQuestions:changed};
  revisedDrafts.push(draft);
 }
 check(mappings.length===79&&groupMappings.length===61,'revision membership');
 const byId=new Map(mappings.map(m=>[m.oldId,m])),byGroup=new Map(groupMappings.map(m=>[m.oldGroupId,m]));
 const replaceQuestion=q=>{
  const m=byId.get(q.id);if(!m)return clone(q);
  return {...clone(q),id:m.newId,groupId:m.newGroupId,options:m.newToOld.map(i=>q.options[i]),correctIndex:m.newCorrectIndex,explanation:relabel(q.explanation,m.oldToNew)};
 };
 const revisedReading=reading.map(replaceQuestion),revisedListening=listening.map(replaceQuestion);
 const activeQuestions=[...revisedReading,...revisedListening];
 const newQuestions=oldQuestions.filter(q=>byId.has(q.id)).map(replaceQuestion);
 const compatibleQuestions=[...oldQuestions,...newQuestions];
 const refs=new Map([...mappings.map(m=>[m.oldId,m.newId]),...groupMappings.map(m=>[m.oldGroupId,m.newGroupId])]);
 const activeReadingSource=replaceValues(readingSource,refs);
 activeReadingSource.revision={id:REVISION,sourceCommit:readingSource.sourceCommit,originalSource:'content/candidates/cap01-reading-12w/source.json'};
 activeReadingSource.standaloneCatalogVersion=version(revisedReading);
 for(const group of activeReadingSource.groups){const m=groupMappings.find(x=>x.newGroupId===group.id);if(m)group.sourcePath=m.revisedSource;}
 const activeTracks=clone(tracks),trackInheritance=[];
 for(let i=0;i<activeTracks.groups.length;i++){
  const original=tracks.groups[i],m=byGroup.get(original.id);if(!m)continue;
  check(original.track&&original.part===4,'only complete Part 4 tracks may inherit');
  check(original.track.cues.every(c=>!/^option-/.test(c.kind)),'spoken options cannot be rearranged without audio');
  const row=replaceValues(original,refs);row.sourcePath=m.revisedSource;
  row.inheritedFromGroupId=original.id;row.originalGroupSha256=original.groupSha256;
  row.groupSha256=sha(canonical(rawGroups.get(row.id)));
  activeTracks.groups[i]=row;
  trackInheritance.push({oldGroupId:original.id,newGroupId:row.id,originalSourcePath:'content/candidates/cap01-listening-12w/'+original.track.path,
   trackSha256:original.track.sha256,trackBytes:original.track.bytes,seconds:original.track.seconds,oldQuestionIds:[...original.questionIds],newQuestionIds:[...row.questionIds],
   reason:'Part 4 recording contains the unchanged talk and question prompts; no answer options are spoken. Cue IDs retain original recording identity; questionId/answerWindow references use revised IDs.'});
 }
 activeTracks.revision={id:REVISION,originalSource:'content/candidates/cap01-listening-12w/tracks.json',audioRegenerated:false};
 const ready=activeTracks.groups.filter(g=>g.track);
 const activeUnitIds=[...activeReadingSource.groups,...ready].map(g=>`group:${g.part}:${g.id}`);
 const compatibleTracks={schemaVersion:1,revisionId:REVISION,groups:[...clone(tracks.groups),...activeTracks.groups.filter(g=>g.inheritedFromGroupId)]};
 const contract={schemaVersion:1,revisionId:REVISION,formalAllowed:false,humanReviewed:false,publishAllowed:false,
  counts:{legacyDailyQuestions:oldQuestions.length,appendedRevisionQuestions:newQuestions.length,compatibleDailyQuestions:compatibleQuestions.length,activeDailyQuestions:activeQuestions.length,activeGroups:activeUnitIds.length},
  versions:{legacyDaily:version(oldQuestions),activeDaily:version(activeQuestions),compatibleDaily:version(compatibleQuestions)},
  activeUnitIds,excludedOldUnitIds:groupMappings.map(g=>g.oldUnitId),oldToNewQuestions:mappings,oldToNewGroups:groupMappings,trackInheritance,
  keyPlans:Object.fromEntries(Object.entries(keyPlans).map(([k,v])=>[k,{trial:v.trial,sequence:v.keys.map(letter).join('')}])) ,
  integration:'Append new-questions.json to the entire unchanged admitted catalogue. Use active-questions.json only for new daily lessons; retain legacy questions/groups/tracks for saved history and resume. These counts describe this revision, not final publishable capacity; later AU groups may be appended independently.'};
 return {revisedDrafts,contract,oldQuestions,newQuestions,activeQuestions,compatibleQuestions,revisedReading,revisedListening,
  readingSource:activeReadingSource,readingSchedule:replaceValues(readingSchedule,refs),listeningSchedule:replaceValues(listeningSchedule,refs),tracks:activeTracks,compatibleTracks};
}

export async function buildCapacityRevision(root){
 const outputs=new Map(),sourcePins=[];
 const read=async(file,pin)=>{const bytes=await readFile(path.join(root,file));if(pin)check(sha(bytes)===pin,'source pin '+file);sourcePins.push({path:file,sha256:sha(bytes),bytes:bytes.length});return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));};
 const drafts=await Promise.all(ORIGINALS.map(x=>read(`${REVISION_DIR}/originals/${x.name}`,x.sha256)));
 const [reading,readingSchedule,readingSource,listening,listeningSchedule,tracks]=await Promise.all(BASE_FILES.map((x,i)=>read(x,BASE_SHA256[i])));
 const result=reviseCapacity({drafts,reading,readingSchedule,readingSource,listening,listeningSchedule,tracks});
 const add=(name,value)=>outputs.set(`${REVISION_DIR}/${name}`,Buffer.from(JSON.stringify(value,null,2)+'\n'));
 result.revisedDrafts.forEach((d,i)=>add('sources/'+ORIGINALS[i].name,d));
 for(const [name,key] of Object.entries({'mapping.json':'contract','legacy-questions.json':'oldQuestions','new-questions.json':'newQuestions','active-questions.json':'activeQuestions','compatible-questions.json':'compatibleQuestions','reading-questions.json':'revisedReading','listening-questions.json':'revisedListening','reading-source.json':'readingSource','reading-schedule.json':'readingSchedule','listening-schedule.json':'listeningSchedule','listening-tracks.json':'tracks','compatible-listening-tracks.json':'compatibleTracks'}))add(name,result[key]);
 const originalReview=await read('docs/reviews/capacity-daily-20261202/materials.json','0fc0fd18bddf201454151f5103ce0855f1de5e5ac1150f08eab225a833fc60bd');
 const materials={schemaVersion:1,revisionId:REVISION,formalAllowed:false,publicAllowed:false,publishAllowed:false,humanReviewed:false,humanReviewPerformed:false,
  scope:'AI-assisted option-order revision. Original keys and texts retained under old IDs; no human/content-rights approval or audio regeneration.',
  inputs:sourcePins.sort((a,b)=>cmp(a.path,b.path)),items:[...outputs].map(([p,b])=>({path:p,bytes:b.length,sha256:sha(b)})),
  inheritedAudio:originalReview.items.filter(x=>/\.(mp3|wav)$/.test(x.path)),
  originalReview:{path:'docs/reviews/capacity-daily-20261202/materials.json',sha256:sourcePins.find(x=>x.path==='docs/reviews/capacity-daily-20261202/materials.json').sha256}};
 add('materials.json',materials);
 add('selection.json',{schemaVersion:1,revisionId:REVISION,reviewPath:`${REVISION_DIR}/materials.json`,reviewSha256:sha(outputs.get(`${REVISION_DIR}/materials.json`)),inputs:Object.fromEntries(materials.items.map(x=>[x.path,x.sha256]))});
 for(const [file,bytes] of outputs){await mkdir(path.dirname(path.join(root,file)),{recursive:true});await writeFile(path.join(root,file),bytes);}
 return {result,outputs};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const root=fileURLToPath(new URL('../',import.meta.url));
 const {result,outputs}=await buildCapacityRevision(root);
 console.log(JSON.stringify({revisionId:REVISION,files:outputs.size,...result.contract.counts,versions:result.contract.versions,keyPlans:result.contract.keyPlans}));
}
