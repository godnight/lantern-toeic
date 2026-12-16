// Actual next-content Shared build: complete AU lessons, immutable revisions,
// and all thirteen numbered bilingual listening scenes. No SDK export/signing.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';
import {selectPhotoAuditionInputs} from '../scripts/select-photo-audition.mjs';
import {readCapacityDailyInputs,appendDailyQuestions} from '../scripts/select-capacity-daily.mjs';
import {readCapacityAnswerRevision,CAP_REVISION_ROOT} from '../scripts/select-capacity-answer-revision.mjs';
import {readCapacityAuCompletion,CAP_AU_ROOT} from '../scripts/select-capacity-au-completion.mjs';
import {readCapacityAuRevision} from '../scripts/select-capacity-au-revision.mjs';
import {REVISION_ROOT} from '../scripts/build-capacity-au-revision.mjs';
import {buildPhotoAuditionStage,exportNativeResourceOverlay} from '../scripts/build-public-release.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),sha=b=>createHash('sha256').update(b).digest('hex');
const encode=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const [baseFile,earSourceRoot,mode]=process.argv.slice(2);
assert(baseFile&&earSourceRoot,'Usage: node tests/content-convergence-build.mjs BASE_37_SELECTION EAR_SOURCE_ROOT');
assert(mode===undefined||mode==='--catalog-only','Unknown mode');
const out=await mkdtemp(path.join(tmpdir(),'lantern-content-convergence-'));
const report={status:'RUNNING',out,sourceRoot:root,source:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
 toolSha256:sha(await readFile(fileURLToPath(import.meta.url))),checks:[],artifacts:{},humanApproved:false,readyForRelease:false};
