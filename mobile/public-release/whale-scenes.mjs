import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {THEME_SCENE_DIGEST} from '../../scripts/select-theme-scenes.mjs';

import {requireWhaleSet,isWhaleScene} from '../../scripts/public-theme-policy.mjs';
const base='resources/rawfile/web';
const sha=value=>createHash('sha256').update(value).digest('hex');

// Materialize just the two approved display choices from the pinned source map.
// Neither the original six-theme table nor paths to omitted images reach the client.
export async function whaleSceneModule(root){
  const read=async name=>(await readFile(path.join(root,name),'utf8')).replaceAll('\r\n','\n');
  const inventory=await read('content/harmony-theme-scenes.json');
  const map=await read('app/learn/theme-art.ts');
  if(sha(inventory)!==THEME_SCENE_DIGEST||sha(map)!==JSON.parse(inventory).sceneMapSha256)
    throw Error('Theme source map differs from reviewed inventory');
  const {transform}=await import('esbuild');
  const {code}=await transform(map,{loader:'ts',format:'esm'});
  const source=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const assets={},foreground={},layers={};
  for(const theme of ['whale-bay','whale-moon']){
    const table=layers[theme]={};
    for(const slot of ['todayHero','todayRest','vocabularyOverview','reviewOverview','progressOverview','practiceOverview','resourceLibrary','wordComplete']){
      const bg=source.sceneAsset(theme,slot),fg=source.foregroundSceneAsset(theme,slot);
      if(!isWhaleScene(bg?.path)||!isWhaleScene(fg?.path))throw Error('Unselected theme dependency');
      assets[bg.id]=bg;
      if(fg.id!==bg.id)foreground[fg.id]=fg;
      table[slot]=[bg.id,fg.id];
    }
  }
  requireWhaleSet([...Object.values(assets),...Object.values(foreground)].map(row=>base+row.path));
  return [
    'export const ASSETS='+JSON.stringify(assets)+';',
    'const layers='+JSON.stringify(layers)+',foreground='+JSON.stringify(foreground)+';',
    'export const sceneAsset=(theme,slot)=>ASSETS[layers[theme]?.[slot]?.[0]]??null;',
    'export const foregroundSceneAsset=(theme,slot)=>foreground[layers[theme]?.[slot]?.[1]]??sceneAsset(theme,slot);'
  ].join('\n');
}
