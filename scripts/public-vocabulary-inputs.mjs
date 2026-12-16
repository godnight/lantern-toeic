import {auditPublishedProjection} from './formal-publication.mjs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {build} from 'esbuild';
import {auditProjection,collectPackAdmission,createSourceReader} from './public-materials-preflight.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const digest=v=>sha(canonical(v)),encode=v=>Buffer.from(canonical(v));
const check=(ok,message)=>{if(!ok)throw Error('Public vocabulary not admitted: '+message);};
const memberKey=s=>s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const viewNames=['SCENE_WORDS','EXPRESSION_WORDS','WORKFLOW_WORDS','reusableWords','learningWords','core','extraWords','questionWords'];
const sourceId='workflow-vocabulary-20261203';
const web='resources/rawfile/web/';
const jsonRoundTrip=v=>JSON.parse(JSON.stringify(v));

/** Preserve the real material/slot route only where no explicit binding owns
 * the request. A rejected/duplicate explicit row cannot downgrade to it. */
export function selectVocabularyRecording({word,role,selector,explicitBindingPresent,blocked,resolve,admit}){
 if(selector)return {role,selector,route:'exact-binding'};
 if(explicitBindingPresent||blocked)return {role,selector:null,route:blocked?'HOLD':'rejected-explicit-binding'};
 const text=role==='headword'?word.word:word.example,requested={materialId:word.id,segmentId:role};
 const resolved=text?resolve(text,requested):null;
 if(!resolved)return {role,selector:null,route:'unavailable'};
 check(resolved.clip,'base lookup must resolve an admitted recording');
 const clip=resolved.clip,refs=clip.references.filter(r=>r.materialId===word.id&&r.segmentId===role&&admit(resolved.packId,clip,r));
 check(refs.length===1,'ambiguous base material/slot reference');
 const ref=refs[0];
 return {role,route:'base-material-slot',selector:{audioKey:ref.activationAssetKey??clip.cacheKey,materialId:word.id,segmentId:role,voiceProfileId:clip.voiceProfileId,contextHash:ref.contextHash,packId:resolved.packId},
  fallback:{requested,resolved:{packId:resolved.packId,url:resolved.url,sourceId:resolved.sourceId,sha256:clip.sha256},reference:ref}};
}

/** Data-only execution of the existing validator, never a private/public build.
 * Same IDs in different views may have different teaching snapshots. */
