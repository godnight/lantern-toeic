import {auditPublishedProjection} from './formal-publication.mjs';
import {createHash} from 'node:crypto';
import {auditProjection,collectPackAdmission,createSourceReader} from './public-materials-preflight.mjs';
import {verifyNumberedEarAssembly} from './verify-ear-numbered-assembly.mjs';

export const EAR_CATALOG='public/audio/ear-listening/catalog.json';
export const EAR_REVIEW='docs/reviews/ear-listening-20261202/materials.json';
export const EMPTY_EAR_CATALOG={schemaVersion:1,playlists:[]};
const web='resources/rawfile/web/';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const encode=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const validHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const requireInput=(ok,detail)=>{if(!ok)throw Error('Ear listening selection: '+detail);};
const sourcePattern=/^\/audio\/(?:natural\/v040-(?:natural|kokoro)-[a-f0-9]{12}\/[a-f0-9]{64}|ear-listening\/[a-z0-9-]+)\.mp3$/;

// The selection binds both the actual playlist and its review inventory. The
// audition channel never turns review declarations into public approval.
export async function readEarListeningInputs(io,selection,{channel='public-release',approvals=[]}={}){
  requireInput(['public-release','isolated-build-test','audition-only'].includes(channel),'unknown channel');
  if(selection===undefined)return {catalog:EMPTY_EAR_CATALOG,assets:new Map(),attributions:[]};
  requireInput(selection&&Object.keys(selection).length===2&&validHash(selection.catalogSha256)&&validHash(selection.reviewSha256),'expected exact catalog and review digests');
  const catalogBytes=await io.bytes(EAR_CATALOG),reviewBytes=await io.bytes(EAR_REVIEW);
  requireInput(hash(catalogBytes)===selection.catalogSha256&&hash(reviewBytes)===selection.reviewSha256,'catalog or review changed');
  const catalog=JSON.parse(catalogBytes),review=JSON.parse(reviewBytes);
  requireInput(catalog.schemaVersion===1&&Array.isArray(catalog.playlists)&&catalog.playlists.length>0&&catalog.playlists.length<=20,'catalog shape');
  requireInput(review.schemaVersion===1&&Array.isArray(review.items)&&Array.isArray(review.legacyShortPlaylists),'review shape');
  const numbered=review.numberedPrograms??[];
  requireInput(Array.isArray(numbered),'numbered programs shape');
  const seenPrograms=new Set();
  const assets=new Map(),contents=new Map(),records=[],seenPlaylists=new Set(),seenReviewed=new Set(),cache=new Map();
  const sourceIndex=review.items.length?JSON.parse(await io.bytes('content/natural-audio-catalog-v1.json')):null;
  const bindings=review.items.length?JSON.parse(await io.bytes('content/word-audio-bindings-v040.json')).currentBindings:[];
  const parentGate={source:EAR_REVIEW,field:'publicAllowed',value:review.publicAllowed===true};
  const add=(name,kind,bytes,gates)=>{
    requireInput(!contents.has(name),'duplicate material '+name);
    contents.set(name,bytes);records.push({path:name,kind,sha256:hash(bytes),gates});
    if(kind==='audio')assets.set(name,bytes);
  };
  add(EAR_CATALOG,'text',catalogBytes,[parentGate]);
  for(const playlist of catalog.playlists){
    requireInput(playlist&&/^[a-z0-9-]{1,80}$/.test(playlist.id)&&!seenPlaylists.has(playlist.id)&&typeof playlist.title==='string'&&playlist.title.length<=120,'playlist identity');
    seenPlaylists.add(playlist.id);
    requireInput(Number.isInteger(playlist.repetitions)&&playlist.repetitions>=1&&playlist.repetitions<=10&&Array.isArray(playlist.items)&&playlist.items.length>0&&playlist.items.length<=150&&playlist.items.length%playlist.repetitions===0,'playlist bounds');
    const count=playlist.items.length/playlist.repetitions,first=playlist.items.slice(0,count);
    requireInput(playlist.items.every((item,index)=>JSON.stringify(item)===JSON.stringify(first[index%count])),'repeated queue changed');
    requireInput(Number.isFinite(playlist.seconds)&&Math.abs(playlist.items.reduce((sum,item)=>sum+item.seconds,0)-playlist.seconds)<0.01,'duration mismatch');
    let lines=0;
    for(const item of first){
      requireInput(item&&sourcePattern.test(item.source)&&validHash(item.sha256)&&Number.isFinite(item.seconds)&&item.seconds>0&&item.seconds<=3600&&Array.isArray(item.lines)&&item.lines.length>0&&item.lines.length<=500,'item shape');
      let previous=-1;
      for(const [index,line] of item.lines.entries()){
        requireInput(Number.isFinite(line.at)&&line.at>=0&&line.at<item.seconds&&line.at>previous&&typeof line.en==='string'&&line.en.trim()&&line.en.length<=2000&&typeof line.zh==='string'&&line.zh.length<=2000,'line shape');
        requireInput(line.ukAt===undefined||Number.isFinite(line.ukAt)&&line.ukAt>=line.at&&line.ukAt<item.seconds,'second voice timing');
        requireInput(line.usAt===undefined||Number.isFinite(line.usAt)&&line.usAt>line.at&&Number.isFinite(line.ukAt)&&line.ukAt>line.usAt&&line.ukAt<(item.lines[index+1]?.at??item.seconds),'numbered voice timing');
        previous=line.at;lines++;
      }
      const assetPath=web+item.source.slice(1);
      if(assets.has(assetPath)){requireInput(item.programId===undefined&&hash(assets.get(assetPath))===item.sha256,'conflicting shared recording');continue;}
      const bytes=await io.bytes('public'+item.source);requireInput(hash(bytes)===item.sha256,'audio digest '+item.source);
      let gates=[parentGate];
      if(item.programId!==undefined){
        requireInput(item.wordId===undefined&&item.programId===playlist.id&&!seenPrograms.has(item.programId),'numbered program identity');
        const rows=numbered.filter(row=>row.id===item.programId);requireInput(rows.length===1,'missing or ambiguous numbered review');
        const row=rows[0];
        requireInput([row.programPath,row.assemblyPath].every(name=>typeof name==='string'&&/^docs\/reviews\/ear-listening-[0-9]{8}\/[a-z0-9-]+\/(?:program|assembly)\.json$/.test(name))&&row.programPath!==row.assemblyPath,'numbered review path');
        const programRaw=await io.bytes(row.programPath),assemblyRaw=await io.bytes(row.assemblyPath);
        requireInput(hash(programRaw)===row.programSha256&&hash(assemblyRaw)===row.assemblySha256,'numbered review digest');
        const verified=await verifyNumberedEarAssembly(JSON.parse(programRaw),JSON.parse(assemblyRaw),source=>io.bytes('public'+source),bytes);
        requireInput(JSON.stringify(verified.playlist)===JSON.stringify(playlist),'numbered catalog changed');
        seenPrograms.add(row.id);
        gates.push(...['formalAllowed','publishAllowed','humanListeningPerformed'].map(field=>({source:EAR_REVIEW+'#'+row.id,field,value:row[field]===true})));
        const manifests=new Map();
        for(const segment of verified.plan.segments){
          if(!manifests.has(segment.manifestPath))manifests.set(segment.manifestPath,collectPackAdmission(JSON.parse(verified.inputs.get(segment.manifestPath)),segment.manifestPath));
          const admission=manifests.get(segment.manifestPath);
          gates.push(...admission.parent,...(admission.bySha.get(segment.sha256)||[]));
        }
        add(row.programPath,'text',programRaw,gates);add(row.assemblyPath,'text',assemblyRaw,gates);
      }else if(item.wordId!==undefined){
        const rows=review.items.filter(row=>row.id===item.wordId&&row.source===item.source);
        requireInput(rows.length===1,'missing or ambiguous review '+item.wordId);
        const row=rows[0];seenReviewed.add(row.id);
        requireInput(row.sha256===item.sha256&&row.bytes===bytes.length&&row.seconds===item.seconds&&item.lines.length===1&&row.text===item.lines[0].en&&row.translation===item.lines[0].zh&&row.textSha256===hash(row.text),'review content mismatch '+row.id);
        const matches=bindings.filter(binding=>binding.wordId===row.id&&binding.slot==='example');
        requireInput(matches.length===1,'missing or ambiguous current binding');
        const binding=matches[0];
        requireInput(binding.privatePracticeEligible===true&&binding.mp3Sha256===row.sha256&&binding.packId===row.packId&&
          binding.requestContextHash===row.requestContextHash&&binding.textSha256===row.textSha256&&binding.audio?.voiceProfileId===row.voiceProfileId,'current binding changed');
        const routes=(sourceIndex.routes[binding.audio.audioKey]||[]).filter(route=>sourceIndex.packs[route[0]]?.packId===row.packId&&
          route[2]===row.textSha256&&route[3]===row.sha256&&route[4]===binding.audio.audioKey&&route[5]===row.requestContextHash&&route[6]===binding.audio.materialId);
        requireInput(routes.length===1,'current audio route changed');
        requireInput(/^\/audio\/natural\/v040-(?:natural|kokoro)-[a-f0-9]{12}\/manifest\.json$/.test(row.manifestPath)&&row.admissionPath===row.manifestPath.replace('manifest.json','admission.json'),'source inventory path');
        if(!cache.has(row.manifestPath)){
          const raw=await io.bytes('public'+row.manifestPath),admissionRaw=await io.bytes('public'+row.admissionPath);
          requireInput(hash(raw)===row.manifestFileSha256&&hash(admissionRaw)===row.admissionFileSha256,'source inventory digest');
          cache.set(row.manifestPath,{pack:JSON.parse(raw),admission:JSON.parse(admissionRaw)});
        }
        const {pack,admission}=cache.get(row.manifestPath),clips=pack.clips.filter(clip=>clip.sha256===item.sha256);
        requireInput(pack.packId===row.packId&&admission.packId===row.packId&&clips.length===1,'source recording identity');
        const clip=clips[0];
        requireInput(clip.text===row.text&&clip.durationSeconds===item.seconds&&clip.bytes===bytes.length&&clip.voiceProfileId===row.voiceProfileId&&clip.provenanceSha256===row.provenanceSha256,'source recording content');
        requireInput(!(pack.knownAssetSha256Hold||[]).includes(clip.sha256)&&!(pack.knownAssetSha256Hold||[]).includes(clip.sourceWavSha256),'held recording');
        requireInput(!sourceIndex.blockedAssetSha256.includes(clip.sha256)&&!sourceIndex.blockedAssetSha256.includes(clip.sourceWavSha256)&&
          !sourceIndex.blockedContexts.some(([id,context])=>id===binding.audio.materialId&&context===row.requestContextHash),'catalog hold');
        const all=collectPackAdmission(pack,row.manifestPath);
        gates.push(...all.parent,...(all.bySha.get(item.sha256)||[]),...collectPackAdmission(admission,row.admissionPath).parent,
          ...collectPackAdmission(binding,'content/word-audio-bindings-v040.json#'+row.id+'/example').parent,
          ...['formalAllowed','publishAllowed','humanListeningPerformed'].map(field=>({source:EAR_REVIEW+'#'+row.id,field,value:row[field]===true})));
      }else{
        const matches=review.legacyShortPlaylists.filter(row=>row.id===playlist.id&&JSON.stringify(row)===JSON.stringify(playlist));
        requireInput(matches.length===1,'unreviewed short playlist');
      }
      add(assetPath,'audio',bytes,gates);
    }
    requireInput(lines===playlist.distinctLines,'line count');
  }
  requireInput(seenReviewed.size===review.items.length,'unused or duplicated review row');
  requireInput(seenPrograms.size===numbered.length,'unused or duplicated numbered review row');
  if(channel!=='audition-only'){
    const result=await auditPublishedProjection({io,channel,records,approvals,readAsset:row=>contents.get(row.path),readEvidence:file=>{
      requireInput(typeof file==='string'&&/^(?:docs|art|content)\/.+\.(?:md|json|txt)$/.test(file)&&!/(?:secret|credential|password|keystore|signing)/i.test(file),'unsafe review evidence');
      return io.bytes(file);
    }});
    requireInput(result.materialsGate==='PASS',result.decisions.filter(row=>row.status!=='APPROVED_EVIDENCE_MATCHED').map(row=>row.path+': '+row.reason).join('; '));
  }
  assets.set(web+'audio/ear-listening/catalog.json',catalogBytes);
  return {catalog,assets,records,recordContents:contents,attributions:channel==='audition-only'?['磨耳朵短句与录音：逐项来源见固定试听清单，仅供本机审读试听，公开许可与具名人审待核。']:[...new Set(approvals.filter(a=>contents.has(a.path)).map(a=>a.rights.source))]};
}

export async function selectEarListeningInputs(root,selection,options){
  return readEarListeningInputs(await createSourceReader(root),selection,options);
}
