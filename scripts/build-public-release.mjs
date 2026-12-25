import {selectCapacityDailyInputs,appendDailyQuestions} from './select-capacity-daily.mjs';
import {readCapacityAnswerRevision} from './select-capacity-answer-revision.mjs';
import {readCapacityAuCompletion} from './select-capacity-au-completion.mjs';
import {readCapacityAuRevision} from './select-capacity-au-revision.mjs';
import {createHash} from 'node:crypto';
import {lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {PUBLIC_THEME_POLICY,selectWhaleScenes,verifyScenePolicy} from './public-theme-policy.mjs';
import {selectThemeScenes} from './select-theme-scenes.mjs';
import {createSourceReader} from './public-materials-preflight.mjs';
import {selectPublicInputs} from './select-public-release-inputs.mjs';
import {selectEarListeningInputs} from './select-ear-listening.mjs';
import {readPublicVocabularyInputs} from './public-vocabulary-inputs.mjs';
import {selectPublicExamInputs} from './select-public-exams.mjs';
import {validateOriginalBrandingReview,selectLighthouseBranding} from './original-branding-choice.mjs';
import {prepareAiReleaseMetadata,validateAiDerivations} from './ai-release-metadata.mjs';
import {verifyAiMediaDerivation} from './aigc-media-metadata.mjs';
import {FORMAL_HARMONY_CAPABILITIES,FORMAL_NATIVE_CAPABILITIES_SOURCE,NATIVE_CAPABILITIES_PATH} from './release-capabilities.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const encode=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const web='resources/rawfile/web/';
const selectionFile='content/public-release-selection.json';

function addFile(files,name,bytes){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_./-]*$/.test(name)||name.split('/').some(p=>!p||p==='.'||p==='..')||!Buffer.isBuffer(bytes)||files.has(name)){
    throw Error('Invalid or duplicate public material: '+name);
  }
  files.set(name,bytes);
}
function inventory(files){
  return [...files.keys()].sort().map(path=>({path,bytes:files.get(path).length,sha256:sha256(files.get(path))}));
}
async function readTree(dir,prefix='',files=new Map()){
  for(const item of await readdir(dir,{withFileTypes:true})){
    const name=prefix+item.name,source=path.join(dir,item.name);
    if(item.isDirectory()&&!item.isSymbolicLink())await readTree(source,name+'/',files);
    else if(item.isFile()&&!item.isSymbolicLink())addFile(files,name,await readFile(source));
    else throw Error('Unexpected staging member: '+name);
  }
  return files;
}
export async function verifyPublicStage(directory,expectedSha){
  if((await lstat(directory)).isSymbolicLink())throw Error('Staging symlink');
  const files=await readTree(directory);
  const bytes=files.get('material-manifest.json');
  if(!bytes||sha256(bytes)!==expectedSha)throw Error('Staging manifest digest mismatch');
  const manifest=JSON.parse(bytes);
  files.delete('material-manifest.json');
  if(JSON.stringify(inventory(files))!==JSON.stringify(manifest.files))throw Error('Unexpected, missing or changed staged member');
  verifyScenePolicy(manifest);
  if(manifest.aiMetadata!==undefined){
    if(manifest.channel!=='public-release')throw Error('AI metadata requires the admitted public release channel');
    validateAiDerivations(manifest.aiMetadata,manifest.files);
    for(const row of manifest.aiMetadata.derivations)verifyAiMediaDerivation(files.get(row.path),row);
    const embedded=JSON.parse(files.get(web+'bundle-manifest.json')??'null');
    if(JSON.stringify(embedded?.aiMetadata)!==JSON.stringify(manifest.aiMetadata))throw Error('Embedded AI metadata differs');
  }
  if(manifest.materialReview!==undefined){
    validateOriginalBrandingReview(manifest.materialReview,manifest.files,manifest.channel,manifest.aiMetadata);
    const embedded=JSON.parse(files.get(web+'bundle-manifest.json')??'null');
    if(JSON.stringify(embedded?.materialReview)!==JSON.stringify(manifest.materialReview))throw Error('Embedded material review differs');
  }
  return manifest;
}