export async function inspectPublicVocabulary(root){
 root=path.resolve(root);
 const compiled=await build({absWorkingDir:root,stdin:{contents:`import * as views from './lib/learning-word-views';
 import {getCandidateLearningWord} from './lib/workflow-catalog';
 import {getWordAudioBindingForSnapshot,isPrivateWordAudioBlocked,wordAudioSnapshotContext} from './lib/word-audio-bindings-v040';
 import {NaturalAudioRegistry} from './lib/natural-audio';
 import {NaturalAudioCatalogRegistry} from './lib/natural-audio-catalog';
 import {compiledNaturalAudioAdmission} from './lib/natural-audio-admission';
 import {canonicalHash} from './lib/domain-command';
 import bindingTable from './content/word-audio-bindings-v040.json';
 import manifest from './content/natural-audio-manifest.json';
 const names=${JSON.stringify(viewNames)};
 const arrays=Object.fromEntries(names.map(name=>[name,views[name]]));
 const all=[...Object.values(arrays).flat(),...[...views.importedCatalogs.values()].flat()];
 const variants=[...new Map(all.map(w=>[JSON.stringify(w),w])).values()];
 export async function inspect(selectBinding){
 const registry=new NaturalAudioCatalogRegistry(new NaturalAudioRegistry());
 const activated=await registry.activate(manifest,{allowLocalCandidate:true,cacheStorage:null,fetcher:()=>{throw Error('Source inspection cannot fetch');}});
 if(activated.status!=='ready')throw Error('Existing natural manifest failed: '+activated.reason);
 const explicit=new Set([...bindingTable.bindings,...(bindingTable.currentBindings??[])].map(r=>JSON.stringify([r.wordId,r.slot,r.textSha256,r.snapshotContextSha256])));
 const binding=(word,role)=>selectBinding({word,role,selector:getWordAudioBindingForSnapshot(word,role),blocked:isPrivateWordAudioBlocked(word),
  explicitBindingPresent:explicit.has(JSON.stringify([word.id,role,canonicalHash(role==='headword'?word.word:word.example),wordAudioSnapshotContext(word)])),
  resolve:(text,requested)=>registry.resolve(text,requested),admit:(pack,clip,ref)=>compiledNaturalAudioAdmission(pack,manifest.manifestSha256,clip,ref)});
 return {views:arrays,books:views.WORKFLOW_BOOKS,imported:[...views.importedCatalogs],
 variants:variants.map(word=>({word,contextSha256:wordAudioSnapshotContext(word),candidate:getCandidateLearningWord(word),blocked:isPrivateWordAudioBlocked(word),
 bindings:['headword','example'].map(role=>binding(word,role))}))};}`,
 resolveDir:root,sourcefile:'public-vocabulary-source.ts',loader:'ts'},bundle:true,platform:'node',format:'cjs',write:false,metafile:true,packages:'external',alias:{'@':root},logLevel:'silent'});
 const module={exports:{}};new Function('require','module','exports',compiled.outputFiles[0].text)(createRequire(path.join(root,'package.json')),module,module.exports);
 const data=jsonRoundTrip(await module.exports.inspect(selectVocabularyRecording)),io=await createSourceReader(root);
 for(const name of Object.keys(compiled.metafile.inputs).filter(n=>n!=='public-vocabulary-source.ts').sort())await io.bytes(name.replaceAll('\\','/'));
 const paths={memberships:'content/wordlists/merged-memberships.json',memberBooks:'content/wordlists/wordbooks.json',sourceMetadata:'content/wordlists/source-metadata.json',references:'content/word-card-reference.json'};
 const metadata={};for(const [name,file] of Object.entries(paths))metadata[name]=await io.json(file);
 const tables={core:await io.json('content/vocabulary.json'),expansion:await io.json('content/vocabulary-expansion.json'),questions:await io.json('content/questions.json'),current:await io.json('content/vocabulary-full4109-private.json'),legacy:await io.json('content/vocabulary-v040-b02-private.json')};
 const sourceRows=[];
 for(const word of tables.core)sourceRows.push({word,path:'content/vocabulary.json',recordId:word.id,record:word});
 for(const row of tables.expansion)sourceRows.push({word:{...row,example:'',translation:'',collocation:'',source:'lantern-expansion'},path:'content/vocabulary-expansion.json',recordId:row.id,record:row});
 for(const q of tables.questions)for(const [i,row] of (q.vocabulary||[]).entries())sourceRows.push({word:{id:'qv-'+row.word.toLowerCase().replace(/[^a-z0-9]+/g,'-'),word:row.word,pos:'词汇与表达',meaning:row.meaning,category:'questions',example:row.example,translation:'',collocation:''},path:'content/questions.json',recordId:q.id+'/vocabulary/'+i,record:row});
 for(const [table,file,key] of [[tables.current,'content/vocabulary-full4109-private.json','acceptedTeachingEntries'],[tables.legacy,'content/vocabulary-v040-b02-private.json','readyTeachingEntries']])for(const row of table[key])sourceRows.push({word:row.word,path:file,recordId:row.memberId||row.sourceEntryId||row.word.id,record:row,gates:collectPackAdmission(row,file+'#'+row.word.id).parent});
 const bySnapshot=new Map();for(const row of sourceRows){const key=digest(row.word);if(!bySnapshot.has(key))bySnapshot.set(key,[]);bySnapshot.get(key).push(row);}
 const pins=new Map(io.inputs.map(p=>[p.path,p]));
 const variants=[...new Map(data.variants.map(row=>[digest(row.word),row])).values()].map(row=>{
  const key=digest(row.word),origins=bySnapshot.get(key);check(origins?.length,'unmapped source snapshot '+row.word.id);
  return {...row,key,origins:origins.map(r=>({path:r.path,sourceSha256:pins.get(r.path).sha256,recordId:r.recordId,recordSha256:digest(r.record),gates:r.gates||[]}))};
 });
 check(data.views.WORKFLOW_WORDS.length===4256&&data.books.length===7&&tables.current.heldMemberIds.length===69,'source edition changed');
 return {schemaVersion:1,sourceId,sourceSha256:digest({inputs:io.inputs,views:data.views,books:data.books,imported:data.imported}),sourceInputs:io.inputs,
  variants,views:Object.fromEntries(viewNames.map(name=>[name,data.views[name].map(digest)])),books:data.books,imported:data.imported.map(([id,rows])=>[id,rows.map(digest)]),metadata,metadataPaths:paths,heldMembers:tables.current.heldMemberIds};
}

