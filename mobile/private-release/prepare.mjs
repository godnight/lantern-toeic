import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile,mkdir,writeFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createSourceReader} from '../../scripts/public-materials-preflight.mjs';
import {readCapacityDailyInputs,appendDailyQuestions} from '../../scripts/select-capacity-daily.mjs';
import {readCapacityAnswerRevision} from '../../scripts/select-capacity-answer-revision.mjs';
import {readCapacityAuCompletion} from '../../scripts/select-capacity-au-completion.mjs';
import {readCapacityAuRevision} from '../../scripts/select-capacity-au-revision.mjs';
import {readEarListeningInputs} from '../../scripts/select-ear-listening.mjs';

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
const encode=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const check=(ok,message)=>{if(!ok)throw Error('Private candidate: '+message);};
const version=questions=>'practice-v1:'+sha(canonical(questions));
export const SELECTORS=[
 'docs/reviews/capacity-daily-20261202/selection.json',
 'content/candidates/cap01-answer-revision-20261203/selection.json',
 'content/candidates/cap01-au-completion-20261203/selection.json',
 'content/candidates/cap01-au-completion-20261203/revisions/r2/selection.json',
];
export const FROZEN={
 base325:'practice-v1:f163bf92767a1ebb40ec7baa49e00f15bdfe1c487d4b8606f6ec5a0caaca0049',
 auditionCatalogsSha256:'5e36c7a6af780d9254459aff59c50dc1fc03e76ec53b27d5704818e5ad8bdd55',
 earCatalogSha256:'77d69b17672cee1dd5d5a5114f01e0a229ee12e2d7f63fc15a1fbda89b4ba983',
 earReviewSha256:'2e86cbedfa3085c88ea51581aadd804107d0ffa286f4da71fb5a2170d3ae67b6',
 mockV3Sha256:'2cb00b208ebcacb49964b47523c2ea4b256dc9335c0d8d84d29c77bf6a5abc09',
};

// Compile only the existing data/admission modules, not a Shared frontend. No
// substituted imports, test authority, network or browser storage are involved.
export async function loadPrivateBase(root){
 root=path.resolve(root);
 const compiled=await build({absWorkingDir:root,stdin:{contents:`import * as q from './lib/question-catalog';
 import * as w from './lib/learning-word-views';
 export const snapshot={questions:q.QUESTIONS,catalogs:q.PRACTICE_QUESTION_CATALOGS.map(questions=>({questions})),
 versions:q.QUESTION_CATALOG_VERSIONS,stats:q.QUESTION_CATALOG_STATS,
 words:w.WORKFLOW_WORDS,books:w.WORKFLOW_BOOKS,scenes:w.SCENE_WORDS,expressions:w.EXPRESSION_WORDS};`,
  resolveDir:root,sourcefile:'private-candidate-data-entry.ts',loader:'ts'},
  bundle:true,platform:'node',format:'cjs',target:'node22',write:false,metafile:true,packages:'external',alias:{'@':root},logLevel:'silent'});
 const module={exports:{}};
 new Function('require','module','exports',compiled.outputFiles[0].text)(createRequire(path.join(root,'package.json')),module,module.exports);
 const data=JSON.parse(JSON.stringify(module.exports.snapshot));
 data.catalogs=data.catalogs.map(row=>({...row,catalogVersion:version(row.questions)}));
 const io=await createSourceReader(root);
 for(const file of Object.keys(compiled.metafile.inputs).filter(f=>f!=='private-candidate-data-entry.ts').sort())await io.bytes(file.replaceAll('\\','/'));
 for(const file of ['content/wordlists/wordbooks.json','content/wordlists/merged-memberships.json',
  'content/word-card-reference.json','content/dictionary-metadata.json','content/resources-v2.ts',
  'content/exams/catalogue.json','mobile/offline-audio/manifest.json','mobile/src/main.tsx',
  'lib/load-dictionary.ts','lib/vocabulary-content-catalog.ts'])await io.bytes(file);
 return {...data,sourceInputs:io.inputs};
}

export function combinePrivateCatalogs(base,daily,prior){
 check(base.questions.length===325&&version(base.questions)===FROZEN.base325,'original admitted 325 changed');
 check(daily.questions.length===467&&daily.activeQuestionIds.length===376,'daily edition counts');
 const combined=appendDailyQuestions(base.questions,daily.questions),byId=new Map(combined.questions.map(q=>[q.id,q]));
 const activeQuestionIds=[...base.questions.map(q=>q.id),...daily.activeQuestionIds];
 check(combined.questions.length===792&&new Set(activeQuestionIds).size===701,'combined identity counts');
 const rows=[...base.catalogs,...prior.catalogs],catalogs=[],seen=new Map();
 for(const row of [...rows,{catalogVersion:combined.catalogVersion,questions:combined.questions}]){
  check(row.catalogVersion===version(row.questions),'historical catalogue identity changed');
  const old=seen.get(row.catalogVersion);
  if(old){check(canonical(old)===canonical(row.questions),'conflicting catalogue version');continue;}
  check(new Set(row.questions.map(q=>q.id)).size===row.questions.length,'duplicate historical question');
  for(const q of row.questions){const current=byId.get(q.id);check(current&&canonical(current)===canonical(q),'historical question changed '+q.id);}
  seen.set(row.catalogVersion,row.questions);catalogs.push(row);
 }
 check(prior.catalogs.some(row=>row.questions.length===352)&&prior.catalogs.some(row=>row.questions.length===504),'missing prior daily catalogues');
 const active=new Set(activeQuestionIds),groups=new Map();
 for(const q of combined.questions){const key=q.groupId?`group:${q.part}:${q.groupId}`:'question:'+q.id;const flags=groups.get(key)||new Set();flags.add(active.has(q.id));groups.set(key,flags);}
 check(![...groups.values()].some(flags=>flags.size!==1),'active selection splits a material group');
 return {schemaVersion:1,currentVersion:combined.catalogVersion,activeQuestionIds,catalogs};
}

