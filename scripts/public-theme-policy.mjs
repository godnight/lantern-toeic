import {createHash} from 'node:crypto';

export const PUBLIC_THEME_POLICY='whale-themes-only';
const base='resources/rawfile/web';
const sha=value=>createHash('sha256').update(value).digest('hex');
const sceneRoot=/^resources\/rawfile\/web\/(?:images|design-r1|phase2-theme)\//i;
const whale=/^\/images\/(?:whale-character-scenes-20261122|whale-scenes-20261115|whale-themes)\/[a-z0-9-]+\.webp$/;
// Exact sorted path set, also checked independently at the native package boundary.
export function requireWhaleSet(paths){
  if(paths.length!==26||sha(paths.sort().join('\n'))!=='12ea4fbfe2f6f2feeeaf34277c5bc7a8610d73597ac8c91b8f821f0593614daa')
    throw Error('Unexpected public theme scene inventory');
}
export const isWhaleScene=path=>whale.test(path);
export function selectWhaleScenes(scenes){
  const selected=new Map([...scenes].filter(([name])=>name.startsWith(base)&&whale.test(name.slice(base.length))));
  requireWhaleSet([...selected.keys()]);
  return selected;
}

export function verifyScenePolicy(manifest){
  if(!Object.hasOwn(manifest,'themePolicy'))return;
  if(manifest.channel!=='public-release'||manifest.themePolicy!==PUBLIC_THEME_POLICY)
    throw Error('Unknown or ineligible public theme policy');
  requireWhaleSet(manifest.files.map(row=>row.path).filter(name=>sceneRoot.test(name)));
}
