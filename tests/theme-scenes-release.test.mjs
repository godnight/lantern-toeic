import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {selectThemeScenes,THEME_SCENE_DIGEST} from '../scripts/select-theme-scenes.mjs';
import {publicCoursePlugin} from '../mobile/public-release/build.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const load=(options)=>selectThemeScenes(root,{channel:'theme-review-only',manifestSha256:THEME_SCENE_DIGEST,...options});
test('scene inventory covers real chooser, background, portrait and character paths without private branding',async()=>{
  const {assets}=await load();
  const bundle=await build({entryPoints:[root+'app/learn/theme-art.ts'],bundle:true,platform:'node',format:'esm',write:false});
  const {ASSETS,foregroundSceneAsset}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  const expected=new Set();
  for(const a of Object.values(ASSETS)){
    expected.add(a.path??'/design-r1/'+a.id+'.webp');
    if(a.mobilePath)expected.add(a.mobilePath);
    for(const m of (a.background??'').matchAll(/url\('([^']+)'\)/g))expected.add(m[1]);
  }
  for(const theme of ['whale-bay','whale-moon'])for(const kind of ['todayRest','vocabularyOverview','practiceOverview','reviewOverview','progressOverview','resourceLibrary'])
    expected.add(foregroundSceneAsset(theme,kind).path);
  assert.deepEqual(new Set(assets.keys()),new Set([...expected].map(s=>'resources/rawfile/web'+s)));
  assert.ok([...assets.keys()].every(p=>!p.includes('icon')));
});
test('review rows do not grant distribution, even if another approved inventory is installed',async()=>{
  const ledger=JSON.parse(await readFile(root+'content/formal-materials-approvals.json'));
  const urls=new Set((await load()).assets.keys());
  const unrelated=ledger.assets.filter(a=>!urls.has(a.path));
  await assert.rejects(load({channel:'public-release',approvals:unrelated}),/rights or human review missing/);
  await assert.rejects(load({manifestSha256:'0'.repeat(64)}),/Unsupported/);
  await assert.rejects(load({channel:'isolated-build-test'}),/Unsupported/);
});
test('the exact selection keeps image origins distinct from proof of rights',async()=>{
  const {themeScenes}=JSON.parse(await readFile(root+'content/public-release-selection.json'));
  const {assets,review,audit}=await load({channel:'public-release',...themeScenes});
  assert.equal(review.images.size,45);
  assert.equal(review.ownerChoice,true);
  assert.equal(audit.counts.APPROVED_EVIDENCE_MATCHED,0);
  assert.equal(audit.counts.EVIDENCE_MISSING,assets.size);
  await assert.rejects(load({channel:'public-release',...themeScenes,reviewSha256:'0'.repeat(64)}),/review changed/);
  await assert.rejects(load({channel:'theme-device-qa',...themeScenes}),/release channel/);
});
test('selecting scenes does not opt into private logos or change the empty projection',async()=>{
  for(const themeScenes of [true,false]){
    const plugin=publicCoursePlugin(root,{questions:[],words:[],themeScenes}, {});
    const bundled=await build({stdin:{contents:"export {ASSETS} from '@/app/learn/theme-art';export {INCLUDE_THEME_ART,PUBLIC_COURSE_EDITION} from '@/lib/public-course-edition'",resolveDir:root,loader:'ts'},bundle:true,format:'esm',write:false,platform:'node',plugins:[plugin],alias:{'@':root}});
    const fields=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
    assert.equal(fields.INCLUDE_THEME_ART,false);
    assert.equal(!!fields.PUBLIC_COURSE_EDITION.hasThemeScenes,themeScenes);
    assert.equal(!!fields.ASSETS['hollow-home'],themeScenes);
  }
});