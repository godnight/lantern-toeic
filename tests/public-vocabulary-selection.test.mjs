import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {inspectPublicVocabulary,vocabularySelection,selectVocabularyProjection,readPublicVocabularyInputs,inspectVocabularyRecordings,validateVocabularyProjection,selectVocabularyRecording,hasCompleteVocabularyPlans} from '../scripts/public-vocabulary-inputs.mjs';
import {publicCoursePlugin,projectPublicCourse} from '../mobile/public-release/build.mjs';
import {selectPublicInputs} from '../scripts/select-public-release-inputs.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),hash=b=>createHash('sha256').update(b).digest('hex');
const source=await inspectPublicVocabulary(root),byKey=new Map(source.variants.map(v=>[v.key,v]));
const originalWords=source.views.WORKFLOW_WORDS.map(k=>byKey.get(k).word);
const abroad=originalWords.find(w=>w.word==='abroad'),expression=source.views.EXPRESSION_WORDS.map(k=>byKey.get(k)).find(v=>!v.candidate&&!v.origins.some(r=>r.gates.length));
const ids=[abroad.id,expression.word.id,'v-document'];
const selection=vocabularySelection(source,ids),data=await readPublicVocabularyInputs({root,source,selection,channel:'audition-only'});
const currentAbroad=data.wordProjection.variants.find(v=>v.word.id===abroad.id&&v.word.example&&v.word.example!==abroad.example);

async function compile(input){
 const out=await build({stdin:{contents:[
  "export {getWorkflowBook,getWorkflowCatalog,isWorkflowBookId,getCandidateLearningWord} from '@/lib/workflow-catalog';",
  "export {vocabularyPlanMembers,validateVocabularyWorkflowBackup} from '@/lib/vocabulary-workflow';",
  "export {DOMAIN_COLLECTIONS} from '@/lib/learning-domain-repository';",
  "export {getWordAudioBindingForSnapshot} from '@/lib/word-audio-bindings-v040';",
  "export {naturalAudioCatalogRegistry as audio} from '@/lib/natural-audio-catalog';",
 ].join('\n'),resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':root},plugins:[publicCoursePlugin(root,{questions:[],clips:[],attributions:[],brand:false,...input},{})]});
 return {text:out.outputFiles[0].text,api:await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].contents).toString('base64'))};
}

test('real source keeps 4256 identities, seven views and all 646 same-ID differing snapshots',()=>{
 assert.equal(originalWords.length,4256);assert.equal(source.books.length,7);assert.equal(source.heldMembers.length,69);
 assert.equal(source.variants.length,4902);
 assert.equal(source.views.SCENE_WORDS.length,807);assert.equal(source.views.EXPRESSION_WORDS.length,55);
 assert.deepEqual(source.books.slice(2).map(b=>[b.capacity,b.memberCount]),[[2770,2809],[1220,1250],[52,52],[3990,4059],[4040,4109]]);
 assert(currentAbroad);assert.equal(abroad.example,'');assert.notEqual(currentAbroad.word.example,abroad.example);
 assert.deepEqual(data.words.find(w=>w.id===abroad.id),abroad);
});

test('selected views retain actual snapshots/order, memberships and stored plan; unrelated words never enter closure',async()=>{
 const {api,text}=await compile(data);
 assert.deepEqual(api.getWorkflowCatalog('scene'),source.views.SCENE_WORDS.map(k=>byKey.get(k).word).filter(w=>ids.includes(w.id)));
 assert.deepEqual(api.getWorkflowCatalog('expressions'),[expression.word]);
 for(const [book,keys] of source.imported){
  const expected=keys.map(k=>byKey.get(k).word).filter(w=>ids.includes(w.id));
  assert.deepEqual(api.getWorkflowCatalog(book),expected);assert.equal(api.getWorkflowBook(book).capacity,expected.length);
 }
 assert(api.getWorkflowCatalog('general-base-1.2').some(w=>w.id===abroad.id&&w.example===currentAbroad.word.example));
 assert.equal(api.getCandidateLearningWord(expression.word),null);
 const plan={schemaVersion:1,id:'vocab:plan',bookId:'general-base-1.2',revision:7,goal:200,dailyNew:10,weekdays:[1,3,5],createdAt:'2026-10-01T09:00:00Z',updatedAt:'2026-10-15T09:00:00Z'};
 const records=Object.fromEntries(api.DOMAIN_COLLECTIONS.map(name=>[name,[]]));records.plans.push({id:plan.id,revision:7,value:plan});
 const backup={kind:'lantern-workflow',schemaVersion:1,scope:{kind:'harmony-device',partition:'synthetic'},records,commands:[]},before=JSON.stringify(backup);api.validateVocabularyWorkflowBackup(backup);assert.equal(JSON.stringify(backup),before);
 assert(!text.includes(originalWords.find(w=>!ids.includes(w.id)&&w.example?.length>40).example));
 const bad=structuredClone(data.wordProjection);bad.views.SCENE_WORDS.push(source.views.SCENE_WORDS.find(k=>!bad.variants.some(v=>v.key===k)));
 assert.throws(()=>validateVocabularyProjection(bad,data.words),/view keys/);
});

