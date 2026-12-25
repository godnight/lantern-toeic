import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {publicCoursePlugin} from '../mobile/public-release/build.mjs';
import {PUBLIC_THEME_POLICY,selectWhaleScenes,verifyScenePolicy} from '../scripts/public-theme-policy.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const prefix='resources/rawfile/web';
async function scenes(limited){
  const plugin=publicCoursePlugin(root,{words:[],questions:[],themeScenes:true,whaleThemesOnly:limited},{});
  const output=await build({stdin:{contents:"export * from '@/app/learn/theme-art';export * from '@/lib/private-theme-copy';export {PUBLIC_COURSE_EDITION} from '@/lib/public-course-edition';",
    resolveDir:root,loader:'ts'},bundle:true,write:false,plugins:[plugin],format:'esm',alias:{'@':root}});
  const source=output.outputFiles[0].text;
  return {source,...await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))};
}

test('public theme projection preserves whale foregrounds and backdrops, drops game scenes even on direct lookup',async()=>{
  const current=await scenes(true),previous=await scenes(false);
  assert.equal(current.PUBLIC_COURSE_EDITION.whaleThemesOnly,true);
  assert.equal(previous.PUBLIC_COURSE_EDITION.whaleThemesOnly,undefined);
  assert.equal(Object.keys(current.ASSETS).length,14);
  assert.equal(previous.GAME_THEME_META.hollow.name,'空洞骑士');
  assert.equal(previous.GAME_THEME_META.silk.name,'丝之歌');
  assert.ok(previous.PRIVATE_BRAND.src.includes('knight-icon'));
  assert.equal(current.PRIVATE_THEME_CREDIT,'');
  assert.deepEqual(current.PRIVATE_BRAND,{});
  for(const item of Object.values(current.GAME_THEME_META))assert.equal(item.name,'夜间');
  const seen=new Set();
  for(const slot of ['todayHero','todayRest','vocabularyOverview','reviewOverview','progressOverview','practiceOverview','resourceLibrary','wordComplete']){
    for(const lookup of ['foregroundSceneAsset','sceneAsset']){
      for(const name of ['whale-bay','whale-moon']){
        const asset=previous[lookup](name,slot);
        assert.deepEqual(current[lookup](name,slot),asset);
        seen.add(asset.path);
      }
      for(const name of ['hollow','silk']){
        assert.ok(previous[lookup](name,slot));
        assert.equal(current[lookup](name,slot),null);
      }
    }
  }
  assert.equal(seen.size,26);
  const {images}=JSON.parse(await readFile(root+'content/harmony-theme-scenes.json','utf8'));
  const removed=images.filter(i=>!seen.has(i.url));
  assert.equal(removed.length,19);
  for(const {url} of removed)assert.ok(!current.source.includes(url));
  assert.throws(()=>publicCoursePlugin(root,{words:[],questions:[],whaleThemesOnly:true},{}),/require the reviewed/);
});

test('public policy requires the exact 26 paths and channel while historical inventories remain verifiable',async()=>{
  const {images}=JSON.parse(await readFile(root+'content/harmony-theme-scenes.json','utf8'));
  const all=new Map(images.map(i=>[prefix+i.url,i.sha256]));
  const kept=selectWhaleScenes(all);
  assert.equal(kept.size,26);
  assert.equal(all.size,45);
  const files=[...kept].map(([path,sha256])=>({path,sha256}));
  const manifest={files,channel:'public-release',themePolicy:PUBLIC_THEME_POLICY};
  verifyScenePolicy(manifest);
  const oldFiles=images.map(i=>({path:prefix+i.url}));
  verifyScenePolicy({files:oldFiles,channel:'public-release'});
  for(const mismatch of [{files:oldFiles},{files:files.slice(1)},{themePolicy:'unknown'},{channel:'theme-device-qa'},
      {files:[...files.slice(1),{path:prefix+'/images/whale-themes/fake.webp'}]}])
    assert.throws(()=>verifyScenePolicy({...manifest,...mismatch}),/theme/);
});
