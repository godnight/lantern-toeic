import {auditPublishedProjection} from './formal-publication.mjs';
import {createHash} from 'node:crypto';
import {auditProjection,runtimeIndexGates} from './public-materials-preflight.mjs';

export const CAP_AU_ROOT='content/candidates/cap01-au-completion-20261203';
const ID='cap01-au-completion-20261203-r1';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const same=(a,b)=>canonical(a)===canonical(b);
const check=(ok,message)=>{if(!ok)throw Error('Daily AU completion: '+message);};
const shaOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const file=name=>CAP_AU_ROOT+'/'+name;

// Fill the original missing groups after applying any immutable answer revision.
// Existing questions, audio mappings, completed facts and revision IDs are not
// reconstructed from the older source bundle.
export async function readCapacityAuCompletion(io,selection,base,{channel='public-release',approvals=[]}={}){
 if(selection===undefined)return base;
 check(['public-release','isolated-build-test','audition-only'].includes(channel),'channel');
 check(selection?.schemaVersion===1&&selection.completionId===ID&&selection.reviewPath===file('materials.json')&&shaOK(selection.reviewSha256)&&
  same(Object.keys(selection).sort(),['schemaVersion','completionId','reviewPath','reviewSha256','inputs'].sort()),'selection');
 const reviewBytes=await io.bytes(selection.reviewPath);check(hash(reviewBytes)===selection.reviewSha256,'review changed');
 const review=JSON.parse(reviewBytes),contents=new Map(),gates=runtimeIndexGates(review,selection.reviewPath);
 check(review.schemaVersion===1&&review.completionId===ID&&Array.isArray(review.items)&&review.items.length===46,'review identity');
 check(new Set(review.items.map(x=>x.path)).size===46&&same(review.items.map(x=>x.path).sort(),Object.keys(selection.inputs).sort()),'member set');
 for(const item of review.items){
  check(item.path.startsWith(CAP_AU_ROOT+'/')&&!item.path.split('/').some(x=>x==='..'||!x)&&['text','audio'].includes(item.kind),'member path');
  const bytes=await io.bytes(item.path);
  check(shaOK(item.sha256)&&hash(bytes)===item.sha256&&bytes.length===item.bytes&&selection.inputs[item.path]===item.sha256,'member changed '+item.path);
  contents.set(item.path,bytes);
  if(item.kind==='text')gates.push(...runtimeIndexGates(JSON.parse(bytes),item.path));
 }
 const doc=name=>{const bytes=contents.get(file(name));check(bytes,'missing '+name);return JSON.parse(bytes);};
 const completion=doc('completion.json'),added=doc('new-questions.json'),tracks=doc('completed-tracks.json');
 check(completion.completionId===ID&&tracks.completionId===ID&&added.length===61&&tracks.groups.length===35,'completion identity');
 check(same(review.baseInputs.map(x=>[x.path,x.sha256]).sort(),Object.entries(completion.baseInputs).sort()),'base input set');
 const baseDocs=new Map();
 for(const [path,digest]of Object.entries(completion.baseInputs)){
  check(/^content\/candidates\/cap01-listening-12w\/(questions|schedule|tracks)\.json$/.test(path)&&shaOK(digest),'base path');
  const bytes=await io.bytes(path);check(hash(bytes)===digest,'base changed '+path);baseDocs.set(path.split('/').at(-1),JSON.parse(bytes));
 }
 check(baseDocs.size===3&&base.input.listening?.groups.length===49,'original course');
 const originalTracks=baseDocs.get('tracks.json'),schedule=baseDocs.get('schedule.json');
 const missing=originalTracks.groups.filter(row=>!row.track),byId=new Map(base.questions.map(q=>[q.id,q]));
 check(originalTracks.groups.length===84&&missing.length===35&&baseDocs.get('questions.json').every(q=>same(byId.get(q.id),q)),'original questions retained');
 check(same(completion.addedGroupIds,missing.map(row=>row.id))&&same(completion.originalGroupOrder,originalTracks.groups.map(row=>row.id))&&
  same(completion.inheritedGroupIds,originalTracks.groups.filter(row=>row.track).map(row=>row.id)),'original group order');
 check(same(added.map(q=>q.id),completion.addedQuestionIds)&&new Set(added.map(q=>q.id)).size===61&&added.every(q=>!byId.has(q.id)),'new question identity');
 const fresh=new Map(added.map(q=>[q.id,q])),newGroups=new Map(),newTrackRows=[],assets=new Map(base.assets);
 check(same(tracks.groups.map(g=>g.id),completion.addedGroupIds),'completed groups');
 for(const row of tracks.groups){
  const original=missing.find(g=>g.id===row.id),track=row.track;
  check(original&&row.part===original.part&&row.title===original.title&&same(row.questionIds,original.questionIds),'group identity');
  check(track&&track.path==='media/'+row.id+'.mp3'&&shaOK(track.sha256)&&Number.isFinite(track.seconds)&&track.seconds>0&&
   track.sampleRateHz===24000&&Number.isSafeInteger(track.frames)&&Math.abs(track.frames/24000-track.seconds)<1e-6,'track timing');
  const bytes=contents.get(file(track.path));check(bytes&&bytes.length===track.bytes&&hash(bytes)===track.sha256,'track bytes');
  check(Array.isArray(track.cues)&&track.cues.length>0&&track.cues.every(c=>c.fromSecond>=0&&c.toSecond>c.fromSecond&&c.toSecond<=track.seconds+1e-6),'cue bounds');
  check(Array.isArray(track.answerWindows)&&same(track.answerWindows.map(w=>w.questionId),row.questionIds)&&track.answerWindows.every(w=>w.fromSecond>=0&&w.toSecond>w.fromSecond&&w.toSecond<=track.seconds+1e-6),'answer windows');
  const questions=row.questionIds.map(id=>{const q=fresh.get(id);check(q&&q.groupId===row.id&&q.part===row.part,'group questions');return q;});
  const group={id:row.id,part:row.part,label:row.title,groupCount:1,origin:{kind:'material',collection:'cap01-listening-12w',unitId:`group:${row.part}:${row.id}`},questions};
  newGroups.set(row.id,group);
  const url='/audio/cap01-daily/'+track.sha256+'.mp3',target='resources/rawfile/web'+url;
  check(!assets.has(target),'duplicate audio');assets.set(target,bytes);
  questions.forEach(question=>newTrackRows.push({question,track:{url,sourceId:'daily-audio:'+track.sha256}}));
 }
 check(newTrackRows.length===61&&new Set(newTrackRows.map(x=>x.question.id)).size===61,'question coverage');
 const current=new Map(base.input.listening.groups.map(g=>[g.id,g]));
 const groupFor=id=>newGroups.get(id)||current.get(id)||current.get(id+'-r2');
 const groups=completion.originalGroupOrder.map(id=>{const group=groupFor(id);check(group,'missing current group '+id);return group;});
 check(new Set(groups.map(g=>g.id)).size===84,'active groups');
 const plans=base.input.listening.plans.map(plan=>({...plan,weeks:plan.weeks.map(week=>({...week,slots:week.slots.map(slot=>{
  const original=schedule[plan.id]?.find(w=>w.week===week.week)?.listeningDays.find(d=>d.day===slot.day);
  check(original,'schedule slot');
  const ready=original.unitIds.map(groupFor);check(ready.every(Boolean),'slot groups');
  check(same(slot.groups,original.unitIds.filter(id=>!newGroups.has(id)).map(groupFor))&&same(slot.missing.map(g=>g.id),original.unitIds.filter(id=>newGroups.has(id))),'original slot changed');
  return {...slot,groups:ready,missing:[],task:ready.length?{
   ...(slot.task||{label:`${plan.name} · 第 ${week.week} 周${slot.name}听力`,origin:{kind:'daily',collection:'cap01-listening-12w:'+plan.id,day:`${week.week}-${slot.day}`}}),
   groupCount:ready.length,questions:ready.flatMap(g=>g.questions),
  }:null};
 })}))}));
 check(!gates.some(g=>g.field==='hold'||g.field==='knownAssetSha256Hold'),'held material');
 if(channel!=='audition-only'){
  const result=await auditPublishedProjection({io,channel,records:review.items.map(item=>({...item,gates})),approvals,
   readAsset:row=>contents.get(row.path),readEvidence:path=>io.bytes(path)});
  check(result.materialsGate==='PASS','materialsGate '+result.materialsGate);
 }
 return {...base,records:[...(base.records||[]),...review.items.map(item=>({...item,gates}))],recordContents:new Map([...(base.recordContents||[]),...contents]),questions:[...base.questions,...added],activeQuestionIds:[...(base.activeQuestionIds||base.questions.map(q=>q.id)),...added.map(q=>q.id)],assets,
  input:{...base.input,listening:{...base.input.listening,groups,plans},tracks:[...base.input.tracks,...newTrackRows]},
  attributions:[...base.attributions,channel==='audition-only'?'日课澳音补齐：沿原题身份和课表增加 35 组完整音轨；逐轨听审与正式内容审核待完成。':'日课澳音：沿原题身份与课表收录 35 组完整音轨，合成声音来源见声音署名。']};
}
