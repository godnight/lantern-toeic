import {readFile,readdir,lstat} from 'node:fs/promises';
import path from 'node:path';
import {createSourceReader} from '../../scripts/public-materials-preflight.mjs';
import {sha,canonical,assertPrivateChannel,FROZEN} from './prepare.mjs';

const check=(ok,message)=>{if(!ok)throw Error('Private candidate plugin: '+message);};
const normalize=p=>p.replaceAll('\\','/');
const dataId='\0lantern-private-candidate:data';
const earId='\0lantern-private-candidate:ear';
export const BASE_QUERY='?private-candidate-base';
const metadata=['catalogs.json','daily-input.json','ear-catalog.json','preservation.json','source-pins.json'];

export async function readPrivateCandidate(directory,manifestSha256,root){
 check(/^[a-f0-9]{64}$/.test(manifestSha256??''),'explicit manifest SHA required');
 const io=await createSourceReader(directory),raw=await io.bytes('private-candidate.json');
 check(sha(raw)===manifestSha256,'manifest digest');
 const manifest=JSON.parse(raw);assertPrivateChannel(manifest.channel);
 check(manifest.schemaVersion===1&&manifest.materialsStatus==='PENDING'&&manifest.humanReviewed===false&&manifest.formalAllowed===false&&manifest.readyForRelease===false,'candidate review status');
 const files=new Map();
 for(const row of manifest.files){
  check(!files.has(row.path)&&(metadata.includes(row.path)||/^audio\/(?:cap01-daily\/[a-f0-9]{64}\.(?:mp3|wav)|ear-listening\/scene-[a-z0-9-]+\.mp3)$/.test(row.path)),'unexpected/duplicate member');
  const bytes=await io.bytes(row.path);check(bytes.length===row.bytes&&sha(bytes)===row.sha256,'member changed '+row.path);files.set(row.path,bytes);
 }
 check(metadata.every(file=>files.has(file))&&files.size===103,'input inventory');
 const present=[];
 async function walk(dir,prefix=''){for(const entry of await readdir(dir,{withFileTypes:true})){
  const name=prefix+entry.name;check(!entry.isSymbolicLink(),'symlink/reparse');
  if(entry.isDirectory())await walk(path.join(dir,entry.name),name+'/');else{check(entry.isFile(),'non-file member');present.push(name);}
 }}
 await walk(io.base);check(canonical(present.sort())===canonical([...files.keys(),'private-candidate.json'].sort()),'extra or missing input');
 const json=name=>JSON.parse(files.get(name));
 const catalogs=json('catalogs.json'),daily=json('daily-input.json'),ear=json('ear-catalog.json'),preservation=json('preservation.json'),pins=json('source-pins.json');
 check(catalogs.schemaVersion===1&&catalogs.currentVersion===manifest.currentVersion,'catalogue header');
 const rows=new Map();
 for(const row of catalogs.catalogs){check(!rows.has(row.catalogVersion)&&row.catalogVersion==='practice-v1:'+sha(canonical(row.questions)),'catalogue digest');rows.set(row.catalogVersion,row.questions);}
 const questions=rows.get(catalogs.currentVersion),base=rows.get(FROZEN.base325),byId=new Map(questions?.map(q=>[q.id,q]));
 check(questions?.length===792&&byId.size===792&&base?.length===325&&rows.size===11,'catalogue counts');
 check(catalogs.activeQuestionIds.length===701&&new Set(catalogs.activeQuestionIds).size===701&&catalogs.activeQuestionIds.every(id=>byId.has(id)),'active catalogue');
 for(const old of rows.values())for(const q of old)check(canonical(byId.get(q.id))===canonical(q),'historical identity conflict');
 const active=new Set(catalogs.activeQuestionIds),groups=new Map();
 for(const q of questions){const key=q.groupId?`group:${q.part}:${q.groupId}`:q.id,flags=groups.get(key)||new Set();flags.add(active.has(q.id));groups.set(key,flags);}
 check(![...groups.values()].some(flags=>flags.size>1),'split material group');
 const audio=new Set(),trackIds=new Set();
 for(const row of daily.tracks){
  check(byId.has(row.question.id)&&canonical(byId.get(row.question.id))===canonical(row.question)&&!trackIds.has(row.question.id),'daily question binding');trackIds.add(row.question.id);
  const name=row.track.url.slice(1),bytes=files.get(name),digest=sha(bytes??'');
  check(name.startsWith('audio/cap01-daily/')&&bytes&&name.includes(digest)&&row.track.sourceId==='daily-audio:'+digest,'daily audio binding');audio.add(name);
 }
 for(const course of [daily.reading,daily.listening]){
  for(const group of course.groups)for(const q of group.questions)check(active.has(q.id)&&canonical(q)===canonical(byId.get(q.id)),'daily active group');
  for(const plan of course.plans)for(const week of plan.weeks)for(const slot of week.slots){
   check(!slot.missing?.length,'daily missing audio slot');
   for(const q of slot.task?.questions??[])check(active.has(q.id)&&canonical(q)===canonical(byId.get(q.id)),'daily scheduled question');
  }
 }
 check(audio.size===85&&ear.playlists.length===13&&ear.playlists.flatMap(p=>p.items).reduce((n,x)=>n+x.lines.length,0)===520,'selected audio inventory');
 for(const item of ear.playlists.flatMap(p=>p.items)){const name=item.source.slice(1);check(files.has(name)&&sha(files.get(name))===item.sha256,'scene audio');audio.add(name);}
 check(audio.size===98&&[...files.keys()].filter(name=>name.startsWith('audio/')).every(name=>audio.has(name)),'unreferenced audio');
 const source=await createSourceReader(root);
 for(const row of pins.privateSource.files){const bytes=await source.bytes(row.path);check(bytes.length===row.bytes&&sha(bytes)===row.sha256,'private source changed '+row.path);}
 // The original public directory remains the private build's asset source. Only
 // new, content-addressed recordings may be added; no old audio is overwritten.
 for(const name of audio){const old=path.join(root,'public',name);if(await lstat(old).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;})){
  const bytes=await source.bytes('public/'+name);check(sha(bytes)===sha(files.get(name)),'would overwrite original audio '+name);
 }}
 return {manifest,manifestSha256,catalogs,daily,ear,preservation,pins,files};
}

