import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {loadAuRevisionInputs,reviseAuCompletion,REVISION_ROOT,TARGET_KEYS} from '../scripts/build-capacity-au-revision.mjs';
import {sha,canonical} from '../scripts/build-capacity-au-completion.mjs';
import {auditProjection,runtimeIndexGates} from '../scripts/public-materials-preflight.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),{inputs}=await loadAuRevisionInputs(root),result=reviseAuCompletion(inputs);
const json=async p=>JSON.parse(await readFile(path.join(root,p))),plain=x=>JSON.parse(JSON.stringify(x)),copy=()=>structuredClone(inputs);

test('12 new immutable identities preserve all original question fields except the accepted changes',()=>{
 const before=canonical(inputs);reviseAuCompletion(inputs);assert.equal(canonical(inputs),before);
 assert.equal(result.newQuestions.length,12);assert.equal(result.newTracks.length,4);
 for(const m of result.mapping.oldToNewQuestions){
  const old=inputs.questions.find(q=>q.id===m.oldId),next=result.newQuestions.find(q=>q.id===m.newId);
  assert.equal(m.originalQuestionSha256,sha(canonical(old)));assert.equal(m.revisedQuestionSha256,sha(canonical(next)));
  assert.equal(old.options[old.correctIndex],next.options[next.correctIndex]);assert.equal(m.correctText,next.options[next.correctIndex]);
  assert.deepEqual(m.newToOld.map(i=>old.options[i]),next.options);assert.deepEqual(m.oldToNew.map(i=>next.options[i]),old.options);
  for(const field of ['part','title','prompt','evidence','skill','difficulty'])assert.deepEqual(next[field],old[field]);
  assert.equal(next.groupId,m.newGroupId);assert.equal(m.newId,m.newGroupId+old.id.slice(old.groupId.length));
 }
 for(const [id,keys]of Object.entries(TARGET_KEYS))assert.equal(result.newQuestions.filter(q=>q.groupId===id+'-r2').map(q=>'ABCD'[q.correctIndex]).join(''),keys);
 const chinese=inputs.review.issues.find(x=>x.id==='P4_CHINESE_EXPLANATIONS_MISSING').suggestedChinese;
 for(const q of result.newQuestions.filter(q=>q.part===4)){const m=result.mapping.oldToNewQuestions.find(m=>m.newId===q.id);assert.equal(q.explanation,chinese[m.oldId]);}
});

test('three Part4 recordings are inherited unchanged and contain only body plus unchanged prompts',async()=>{
 for(const row of result.newTracks.filter(g=>g.part===4)){
  const old=inputs.tracks.groups.find(g=>g.id===row.inheritedFromGroupId),qmap=new Map(result.mapping.oldToNewQuestions.map(m=>[m.oldId,m.newId]));
  assert.equal(row.track.sha256,old.track.sha256);assert.equal(row.track.bytes,old.track.bytes);assert.equal(row.track.seconds,old.track.seconds);
  assert.deepEqual(row.track.cues,old.track.cues.map(c=>({...c,questionId:c.questionId?qmap.get(c.questionId):c.questionId})));
  assert.deepEqual(row.track.answerWindows,old.track.answerWindows.map(w=>({...w,questionId:qmap.get(w.questionId)})));
  const bytes=await readFile(path.join(root,row.track.path));assert.equal(sha(bytes),old.track.sha256);
  const source=result.sourceGroups.find(g=>g.id===row.id);assert.equal(source.cues.filter(c=>c.kind==='body').length,1);assert.equal(source.cues.filter(c=>c.kind==='prompt').length,3);
 }
});

test('Part3 uses exactly one new real cue and preserves eight prior recordings and complete response windows',async()=>{
 const row=result.newTracks.find(g=>g.part===3),old=inputs.tracks.groups.find(g=>g.id===row.inheritedFromGroupId),editorial=inputs.review.issues.find(x=>x.id==='P3_10_PAGE_REFERENCE_LOGIC');
 assert.notEqual(row.track.sha256,old.track.sha256);assert.equal(row.track.frames,2220120);assert.equal(row.track.seconds,92.505);
 assert.equal(sha(await readFile(path.join(root,row.track.path))),inputs.audio.output.sha256);
 for(const cue of row.track.cues){
  const previous=old.track.cues.find(c=>c.id===cue.id);
  if(cue.id.endsWith('-t03')){assert.equal(cue.textSha256,sha(editorial.suggestion));assert.notEqual(cue.sourceSha256,previous.sourceSha256);}
  else{assert.equal(cue.sourceSha256,previous.sourceSha256);assert.equal(cue.pcmSha256,previous.pcmSha256);assert.equal(cue.endFrame-cue.startFrame,previous.endFrame-previous.startFrame);}
 }
 assert(row.track.answerWindows.every(w=>w.endFrame-w.startFrame===120000));assert.equal(row.track.answerWindows.at(-1).endFrame,row.track.frames);
 for(const q of result.newQuestions.filter(q=>q.part===3)){assert.equal(q.transcript.includes(editorial.original),false);assert(q.transcript.includes(editorial.suggestion));assert(q.evidence.split('\n').every(e=>q.transcript.includes(e)));}
 assert.equal(result.newQuestions.find(q=>q.id==='lb2-p3-10-r2-q2').explanation,'新答题纸只按题号对应答案，不再使用册页引用，避免混淆。');
});