// Generate a fresh SDK resource overlay. It has no path into the development
// workspace; the build host can use it in its isolated authority-checked project.
export async function exportNativeResourceOverlay(stage,manifestSha256,destination,{allowTestFixture=false,inspectStage}={}){
  const manifest=await verifyPublicStage(stage,manifestSha256);
  if(manifest.schemaVersion!==1||manifest.readyForRelease!==false||
     !(manifest.channel==='public-release'||allowTestFixture&&manifest.channel==='isolated-build-test'))throw Error('Staging channel is not eligible');
  // The formal CLI exercises the verified public files before creating any SDK
  // input. Isolated fixture and material-only unit tests do not launch browsers.
  const experience=inspectStage&&await inspectStage(stage,manifest,manifestSha256);
  if(experience?.issues.length){
    console.error(JSON.stringify({channel:manifest.channel,manifestSha256,experience}));
    throw Error('Formal experience regression: '+experience.issues.join('; '));
  }
  const packages=new Map();
  for(const file of manifest.files){
    let target;
    if(file.path.startsWith(web))target='entry/src/main/'+file.path;
    else if(/^resources\/base\/media\/(app_icon|start_window_icon)\.png$/.test(file.path))target='AppScope/'+file.path;
    else throw Error('Unexpected native project input: '+file.path);
    const bytes=await readFile(path.join(stage,file.path));
    if(bytes.length!==file.bytes||sha256(bytes)!==file.sha256)throw Error('Staged file changed during export');
    addFile(packages,target,bytes);
  }
  const nativeBytes=Buffer.from(FORMAL_NATIVE_CAPABILITIES_SOURCE);
  addFile(packages,NATIVE_CAPABILITIES_PATH,nativeBytes);
  await mkdir(destination);
  for(const [name,bytes] of packages){
    const target=path.join(destination,name);
    await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes,{flag:'wx'});
  }
  if(JSON.stringify(inventory(await readTree(destination)))!==JSON.stringify(inventory(packages)))throw Error('SDK resource overlay verification failed');
  return {directory:destination,files:packages.size,manifestSha256,channel:manifest.channel,...(experience?{experience}:{}),nativeCapabilities:{path:NATIVE_CAPABILITIES_PATH,bytes:nativeBytes.length,sha256:sha256(nativeBytes),...FORMAL_HARMONY_CAPABILITIES},...(manifest.materialReview?{materialReview:manifest.materialReview}:{})};
}

// Test fixtures have a different channel in both the external and embedded
// manifests. The operator CLI accepts only the repository's release selection.
export async function selectPublicReleaseData({qualificationSelection,market=false}={}){
  const qualification=qualificationSelection!==undefined;
  const io=await createSourceReader(root);
  const baseSelection=qualification?qualificationSelection:await io.json(selectionFile);
  const selection=market&&!qualification?selectLighthouseBranding(baseSelection):baseSelection;
  if(!Array.isArray(selection.questions)||!selection.questions.length)throw Error('正式课程选择为空；未编译或写入发布输入。');
  const ledger=qualification?{assets:[]}:await io.json('content/formal-materials-approvals.json');
  if(!qualification&&(ledger.schemaVersion!==1||!Array.isArray(ledger.assets)))throw Error('Unsupported public approval ledger');
  const {earListening,dailyCourse,examPackages,themeScenes,...courseSelection}=selection;
  const data=await selectPublicInputs({root,selection:courseSelection,approvals:ledger.assets,qualification});
  await appendEarInputs(data,earListening,{channel:qualification?'isolated-build-test':'public-release',approvals:ledger.assets});
  await appendDailyInputs(data,dailyCourse,{channel:qualification?'isolated-build-test':'public-release',approvals:ledger.assets});
  await appendExamInputs(data,examPackages,{channel:qualification?'isolated-build-test':'public-release',approvals:ledger.assets});
  if(themeScenes!==undefined){
    if(qualification)throw Error('Theme scenes require a reviewed public selection');
    const selected=await selectThemeScenes(root,{channel:'public-release',manifestSha256:themeScenes.manifestSha256,approvals:ledger.assets,reviewSha256:themeScenes.reviewSha256});
    for(const [name,bytes] of selected.assets)addFile(data.assets,name,bytes);
    data.attributions.push(...selected.credits);
    data.themeScenes=selected.assets;
    data.themeReview=selected.review;
  }
  if(!qualification){
    const photoIds=new Set(data.questions.filter(q=>q.part===1).map(q=>q.id));
    for(let n=1;n<=12;n++){
      const id='v049-p1x12-'+String(n).padStart(2,'0');
      if(!photoIds.has(id))throw Error('正式首批照片听力组缺少核准题目：'+id);
    }
  }
  return {data,selection,channel:qualification?'isolated-build-test':'public-release'};
}
export async function buildPublicReleaseStage({directory,qualificationSelection}){
  const {data,selection,channel}=await selectPublicReleaseData({qualificationSelection,market:true});
  // Apply only after the complete pinned source inventory and its review are verified.
  // Device previews and private clients retain the original scene table.
  if(channel==='public-release'&&data.themeScenes){
    const scenes=selectWhaleScenes(data.themeScenes);
    for(const key of data.themeScenes.keys())if(!scenes.has(key))data.assets.delete(key);
    data.themeScenes=scenes;
    data.themePolicy=PUBLIC_THEME_POLICY;
  }
  return writeStage(directory,data,selection,channel);
}