test('exact source and row identities are mandatory; no implicit full selection or held-member synthesis',()=>{
 for(const changed of [{...selection,sourceSha256:'0'.repeat(64)},{...selection,words:[...selection.words,selection.words[0]]},{...selection,words:[{...selection.words[0],sha256:'0'.repeat(64)}]},{...selection,words:[]}])assert.throws(()=>selectVocabularyProjection(source,changed));
 assert.throws(()=>vocabularySelection(source,['not-a-word']));
 const all=selectVocabularyProjection(source,vocabularySelection(source,originalWords.map(w=>w.id)));
 assert.deepEqual(all.books,source.books);assert.deepEqual(all.views,source.views);assert.deepEqual(all.imported,source.imported);
});

let voiced;
test('existing natural recordings are resolved by snapshot/pack/context; neither spelling nor wrong old audio can substitute',async()=>{
 const inventory=await inspectVocabularyRecordings(root,source,selection);
 assert(inventory.selection.clips.length>0);assert.equal(inventory.humanListeningPerformed,false);
 voiced=await readPublicVocabularyInputs({root,source,selection:inventory.selection,channel:'audition-only'});
 assert(voiced.clips.length>0);assert(voiced.records.some(r=>r.kind==='audio'&&r.gates.some(g=>g.value===false)));
 const {api}=await compile(voiced);
 const bound=voiced.wordProjection.bindings.find(b=>b.snapshotSha256===currentAbroad.key&&b.role==='example');assert(bound);
 const actual=api.getWordAudioBindingForSnapshot(currentAbroad.word,'example');assert.equal(actual.audioKey,bound.selectionKey);
 assert.equal(api.audio.resolve(actual.text,{assetKey:actual.audioKey,materialId:actual.materialId,segmentId:actual.segmentId}).url,'/'+bound.path);
 assert.equal(api.getWordAudioBindingForSnapshot({...currentAbroad.word,meaning:'a different saved meaning'},'example'),null);
 const swapped=structuredClone(inventory.selection);swapped.clips[0].sha256='0'.repeat(64);
 await assert.rejects(()=>readPublicVocabularyInputs({root,source,selection:swapped,channel:'audition-only'}),/wrong recording/);
 const oldPack=structuredClone(inventory.selection);oldPack.clips[0].packId='v040-natural-000000000000';
 await assert.rejects(()=>readPublicVocabularyInputs({root,source,selection:oldPack,channel:'audition-only'}),/old pack/);
 const held=structuredClone(source);held.variants.find(v=>v.key===inventory.selection.clips[0].snapshotSha256).blocked=true;
 await assert.rejects(()=>readPublicVocabularyInputs({root,source:held,selection:inventory.selection,channel:'audition-only'}),/held\/unknown/);
 assert.doesNotThrow(()=>projectPublicCourse([],voiced.words,voiced.clips,[],undefined,undefined,voiced.wordProjection));
});

test('coach shared recording bytes retain both exact snapshot sources through the runtime resolver',async()=>{
 const chosen=vocabularySelection(source,['vx-e0f167bc84b881bc06f6']);
 const inventory=await inspectVocabularyRecordings(root,source,chosen);
 const selected=await readPublicVocabularyInputs({root,source,selection:inventory.selection,channel:'audition-only'});
 assert.doesNotThrow(()=>projectPublicCourse([],selected.words,selected.clips,[],undefined,undefined,selected.wordProjection));
 const heads=selected.wordProjection.bindings.filter(b=>b.role==='headword');
 assert.equal(heads.length,2);assert.equal(new Set(heads.map(b=>b.sha256)).size,1);assert.equal(new Set(heads.map(b=>b.sourceId)).size,2);
 assert.equal(new Set(heads.map(b=>b.selectionKey)).size,2);
 assert.equal(selected.assets.size,new Set(selected.clips.map(c=>c.path)).size);
 const {api}=await compile(selected);
 for(const b of heads){
  const w=selected.wordProjection.variants.find(v=>v.key===b.snapshotSha256).word;
  const binding=api.getWordAudioBindingForSnapshot(w,'headword');
  const actual=api.audio.resolve(w.word,{assetKey:binding.audioKey,materialId:binding.materialId,segmentId:binding.segmentId});
  assert.equal(actual.sourceId,b.sourceId);assert.equal(actual.url,'/'+b.path);
  assert.equal(api.audio.resolve(w.word,{assetKey:b.sha256,materialId:w.id,segmentId:'headword'}),null);
 }
});

