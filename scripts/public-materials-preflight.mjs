import {createHash} from 'node:crypto';
import {readFile,lstat,readdir,realpath} from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {parseManifest,parsePrivateManifest,PRODUCTION_MANIFEST_SHA256} from './prune-web-natural-media.mjs';

const HERE=path.dirname(fileURLToPath(import.meta.url)),DEFAULT_ROOT=path.resolve(HERE,'..');
const SHA=/^[a-f0-9]{64}$/,MEDIA=/\.(?:mp3|wav|m4a|webm|ogg|aac|png|jpe?g|webp|gif|svg|avif|ico)$/i;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const slash=value=>value.split(path.sep).join('/');
const gateFields=['formalAllowed','publishAllowed','humanReviewed','humanListeningPerformed','humanAccepted'];
const issue=(code,detail)=>({code,detail});
export function validReviewDate(review){
  const value=review?.reviewedAt;
  if(review?.reviewedAtPrecision==='day'){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
    const parsed=new Date(value+'T00:00:00Z');
    return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
  }
  return !Object.hasOwn(review||{},'reviewedAtPrecision')&&typeof value==='string'&&
    /^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value));
}

/** Fail closed on explicit holds before considering any supplemental approval. */
export async function auditProjection({records,approvals=[],issues=[],readAsset,readEvidence}){
  const failures=[...issues],lookup=new Map(),decisions=[],seenRecords=new Set();
  for(const approval of approvals){
    if(!approval||typeof approval.path!=='string'||lookup.has(approval.path))failures.push(issue('INVALID_APPROVALS','Missing or duplicate asset path'));
    else lookup.set(approval.path,approval);
  }
  for(const record of records){
    let status='EVIDENCE_MISSING',reason='No exact public-rights and human-review evidence';
    if(seenRecords.has(record.path))failures.push(issue('DUPLICATE_PROJECTION_PATH',record.path));seenRecords.add(record.path);
    const malformed=(record.gates||[]).some(g=>typeof g.value!=='boolean');
    if(malformed)failures.push(issue('INVALID_ADMISSION_FIELD',record.path));
    const denied=(record.gates||[]).filter(g=>g.value===false);
    const approval=lookup.get(record.path);
    if(denied.length){status='PUBLIC_BLOCKED';reason=[...new Set(denied.map(g=>`${g.source}:${g.field}=false`))].join('; ');}
    else if(approval&&!malformed){
      try{
        if(approval.scope!=='public-distribution'||!SHA.test(approval.sha256)||
          approval.rights?.status!=='verified'||typeof approval.rights.source!=='string'||!approval.rights.source.trim()||
          approval.review?.status!=='approved'||typeof approval.review.reviewer!=='string'||!approval.review.reviewer.trim()||
          !validReviewDate(approval.review))throw Error('Incomplete approval');
        for(const proof of [approval.rights.evidence,approval.review.evidence]){
          if(!proof||!SHA.test(proof.sha256)||hash(await readEvidence(proof.path))!==proof.sha256)throw Error('Evidence missing or changed');
        }
        if(record.sha256&&record.sha256!==approval.sha256)throw Error('Inventory identity differs');
        if(hash(await readAsset(record))!==approval.sha256)throw Error('Asset missing or hash differs');
        status='APPROVED_EVIDENCE_MATCHED';reason='Exact asset and local evidence hashes match declared public rights and human review';
      }catch(error){reason=error.message;}
    }
    decisions.push({path:record.path,kind:record.kind,status,reason,sources:record.sources||[]});
  }
  if(records.length===0)failures.push(issue('EMPTY_PROJECTION','No material projection was established'));
  const counts={APPROVED_EVIDENCE_MATCHED:0,PUBLIC_BLOCKED:0,EVIDENCE_MISSING:0};
  for(const decision of decisions)counts[decision.status]++;
  const passed=failures.length===0&&counts.PUBLIC_BLOCKED===0&&counts.EVIDENCE_MISSING===0;
  return {materialsGate:passed?'PASS':'BLOCKED',exitCode:passed?0:1,readyForRelease:false,counts,issues:failures,decisions,
    evidenceVerification:'Local file/hash consistency only; this tool cannot authenticate a reviewer or establish legal rights'};
}

