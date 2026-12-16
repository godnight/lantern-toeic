import {auditPublishedProjection} from './formal-publication.mjs';
import {createHash} from 'node:crypto';
import {auditProjection,runtimeIndexGates} from './public-materials-preflight.mjs';

export const CAP_REVISION_ROOT='content/candidates/cap01-answer-revision-20261203';
const REVISION='cap01-answer-revision-20261203-r2';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const same=(a,b)=>canonical(a)===canonical(b);
const check=(ok,message)=>{if(!ok)throw Error('Daily answer revision: '+message);};
const names=['mapping.json','legacy-questions.json','new-questions.json','active-questions.json','compatible-questions.json',
 'reading-questions.json','listening-questions.json','reading-source.json','reading-schedule.json','listening-schedule.json',
 'listening-tracks.json','compatible-listening-tracks.json','sources/p6-p5.json','sources/p6-p5-supplement.json','sources/p4-supplement.json'];
const file=name=>CAP_REVISION_ROOT+'/'+name;
const hashOK=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function relabel(text,oldToNew){
 return text.replace(/\b([Oo]ption|[Aa]nswer|[Cc]hoice)(\s+)([A-D])\b/g,(_,p,s,l)=>p+s+'ABCD'[oldToNew['ABCD'.indexOf(l)]])
  .replace(/(^|\n)([A-D])([：:、])/g,(_,p,l,s)=>p+'ABCD'[oldToNew['ABCD'.indexOf(l)]]+s);
}