test('single-word metadata excludes whole-library coverage and unselected missing-headword names',async()=>{
 const only=await readPublicVocabularyInputs({root,source,selection:vocabularySelection(source,['v-document']),channel:'audition-only'});
 const refs=only.wordProjection.metadata.references;
 assert.deepEqual(Object.keys(refs.entries),['document']);assert.equal(Object.hasOwn(refs,'coverage'),false);
 assert.deepEqual(refs.sources,source.metadata.references.sources);
 const {text}=await compile(only);
 for(const unselected of ['additionally','environmentally','professionally','takeover','urgently','webpage'])assert(!text.includes(JSON.stringify(unselected)),unselected);
 const bad=structuredClone(only.wordProjection);bad.metadata.references.coverage=source.metadata.references.coverage;
 assert.throws(()=>validateVocabularyProjection(bad,only.words),/unselected metadata/);
});

test('original core material/slot route selects existing audio; rejected explicit bindings and wrong references cannot borrow it',async()=>{
 const chosen=vocabularySelection(source,['v-deadline']),original=source.variants.find(v=>v.word.id==='v-deadline'&&v.origins.some(o=>o.path==='content/vocabulary.json'));
 assert(original.bindings.every(b=>b.route==='base-material-slot'));
 const routes=source.variants.flatMap(v=>v.bindings.filter(b=>b.route==='base-material-slot'));
 assert.equal(routes.length,143);assert.deepEqual([...new Set(routes.map(b=>b.selector.packId))],['v040-natural-d6b00608bbf5']);
 const inventory=await inspectVocabularyRecordings(root,source,chosen),selected=await readPublicVocabularyInputs({root,source,selection:inventory.selection,channel:'audition-only'});
 const {api}=await compile(selected);
 for(const role of ['headword','example']){
  const expected=original.bindings.find(b=>b.role===role).fallback.resolved,binding=api.getWordAudioBindingForSnapshot(original.word,role);
  assert.equal(api.audio.resolve(role==='headword'?original.word.word:original.word.example,{assetKey:binding.audioKey,materialId:binding.materialId,segmentId:binding.segmentId}).sourceId,expected.sourceId);
 }
 const resolve=()=>{throw Error('Rejected explicit binding must not invoke material fallback');};
 for(const state of [{explicitBindingPresent:true,blocked:false},{explicitBindingPresent:false,blocked:true}]){
  const refused=selectVocabularyRecording({word:original.word,role:'headword',selector:null,...state,resolve,admit:()=>true});assert.equal(refused.selector,null);
 }
 const ref=original.bindings[0].fallback.reference;
 assert.throws(()=>selectVocabularyRecording({word:original.word,role:'headword',selector:null,explicitBindingPresent:false,blocked:false,resolve:()=>({packId:'wrong-pack',clip:{references:[{...ref,materialId:'another-material'}]}}),admit:()=>true}),/material\/slot reference/);
 const wrongPack=structuredClone(inventory.selection);wrongPack.clips.find(c=>c.snapshotSha256===original.key).packId='v040-natural-2d832251ce39';
 await assert.rejects(()=>readPublicVocabularyInputs({root,source,selection:wrongPack,channel:'audition-only'}),/old pack/);
 const wrongContext=structuredClone(source);wrongContext.variants.find(v=>v.key===original.key).bindings[0].selector.contextHash='0'.repeat(64);
 await assert.rejects(()=>readPublicVocabularyInputs({root,source:wrongContext,selection:inventory.selection,channel:'audition-only'}),/wrong recording\/context/);
});

