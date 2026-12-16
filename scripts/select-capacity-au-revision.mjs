import {auditPublishedProjection} from './formal-publication.mjs';
import {createHash} from 'node:crypto';
import {auditProjection,runtimeIndexGates} from './public-materials-preflight.mjs';
import {COMPLETION_ROOT,canonical} from './build-capacity-au-completion.mjs';
import {REVISION,REVISION_ROOT,REVIEW_SHA,AUDIO_SHA,PARENT_SELECTION_SHA,reviseAuCompletion} from './build-capacity-au-revision.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>canonical(a)===canonical(b);
const check=(ok,message)=>{if(!ok)throw Error('Daily AU revision: '+message);};
const shaOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const file=name=>REVISION_ROOT+'/'+name;

export async function readCapacityAuRevision(io,selection,base,{channel='public-release',approvals=[]}={}){
 if(selection===undefined)return base;
 check(['public-release','isolated-build-test','audition-only'].includes(channel),'channel');
 check(selection?.schemaVersion===1&&selection.revisionId===REVISION&&selection.reviewPath===file('materials.json')&&shaOK(selection.reviewSha256)&&
  same(Object.keys(selection).sort(),['schemaVersion','revisionId','reviewPath','reviewSha256','inputs'].sort()),'selection');
 const bytes=await io.bytes(selection.reviewPath);check(hash(bytes)===selection.reviewSha256,'review changed');
 const review=JSON.parse(bytes),contents=new Map(),docs=new Map(),gates=runtimeIndexGates(review,selection.reviewPath);
 check(review.schemaVersion===1&&review.revisionId===REVISION&&review.items?.length===12&&review.inputs?.length===9,'inventory');
 check(new Set(review.items.map(x=>x.path)).size===12&&same(review.items.map(x=>x.path).sort(),Object.keys(selection.inputs).sort()),'selected inventory');
 for(const item of [...review.inputs,...review.items]){
  check(item.path.startsWith(COMPLETION_ROOT+'/')&&!item.path.split('/').some(s=>s==='..'||!s),'source path');
  const value=await io.bytes(item.path);check(shaOK(item.sha256)&&value.length===item.bytes&&hash(value)===item.sha256,'source changed '+item.path);
  if(Object.hasOwn(selection.inputs,item.path))check(selection.inputs[item.path]===item.sha256,'selected digest');
  contents.set(item.path,value);
  if(item.path.endsWith('.json')){const doc=JSON.parse(value);docs.set(item.path,doc);gates.push(...runtimeIndexGates(doc,item.path));}
 }
 check(hash(contents.get(file('sources/review.json')))===REVIEW_SHA&&hash(contents.get(file('sources/audio-delivery.json')))===AUDIO_SHA&&
  hash(contents.get(COMPLETION_ROOT+'/selection.json'))===PARENT_SELECTION_SHA,'fixed editorial/audio input');
 const original=docs.get(COMPLETION_ROOT+'/new-questions.json'),tracks=docs.get(COMPLETION_ROOT+'/completed-tracks.json');
 const existing=new Map(base.questions.map(q=>[q.id,q]));
 check(base.questions.length===455&&base.activeQuestionIds.length===376&&original.every(q=>same(existing.get(q.id),q)),'parent questions');
 const expected=reviseAuCompletion({questions:original,tracks,cueGroups:docs.get(COMPLETION_ROOT+'/sources/cue-groups.json'),
  review:docs.get(file('sources/review.json')),audio:docs.get(file('sources/audio-delivery.json'))});
 check(same(docs.get(file('new-questions.json')),expected.newQuestions)&&same(docs.get(file('mapping.json')),expected.mapping)&&
  same(docs.get(file('completed-tracks.json')).groups,expected.newTracks)&&same(docs.get(file('sources/revised-groups.json')).groups,expected.sourceGroups),'revision differs from fixed source transformation');
 const added=expected.newQuestions,byNew=new Map(added.map(q=>[q.id,q])),replacements=new Map(),refs=new Map();
 check(added.every(q=>!existing.has(q.id)),'duplicate identity');
 for(const pair of expected.mapping.oldToNewQuestions){
  const old=existing.get(pair.oldId);check(old&&hash(canonical(old))===pair.originalQuestionSha256,'old question changed');
  replacements.set(old.id,byNew.get(pair.newId));refs.set(old.id,pair.newId);
 }
 for(const pair of expected.mapping.oldToNewGroups){refs.set(pair.oldGroupId,pair.newGroupId);refs.set(pair.oldUnitId,pair.newUnitId);}
 const transform=value=>{
  if(typeof value==='string')return refs.get(value)??value;
  if(Array.isArray(value))return value.map(transform);
  if(value&&typeof value==='object'){
   if(replacements.has(value.id)&&Array.isArray(value.options)){check(same(value,existing.get(value.id)),'projected original question');return replacements.get(value.id);}
   return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,transform(child)]));
  }
  return value;
 };
 const assets=new Map(base.assets),freshTracks=[];
 for(const row of expected.newTracks){
  const audio=contents.get(row.track.path);check(audio&&audio.length===row.track.bytes&&hash(audio)===row.track.sha256,'audio bytes');
  const url='/audio/cap01-daily/'+row.track.sha256+'.mp3',name='resources/rawfile/web'+url;
  if(assets.has(name))check(assets.get(name).equals(audio),'inherited audio mismatch');else assets.set(name,audio);
  for(const id of row.questionIds)freshTracks.push({question:byNew.get(id),track:{url,sourceId:'daily-audio:'+row.track.sha256}});
 }
 check(assets.size===base.assets.size+1&&freshTracks.length===12,'one new recording');
 const input={...transform(base.input),tracks:[...base.input.tracks,...freshTracks]};
 check(!gates.some(g=>g.field==='hold'||g.field==='knownAssetSha256Hold'),'held material');
 // Reused recordings retain separate base/revision declarations. Their output
 // URL and bytes stay identical; an audit member identifies its exact use.
 const auditRecords=review.items.map(item=>({...item,path:item.path+'#'+REVISION,gates}));
 const auditContents=new Map(review.items.map(item=>[item.path+'#'+REVISION,contents.get(item.path)]));
 if(channel!=='audition-only'){
  const result=await auditPublishedProjection({io,channel,records:auditRecords,approvals,readAsset:row=>auditContents.get(row.path),readEvidence:path=>io.bytes(path)});
  check(result.materialsGate==='PASS','materialsGate '+result.materialsGate);
 }
 return {...base,records:[...(base.records||[]),...auditRecords],recordContents:new Map([...(base.recordContents||[]),...auditContents]),input,assets,questions:[...base.questions,...added],activeQuestionIds:base.activeQuestionIds.map(id=>refs.get(id)??id),
  attributions:[...base.attributions,'四组日课修订：九题固定选项次序及中文解析、一句对话与对应真实录音；旧题版保留。']};
}
