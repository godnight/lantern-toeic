import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createSourceReader} from './public-materials-preflight.mjs';
import {rebindNumberedEarAssembly} from './rebind-ear-numbered-assembly.mjs';
import {readEarListeningInputs,EAR_CATALOG,EAR_REVIEW} from './select-ear-listening.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const check=(ok,message)=>{if(!ok)throw Error('Scene preparation: '+message);};

// Assemble no speech here. Consume already assembled, frame-verified tracks and
// retain only a new metadata derivation. The source closure is separate from
// the App projection: the selector exports the 13 final MP3s, never source WAVs.
export async function prepareEarSceneSelection({sourceRoot,scenes,out}){
 check(Array.isArray(scenes)&&scenes.length===13&&new Set(scenes.map(x=>x.id)).size===13,'exact thirteen scenes required');
 const io=await createSourceReader(sourceRoot),files=new Map(),rows=[],playlists=[],origins=[];
 const add=(name,bytes)=>{
  check(typeof name==='string'&&!name.startsWith('/')&&!name.includes('\\')&&!name.split('/').some(p=>!p||p==='.'||p==='..'),'unsafe output path');
  if(files.has(name)){check(files.get(name).equals(bytes),'conflicting common source');return;}
  files.set(name,bytes);
 };
 for(const scene of scenes){
  check(/^[a-z0-9-]+$/.test(scene.id),'scene ID');
  const original=await createSourceReader(scene.assemblyRoot),oldSource=await createSourceReader(scene.originalSourceRoot);
  const originalProgram=await original.json('program.json'),originalReport=await original.json('assembly.json');
  check(originalProgram.id===scene.id&&originalReport.id===scene.id,'assembly identity');
  const program=await io.json('programs/'+scene.id+'.json'),encodedBytes=await original.bytes(originalReport.encoded.file);
  const report=await rebindNumberedEarAssembly({originalProgram,originalReport,program,encodedBytes,
   originalRead:name=>oldSource.bytes('public'+name),readPublicAsset:name=>io.bytes('public'+name)});
  const programPath=`docs/reviews/ear-listening-20261203/${scene.id}/program.json`,assemblyPath=`docs/reviews/ear-listening-20261203/${scene.id}/assembly.json`;
  const programBytes=json(program),reportBytes=json(report);
  add(programPath,programBytes);add(assemblyPath,reportBytes);
  add('public'+report.playlist.items[0].source,encodedBytes);
  for(const source of report.sourcePins)add('public'+source.source,await io.bytes('public'+source.source));
  rows.push({id:scene.id,programPath,programSha256:sha(programBytes),assemblyPath,assemblySha256:sha(reportBytes),
   humanListeningPerformed:false,formalAllowed:false,publishAllowed:false});
  playlists.push(report.playlist);
  origins.push({id:scene.id,originalAssemblyRoot:original.base,originalAssemblySha256:sha(await original.bytes('assembly.json')),
   originalSourceRoot:oldSource.base,encoded:report.encoded,seconds:report.seconds,translationChanges:report.metadataRebind.translationChanges});
 }
 const catalogBytes=json({schemaVersion:1,playlists});
 const reviewBytes=json({schemaVersion:1,publicAllowed:false,items:[],legacyShortPlaylists:[],numberedPrograms:rows});
 add(EAR_CATALOG,catalogBytes);add(EAR_REVIEW,reviewBytes);
 const selection={catalogSha256:sha(catalogBytes),reviewSha256:sha(reviewBytes)};
 const selected=await readEarListeningInputs({bytes:async name=>{check(files.has(name),'missing source '+name);return files.get(name);}},selection,{channel:'audition-only'});
 check(selected.assets.size===14&&[...selected.assets.keys()].filter(p=>p.endsWith('.mp3')).length===13,'final-only App projection');
 for(const channel of ['public-release','isolated-build-test']){
  let rejected=false;try{await readEarListeningInputs({bytes:async name=>files.get(name)},selection,{channel});}catch(error){rejected=/publicAllowed=false/.test(String(error));}
  check(rejected,'unreviewed release must reject');
 }
 add('selection.json',json(selection));
 const inventory=[...files].map(([path,bytes])=>({path,bytes:bytes.length,sha256:sha(bytes)}));
 const result={status:'THIRTEEN_SCENES_PREPARED_FOR_AUDITION',sourceRoot:io.base,selection,
  sceneCount:13,sentenceCount:playlists.reduce((n,p)=>n+p.distinctLines,0),
  appAudioBytes:origins.reduce((n,r)=>n+r.encoded.bytes,0),appAudioSeconds:origins.reduce((n,r)=>n+r.seconds,0),
  appAssets:selected.assets.size,sourceFiles:inventory,scenes:origins,
  sourceWavsIncluded:false,sourceModelsIncluded:false,audioReencodedByPreparation:false,humanApproved:false,publishAllowed:false};
 add('preparation-report.json',json(result));
 await mkdir(out);for(const[name,bytes]of files){const target=path.join(out,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes,{flag:'wx'});}
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const spec=JSON.parse(await readFile(process.argv[2],'utf8'));
 const result=await prepareEarSceneSelection(spec);
 console.log(JSON.stringify({status:result.status,sceneCount:result.sceneCount,sentenceCount:result.sentenceCount,appAudioBytes:result.appAudioBytes,appAudioSeconds:result.appAudioSeconds,out:spec.out}));
}