test('spoken options or changed spoken prompts cannot silently reuse old Part4 audio',()=>{
 for(const mutate of [c=>c.kind='option-a',c=>c.spokenText+=' Different.']){
  const x=copy();mutate(x.cueGroups.groups.find(g=>g.groupId==='lb2-p4-04').document.cues[1]);
  assert.throws(()=>reviseAuCompletion(x),/spoken options|question-only narration/);
 }
});

test('substituted new voice, revised text or any reused recording is rejected',()=>{
 for(const mutate of [a=>a.voiceId='different',a=>a.sourceText+=' changed',a=>a.cues[1].sourceSha256='0'.repeat(64),a=>a.cues[1].pcmSha256='0'.repeat(64)]){
  const x=copy();mutate(x.audio);assert.throws(()=>reviseAuCompletion(x),/audio identity|spoken revised text|reused cue changed/);
 }
});

test('overlap, gap changes, truncated final response windows and time stretching are rejected',()=>{
 for(const mutate of [a=>a.cues[2].startFrame++,a=>a.cues[2].gapFrames++,a=>a.windows[2].endFrame--,a=>a.timeStretchApplied=true]){
  const x=copy();mutate(x.audio);assert.throws(()=>reviseAuCompletion(x),/cue timeline|full response windows|audio frame duration/);
 }
});

test('selection binds 12 members with three inherited assets and one added MP3; human gate stays closed',async()=>{
 const selection=await json(REVISION_ROOT+'/selection.json'),materials=await json(REVISION_ROOT+'/materials.json'),contents=new Map();
 assert.equal(sha(await readFile(path.join(root,selection.reviewPath))),selection.reviewSha256);assert.equal(materials.items.length,12);
 const audio=materials.items.filter(x=>x.kind==='audio');assert.equal(audio.length,4);assert.equal(audio.filter(x=>x.inherited).length,3);
 for(const item of materials.items){const b=await readFile(path.join(root,item.path));assert.equal(b.length,item.bytes);assert.equal(sha(b),item.sha256);assert.equal(selection.inputs[item.path],item.sha256);contents.set(item.path,b);}
 const gates=runtimeIndexGates(materials,selection.reviewPath),audit=await auditProjection({records:materials.items.map(x=>({...x,gates})),approvals:[],readAsset:x=>contents.get(x.path),readEvidence:()=>assert.fail('No human approval')});
 assert.equal(audit.materialsGate,'BLOCKED');assert.equal(audit.readyForRelease,false);
});

test('real 455 to 467 question workflow preserves old Part3 continuation and grades separate new Part3/Part4 identities',async()=>{
 const require=createRequire(import.meta.url),{IDBFactory}=require('fake-indexeddb'),{createSourceLoader}=require('./helpers/actual-source-loader.cjs');
 const workflow=createSourceLoader({root}).load('lib/practice-workflow.ts'),facts=new Map(),factory=new IDBFactory();
 const previous=[...await json('content/candidates/cap01-reading-12w/questions.json'),...await json('content/candidates/cap01-listening-12w/questions.json'),...await json('content/candidates/cap01-answer-revision-20261203/new-questions.json'),...inputs.questions];
 const current=[...previous,...result.newQuestions];assert.equal(previous.length,455);assert.equal(current.length,467);
 const options={scope:{kind:'web-owner',ownerId:'au-r2-synthetic'},timezone:'Asia/Shanghai',factory,name:'au-r2',now:()=>new Date('2026-12-03T04:00:00Z'),legacy:{addAttempt(x){facts.set(x.id,plain(x));return true;},readAttempt:id=>facts.get(id),addCheckin(){assert.fail('No checkin');},readCheckin:()=>undefined}};
 let value=await workflow.createPracticeWorkflow({...options,questions:previous});
 const old=previous.filter(q=>q.groupId==='lb2-p3-10'),started=await value.start(old,{unitIds:['group:3:lb2-p3-10']});assert.equal(started.status,'started');
 assert.equal((await value.submit(started.sessionId,old[0].correctIndex,7,0)).status,'applied');const saved=plain((await value.readProjection()).sessions[0]),originalFacts=JSON.stringify([...facts]);value.close();
 value=await workflow.createPracticeWorkflow({...options,questions:current,compatibleQuestionCatalogs:[previous]});
 const restored=plain((await value.readProjection()).sessions[0]);assert.equal(restored.integrityError,null);for(const key of ['queue','steps','catalogVersion'])assert.deepEqual(restored[key],saved[key]);assert.equal(JSON.stringify([...facts]),originalFacts);
 assert.equal((await value.resume(started.sessionId)).status,'restored');assert.equal((await value.next(started.sessionId,0)).status,'applied');assert.equal((await value.submit(started.sessionId,old[1].correctIndex,8,1)).status,'applied');
 for(const id of ['lb2-p3-10-r2','lb2-p4-04-r2']){
  const group=current.filter(q=>q.groupId===id),next=await value.start(group,{unitIds:[`group:${group[0].part}:${id}`],mode:'new'});assert.equal(next.status,'started');assert.equal((await value.submit(next.sessionId,group[0].correctIndex,5,0)).status,'applied');
 }
 assert.equal(facts.size,4);assert([...facts.values()].every(x=>x.correct===true));assert.equal([...facts.values()][0].qid,'lb2-p3-10-q1');assert.equal([...facts.values()][3].qid,'lb2-p4-04-r2-q1');value.close();
});