export function selectVocabularyProjection(source,selection){
 check(selection?.schemaVersion===1&&selection.sourceId===source.sourceId&&selection.sourceSha256===source.sourceSha256,'source identity');
 check(Array.isArray(selection.words)&&selection.words.length>0,'explicit words required');
 const selected=new Set(),byKey=new Map(source.variants.map(v=>[v.key,v]));
 const base=source.views.WORKFLOW_WORDS.map(k=>byKey.get(k).word);
 for(const row of selection.words){check(row&&Object.keys(row).sort().join(',')==='id,sha256'&&!selected.has(row.id),'duplicate or invalid word');const word=base.find(w=>w.id===row.id);check(word&&digest(word)===row.sha256,'unknown word or snapshot '+row.id);selected.add(row.id);}
 const variants=source.variants.filter(v=>selected.has(v.word.id));
 const filter=keys=>keys.filter(k=>selected.has(byKey.get(k).word.id));
 const views=Object.fromEntries(viewNames.map(n=>[n,filter(source.views[n])])),imported=source.imported.map(([id,keys])=>[id,filter(keys)]);
 const keys=new Set(variants.map(v=>memberKey(v.word.word)));
 // A complete selection retains the 69 declared, unlearnable membership names
 // and original pending counts. They never become Word objects or candidates.
 const heldMembers=source.heldMembers.filter(k=>selected.size===base.length||keys.has(k));
 const definitionKeys=new Set([...keys,...heldMembers]);
 const memberBooks=source.metadata.memberBooks.map(b=>({...b,lemmas:b.lemmas.filter(k=>definitionKeys.has(k)),count:b.lemmas.filter(k=>definitionKeys.has(k)).length}));
 const books=source.books.map(b=>{
  const capacity=b.imported?imported.find(([id])=>id===b.id)[1].length:views[b.id==='scene'?'SCENE_WORDS':'EXPRESSION_WORDS'].length;
  const memberCount=b.imported?memberBooks.find(x=>x.id===b.id).count:capacity;
  return {...b,capacity,memberCount,pendingCount:memberCount-capacity,...b.imported?{privateCandidateCount:capacity,legacyPracticeCount:0}:{}};
 });
 const {coverage:_unselectedCoverage,...refs}=source.metadata.references,entries=Object.fromEntries(Object.entries(refs.entries).filter(([key])=>keys.has(memberKey(key))));
 // Source notices are retained by category, not relabelled under one license.
 const metadata={...source.metadata,memberBooks,memberships:source.metadata.memberships.filter(r=>definitionKeys.has(r.lemma)),references:{...refs,entries}};
 return {schemaVersion:1,sourceId:source.sourceId,sourceSha256:source.sourceSha256,variants,views,books,imported,metadata,heldMembers,bindings:[]};
}

export function vocabularySelection(source,ids){
 const byKey=new Map(source.variants.map(v=>[v.key,v.word]));
 check(Array.isArray(ids)&&new Set(ids).size===ids.length&&ids.every(id=>source.views.WORKFLOW_WORDS.some(k=>byKey.get(k).id===id)),'requested word IDs');
 return {schemaVersion:1,sourceId:source.sourceId,sourceSha256:source.sourceSha256,words:source.views.WORKFLOW_WORDS.map(k=>byKey.get(k)).filter(w=>ids.includes(w.id)).map(w=>({id:w.id,sha256:digest(w)})),clips:[]};
}