// No CLI, SDK-overlay or signing path consumes this channel.
export async function buildPhotoAuditionStage({directory,selection,earSourceRoot}){
  const destination=path.resolve(directory),parent=await realpath(path.dirname(destination));
  const relative=path.relative(await realpath(tmpdir()),parent);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Photo audition requires an existing local temporary parent');
  const {selectPhotoAuditionInputs}=await import('./select-photo-audition.mjs');
  const {earListening,dailyCourse,examPackages,...courseSelection}=selection;
  const {vocabulary,...legacySelection}=courseSelection;
  if(vocabulary&&(legacySelection.words.length||legacySelection.clips.some(c=>Object.hasOwn(c,'wordId'))))throw Error('Full vocabulary audition cannot mix legacy word inputs');
  const data=await selectPhotoAuditionInputs(root,vocabulary?{...legacySelection,schemaVersion:1}:courseSelection);
  if(vocabulary){
    const chosen=await readPublicVocabularyInputs({root,selection:vocabulary,channel:'audition-only'});
    data.words=chosen.words;data.wordProjection=chosen.wordProjection;data.clips.push(...chosen.clips);
    for(const [name,bytes] of chosen.assets){if(data.assets.has(name))throw Error('Duplicate vocabulary resource');data.assets.set(name,bytes);}
    data.attributions.push(...chosen.attributions);
  }
  await appendEarInputs(data,earListening,{channel:'audition-only'},earSourceRoot);
  await appendDailyInputs(data,dailyCourse,{channel:'audition-only'});
  await appendExamInputs(data,examPackages,{channel:'audition-only'});
  return writeStage(path.join(parent,path.basename(destination)),data,selection,'audition-only');
}

async function appendExamInputs(data,selection,options){
  const selected=await selectPublicExamInputs(root,selection,options);
  data.bundledExams=selected.bundledExams;
  for(const [name,bytes]of selected.assets)addFile(data.assets,name,bytes);
  data.attributions.push(...selected.attributions);
}

async function appendDailyInputs(data,selection,options){
  const {answerRevision,auCompletion,auRevision,...dailySelection}=selection??{};
  const original=await selectCapacityDailyInputs(root,selection===undefined?undefined:dailySelection,options);
  const io=await createSourceReader(root);
  const revised=await readCapacityAnswerRevision(io,answerRevision,original,options);
  const completed=await readCapacityAuCompletion(io,auCompletion,revised,options);
  const selected=await readCapacityAuRevision(io,auRevision,completed,options);
  data.dailyCourse=selected.input;
  data.compatibleCatalogs=selected.questions.length?[data.questions]:[];
  if(selected.previousQuestions)data.compatibleCatalogs.push(appendDailyQuestions(data.questions,selected.previousQuestions).questions);
  if(selected.activeQuestionIds)data.activeQuestionIds=[...data.questions.map(q=>q.id),...selected.activeQuestionIds];
  data.questions=appendDailyQuestions(data.questions,selected.questions).questions;
  for(const [name,bytes] of selected.assets){
    if(data.assets.has(name))throw Error('Duplicate daily resource');
    data.assets.set(name,bytes);
  }
  data.attributions.push(...selected.attributions);
}

async function appendEarInputs(data,selection,options,sourceRoot=root){
  const selected=await selectEarListeningInputs(sourceRoot,selection,options);
  data.earCatalog=selected.catalog;
  for(const [name,bytes] of selected.assets){
    if(data.assets.has(name))throw Error('Duplicate selected listening resource: '+name);
    data.assets.set(name,bytes);
  }
  data.attributions.push(...selected.attributions);
}

