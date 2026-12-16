import {auditPublishedProjection} from './formal-publication.mjs';
import {createHash} from 'node:crypto';
import {auditProjection,createSourceReader,runtimeIndexGates} from './public-materials-preflight.mjs';

export const DAILY_REVIEW='docs/reviews/capacity-daily-20261202/materials.json';
export const DAILY_FILES=['content/candidates/cap01-reading-12w/questions.json','content/candidates/cap01-reading-12w/schedule.json',
  'content/candidates/cap01-reading-12w/source.json','content/candidates/cap01-listening-12w/questions.json',
  'content/candidates/cap01-listening-12w/schedule.json','content/candidates/cap01-listening-12w/tracks.json'];
export const EMPTY_DAILY={reading:null,listening:null,tracks:[]};
const hash=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const check=(ok,message)=>{if(!ok)throw Error('Daily course selection: '+message);};
const hashOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const web='resources/rawfile/web/';
const planNames={balanced:'均衡',listeningWeak:'听力较弱',readingWeak:'阅读较弱'};
const dayNames={Monday:'周一',Tuesday:'周二',Wednesday:'周三',Thursday:'周四',Friday:'周五',Weekend:'周末'};

export async function readCapacityDailyInputs(io,selection,{channel='public-release',approvals=[]}={}){
  check(['public-release','isolated-build-test','audition-only'].includes(channel),'unknown channel');
  if(selection===undefined)return {input:EMPTY_DAILY,questions:[],assets:new Map(),attributions:[]};
  check(selection&&Object.keys(selection).sort().join(',')==='inputs,reviewSha256'&&hashOK(selection.reviewSha256)&&
    selection.inputs&&Object.keys(selection.inputs).sort().join('\n')===[...DAILY_FILES].sort().join('\n')&&Object.values(selection.inputs).every(hashOK),'exact input and review pins required');
  const reviewBytes=await io.bytes(DAILY_REVIEW);check(hash(reviewBytes)===selection.reviewSha256,'review changed');
  const review=JSON.parse(reviewBytes),contents=new Map(),records=[],assets=new Map();
  check(review.schemaVersion===1&&review.sourceCommit==='2234635c1af224c85bcbf485b9aee7a55b5f6331'&&Array.isArray(review.items),'review identity');
  const inventory=new Map(review.items.map(row=>[row.path,row]));
  check(inventory.size===55&&inventory.size===review.items.length,'review inventory');
  const gates=runtimeIndexGates(review,DAILY_REVIEW);
  async function read(file,kind){
    const row=inventory.get(file);check(row&&hashOK(row.sha256)&&Number.isSafeInteger(row.bytes),'unreviewed member');
    const bytes=await io.bytes(file);check(bytes.length===row.bytes&&hash(bytes)===row.sha256,'member changed '+file);
    if(selection.inputs[file])check(hash(bytes)===selection.inputs[file],'selected input changed '+file);
    contents.set(file,bytes);records.push({path:file,kind,sha256:hash(bytes),gates:[...gates]});return bytes;
  }
  const [reading,readingSchedule,readingSource,listening,listeningSchedule,tracks]=await Promise.all(DAILY_FILES.map(async file=>JSON.parse(await read(file,'text'))));
  check(reading.length===220&&listening.length===95&&tracks.groups.length===84&&readingSource.groups.length===100,'fixed candidate counts');
  gates.push(...runtimeIndexGates(readingSource,DAILY_FILES[2]),...runtimeIndexGates(tracks,DAILY_FILES[5]));
  check(!gates.some(g=>g.field==='hold'||g.field==='knownAssetSha256Hold'),'held material');
  const questions=[...reading,...listening],byQuestion=new Map(questions.map(q=>[q.id,q]));
  check(byQuestion.size===315,'duplicate question');
  const mapped=new Set();
  function group(row,collection){
    check(typeof row.id==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(row.id)&&Array.isArray(row.questionIds)&&row.questionIds.length>0,'group identity');
    const qs=row.questionIds.map(id=>{const q=byQuestion.get(id);check(q&&q.groupId===row.id&&q.part===row.part&&!mapped.has(id),'group question mismatch');mapped.add(id);return q;});
    return {id:row.id,part:row.part,label:row.title,groupCount:1,origin:{kind:'material',collection,unitId:`group:${row.part}:${row.id}`},questions:qs};
  }
  const readingGroups=readingSource.groups.map(row=>group(row,'cap01-reading-12w'));
  const listeningGroups=[],trackRows=[],missing=new Map();
  for(const row of tracks.groups){
    if(!row.track){
      check(row.status==='INCOMPLETE_NEEDS_AU'&&row.missingAudioCueIds?.length>0&&row.questionIds.every(id=>!byQuestion.has(id)),'incomplete group');
      missing.set(row.id,{id:row.id,label:row.title,part:row.part,questionCount:row.questionIds.length});continue;
    }
    const track=row.track,match=/^media\/([A-Za-z0-9-]+)\.(mp3|wav)$/.exec(track.path);
    check(match&&match[1]===row.id&&hashOK(track.sha256)&&Number.isFinite(track.seconds)&&track.seconds>0,'track identity');
    const file='content/candidates/cap01-listening-12w/'+track.path,bytes=await read(file,'audio');
    check(hash(bytes)===track.sha256&&bytes.length===track.bytes,'track digest');
    check(track.cues.every(c=>Number.isFinite(c.fromSecond)&&Number.isFinite(c.toSecond)&&c.fromSecond>=0&&c.toSecond>=c.fromSecond&&c.toSecond<=track.seconds+.00001),'cue bounds');
    check(track.answerWindows.every(w=>row.questionIds.includes(w.questionId)&&w.fromSecond>=0&&w.toSecond>w.fromSecond&&w.toSecond<=track.seconds+.00001),'answer windows');
    const url='/audio/cap01-daily/'+track.sha256+'.'+match[2];
    check(!assets.has(web+url.slice(1)),'duplicate recording');assets.set(web+url.slice(1),bytes);
    const item=group(row,'cap01-listening-12w');listeningGroups.push(item);
    item.questions.forEach(question=>trackRows.push({question,track:{url,sourceId:'daily-audio:'+track.sha256}}));
  }
  check(mapped.size===315&&listeningGroups.length===49&&missing.size===35&&contents.size===inventory.size,'complete candidate membership');
  // Gate values come from the exact source inventory, even in qualification.
  for(const record of records)record.gates=[...gates];
  if(channel!=='audition-only'){
    const result=await auditPublishedProjection({io,channel,records,approvals,readAsset:r=>contents.get(r.path),readEvidence:file=>{
      check(typeof file==='string'&&/^(docs|content|art)\/[\w./-]+\.(json|md|txt)$/.test(file)&&!file.split('/').includes('..'),'review evidence path');return io.bytes(file);
    }});
    check(result.materialsGate==='PASS','materialsGate '+result.materialsGate);
  }
  function course(groups,schedule,subject){
    const byGroup=new Map(groups.map(row=>[row.id,row]));check(byGroup.size===groups.length,'duplicate group');
    check(Object.keys(schedule).sort().join(',')===Object.keys(planNames).sort().join(','),'plans');
    const plans=Object.entries(planNames).map(([id,name])=>({id,name,weeks:schedule[id].map(({week,...row})=>({week,
      slots:row[subject==='阅读'?'readingDays':'listeningDays'].map(({day,unitIds})=>{
        check(dayNames[day]&&Array.isArray(unitIds)&&new Set(unitIds).size===unitIds.length,'slot');
        check(unitIds.every(g=>byGroup.has(g)||subject==='听力'&&missing.has(g)),'unselected slot group');
        const ready=unitIds.filter(g=>byGroup.has(g)).map(g=>byGroup.get(g));
        return {day,name:dayNames[day],groups:ready,...(subject==='听力'?{missing:unitIds.filter(g=>missing.has(g)).map(g=>missing.get(g))}:{}),
          task:ready.length?{label:`${name} · 第 ${week} 周${dayNames[day]}${subject}`,origin:{kind:'daily',collection:(subject==='阅读'?'cap01-reading-12w:':'cap01-listening-12w:')+id,day:`${week}-${day}`},groupCount:ready.length,questions:ready.flatMap(g=>g.questions)}:null};
      })
    }))}));
    return {plans,groups,attribution:(subject==='阅读'?readingSource:tracks).provenance.attribution};
  }
  const input={reading:course(readingGroups,readingSchedule,'阅读'),listening:course(listeningGroups,listeningSchedule,'听力'),tracks:trackRows};
  return {input,questions,assets,records,recordContents:contents,attributions:channel==='audition-only'?['日课题文与录音：原固定候选 2234635；逐项来源见审阅清单，当前仅供本机审读试听。']:[...new Set(approvals.filter(a=>contents.has(a.path)).map(a=>a.rights.source))]};
}
export async function selectCapacityDailyInputs(root,selection,options){return readCapacityDailyInputs(await createSourceReader(root),selection,options);}

// The service can append this exact immutable catalogue to its admitted history;
// neither the 325/640 private catalogue nor a client-reported grade is substituted.
export function appendDailyQuestions(base,extra){
  const byId=new Map(base.map(q=>[q.id,q])),questions=[...base];
  check(byId.size===base.length,'duplicate base question');
  for(const q of extra){const previous=byId.get(q.id);if(previous)check(canonical(previous)===canonical(q),'conflicting selected question');else{byId.set(q.id,q);questions.push(q);}}
  return {questions,catalogVersion:'practice-v1:'+hash(canonical(questions)),previousCatalogVersion:'practice-v1:'+hash(canonical(base))};
}