/** Metadata inventory for an explicit candidate selection. No playback, TTS,
 * approval or private-to-public flag conversion is performed. */
export async function inspectVocabularyRecordings(root,source,selection){
 const projection=selectVocabularyProjection(source,selection),io=await createSourceReader(root);
 const catalog=await io.json('content/natural-audio-catalog-v1.json'),table=await io.json('content/word-audio-bindings-v040.json'),clips=[],unavailable=[],packs=new Map();
 for(const variant of projection.variants)for(const {role,selector} of variant.bindings){
  if(!selector||variant.blocked){unavailable.push({id:variant.word.id,snapshotSha256:variant.key,role,reason:variant.blocked?'HOLD':'no existing exact natural binding'});continue;}
  const packId=selector.packId||table.packId,descriptor=catalog.packs.find(p=>p.packId===packId);check(descriptor,'unknown bound pack');
  if(!packs.has(packId)){const raw=await io.bytes('public'+descriptor.manifestPath);check(sha(raw)===descriptor.manifestFileSha256,'inventory pack bytes');packs.set(packId,JSON.parse(raw));}
  const pack=packs.get(packId),text=role==='headword'?variant.word.word:variant.word.example;
  const found=pack.clips.filter(c=>c.cacheKey===selector.audioKey&&c.voiceProfileId===selector.voiceProfileId&&c.text===text&&c.references.some(r=>r.materialId===selector.materialId&&r.segmentId===selector.segmentId&&(!selector.contextHash||r.contextHash===selector.contextHash)));
  check(found.length===1,'ambiguous exact recording');clips.push({snapshotSha256:variant.key,role,packId,sha256:found[0].sha256});
 }
 return {selection:{...selection,clips},unavailable,metadataOnly:true,humanListeningPerformed:false,formalAllowed:false};
}

