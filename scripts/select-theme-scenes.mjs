import {createHash} from 'node:crypto';
import {createSourceReader,auditProjection} from './public-materials-preflight.mjs';

const digest=b=>createHash('sha256').update(b).digest('hex');
const norm=b=>digest(b.toString('utf8').replaceAll('\r\n','\n'));
const base='resources/rawfile/web';
export const THEME_SCENE_DIGEST='e54aad13c8c64b2da2e5f624f7a8a7ef7a21cf0507e8ddf7162ee774d3a36f7c';

// The scene map and the review inventory identify bytes, not redistribution rights.
// Review files must never be added to the public selection on the basis of an ID alone.
export async function selectThemeScenes(root,{channel,manifestSha256,approvals=[]}){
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
  const audit=await auditProjection({records,approvals,readAsset:row=>assets.get(row.path),readEvidence:p=>{
    if(!/^(?:docs|art|content)\/[a-zA-Z0-9_./-]+\.(md|json|txt)$/.test(p))throw Error('Invalid scene evidence path');
    return io.bytes(p);
  }});
  if(channel==='public-release'&&audit.materialsGate!=='PASS')
    throw Error('Theme rights or human review missing for '+audit.decisions.filter(row=>row.status!=='APPROVED_EVIDENCE_MATCHED').length+' files');
  return {assets,audit,credits:channel==='public-release'?
    [...new Set(records.map(row=>approvals.find(a=>a.path===row.path).rights.source))]:[]};
}