async function writeStage(directory,data,selection,channel){
  const destination=path.resolve(directory);
  const materialReview=data.materialReview;
  if(materialReview)validateOriginalBrandingReview(materialReview,inventory(data.assets),channel);
  // Do not reuse the private channel dist, SDK resources or another existing stage.
  if(await lstat(destination).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;}))throw Error('Destination must be a new staging directory');
  const aiMetadata=await prepareAiReleaseMetadata({root,data,channel});
  if(data.themeScenes)for(const name of data.themeScenes.keys()){
    if(!data.aiProvenance?.assets[name.slice(web.length-1)]?.image)throw Error('Missing reviewed theme image provenance: '+name);
  }
  const {buildPublicFrontend}=await import('../mobile/public-release/build.mjs');
  const compiled=await buildPublicFrontend({root,questions:data.questions,activeQuestionIds:data.activeQuestionIds,words:data.words,wordProjection:data.wordProjection,clips:data.clips,images:data.images,attributions:data.attributions,earCatalog:data.earCatalog,dailyCourse:data.dailyCourse,compatibleCatalogs:data.compatibleCatalogs,bundledExams:data.bundledExams,aiProvenance:data.aiProvenance,pageNotice:channel==='public-release',...(data.themeScenes?{themeScenes:true,sceneNotice:true,whaleThemesOnly:data.themePolicy===PUBLIC_THEME_POLICY}:{})});
  const files=new Map();
  for(const [name,bytes] of compiled){
    if(name!=='index.html'&&!/^assets\/[A-Za-z0-9_.-]+\.(?:js|css)$/.test(name))throw Error('Unexpected compiler output: '+name);
    addFile(files,web+name,bytes);
  }
  if(!files.has(web+'index.html')||![...files.keys()].some(name=>name.endsWith('.js')))throw Error('Missing compiled application entry');
  for(const [name,bytes] of data.assets)addFile(files,name,bytes);
  addFile(files,web+'attribution.txt',Buffer.from(data.attributions.join('\n')+'\n'));
  const webFiles=inventory(files).filter(f=>f.path.startsWith(web)).map(f=>({...f,path:f.path.slice(web.length)}));
  addFile(files,web+'bundle-manifest.json',encode({schemaVersion:1,platform:'HarmonyOS',channel,selectionSha256:sha256(encode(selection)),nativeBuildVerified:false,...(materialReview?{materialReview}:{}),...(aiMetadata?{aiMetadata}:{}),files:webFiles}));
  const names=[...files.keys()].map(name=>name.toLowerCase());
  if(new Set(names).size!==names.length)throw Error('Case-insensitive member collision');
  const manifest={schemaVersion:1,channel,readyForRelease:false,...(data.themePolicy?{themePolicy:data.themePolicy}:{}),...(materialReview?{materialReview}:{}),...(aiMetadata?{aiMetadata}:{}),files:inventory(files)};
  await mkdir(destination);
  for(const [relative,bytes] of files){
    const filename=path.join(destination,relative);
    await mkdir(path.dirname(filename),{recursive:true});
    await writeFile(filename,bytes,{flag:'wx'});
  }
  const manifestBytes=encode(manifest),digest=sha256(manifestBytes);
  await writeFile(path.join(destination,'material-manifest.json'),manifestBytes,{flag:'wx'});
  await verifyPublicStage(destination,digest);
  return {directory:destination,manifestSha256:digest,manifest};
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  try{
    const args=process.argv.slice(2);
    if(args.length===2&&args[0]==='--out'){
      const result=await buildPublicReleaseStage({directory:args[1]});
      console.log(JSON.stringify({directory:result.directory,manifestSha256:result.manifestSha256,files:result.manifest.files.length,readyForRelease:false,...(result.manifest.materialReview?{materialReview:result.manifest.materialReview}:{})}));
    }else if(args.length===6&&args[0]==='--stage'&&args[2]==='--sha256'&&args[4]==='--overlay'){
      const {inspectFormalStage}=await import('../tests/browser/formal-theme-startup.mjs');
      console.log(JSON.stringify(await exportNativeResourceOverlay(args[1],args[3],args[5],{inspectStage:inspectFormalStage})));
    }else throw Error('Usage: --out NEW_STAGE or --stage STAGE --sha256 HASH --overlay NEW_SDK_INPUTS');
  }catch(error){console.error(error.message);process.exitCode=1;}
}