function strictFields(value,names){check(value&&Object.keys(value).sort().join(',')===[...names].sort().join(','),'selection fields');}
export async function readPublicVocabularyInputs({root,selection,channel='public-release',approvals=[],source}){
 check(['public-release','isolated-build-test','audition-only'].includes(channel),'channel');
 strictFields(selection,['schemaVersion','sourceId','sourceSha256','words','clips']);
 source??=await inspectPublicVocabulary(root);
 const projection=selectVocabularyProjection(source,selection),io=await createSourceReader(root),records=[],contents=new Map(),assets=new Map(),clips=[],clipKeys=new Set(),audioEvidence=[];
 const record=(name,kind,bytes,gates=[])=>{
  if(contents.has(name)){check(contents.get(name).equals(bytes),'conflicting asset '+name);records.find(r=>r.path===name).gates.push(...gates);return;}
  contents.set(name,bytes);records.push({path:name,kind,sha256:sha(bytes),gates});if(kind==='audio')assets.set(name,bytes);
 };
 for(const row of projection.variants)record('content/vocabulary-release-projection.json#'+row.word.id+'/'+row.key,'text',encode({word:row.word,origins:row.origins}),row.origins.flatMap(r=>r.gates));
 for(const [name,value] of Object.entries(projection.metadata))record(source.metadataPaths[name]+'#selected','text',encode(value));
 check(Array.isArray(selection.clips),'clips');
 const catalog=await io.json('content/natural-audio-catalog-v1.json'),bindingTable=await io.json('content/word-audio-bindings-v040.json'),slots=new Set(),packs=new Map();
 for(const input of selection.clips){
  strictFields(input,['snapshotSha256','role','packId','sha256']);
  const variant=projection.variants.find(v=>v.key===input.snapshotSha256),slot=input.snapshotSha256+':'+input.role;
  check(variant&&!variant.blocked&&['headword','example'].includes(input.role)&&!slots.has(slot),'held/unknown/duplicate audio snapshot');slots.add(slot);
  const route=variant.bindings.find(b=>b.role===input.role),selector=route.selector;
  check(selector&&input.packId===(selector.packId||bindingTable.packId),'current exact audio selector missing or old pack');
  const descriptor=catalog.packs.find(p=>p.packId===input.packId);check(descriptor,'unknown pack');
  if(!packs.has(input.packId)){
   const bytes=await io.bytes('public'+descriptor.manifestPath),admissionBytes=await io.bytes('public'+descriptor.admissionPath);
   check(sha(bytes)===descriptor.manifestFileSha256&&bytes.length===descriptor.manifestBytes&&sha(admissionBytes)===descriptor.admissionFileSha256&&admissionBytes.length===descriptor.admissionBytes,'manifest bytes');
   packs.set(input.packId,{bytes,admissionBytes,pack:JSON.parse(bytes),admission:JSON.parse(admissionBytes)});
  }
  const {bytes,admissionBytes,pack,admission}=packs.get(input.packId),text=input.role==='headword'?variant.word.word:variant.word.example;
  const matches=pack.clips.filter(c=>c.cacheKey===selector.audioKey&&c.voiceProfileId===selector.voiceProfileId&&c.text===text&&c.references.some(r=>r.materialId===selector.materialId&&r.segmentId===selector.segmentId&&(!selector.contextHash||r.contextHash===selector.contextHash)));
  check(matches.length===1&&matches[0].sha256===input.sha256,'wrong recording/context/profile');const clip=matches[0];
  const ref=clip.references.find(r=>r.materialId===selector.materialId&&r.segmentId===selector.segmentId&&(!selector.contextHash||r.contextHash===selector.contextHash));
  check(!catalog.blockedAssetSha256.some(s=>[clip.sha256,clip.sourceWavSha256].includes(s))&&!pack.knownAssetSha256Hold.some(s=>[clip.sha256,clip.sourceWavSha256].includes(s))&&!catalog.blockedContexts.some(([id,c])=>id===selector.materialId&&c===ref.contextHash),'audio HOLD');
  const entry=admission.entries.find(e=>e.materialId===selector.materialId&&e.segmentId===selector.segmentId&&e.contextHash===ref.contextHash&&e.encodedSha256===clip.sha256);
  check(entry&&entry.voiceProfileId===clip.voiceProfileId&&(entry.activationAssetKey??entry.cacheKey)===selector.audioKey&&entry.textSha256===clip.textSha256&&sha(text)===clip.textSha256,'audio admission identity');
  const audio=await io.bytes('public/audio/natural/'+pack.packId+'/'+clip.sha256+'.mp3');check(audio.length===clip.bytes&&sha(audio)===clip.sha256,'recording bytes');
  const file=clip.sha256.slice(0,20)+'.mp3',audioPath='audio/offline/'+file;
  const gates=[pack,clip,clip.provenance,ref,admission,entry].flatMap((x,i)=>collectPackAdmission(x,
    (i<4?descriptor.manifestPath:descriptor.admissionPath)+'#'+i+'/'+clip.sha256+
    (i===3||i===5?'/'+selector.materialId+'/'+selector.segmentId:'')).parent);
  record(web+audioPath,'audio',audio,gates);
  const output={wordId:variant.word.id,role:input.role,text,file,path:audioPath,sha256:clip.sha256,sourceId:clip.legacySourceId??'natural:'+pack.packId+':'+clip.cacheKey+':'+clip.sha256};
  // A compiled selector is not the recording's cache key. Bind it to this
  // teaching snapshot and exact provenance even when two packs share bytes.
  output.selectionKey=digest({snapshotSha256:variant.key,...output});
  projection.bindings.push({snapshotSha256:variant.key,...output});
  audioEvidence.push({snapshotSha256:variant.key,wordId:variant.word.id,role:input.role,selector,route:route.route,...route.fallback?{fallback:route.fallback}:{},
    manifest:{path:'public'+descriptor.manifestPath,sha256:sha(bytes)},admission:{path:'public'+descriptor.admissionPath,sha256:sha(admissionBytes)},
    clip:{id:clip.id,sha256:clip.sha256,bytes:clip.bytes,sourceWavSha256:clip.sourceWavSha256,textSha256:clip.textSha256,voiceProfileId:clip.voiceProfileId,engine:clip.engine,provenanceSha256:clip.provenanceSha256},provenance:clip.provenance});
  const clipKey=canonical(output);if(!clipKeys.has(clipKey)){clipKeys.add(clipKey);clips.push(output);}
 }
 // Current candidates can only be learned if the selected publication also has
 // both exact recordings. Reference-only legacy words remain reference-only.
 for(const row of projection.variants)if(row.candidate){const key=digest(row.candidate);check(projection.variants.some(v=>v.key===key),'candidate snapshot absent');if(channel!=='audition-only')check(slots.has(key+':headword')&&slots.has(key+':example'),'missing candidate recording pair '+row.word.id);}
 const audit=await auditPublishedProjection({io,channel,records,approvals,readAsset:r=>contents.get(r.path),readEvidence:file=>{check(/^(?:docs|art|content)\/.+\.(?:md|json|txt)$/.test(file)&&!/(?:secret|credential|password|keystore|signing)/i.test(file),'unsafe evidence');return io.bytes(file);}});
 check(audit.issues.length===0,'audit inventory');
 if(channel!=='audition-only')check(audit.materialsGate==='PASS',audit.decisions.filter(d=>d.status!=='APPROVED_EVIDENCE_MATCHED').map(d=>d.path+': '+d.reason).join('; '));
 const byKey=new Map(projection.variants.map(v=>[v.key,v.word]));
 return {words:projection.views.WORKFLOW_WORDS.map(k=>byKey.get(k)),wordProjection:projection,clips,assets,records,recordContents:contents,audit,audioEvidence,sourceInputs:source.sourceInputs,
  attributions:channel==='audition-only'?['完整词库候选：各教学快照、成员表与音频来源分别保留；公开权利与人审待核。']:[...new Set(approvals.filter(a=>contents.has(a.path)).map(a=>a.rights.source))]};
}

