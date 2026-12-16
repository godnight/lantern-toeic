// Review and personal device inputs only. Neither can enter the public SDK overlay.
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {selectPublicReleaseData,verifyPublicStage} from './build-public-release.mjs';
import {selectThemeScenes,THEME_SCENE_DIGEST} from './select-theme-scenes.mjs';
import {prepareAiReleaseMetadata} from './ai-release-metadata.mjs';
import {buildPublicFrontend} from '../mobile/public-release/build.mjs';
import {inspectFormalStage} from '../tests/browser/formal-theme-startup.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=fileURLToPath(new URL('../',import.meta.url));
const web='resources/rawfile/web/',device=process.argv[3]==='--personal-device',channel=device?'theme-device-qa':'theme-review-only';
if(process.argv.length!==(device?4:3))throw Error('Usage: node scripts/review-theme-scenes.mjs NEW_DIRECTORY [--personal-device]');
const dir=path.resolve(process.argv[2]),stage=path.join(dir,'stage');
await mkdir(dir);
const {assets:approvals}=JSON.parse(await readFile(path.join(root,'content/formal-materials-approvals.json')));
const scenes=await selectThemeScenes(root,{channel,manifestSha256:THEME_SCENE_DIGEST,approvals});
const course=await selectPublicReleaseData(),data=course.data;
// Add this isolated inventory only once, retaining the original review bytes.
for(const name of data.themeScenes?.keys()??[])data.assets.delete(name);
delete data.themeScenes;
delete data.themeReview;
const aiMetadata=await prepareAiReleaseMetadata({root,data,channel:course.channel});
const compiled=await buildPublicFrontend({root,...data,themeScenes:true,pageNotice:device});
const files=[];
async function save(name,bytes){
  if((!name.startsWith(web)&&!(device&&/^resources\/base\/media\/(app_icon|start_window_icon)\.png$/.test(name)))||name.includes('..')||name.includes('\\'))throw Error('Invalid web member');
  const f=path.join(stage,name);
  await mkdir(path.dirname(f),{recursive:true});
  await writeFile(f,bytes,{flag:'wx'});
  files.push({path:name,bytes:bytes.length,sha256:hash(bytes)});
}
for(const [name,bytes] of compiled)await save(web+name,bytes);
for(const [name,bytes] of data.assets)if(name.startsWith(web))await save(name,bytes);
for(const [name,bytes] of scenes.assets)await save(name,bytes);
await save(web+'attribution.txt',Buffer.from([...data.attributions,'Theme review only. No public rights inferred.'].join('\n')));
await save(web+'bundle-manifest.json',Buffer.from(JSON.stringify({schemaVersion:1,channel,nativeBuildVerified:false,...(device?{platform:'HarmonyOS',readyForRelease:false,sceneInventory:THEME_SCENE_DIGEST,aiMetadata,materialReview:data.materialReview}:{}),files:files.map(x=>({...x,path:x.path.slice(web.length)}))})));
if(device){
  for(const [name,bytes] of data.assets)if(!name.startsWith(web))await save(name,bytes);
  if(files.filter(f=>!f.path.startsWith(web)).length!==2)throw Error('Both native icons required');
}
files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
const manifest={schemaVersion:1,channel,readyForRelease:false,...(device?{sceneInventory:THEME_SCENE_DIGEST,privateDeviceOnly:true}:{}),files};
const json=JSON.stringify(manifest);
await writeFile(path.join(stage,'material-manifest.json'),json,{flag:'wx'});
await verifyPublicStage(stage,hash(json));
const result=await inspectFormalStage(stage,manifest,hash(json));
const report={channel,readyForRelease:false,inventory:THEME_SCENE_DIGEST,sceneFiles:scenes.assets.size,admission:scenes.audit.counts,scope:'Compiled local browser, synthetic account. Not a public release or a native test.',result};
await writeFile(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({dir,channel,sceneFiles:report.sceneFiles,build:result.buildId,issues:result.issues,errors:result.errors}));
if(result.issues.length)process.exitCode=1;