export function assertPrivateChannel(channel){check(channel==='private-candidate','PENDING materials are eligible only for explicit private-candidate input');}

export async function preparePrivateCandidate({root,directory,earSourceRoot,auditionCatalogsPath,mockExamPath,channel='private-candidate'}){
 assertPrivateChannel(channel);
 check(!await lstat(directory).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}),'destination already exists');
 const io=await createSourceReader(root),base=await loadPrivateBase(root),options={channel:'audition-only'};
 // The source readers validate pending materials without granting formal rights.
 // This new private input is not the compiled audition frontend or its projection.
 const selections=await Promise.all(SELECTORS.map(file=>io.json(file)));
 const original=await readCapacityDailyInputs(io,selections[0],options);
 const revised=await readCapacityAnswerRevision(io,selections[1],original,options);
 const completed=await readCapacityAuCompletion(io,selections[2],revised,options);
 const daily=await readCapacityAuRevision(io,selections[3],completed,options);
 const previousRaw=await readFile(auditionCatalogsPath);
 check(sha(previousRaw)===FROZEN.auditionCatalogsSha256,'frozen 37/352/504 catalogues changed');
 const catalogs=combinePrivateCatalogs(base,daily,JSON.parse(previousRaw));
 const earIo=await createSourceReader(earSourceRoot),earSelection=await earIo.json('selection.json');
 check(earSelection.catalogSha256===FROZEN.earCatalogSha256&&earSelection.reviewSha256===FROZEN.earReviewSha256,'r3 listening source changed');
 const ear=await readEarListeningInputs(earIo,earSelection,options);
 check(daily.assets.size===85&&ear.catalog.playlists.length===13&&ear.catalog.playlists.flatMap(p=>p.items).reduce((n,x)=>n+x.lines.length,0)===520,'media inventory');
 const sidecar=await readFile(mockExamPath);check(sha(sidecar)===FROZEN.mockV3Sha256,'A v3 sidecar changed');
 const preserve={wordCount:base.words.length,wordsCanonicalSha256:sha(canonical(base.words)),books:base.books,
  booksCanonicalSha256:sha(canonical(base.books)),sceneWordCount:base.scenes.length,expressionWordCount:base.expressions.length,
  baseQuestionCount:325,baseVersion:FROZEN.base325,baseVersions:base.versions,
  unchangedRuntime:['lib/prepare-study-content.ts','lib/learning-word-views.ts','lib/vocabulary-content-catalog.ts','lib/load-dictionary.ts','lib/word-audio-bindings-v040.ts'],
  userDataMigration:false,automaticExamImport:false};
 const files=new Map([
  ['catalogs.json',encode(catalogs)],['daily-input.json',encode(daily.input)],['ear-catalog.json',encode(ear.catalog)],
  ['preservation.json',encode(preserve)],['source-pins.json',encode({schemaVersion:1,privateSource:{root:path.resolve(root),files:base.sourceInputs},
   dailySource:{root:io.base,files:io.inputs},earSource:{root:earIo.base,files:earIo.inputs},
   inheritedCatalogs:{path:path.resolve(auditionCatalogsPath),bytes:previousRaw.length,sha256:sha(previousRaw)},
   examSidecar:{path:path.resolve(mockExamPath),bytes:sidecar.length,sha256:sha(sidecar),importRoute:'mock-exam/importPackageFile',automaticImport:false}})],
 ]);
 for(const [name,bytes] of [...daily.assets,...ear.assets]){
  if(!/\.(mp3|wav)$/.test(name))continue;
  check(name.startsWith('resources/rawfile/web/audio/'),'unexpected media target');
  const output=name.slice('resources/rawfile/web/'.length);check(!files.has(output),'duplicate media target');files.set(output,bytes);
 }
 check([...files.keys()].filter(x=>/\.(mp3|wav)$/.test(x)).length===98,'85 daily plus 13 scene tracks');
 const manifest={schemaVersion:1,channel,materialsStatus:'PENDING',humanReviewed:false,formalAllowed:false,readyForRelease:false,
  currentVersion:catalogs.currentVersion,counts:{baseQuestions:325,activeQuestions:701,compatibleQuestions:792,
   catalogs:catalogs.catalogs.length,dailyActiveQuestions:376,dailyCompatibleQuestions:467,dailyAudioFiles:85,earScenes:13,earSentences:520},
  files:[...files].map(([path,bytes])=>({path,bytes:bytes.length,sha256:sha(bytes)})).sort((a,b)=>a.path.localeCompare(b.path))};
 await mkdir(directory,{recursive:false});
 for(const [name,bytes] of files){const file=path.join(directory,name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,bytes,{flag:'wx'});}
 const manifestRaw=encode(manifest);await writeFile(path.join(directory,'private-candidate.json'),manifestRaw,{flag:'wx'});
 return {directory:path.resolve(directory),manifestSha256:sha(manifestRaw),catalogsSha256:sha(files.get('catalogs.json')),dailyInputSha256:sha(files.get('daily-input.json')),manifest,preservation:preserve};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const [request]=process.argv.slice(2);check(request,'usage: node mobile/private-release/prepare.mjs <request.json>');
 const result=await preparePrivateCandidate(JSON.parse(await readFile(request,'utf8')));console.log(JSON.stringify(result,null,2));
}