/** Generated data module retains original snapshots, candidate decisions and
 * view order; it neither imports private data nor alters stored records. */
export function validateVocabularyProjection(p,words){
 check(p?.schemaVersion===1&&Array.isArray(p.variants)&&Array.isArray(p.bindings),'projection');
 const byKey=new Map(),ids=new Set(words.map(w=>w.id));check(ids.size===words.length,'duplicate workflow ID');
 for(const v of p.variants){check(v.key===digest(v.word)&&ids.has(v.word.id)&&!byKey.has(v.key),'unselected/changed variant');byKey.set(v.key,v);}
 for(const name of viewNames)check(Array.isArray(p.views[name])&&p.views[name].every(k=>byKey.has(k)),'view keys');
 for(const row of p.variants)check(!row.candidate||byKey.has(digest(row.candidate)),'unselected candidate snapshot');
 check(canonical(p.views.WORKFLOW_WORDS.map(k=>byKey.get(k).word))===canonical(words),'workflow snapshots');
 check(p.imported.length===5&&p.books.length===7&&p.imported.every(([id,keys])=>p.books.some(b=>b.id===id)&&keys.every(k=>byKey.has(k))),'book projection');
 const lemmas=new Set(p.variants.map(v=>memberKey(v.word.word)));
 const definitionKeys=new Set([...lemmas,...p.heldMembers]);
 check(!Object.hasOwn(p.metadata.references,'coverage')&&p.metadata.memberBooks.every(b=>b.lemmas.every(k=>definitionKeys.has(k))&&b.count===b.lemmas.length)&&p.metadata.memberships.every(r=>definitionKeys.has(r.lemma))&&Object.keys(p.metadata.references.entries).every(k=>lemmas.has(memberKey(k))),'unselected metadata');
 for(const b of p.bindings){const {selectionKey,...identity}=b;check(byKey.has(b.snapshotSha256)&&byKey.get(b.snapshotSha256).word.id===b.wordId&&selectionKey===digest(identity),'binding snapshot');}
}

