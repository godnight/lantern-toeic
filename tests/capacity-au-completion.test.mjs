import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {COMPLETION_ROOT,BASE_FILES,ASSEMBLY_SHA,PLAN_SHA,projectCompletion,verifyMedia,sha,canonical} from '../scripts/build-capacity-au-completion.mjs';
import {appendDailyQuestions} from '../scripts/select-capacity-daily.mjs';
import {auditProjection,runtimeIndexGates} from '../scripts/public-materials-preflight.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
// Consume the committed fixed snapshots; tests do not require the original Windows evidence roots.
const readJson=async(name,pin)=>{const bytes=await readFile(path.join(root,name));if(pin)assert.equal(sha(bytes),pin);return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));};
const [questions,schedule,tracks]=await Promise.all(Object.entries(BASE_FILES).map(([name,pin])=>readJson(name,pin)));
const assembly=await readJson(COMPLETION_ROOT+'/sources/assembly-report.json',ASSEMBLY_SHA),plan=await readJson(COMPLETION_ROOT+'/sources/assembly-plan.json',PLAN_SHA);
const sources=new Map(await Promise.all(Object.entries(tracks.sourceFiles).map(async([name,pin])=>[name,await readJson(COMPLETION_ROOT+'/sources/'+path.basename(name),pin)])));
const cueDocument=await readJson(COMPLETION_ROOT+'/sources/cue-groups.json'),cueGroups=new Map(cueDocument.groups.map(g=>[g.groupId,{sha256:g.input.sha256,document:g.document}]));
const inputs={questions,schedule,tracks,assembly,plan,sources,cueGroups},result=projectCompletion(inputs);
const copy=()=>structuredClone(inputs),plain=x=>JSON.parse(JSON.stringify(x));
const require=createRequire(import.meta.url);

test('35 exact original missing groups append 61 questions without modifying the original course',()=>{
 const original=canonical(inputs),actual=projectCompletion(inputs);
 assert.equal(canonical(inputs),original);
 assert.equal(actual.completed.length,35);assert.equal(actual.added.length,61);
 assert.deepEqual(actual.answerReview.countsByPart,{2:22,3:24,4:15});
 const ids=new Set(inputs.questions.map(q=>q.id));assert(actual.added.every(q=>!ids.has(q.id)));
 assert.equal(actual.contract.inheritedGroupIds.length,49);
 assert.equal(new Set([...actual.contract.inheritedGroupIds,...actual.contract.addedGroupIds]).size,84);
 for(const [name,count]of Object.entries({balanced:72,listeningWeak:81,readingWeak:72})){
  assert.equal(actual.contract.scheduleCoverage[name].scheduledGroups,count);
  assert.equal(actual.contract.scheduleCoverage[name].remainingMissing,0);
 }
});

test('every appended prompt/options/key/evidence/script is projected exactly from the fixed original',()=>{
 const source=new Map([...inputs.sources.values()].flatMap(doc=>doc.groups.map(g=>[g.id,g])));
 for(const q of result.added){
  const group=source.get(q.groupId),original=group.questions.find(x=>x.id===q.id);
  for(const key of ['id','part','groupId','prompt','options','correctIndex','explanation','skill','difficulty'])assert.deepEqual(q[key],original[key]);
  assert.equal(q.transcript,group.script);assert.equal(q.evidence,original.evidenceSpans.map(x=>x.quote).join('\n'));
 }
 assert.deepEqual(result.answerReview.repeatedSequences,[{part:4,answerSequence:'BCD',groupIds:['lb2-p4-04','lb2-p4-08','lb2-p4-12'],status:'REPEATED_KEY_SEQUENCE_REVIEW_REQUIRED_NOT_AUTO_ERROR'}]);
 assert.equal(result.answerReview.old352ReviewCoversTheseQuestions,false);
 assert.equal(JSON.stringify(result.added).includes('\ufffd'),false);
 assert.equal(result.added[0].explanation,'A明确给出样板归还位置；B讲时长，C评价演示。');
});

test('original question or cue text substitution fails before projection',()=>{
 let x=copy();x.sources.get(x.tracks.groups.find(g=>g.id==='lb1-p2-02').sourcePath).groups.find(g=>g.id==='lb1-p2-02').questions[0].correctIndex=1;
 assert.throws(()=>projectCompletion(x),/cue\/source question or script mismatch/);
 x=copy();x.cueGroups.get('lb1-p2-02').document.cues[0].spokenText+=' Changed.';
 assert.throws(()=>projectCompletion(x),/cue text\/order binding/);
});

test('missing source group and reused original question identity are rejected',()=>{
 let x=copy();const rel=x.tracks.groups.find(g=>g.id==='lb1-p2-02').sourcePath;
 x.sources.get(rel).groups=x.sources.get(rel).groups.filter(g=>g.id!=='lb1-p2-02');
 assert.throws(()=>projectCompletion(x),/missing exact original source/);
 x=copy();x.questions[0].id='lb1-p2-02-q1';
 assert.throws(()=>projectCompletion(x),/existing 95-question projection changed|append-only/);
});