export async function createSourceReader(root){
  const base=await realpath(root),cache=new Map(),inputs=[];
  const safe=async relative=>{
    if(typeof relative!=='string'||!relative||relative.includes('\\')||path.posix.isAbsolute(relative)||relative.split('/').some(p=>!p||p.startsWith('.')||p.includes(':')))throw Error('Unsafe project-relative path');
    let current=base;
    for(const part of relative.split('/')){current=path.join(current,part);if((await lstat(current)).isSymbolicLink())throw Error('Symlink/reparse path rejected');}
    const actual=await realpath(current);
    if(!actual.startsWith(base+path.sep))throw Error('Path outside source');
    return actual;
  };
  const bytes=async relative=>{
    if(cache.has(relative))return cache.get(relative);
    const file=await safe(relative),stat=await lstat(file);
    if(!stat.isFile()||stat.size>64*1024*1024)throw Error('Invalid or oversized input: '+relative);
    const value=await readFile(file);cache.set(relative,value);inputs.push({path:relative,bytes:value.length,sha256:hash(value)});return value;
  };
  return {base,safe,bytes,json:async relative=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bytes(relative))),inputs};
}

function strings(value,result=[]){
  if(typeof value==='string')result.push(value);
  else if(Array.isArray(value))for(const child of value)strings(child,result);
  else if(value&&typeof value==='object')for(const child of Object.values(value))strings(child,result);
  return result;
}
function gates(value,source){
  const result=gateFields.filter(field=>Object.hasOwn(value||{},field)).map(field=>({source,field,value:value[field]}));
  if(/^PRIVATE/.test(value?.status||'')||value?.distribution==='private-practice')result.push({source,field:'privateOnly',value:false});
  if(/HOLD|WITHHELD|REJECTED/.test(value?.status||'')||/HOLD|WITHHELD|REJECTED/.test(value?.qualityStatus||''))result.push({source,field:'hold',value:false});
  return result;
}
export function collectPackAdmission(doc,source){
  const parent=gates(doc,source),bySha=new Map(),all=[...parent];
  for(const clip of doc.clips||[]){
    const flags=gates(clip,source);all.push(...flags);
    if(SHA.test(clip.sha256||''))bySha.set(clip.sha256,[...(bySha.get(clip.sha256)||[]),...flags]);
  }
  for(const sha of doc.knownAssetSha256Hold||[])if(SHA.test(sha)){
    const held={source,field:'knownAssetSha256Hold',value:false};all.push(held);bySha.set(sha,[...(bySha.get(sha)||[]),held]);
  }
  return {parent,bySha,index:all};
}
function deepGates(value,source,result=[]){
  if(Array.isArray(value))for(const item of value)deepGates(item,source,result);
  else if(value&&typeof value==='object'){result.push(...gates(value,source));if(value.knownAssetSha256Hold?.length)result.push({source,field:'knownAssetSha256Hold',value:false});for(const item of Object.values(value))if(item&&typeof item==='object')deepGates(item,source,result);}
  return result;
}
export function runtimeIndexGates(doc,source,known=[]){return [...known,...deepGates(doc,source)];}
export function versionMatches({pkg,release,app,expectedVersionCode}){
  return Number.isSafeInteger(expectedVersionCode)&&expectedVersionCode>0&&app?.bundleName==='com.lantern.toeic'&&
    app.versionCode===expectedVersionCode&&typeof app.versionName==='string'&&pkg?.version===app.versionName&&
    release?.version===app.versionName&&(!Object.hasOwn(release,'versionCode')||release.versionCode===expectedVersionCode);
}