// The original selection is read first, including all its audio and approval
// checks. Revisions append immutable identities; only new-lesson projections
// switch. Historical tracks remain accessible to old sessions and reviews.
export async function readCapacityAnswerRevision(io,selection,base,{channel='public-release',approvals=[]}={}){
 if(selection===undefined)return base;
 check(['public-release','isolated-build-test','audition-only'].includes(channel),'channel');
 check(selection?.schemaVersion===1&&selection.revisionId===REVISION&&selection.reviewPath===file('materials.json')&&
  hashOK(selection.reviewSha256)&&same(Object.keys(selection).sort(),['schemaVersion','revisionId','reviewPath','reviewSha256','inputs'].sort()),'selection');
 const reviewBytes=await io.bytes(selection.reviewPath);check(hash(reviewBytes)===selection.reviewSha256,'review changed');
 const review=JSON.parse(reviewBytes),contents=new Map(),docs=new Map();
 check(review.schemaVersion===1&&review.revisionId===REVISION&&Array.isArray(review.items)&&Array.isArray(review.inputs),'review identity');
 check(same(review.items.map(x=>x.path).sort(),names.map(file).sort())&&same(Object.keys(selection.inputs).sort(),names.map(file).sort()),'member set');
 for(const item of review.items){
  const bytes=await io.bytes(item.path);
  check(hashOK(item.sha256)&&hash(bytes)===item.sha256&&bytes.length===item.bytes&&selection.inputs[item.path]===item.sha256,'member changed '+item.path);
  contents.set(item.path,bytes);docs.set(item.path.slice(CAP_REVISION_ROOT.length+1),JSON.parse(bytes));
 }
 for(const source of review.inputs){
  check(typeof source.path==='string'&&/^(content\/candidates\/|docs\/reviews\/capacity-daily-20261202\/)/.test(source.path)&&source.path.endsWith('.json'),'source path');
  const bytes=await io.bytes(source.path);check(hash(bytes)===source.sha256&&bytes.length===source.bytes,'source changed '+source.path);
 }
 const contract=docs.get('mapping.json'),legacy=docs.get('legacy-questions.json'),added=docs.get('new-questions.json');
 check(same(legacy,base.questions)&&legacy.length===315&&added.length===79,'legacy catalogue changed');
 check(contract.revisionId===REVISION&&Array.isArray(contract.oldToNewQuestions)&&contract.oldToNewQuestions.length===79,'mapping');
 const originals=new Map(legacy.map(q=>[q.id,q])),fresh=new Map(added.map(q=>[q.id,q])),replacements=new Map(),refs=new Map();
 check(fresh.size===79&&added.every(q=>!originals.has(q.id)),'new identities');
 for(const row of contract.oldToNewQuestions){
  const old=originals.get(row.oldId),next=fresh.get(row.newId);
  check(old&&next&&!replacements.has(row.oldId)&&row.originalQuestionSha256===hash(canonical(old)),'original question');
  check(Array.isArray(row.newToOld)&&same([...row.newToOld].sort(),[0,1,2,3])&&same(row.oldToNew,[0,1,2,3].map(i=>row.newToOld.indexOf(i))),'option permutation');
  const correct=row.newToOld.indexOf(old.correctIndex);
  check(row.oldGroupId===old.groupId&&row.newGroupId===old.groupId+'-r2'&&row.newId===row.newGroupId+row.oldId.slice(old.groupId.length)&&
   row.oldCorrectIndex===old.correctIndex&&row.newCorrectIndex===correct&&row.correctText===old.options[old.correctIndex],'answer identity');
  const expected={...old,id:row.newId,groupId:row.newGroupId,options:row.newToOld.map(i=>old.options[i]),correctIndex:correct,explanation:relabel(old.explanation,row.oldToNew)};
  check(same(next,expected),'revised question changed beyond option order');
  replacements.set(old.id,next);refs.set(old.id,next.id);refs.set(old.groupId,next.groupId);
  refs.set(`group:${old.part}:${old.groupId}`,`group:${old.part}:${next.groupId}`);
 }
 const active=legacy.map(q=>replacements.get(q.id)||q),compatible=[...legacy,...added];
 check(same(docs.get('active-questions.json'),active)&&same(docs.get('compatible-questions.json'),compatible),'active/compatible membership');
 check(same(docs.get('reading-questions.json'),active.slice(0,220))&&same(docs.get('listening-questions.json'),active.slice(220)),'subject membership');
 for(const [key,value]of Object.entries({legacyDaily:legacy,activeDaily:active,compatibleDaily:compatible}))
  check(contract.versions[key]==='practice-v1:'+hash(canonical(value)),'catalogue digest');
 const transform=value=>{
  if(typeof value==='string')return refs.get(value)??value;
  if(Array.isArray(value))return value.map(transform);
  if(value&&typeof value==='object'){
   if(originals.has(value.id)&&Array.isArray(value.options)){check(same(value,originals.get(value.id)),'projected original question');return replacements.get(value.id)||value;}
   return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,transform(child)]));
  }
  return value;
 };
 const input=transform(base.input);
 input.tracks.push(...base.input.tracks.filter(row=>replacements.has(row.question.id)));
 check(input.tracks.length===122&&new Set(input.tracks.map(row=>row.question.id)).size===122,'historical audio mapping');
 const gates=runtimeIndexGates(review,selection.reviewPath);
 for(const [name,doc]of docs)gates.push(...runtimeIndexGates(doc,file(name)));
 check(!gates.some(g=>g.field==='hold'||g.field==='knownAssetSha256Hold'),'held material');
 if(channel!=='audition-only'){
  const audit=await auditPublishedProjection({io,channel,records:[...contents].map(([path,bytes])=>({path,kind:'text',sha256:hash(bytes),gates})),approvals,
   readAsset:row=>contents.get(row.path),readEvidence:path=>io.bytes(path)});
  check(audit.materialsGate==='PASS','materialsGate '+audit.materialsGate);
 }
 return {...base,records:[...(base.records||[]),...[...contents].map(([path,bytes])=>({path,kind:'text',sha256:hash(bytes),gates}))],recordContents:new Map([...(base.recordContents||[]),...contents]),input,questions:compatible,previousQuestions:legacy,activeQuestionIds:active.map(q=>q.id),
  attributions:[...base.attributions,channel==='audition-only'?'日课选项修订：保留旧题和原录音，修订题使用新身份；正式内容审核待完成。':'日课选项与解析按原作者许可修订，历史题与录音保留。']};
}