test('frame overlap, truncated response window and wrong question window are rejected',()=>{
 for(const mutate of [g=>g.cues[1].startFrame++,g=>g.windows[0].endFrame--,g=>g.windows[0].questionId='different']){
  const x=copy();mutate(x.assembly.groups.find(g=>g.collection==='daily'&&g.id==='lb1-p2-02'));
  assert.throws(()=>projectCompletion(x),/frame continuity|answer window timeline/);
 }
});

test('an AU received-byte mismatch cannot be substituted',()=>{
 const x=copy();x.assembly.delivery.received.find(c=>c.cueId==='lb1-p2-02-t01').sha256='0'.repeat(64);
 assert.throws(()=>projectCompletion(x),/received AU binding/);
});

test('all 35 copied MP3s match exact assembled bytes and frames remain within the full track',async()=>{
 for(const group of result.completed){
  const row=inputs.assembly.groups.find(g=>g.collection==='daily'&&g.id===group.id);
  const bytes=await readFile(path.join(root,COMPLETION_ROOT,group.track.path));verifyMedia(bytes,row.output);
  assert.equal(group.track.frames,row.output.frames);assert.equal(group.track.seconds,row.output.frames/24000);
  assert(group.track.cues.every(c=>c.fromSecond>=0&&c.toSecond>c.fromSecond&&c.endFrame<=group.track.frames));
  assert(group.track.answerWindows.every(w=>w.toSecond>w.fromSecond&&w.endFrame<=group.track.frames));
 }
 const group=result.completed[0],row=inputs.assembly.groups.find(g=>g.collection==='daily'&&g.id===group.id),bytes=Buffer.from(await readFile(path.join(root,COMPLETION_ROOT,group.track.path)));bytes[bytes.length-1]^=1;
 assert.throws(()=>verifyMedia(bytes,row.output),/audio bytes changed/);
});

test('fixed selection/material pins match all 46 members and pending review blocks publication',async()=>{
 const materials=JSON.parse(await readFile(path.join(root,COMPLETION_ROOT,'materials.json'))),selection=JSON.parse(await readFile(path.join(root,COMPLETION_ROOT,'selection.json')));
 assert.equal(materials.items.length,46);assert.equal(selection.reviewSha256,sha(await readFile(path.join(root,selection.reviewPath))));
 const contents=new Map();for(const item of materials.items){const bytes=await readFile(path.join(root,item.path));assert.equal(bytes.length,item.bytes);assert.equal(sha(bytes),item.sha256);assert.equal(selection.inputs[item.path],item.sha256);contents.set(item.path,bytes);}
 const gates=runtimeIndexGates(materials,selection.reviewPath);
 const audit=await auditProjection({records:materials.items.map(x=>({...x,gates})),approvals:[],readAsset:x=>contents.get(x.path),readEvidence:()=>assert.fail('No human approval claimed')});
 assert.equal(audit.materialsGate,'BLOCKED');assert.equal(audit.readyForRelease,false);
 for(const [name,pin]of Object.entries(BASE_FILES))assert.equal(sha(await readFile(path.join(root,name))),pin);
});

test('real practice workflow restores the old question and accepts new P2/P3/P4 without changing old facts',async()=>{
 const {IDBFactory}=require('fake-indexeddb'),{createSourceLoader}=require('./helpers/actual-source-loader.cjs');
 const workflow=createSourceLoader({root}).load('lib/practice-workflow.ts'),factory=new IDBFactory(),facts=new Map();
 const options={scope:{kind:'web-owner',ownerId:'au-completion-synthetic'},timezone:'Asia/Shanghai',factory,name:'au-completion',now:()=>new Date('2026-12-03T02:00:00Z'),
  legacy:{addAttempt(value){facts.set(value.id,plain(value));return true;},readAttempt:id=>facts.get(id),addCheckin(){assert.fail('no checkin');},readCheckin:()=>undefined}};
 let value=await workflow.createPracticeWorkflow({...options,questions:inputs.questions});
 const old=inputs.questions[0],started=await value.start([old],{unitIds:['group:'+old.part+':'+old.groupId]});assert.equal(started.status,'started');
 assert.equal((await value.submit(started.sessionId,old.correctIndex,4,0)).status,'applied');const oldFacts=JSON.stringify([...facts]),saved=plain((await value.readProjection()).sessions[0]);value.close();
 const merged=appendDailyQuestions(inputs.questions,result.added);
 value=await workflow.createPracticeWorkflow({...options,questions:merged.questions,compatibleQuestionCatalogs:[inputs.questions,merged.questions]});
 const restored=plain((await value.readProjection()).sessions[0]);assert.equal(restored.integrityError,null);assert.deepEqual(restored.steps,saved.steps);assert.deepEqual(restored.queue,saved.queue);assert.equal(JSON.stringify([...facts]),oldFacts);
 for(const part of [2,3,4]){
  const q=result.added.find(q=>q.part===part),group=result.added.filter(row=>row.groupId===q.groupId),next=await value.start(group,{unitIds:['group:'+part+':'+q.groupId],mode:'new'});assert.equal(next.status,'started');assert.equal((await value.submit(next.sessionId,q.correctIndex,6,0)).status,'applied');
 }
 assert.equal(facts.size,4);assert.equal([...facts.values()][0].qid,old.id);assert([...facts.values()].every(x=>x.correct===true));value.close();
});