/** Source-only projection: never invokes sync:web, Vite, prune, or a build. */
export async function inspectProject({root=DEFAULT_ROOT,target='harmony',expectedVersionCode,approvalsFile='content/formal-materials-approvals.json'}={}){
  const io=await createSourceReader(root),issues=[],records=new Map(),groups=[],require=createRequire(path.join(io.base,'package.json'));
  const add=record=>{
    const prior=records.get(record.path);
    if(prior){prior.gates.push(...(record.gates||[]));prior.sources.push(...(record.sources||[]));if(record.sha256&&prior.sha256&&prior.sha256!==record.sha256)issues.push(issue('CONFLICTING_IDENTITY',record.path));else if(record.sha256)prior.sha256=record.sha256;}
    else records.set(record.path,{gates:[],sources:[],...record});
  };
  const readRequired=async file=>{try{return await io.json(file);}catch(error){issues.push(issue('MISSING_OR_INVALID_INPUT',file+': '+error.message));return null;}};
  const pkg=await readRequired('package.json'),release=await readRequired('release-manifest.json'),app=(await readRequired('harmony/AppScope/app.json5'))?.app;
  if(!versionMatches({pkg,release,app,expectedVersionCode}))issues.push(issue('VERSION_OR_APPLICATION_MISMATCH','Expected exact application/version inputs'));
  const projectionInputs=['mobile/vite.config.ts','mobile/scripts/sync-audio.mjs','harmony/scripts/sync-web.mjs','worker/index.ts','public/sw.js'];
  const projectionSources={};
  for(const file of projectionInputs)try{projectionSources[file]=(await io.bytes(file)).toString('utf8');}catch(error){issues.push(issue('MISSING_PROJECTION_INPUT',file));}
  if(!/publicDir\s*:\s*['"]\.\.\/public['"]/.test(projectionSources['mobile/vite.config.ts']||''))issues.push(issue('UNSUPPORTED_PROJECTION','Vite publicDir must be reviewed again'));
  if(!['harmony','hosted'].includes(target))issues.push(issue('UNSUPPORTED_TARGET',String(target)));

  const mediaSources=[
    ['content/questions-v041-listening150-media.json',150,174],
    ['content/questions-v041-listening50-media.json',50,60],
    ['content/questions-v041-part1-twelve-media.json',12,12],
  ];
  const packageGates=new Map(),critical=new Map();
  for(const [file,questionCount,trackCount] of mediaSources){
    const doc=await readRequired(file);if(!doc)continue;
    const units=doc.units||[],tracks=units.reduce((n,unit)=>n+(unit.body?1:0)+(unit.questionTracks?.length||0),0);
    const packIds=[...new Set([...(doc.packIds||[]),...units.map(unit=>unit.packId).filter(Boolean)])];
    if(doc.questionIds?.length!==questionCount||tracks!==trackCount||!packIds.length)issues.push(issue('MEDIA_COVERAGE_MISMATCH',file));
    const flags=gates(doc,file);if(flags.length<3)issues.push(issue('MISSING_ADMISSION_FIELDS',file));
    critical.set(path.basename(file),flags);
    for(const pack of packIds)packageGates.set(pack,[...(packageGates.get(pack)||[]),...flags]);
    groups.push({source:file,questions:doc.questionIds?.length,tracks,packIds,flags});
  }
  for(const file of ['content/questions-v041-listening50-text-image-gates.json','content/questions-v041-listening150-text-image-gates.json','content/questions-v041-part1-twelve-gate.json']){
    const doc=await readRequired(file);if(!doc)continue;
    const all=[...gates(doc,file)];
    for(const question of doc.questions||[]){
      const flags=[...gates(doc,file),...gates(question,file)];all.push(...flags);
      if(question.image?.url)add({path:question.image.url,kind:'image',file:'public'+question.image.url,sha256:question.image.sha256,gates:flags,sources:[file]});
    }
    critical.set(path.basename(file),all);
  }
  // Existing manifests are inventories, not rights or human-review approval.
  const upstreamPaths=new Set();
  try{
    const upstream=await io.bytes('worker/natural-media-manifest.json');
    if(hash(upstream)!==PRODUCTION_MANIFEST_SHA256)throw Error('Pinned upstream inventory differs');
    parseManifest(upstream).entries.forEach(entry=>upstreamPaths.add(entry.path));
    parsePrivateManifest(await io.bytes('worker/local-candidate-media-manifest.json'),await io.bytes('scripts/local-candidate-images-manifest.json'));
  }catch(error){issues.push(issue('FIXED_INVENTORY_CHECK_FAILED',error.message));}
  for(const file of ['worker/natural-media-manifest.json','worker/local-candidate-media-manifest.json','scripts/local-candidate-images-manifest.json']){
    const doc=await readRequired(file);if(!doc)continue;
    if(!Array.isArray(doc.entries)||!doc.entries.length){issues.push(issue('EMPTY_MEDIA_INVENTORY',file));continue;}
    for(const entry of doc.entries){
      if(typeof entry.path!=='string'||!entry.path.startsWith('/')||!SHA.test(entry.sha256)){issues.push(issue('INVALID_MEDIA_INVENTORY',file));continue;}
      const privateFlags=/^PRIVATE/.test(doc.status||'')?[{source:file,field:'privateOnly',value:false}]:[];
      add({path:entry.path,kind:entry.path.endsWith('.mp3')?'audio':entry.path.endsWith('.png')?'image':'index',file:'public'+entry.path,sha256:entry.sha256,gates:privateFlags,sources:[file]});
    }
  }
  // Inactive historical packs remain files in the current publicDir projection.
  const publicFiles=[];
  async function walk(relative){
    const directory=await io.safe(relative);
    for(const entry of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const file=relative+'/'+entry.name;
      if(entry.isSymbolicLink()){issues.push(issue('UNSAFE_PROJECTION_LINK',file));continue;}
      if(entry.isDirectory())await walk(file);else if(entry.isFile())publicFiles.push(file);
      if(publicFiles.length>50000)throw Error('Projection capacity exceeded');
    }
  }
  await walk('public');
  const heldHashes=new Set(),clipAdmission=new Map(),packIds=[...new Set(publicFiles.map(file=>file.match(/^public\/audio\/natural\/([^/]+)\/manifest\.json$/)?.[1]).filter(Boolean))];
  for(const pack of packIds){
    const file=`public/audio/natural/${pack}/manifest.json`,doc=await readRequired(file);if(!doc)continue;
    packageGates.set(pack,[...(packageGates.get(pack)||[]),...gates(doc,file)]);
    clipAdmission.set(pack,collectPackAdmission(doc,file));
    for(const sha of doc.knownAssetSha256Hold||[])if(SHA.test(sha))heldHashes.add(sha);
    groups.push({source:file,packId:pack,clips:doc.clips?.length,flags:gates(doc,file)});
  }
  for(const file of publicFiles){
    const url=file.slice('public'.length),pack=url.match(/^\/audio\/natural\/([^/]+)\//)?.[1];
    const clipFlags=pack?(file.endsWith('.mp3')?[...(clipAdmission.get(pack)?.bySha.get(path.posix.basename(file,'.mp3'))||[]),...(heldHashes.has(path.posix.basename(file,'.mp3'))?[{source:'manifest knownAssetSha256Hold',field:'hold',value:false}]:[])]:clipAdmission.get(pack)?.index||[]):[];
    if(MEDIA.test(file)||pack){add({path:url,kind:MEDIA.test(file)?/\.(mp3|wav|m4a|webm|ogg|aac)$/i.test(file)?'audio':'image':'index',file,gates:pack?[...(packageGates.get(pack)||[]),...clipFlags]:[],sources:['mobile/vite.config.ts:publicDir',...(pack?[`pack:${pack}`]:[])]});}
  }
  // Additional offline copies are distinct from public/natural files.
  if(target==='harmony'){
    const offline=await readRequired('mobile/offline-audio/manifest.json');
    for(const clip of offline?.clips||[])if(typeof clip.file==='string')add({path:'/audio/offline/'+clip.file,kind:'audio',file:'mobile/offline-audio/mp3/'+clip.file,sha256:clip.sha256,gates:gates(clip,'mobile/offline-audio/manifest.json'),sources:['mobile/scripts/sync-audio.mjs']});
  }
  for(const file of ['art/theme-art-provenance-2026-10-12.json','art/map-art-provenance.json','art/whale-themes-v1.json','art/whale-scenes-20261115.json']){
    const doc=await readRequired(file);if(!doc)continue;
    for(const asset of doc.assets||[]){const url=asset.path||asset.file;if(typeof url==='string'&&url.startsWith('/')&&records.has(url))add({path:url,sha256:asset.sha256,gates:gates(asset,file),sources:[file]});}
  }

  // Traverse actual entry imports, including lazy imports. Never execute a module.
  const ts=require('typescript'),seen=new Set(),queue=['mobile/src/main.tsx'];
  const extra=target==='hosted'?['worker/index.ts','public/sw.js']:[];queue.push(...extra);
  while(queue.length){
    const file=queue.shift();if(seen.has(file))continue;seen.add(file);
    let bytes;try{bytes=await io.bytes(file);}catch(error){issues.push(issue('MISSING_RUNTIME_IMPORT',file));continue;}
    if(MEDIA.test(file)){add({path:'module:'+file,kind:/\.(mp3|wav|m4a|webm|ogg|aac)$/i.test(file)?'audio':'image',file,sha256:hash(bytes),sources:['runtime asset import']});continue;}
    if(file.endsWith('.json')){
      let doc;try{doc=JSON.parse(bytes);}catch{issues.push(issue('INVALID_RUNTIME_INDEX',file));continue;}
      const markers=strings(doc).filter(s=>/v040-natural-|^\/listening(?:12|200)/.test(s));
      const family=file.includes('part1-twelve')?'content/questions-v041-part1-twelve-media.json':file.includes('listening150')?'content/questions-v041-listening150-media.json':file.includes('listening50')?'content/questions-v041-listening50-media.json':null;
      const flags=runtimeIndexGates(doc,file,[...(critical.get(path.basename(file))||[]),...(family?critical.get(path.basename(family))||[]:[])]);
      if(markers.length||flags.length)add({path:'module:'+file,kind:'index',file,sha256:hash(bytes),gates:flags,sources:['runtime import graph']});
      continue;
    }
    const text=bytes.toString('utf8'),ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true),imports=[],references=[];
    function visit(node){
      if(ts.isStringLiteral(node))references.push(node.text);
      if((ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node))&&/^data:(?:image|audio)\//.test(node.text))add({path:'inline:'+file+':'+hash(Buffer.from(node.text)),kind:node.text.startsWith('data:audio/')?'audio':'image',file,sha256:hash(bytes),sources:['embedded source media']});
      if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier&&!node.importClause?.isTypeOnly&&ts.isStringLiteral(node.moduleSpecifier))imports.push(node.moduleSpecifier.text);
      if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword){if(node.arguments.length===1&&ts.isStringLiteral(node.arguments[0]))imports.push(node.arguments[0].text);else issues.push(issue('UNRESOLVED_DYNAMIC_IMPORT',file));}
      ts.forEachChild(node,visit);
    }visit(ast);
    if(file.endsWith('.css'))for(const match of text.matchAll(/url\(\s*['"]?([^'"\s)]+)['"]?\s*\)/g)){
      const url=match[1];
      if(url.startsWith('data:image/'))add({path:'inline:'+file+':'+hash(Buffer.from(url)),kind:'image',file,sha256:hash(bytes),sources:['inline CSS image']});
      else if(!url.startsWith('/')&&!/^(?:https?:|data:|#)/.test(url))imports.push(url);
    }
    const referredPacks=[...packageGates.keys()].filter(pack=>references.some(value=>value.includes(pack)));
    if(referredPacks.length||references.some(value=>value.includes('/listening12/')))add({path:'module:'+file,kind:'index',file,sha256:hash(bytes),gates:referredPacks.flatMap(pack=>packageGates.get(pack)||[]),sources:['literal runtime/Worker/cache reference']});
    for(const specifier of imports){
      if(!specifier.startsWith('.')&&!specifier.startsWith('@/'))continue;
      const base=specifier.startsWith('@/')?specifier.slice(2):path.posix.normalize(path.posix.join(path.posix.dirname(file),specifier));
      const candidates=[base,base+'.ts',base+'.tsx',base+'.js',base+'.json',base+'/index.ts',base+'/index.tsx'];let found=false;
      for(const candidate of candidates){try{const actual=await io.safe(candidate);if((await lstat(actual)).isFile()){queue.push(candidate);found=true;break;}}catch{/* Try extension candidates, report unresolved below. */}}
      if(!found&&!/\.css$/.test(base))issues.push(issue('UNRESOLVED_RUNTIME_IMPORT',file+' -> '+specifier));
    }
  }
  let approvals=[];
  try{const ledger=await io.json(approvalsFile);if(ledger.schemaVersion!==1||!Array.isArray(ledger.assets))throw Error('Invalid approval ledger');approvals=ledger.assets;}catch(error){issues.push(issue('APPROVAL_LEDGER_NOT_VERIFIED',approvalsFile+': '+error.message));}
  const result=await auditProjection({records:[...records.values()],approvals,issues,
    readAsset:record=>io.bytes(record.file),readEvidence:async file=>{
      if(!/^(?:docs|art|content)\/.+\.(?:md|json|txt)$/.test(file||'')||/(?:secret|credential|password|keystore|signing)/i.test(file))throw Error('Unsafe evidence reference');
      return io.bytes(file);
    }});
  return {...result,toolSha256:hash(await readFile(fileURLToPath(import.meta.url))),target,version:{package:pkg?.version,versionCode:app?.versionCode},projection:'SOURCE_PROJECTION_ONLY',artifactVerified:false,networkAndRangeVerified:false,
    groups,runtimeModules:seen.size,projectionInputs:io.inputs.filter(item=>projectionInputs.includes(item.path)),inputInventory:io.inputs,
    sourcePublicFiles:publicFiles.length,
    deliveryProjection:target==='harmony'?{staticPublicMedia:'publicDir copied through mobile/dist into rawfile/web',additionalAudio:'mobile/offline-audio/mp3 -> audio/offline',excludedRootFiles:['sw.js','manifest.webmanifest','offline.html']}:{staticPruneEntries:upstreamPaths.size,prunedUrlsStillDeliveredBy:'Worker proxy using fixed upstream manifest',privateAudioMembersRetained:14,privateImagesRetained:12,serviceWorker:'public/sw.js'},
    projectionFingerprint:hash(JSON.stringify([...records.values()].map(r=>[r.path,r.file,r.sha256||null]).sort())),
    limits:['No build/copy/prune/network/subprocess is performed','Source projection is not an unpacked final .app or Hosted artifact','APPROVED means declared local evidence matched, not an automated legal/human judgment','Playback, anonymous direct URL/Range, and cache behavior require later final-artifact validation']};
}

export async function runCli(argv,{out=console.log,root=DEFAULT_ROOT}={}){
  try{
    const options={root},seen=new Set();
    for(let i=0;i<argv.length;i++){
      const arg=argv[i];if(!['--target','--expected-version-code','--approvals'].includes(arg)||seen.has(arg)||!argv[i+1]||argv[i+1].startsWith('--'))throw Error('Usage: --expected-version-code N [--target harmony|hosted] [--approvals project-relative.json]');seen.add(arg);
      const value=argv[++i];if(arg==='--target')options.target=value;else if(arg==='--expected-version-code')options.expectedVersionCode=Number(value);else{
        if(!/^(?:docs|art|content)\/[A-Za-z0-9_./-]+\.json$/.test(value)||/(?:\.env|secret|credential|password|keystore|signing|profile)/i.test(value))throw Error('Approval input must be a non-secret project evidence JSON');
        options.approvalsFile=value;
      }
    }
    const result=await inspectProject(options);out(JSON.stringify(result,null,2));return result.exitCode;
  }catch(error){out(JSON.stringify({materialsGate:'BLOCKED',readyForRelease:false,exitCode:1,issues:[issue('PREFLIGHT_INPUT_ERROR',error.message)]},null,2));return 1;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=await runCli(process.argv.slice(2));