/** This capability is derived from the frozen complete source, never from a
 * caller-supplied flag or a word count. It enables the existing two plan books,
 * not publication approval. Partial selections retain the scene-only editor. */
export function hasCompleteVocabularyPlans(p){
 if(!p)return false;
 const inventory={sourceId:p.sourceId,sourceSha256:p.sourceSha256,snapshots:p.variants.map(v=>v.key),views:p.views,books:p.books,imported:p.imported,heldMembers:p.heldMembers};
 if(digest(inventory)!=='2d6d3b7b4433fd3fbbdcd91bdee139f973c6b1b45e98eaa165a91777e21d0492')return false;
 // These member books use current teaching snapshots. A full text-only review
 // cannot expose them as a complete voiced lesson selection.
 const slots=new Set(p.bindings.map(b=>b.snapshotSha256+':'+b.role));
 return p.imported.every(([,keys])=>keys.every(key=>slots.has(key+':headword')&&slots.has(key+':example')));
}

// The selector has already validated every full snapshot and recording. The
// UI only needs word fields and references into this one ordered variant list.
// Keep evidence, membership hashes and fallback routes in the build manifest.
export function vocabularyProjectionModule(projection,encode=JSON.stringify){
 const indices=new Map(projection.variants.map((row,i)=>[row.key,i]));
 const position=key=>{
  const index=indices.get(key);
  if(index===undefined)throw Error('unselected vocabulary reference');
  return index;
 };
 const data={
  variants:projection.variants.map(({word,candidate,blocked})=>({word,blocked,candidate:candidate?position(digest(candidate)):null})),
  views:Object.fromEntries(viewNames.map(name=>[name,projection.views[name].map(position)])),
  books:projection.books,
  imported:projection.imported.map(([id,keys])=>[id,keys.map(position)]),
  bindings:projection.bindings.map(b=>[position(b.snapshotSha256),b.role,b.selectionKey,b.text])
 };
 return `import {matchesWordEdition} from '@/lib/word-edition-compatibility';
 const p=${encode(data)};
 const rows=keys=>keys.map(k=>p.variants[k].word);
 ${viewNames.map(n=>'export const '+n+'=rows(p.views.'+n+');').join('\n')}
 export const WORKFLOW_BOOKS=p.books,importedCatalogs=new Map(p.imported.map(([id,keys])=>[id,rows(keys)]));
 export const FULL4109_CURRENT_MODE=true,PRIVATE_AUDIO_LABEL='随包音频';
 const byId=new Map(),byAudio=new Map();
 function add(map,id,row){const list=map.get(id);if(list)list.push(row);else map.set(id,[row]);}
 for(const v of p.variants)add(byId,v.word.id,v);
 for(const b of p.bindings)add(byAudio,p.variants[b[0]].word.id,b);
 const match=w=>byId.get(w.id)?.find(v=>matchesWordEdition(v.word,w));
 export const isPrivateWordAudioBlocked=w=>match(w)?.blocked??true;
 export const isPrivatePronunciationHold=w=>p.variants.some(v=>v.word.word===w&&v.blocked);
 export function getPrivateCandidateLearningWord(w){
   const index=match(w)?.candidate;
   if(index==null)return null;
   const candidate=p.variants[index].word;
   return getWordAudioBindingForSnapshot(candidate,'headword')&&getWordAudioBindingForSnapshot(candidate,'example')?candidate:null;
 }
 export function getWordAudioBindingForSnapshot(w,role){
   const b=byAudio.get(w.id)?.find(row=>row[1]===role&&matchesWordEdition(p.variants[row[0]].word,w));
   return b?{materialId:w.id,segmentId:role,audioKey:b[2],text:b[3],label:PRIVATE_AUDIO_LABEL}:null;
 }
 export const getPrivateWordAudioLabel=w=>getWordAudioBindingForSnapshot(w,'headword')&&getWordAudioBindingForSnapshot(w,'example')?PRIVATE_AUDIO_LABEL:null;`;
}