test('real mobile entry compiles in memory with selected namespaces and no unselected content imports',async()=>{
 const input={questions:[],clips:voiced.clips,words:voiced.words,wordProjection:voiced.wordProjection,attributions:[],brand:false};
 const out=await build({absWorkingDir:root,entryPoints:['mobile/src/main.tsx'],outfile:'in-memory-course.js',bundle:true,platform:'browser',format:'iife',target:'es2022',write:false,metafile:true,alias:{'@':root},plugins:[publicCoursePlugin(root,input,{})],jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env.DEV':'false','__LANTERN_INTERNAL_EXAM_REMEDY__':'false'}});
 const names=Object.keys(out.metafile.inputs),own=names.filter(n=>!n.includes('node_modules')&&!/^course-(?:projection|data|word-views):/.test(n));
 for(const file of ['mobile/src/main.tsx','mobile/src/NativeAccountRoot.tsx','app/study-app.tsx','app/study-workspace.tsx'])assert(own.includes(file),file);
 assert(names.includes('course-word-views:selected-word-views'));
 assert(!own.some(n=>n.startsWith('content/')&&!['content/legal/privacy.json','content/legal/terms.json','content/local-asr-profile.json'].includes(n)),own.filter(n=>n.startsWith('content/')).join(','));
 assert(!own.some(n=>/vocabulary-content-admission|learning-word-views-admission|prepare-vocabulary-catalog/.test(n)));
 const js=out.outputFiles.find(f=>f.path.endsWith('.js')).text;
 assert(js.includes(currentAbroad.word.example));assert(!js.includes(originalWords.find(w=>!ids.includes(w.id)&&w.example?.length>40).example));
});

const evidencePath='content/VOCABULARY_SOURCES.md',evidenceSha=hash(await readFile(new URL('../'+evidencePath,import.meta.url)));
const approvalsFor=records=>records.map(r=>({path:r.path,sha256:r.sha256,scope:'public-distribution',rights:{status:'verified',source:'SYNTHETIC TEST ONLY; not an approval of project content',evidence:{path:evidencePath,sha256:evidenceSha}},review:{status:'approved',reviewer:'synthetic test fixture, no human review',reviewedAt:'2026-12-03T00:00:00Z',evidence:{path:evidencePath,sha256:evidenceSha}}}));

test('original approval schema is reused and missing evidence/private false remains blocking',async()=>{
 const inventory=await inspectVocabularyRecordings(root,source,selection);
 await assert.rejects(()=>readPublicVocabularyInputs({root,source,selection:inventory.selection,approvals:[]}),/No exact public-rights|privateOnly|formalAllowed|publishAllowed/);
 await assert.rejects(()=>readPublicVocabularyInputs({root,source,selection:inventory.selection,approvals:approvalsFor(voiced.records)}),/formalAllowed|publishAllowed|privateOnly/);
 await assert.rejects(()=>readPublicVocabularyInputs({root,source,selection,approvals:[]}),/missing candidate recording pair/);
 const refOnly=vocabularySelection(source,[expression.word.id]);
 const candidate=await readPublicVocabularyInputs({root,source,selection:refOnly,channel:'audition-only'});
 const approved=await readPublicVocabularyInputs({root,source,selection:refOnly,approvals:approvalsFor(candidate.records)});
 assert.equal(approved.audit.materialsGate,'PASS');assert.deepEqual(approved.words,[expression.word]);assert.equal(approved.wordProjection.variants[0].candidate,null);
 const missing=approvalsFor(candidate.records).slice(1);
 await assert.rejects(()=>readPublicVocabularyInputs({root,source,selection:refOnly,approvals:missing}),/No exact public-rights/);
});

test('legacy 240-row/schema1 selector remains compatible and rejects an empty question selection',async()=>{
 const raw=await readFile(new URL('../content/vocabulary.json',import.meta.url)),rows=JSON.parse(raw),questionsRaw=await readFile(new URL('../content/questions-v040-b03-r2.json',import.meta.url)),questions=JSON.parse(questionsRaw);
 assert.equal(rows.length,240);const word=rows.find(w=>w.id==='v-document'),q=questions.find(q=>q.id==='v040-b03-p5-01');
 const icons=await Promise.all(['app_icon.png','start_window_icon.png'].map(async name=>({name,sha256:hash(await readFile(new URL('../harmony/AppScope/resources/base/media/'+name,import.meta.url)))})));
 const legacy={schemaVersion:1,words:[{id:word.id,sourceSha256:hash(raw),sha256:hash(JSON.stringify(word))}],questions:[{id:q.id,sourceSha256:hash(questionsRaw),sha256:hash(JSON.stringify(q))}],clips:[],images:[],icons};
 const result=await selectPublicInputs({root,selection:legacy,qualification:true});assert.deepEqual(result.words,[word]);assert.equal(result.wordProjection,undefined);
 const empty={...legacy,questions:[]};
 await assert.rejects(()=>selectPublicInputs({root,selection:empty}),/empty question selection/);
});

async function compiledPlanEditor(input){
 const compiled=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
 import {VocabularyPlanEditor} from '@/app/learn/vocabulary-plan';
 export {PUBLIC_COURSE_EDITION as edition} from '@/lib/public-course-edition';
 export function render(workflow){return renderToStaticMarkup(React.createElement(VocabularyPlanEditor,{workflow,onLeave(){},onSaved(){}}));}`,
 resolveDir:root,loader:'tsx'},outfile:'in-memory-plan.js',bundle:true,platform:'node',format:'cjs',write:false,packages:'external',jsx:'automatic',alias:{'@':root},
 plugins:[publicCoursePlugin(root,{questions:[],words:[],clips:[],attributions:[],brand:false,...input},{})],logLevel:'silent'});
 const module={exports:{}};new Function('require','module','exports',compiled.outputFiles.find(f=>f.path.endsWith('.js')).text)(createRequire(new URL('../package.json',import.meta.url)),module,module.exports);return module.exports;
}
const planWorkflow=plan=>({scopeKey:'synthetic-plan-only',ready:true,error:'',projection:{plan,candidates:[],learnedWordIds:[],daily:{window:{localDate:'2026-12-03'},newDone:0}},savePlan(){throw Error('render must not save');},refresh(){throw Error('render must not refresh');}});
const planValues=html=>[...html.matchAll(/name="v041-plan-book"[^>]*value="([^"]+)"/g)].map(m=>m[1]);

test('complete exact vocabulary and selected current pairs restore the original two plan choices; source drift or missing pair cannot enable them',async()=>{
 const selected=vocabularySelection(source,originalWords.map(w=>w.id));
 const inventory=await inspectVocabularyRecordings(root,source,selected);
 const full=await readPublicVocabularyInputs({root,source,selection:inventory.selection,channel:'audition-only'});
 assert.equal(full.wordProjection.bindings.length,8561);assert(hasCompleteVocabularyPlans(full.wordProjection));
 assert(!hasCompleteVocabularyPlans(selectVocabularyProjection(source,selected)),'text-only full review has no complete recording coverage');
 const missing=structuredClone(full.wordProjection),member=missing.imported[0][1][0];missing.bindings=missing.bindings.filter(b=>!(b.snapshotSha256===member&&b.role==='example'));
 assert(!hasCompleteVocabularyPlans(missing));
 const reordered=structuredClone(full.wordProjection);reordered.imported[0][1].reverse();assert(!hasCompleteVocabularyPlans(reordered));
 const changed=structuredClone(full.wordProjection);changed.sourceSha256='0'.repeat(64);assert(!hasCompleteVocabularyPlans(changed));
 const api=await compiledPlanEditor(full);assert.equal(api.edition.hasCompleteVocabularyPlans,true);
 assert.deepEqual(planValues(api.render(planWorkflow(null))),['general-base-1.2','combined-with-supplement-1.2']);
 const plan={schemaVersion:1,id:'vocab:plan',bookId:'combined-with-supplement-1.2',revision:7,goal:4040,dailyNew:20,weekdays:[1,3,5],createdAt:'2026-10-01T09:00:00Z',updatedAt:'2026-10-15T09:00:00Z'};
 const workflow=planWorkflow(plan),before=JSON.stringify(workflow),html=api.render(workflow);
 assert.equal(JSON.stringify(workflow),before);assert.match(html,/checked="" value="combined-with-supplement-1.2"/);assert.match(html,/max="4040"/);assert(!html.includes('保留当前词本'));
 assert.equal(full.audit.materialsGate,'BLOCKED');
});

test('partial selection and legacy public mode remain scene-only even with a forged caller capability',async()=>{
 assert(!hasCompleteVocabularyPlans(undefined));assert(!hasCompleteVocabularyPlans(data.wordProjection));
 for(const input of [data,{words:[originalWords.find(w=>w.id==='v-document')]}]){
  const api=await compiledPlanEditor({...input,hasCompleteVocabularyPlans:true});assert.equal(api.edition.hasCompleteVocabularyPlans,false);
  assert.deepEqual(planValues(api.render(planWorkflow(null))),['scene']);
 }
});