export function privateCatalogModule(){return `
import * as original from './question-catalog.ts${BASE_QUERY}';
export * from './question-catalog.ts${BASE_QUERY}';
import {catalogs} from 'lantern-private-candidate:data';
import {sealPracticeCatalog,practiceCatalogIdentity} from './practice-catalog-identity';
import {activePracticeQuestions} from './practice-active-catalog';
import {practiceUnits} from './practice-selection';
const byVersion=new Map(original.PRACTICE_QUESTION_CATALOGS.map(q=>[practiceCatalogIdentity(q),q]));
for(const row of catalogs.catalogs){
 if(!byVersion.has(row.catalogVersion)){sealPracticeCatalog(row.questions,row.catalogVersion);byVersion.set(row.catalogVersion,row.questions);}
}
export const QUESTIONS=byVersion.get(catalogs.currentVersion);
if(!QUESTIONS||QUESTIONS.length!==792)throw Error('private-candidate-catalogue-missing');
export const ACTIVE_QUESTIONS=activePracticeQuestions(QUESTIONS,catalogs.activeQuestionIds);
export const PRACTICE_QUESTION_CATALOGS=Object.freeze([...byVersion.values()]);
export const QUESTION_CATALOG_VERSIONS=Object.freeze({...original.QUESTION_CATALOG_VERSIONS,privateCandidate792:catalogs.currentVersion});
export const QUESTION_CATALOG_STATS=Object.freeze({...original.QUESTION_CATALOG_STATS,
 availableQuestions:ACTIVE_QUESTIONS.length,availableUnits:practiceUnits(ACTIVE_QUESTIONS).length});
`;}

export async function privateCandidatePlugin({root,directory,manifestSha256}){
 root=path.resolve(root);const input=await readPrivateCandidate(directory,manifestSha256,root);
 let outDir;
 return {name:'private-candidate-inputs',enforce:'pre',
  configResolved(config){outDir=path.resolve(config.root,config.build.outDir);},
  resolveId(id,importer){
   if(id==='lantern-private-candidate:data')return dataId;
   const absolute=id.startsWith('@/')?path.join(root,id.slice(2)):path.isAbsolute(id)?id:
    id.startsWith('.')&&importer?path.resolve(path.dirname(importer.split('?')[0]),id):null;
   if(absolute&&normalize(path.relative(root,absolute))==='public/audio/ear-listening/catalog.json')return earId;
  },
  load(id){
   if(id===dataId)return 'export const catalogs='+JSON.stringify(input.catalogs)+';';
   if(id===earId)return 'export default '+JSON.stringify(input.ear)+';';
  },
  transform(code,id){
   const relative=normalize(path.relative(root,id));
   if(relative==='lib/question-catalog.ts')return {code:privateCatalogModule(),map:null};
   if(relative==='lib/capacity-daily-input.ts')return {code:'export const CAPACITY_DAILY_INPUT='+JSON.stringify(input.daily)+';',map:null};
  },
  generateBundle(){
   for(const [fileName,source] of input.files)if(fileName.startsWith('audio/'))this.emitFile({type:'asset',fileName,source});
   this.emitFile({type:'asset',fileName:'audio/ear-listening/catalog.json',source:input.files.get('ear-catalog.json')});
   this.emitFile({type:'asset',fileName:'private-candidate-status.json',source:JSON.stringify({schemaVersion:1,channel:'private-candidate',materialsStatus:'PENDING',humanReviewed:false,formalAllowed:false,readyForRelease:false,manifestSha256,currentVersion:input.catalogs.currentVersion})+'\n'});
  },
  async writeBundle(){
   // Check Vite's actual publicDir-copy/emitted-asset order, not an assumption.
   for(const [name,bytes] of input.files)if(name.startsWith('audio/'))check(sha(await readFile(path.join(outDir,name)))===sha(bytes),'written media mismatch '+name);
   check(sha(await readFile(path.join(outDir,'audio/ear-listening/catalog.json')))===sha(input.files.get('ear-catalog.json')),'written scene catalogue');
  },
 };
}
