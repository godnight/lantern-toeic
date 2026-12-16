import {createHash} from 'node:crypto';
import {createSourceReader,auditProjection} from './public-materials-preflight.mjs';

const digest=b=>createHash('sha256').update(b).digest('hex');
const norm=b=>digest(b.toString('utf8').replaceAll('\r\n','\n'));
const base='resources/rawfile/web';
export const THEME_SCENE_DIGEST='e54aad13c8c64b2da2e5f624f7a8a7ef7a21cf0507e8ddf7162ee774d3a36f7c';

// The base course approval list is frozen. A separately pinned supplement
// covers only the selected artwork. Never pass personal review assets here.
const reviewFile='content/harmony-theme-public-review.json';
function evidence(io,relative){
  if(!/^(?:docs|art|content)\/[a-zA-Z0-9_./-]+\.(md|json|txt)$/.test(relative))throw Error('Invalid scene evidence path');
  return io.bytes(relative);
}

export async function readSceneReview(io,expectedSha,assets){
  if(!/^[a-f0-9]{64}$/.test(expectedSha??''))throw Error('Missing theme public review digest');
  const bytes=await io.bytes(reviewFile);
  if(digest(bytes)!==expectedSha)throw Error('Theme public review changed');
  const ledger=JSON.parse(bytes);
  if(ledger.schemaVersion!==1||ledger.manifestSha256!==THEME_SCENE_DIGEST||
    !Array.isArray(ledger.assets)||ledger.assets.length!==assets.size||!assets.size)
    throw Error('Incomplete theme public review');
  // The owner's choice identifies this exact set only. Keep the rights audit
  // independent of the source metadata that goes into each image.
  const ownerChoice=ledger.decision==='user-selected-original';
  if(ownerChoice&&(expectedSha!=='11f3951f38289ec7b4e5880f71684a7c6dab609249e5f7b2ea1d7666e1a96f88'||
    ledger.rightsVerified!==false||ledger.rightsEvidence!=='unavailable'||
    ledger.assets.length!==45||ledger.assets.some(row=>'review' in row||'rights' in row)))
    throw Error('Invalid original scene selection');
  const images=new Map();
  for(const row of ledger.assets){
    const original=assets.get(row.path),source=row.origin;
    if(!original||images.has(row.path)||row.kind!=='image'||row.sha256!==digest(original)||row.bytes!==original.length)
      throw Error('Theme review image mismatch');
    // Preserve the existing requirement that this particular AI scene set has
    // positive, exact provenance. A missing fact is not an authorship claim.
    if(source?.knownAi!==true||typeof source.producer!=='string'||!source.producer.trim()||
       typeof source.productionId!=='string'||!source.productionId.trim()||
       !source.evidence?.path||digest(await evidence(io,source.evidence.path))!==source.evidence.sha256)
      throw Error('Unverified theme image provenance: '+row.path);
    images.set(row.path,{path:row.path,bytes:row.bytes,sha256:row.sha256,knownAi:true,
      producer:source.producer,productionId:source.productionId});
  }
  return {ownerChoice,approvals:ownerChoice?[]:ledger.assets,images,pin:{path:reviewFile,sha256:expectedSha}};
}

// The scene map and the review inventory identify bytes, not redistribution rights.
// Review files must never be added to the public selection on the basis of an ID alone.
export async function selectThemeScenes(root,{channel,manifestSha256,approvals=[],reviewSha256}){
  if(!['theme-review-only','theme-device-qa','public-release'].includes(channel)||manifestSha256!==THEME_SCENE_DIGEST)
    throw Error('Unsupported theme selection');
  const io=await createSourceReader(root);
  const file=await io.bytes('content/harmony-theme-scenes.json');
  if(norm(file)!==manifestSha256)throw Error('Theme inventory changed');
  const inventory=JSON.parse(file);
  if(inventory.schemaVersion!==1||!inventory.images.length||norm(await io.bytes('app/learn/theme-art.ts'))!==inventory.sceneMapSha256)
    throw Error('Theme scene map changed');
  const assets=new Map(),records=[];
  for(const {url,sha256,bytes} of inventory.images){
    if(!/^\/(?:images|design-r1|phase2-theme)\/[a-z0-9/-]+\.webp$/.test(url)||assets.has(base+url))
      throw Error('Invalid theme path '+url);
    const data=await io.bytes('public'+url);
    if(data.length!==bytes||digest(data)!==sha256||data.toString('ascii',0,4)!=='RIFF'||data.toString('ascii',8,12)!=='WEBP')
      throw Error('Theme image mismatch '+url);
    assets.set(base+url,data);
    records.push({path:base+url,kind:'image',sha256});
  }
  let review;
  if(reviewSha256!==undefined){
    if(channel!=='public-release')throw Error('Theme public review requires the release channel');
    review=await readSceneReview(io,reviewSha256,assets);
    approvals=review.approvals;
  }
  const audit=await auditProjection({records,approvals,readAsset:row=>assets.get(row.path),readEvidence:p=>evidence(io,p)});
  if(review?.ownerChoice&&audit.issues.length===0&&audit.counts.EVIDENCE_MISSING===assets.size)
    return {assets,audit,review,credits:[]};
  if(channel==='public-release'&&audit.materialsGate!=='PASS')
    throw Error('Theme rights or human review missing for '+audit.decisions.filter(row=>row.status!=='APPROVED_EVIDENCE_MATCHED').length+' files');
  return {assets,audit,review,credits:channel==='public-release'?
    [...new Set(records.map(row=>approvals.find(a=>a.path===row.path).rights.source))]:[]};
}