try{
 const io=await createSourceReader(root),opts={channel:'audition-only'},baseBytes=await readFile(baseFile),selection=JSON.parse(baseBytes);
 const wordBytes=await readFile(path.join(root,'content/vocabulary.json')),words=JSON.parse(wordBytes);
 // This fixed historical selection predates the reviewed v-document translation
 // correction. Re-pin its exact current input; no other word is substituted.
 assert.equal(selection.words.length,1);
 for(const item of selection.words){assert.equal(item.id,'v-document');item.sourceSha256=sha(wordBytes);item.sha256=sha(JSON.stringify(words.find(w=>w.id===item.id)));}
 // This candidate replaces only the old SAPI headword with the existing,
 // provenance-pinned Kokoro noun. It does not alter the old package or records.
 const headwords=selection.clips.filter(c=>c.wordId==='v-document'&&c.role==='word');
 assert.equal(headwords.length,1);assert.equal(headwords[0].sha256,'8846956aa1b218e47ab09f1211b5d36322b839bad95213f78bee0cefa0d1e51b');
 Object.assign(headwords[0],{role:'headword',sourceSha256:sha(await readFile(path.join(root,'content/natural-audio-manifest.json'))),
  sha256:'3f2a8173be86b301421cf5286efdb8edc2933ae1bf7590ff199c63868379ed26'});
 const photo=q=>q.id?.startsWith('v049-p1x12-')||q.questionId?.startsWith('v049-p1x12-');
 for(const [rows,file]of [[selection.questions,'content/questions-v041-part1-twelve.json'],[selection.images,'content/questions-v041-part1-twelve-gate.json'],[selection.clips,'content/questions-v041-part1-twelve-media.json']]){
  const digest=sha(await readFile(path.join(root,file)));for(const row of rows.filter(photo))row.sourceSha256=digest;
 }
 const base=await selectPhotoAuditionInputs(root,selection);assert.equal(base.questions.length,37);
 const dailySelection=await io.json('docs/reviews/capacity-daily-20261202/selection.json');
 const answerRevision=await io.json(CAP_REVISION_ROOT+'/selection.json'),auCompletion=await io.json(CAP_AU_ROOT+'/selection.json'),auRevision=await io.json(REVISION_ROOT+'/selection.json');
 const daily=await readCapacityDailyInputs(io,dailySelection,opts);
 const revised=await readCapacityAnswerRevision(io,answerRevision,daily,opts);
 const completed=await readCapacityAuCompletion(io,auCompletion,revised,opts);
 const selected=await readCapacityAuRevision(io,auRevision,completed,opts);
 const original=appendDailyQuestions(base.questions,daily.questions),current=appendDailyQuestions(base.questions,selected.questions);
 const activeQuestionIds=[...base.questions.map(q=>q.id),...selected.activeQuestionIds];
 assert.equal(original.questions.length,352);assert.equal(current.questions.length,504);assert.equal(activeQuestionIds.length,413);
 assert.deepEqual(current.questions.slice(0,352),original.questions);
 const catalogs={schemaVersion:1,currentVersion:current.catalogVersion,activeQuestionIds,catalogs:[
  {catalogVersion:original.previousCatalogVersion,questions:base.questions},
  {catalogVersion:original.catalogVersion,questions:original.questions},
  {catalogVersion:current.catalogVersion,questions:current.questions}],
  note:'Exact selected client catalogues. Preserve existing server catalogues when appending; no production admission or material approval is implied.'};
 const chosen={...selection,dailyCourse:{...dailySelection,answerRevision,auCompletion,auRevision},earListening:JSON.parse(await readFile(path.join(earSourceRoot,'selection.json')))};
 await writeFile(path.join(out,'selection.json'),encode(chosen));await writeFile(path.join(out,'catalogs.json'),encode(catalogs));
 await writeFile(path.join(out,'daily-input.json'),encode(selected.input));
 report.inputs={baseSelectionPath:path.resolve(baseFile),baseSelectionSha256:sha(baseBytes),earSourceRoot:path.resolve(earSourceRoot),selectionSha256:sha(encode(chosen)),catalogsSha256:sha(encode(catalogs))};
 report.model={currentVersion:current.catalogVersion,previousVersion:original.catalogVersion,compatibleQuestions:504,activeQuestions:413,activeDailyQuestions:376,
  listeningGroups:selected.input.listening.groups.length,readingGroups:selected.input.reading.groups.length};
 report.checks.push('all 352 existing question identities and answer data retained; 413 current questions selected');
 if(mode==='--catalog-only')report.status='PREPARED_CATALOG_ONLY_NO_FRONTEND_BUILD';
 else{
 const result=await buildPhotoAuditionStage({directory:path.join(out,'shared'),selection:chosen,earSourceRoot});
 assert.equal(result.manifest.channel,'audition-only');assert.equal(result.manifest.readyForRelease,false);
 const files=result.manifest.files,dailyAudio=files.filter(f=>f.path.includes('/audio/cap01-daily/'));
 assert.equal(dailyAudio.length,85);
 const earCatalogFile=files.find(f=>f.path.endsWith('/audio/ear-listening/catalog.json'));assert(earCatalogFile);
 const earCatalog=JSON.parse(await readFile(path.join(result.directory,earCatalogFile.path)));
 assert.equal(earCatalog.playlists.length,13);assert.equal(earCatalog.playlists.reduce((n,p)=>n+p.distinctLines,0),520);
 const earPaths=earCatalog.playlists.flatMap(p=>p.items.map(i=>'resources/rawfile/web'+i.source));
 assert.equal(earPaths.length,13);assert.equal(new Set(earPaths).size,13);
 for(const name of earPaths)assert(files.some(f=>f.path===name&&f.path.endsWith('.mp3')));
 assert(!files.some(f=>/source-wav|model\.bin|safetensors|\.pth$/.test(f.path)));
 report.checks.push('85 exact daily audio resources and 13 final scene MP3s selected; no production WAVs or TTS models included');
 for(const allowTestFixture of [false,true])await assert.rejects(exportNativeResourceOverlay(result.directory,result.manifestSha256,path.join(out,'forbidden-sdk-'+allowTestFixture),{allowTestFixture}),/not eligible/);
 report.checks.push('unapproved audition remains rejected by SDK export with or without fixture option');
 report.artifacts.with={directory:result.directory,manifestSha256:result.manifestSha256,files:files.length,dailyAudio:85,
  earAudio:13,earAudioBytes:files.filter(f=>earPaths.includes(f.path)).reduce((n,f)=>n+f.bytes,0),bytes:files.reduce((n,f)=>n+f.bytes,0)};
 report.status='PASS_COMPILED_CONTENT_CONVERGENCE_HUMAN_PENDING';
 }
}catch(error){report.status='FAIL';report.error=String(error.stack||error);process.exitCode=1;}
await writeFile(path.join(out,'report.json'),encode(report));console.log(JSON.stringify(report,null,2));
