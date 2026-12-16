import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildPhotoAuditionStage,verifyPublicStage,exportNativeResourceOverlay} from '../scripts/build-public-release.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [directory,baseSelection]=process.argv.slice(2);
if(!directory||!baseSelection)throw Error('Usage: node tests/release-convergence-build.mjs NEW_OUTPUT BASE_SELECTION_JSON');
await fs.mkdir(directory,{recursive:false});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const selection={...JSON.parse(await fs.readFile(baseSelection,'utf8')),
  earListening:{catalogSha256:hash(await fs.readFile(path.join(root,'public/audio/ear-listening/catalog.json'))),
    reviewSha256:hash(await fs.readFile(path.join(root,'docs/reviews/ear-listening-20261202/materials.json')))},
  dailyCourse:JSON.parse(await fs.readFile(path.join(root,'docs/reviews/capacity-daily-20261202/selection.json'),'utf8'))};
await fs.writeFile(path.join(directory,'selection.json'),JSON.stringify(selection,null,2));
const result=await buildPhotoAuditionStage({directory:path.join(directory,'stage'),selection});
const manifest=await verifyPublicStage(result.directory??path.join(directory,'stage'),result.manifestSha256);
assert.equal(manifest.channel,'audition-only');assert.equal(manifest.readyForRelease,false);
assert.equal(manifest.files.length,157);
assert.equal(manifest.files.filter(f=>f.path.endsWith('.mp3')).length,133);
assert.equal(manifest.files.filter(f=>f.path.endsWith('.wav')).length,3);
for(const allowTestFixture of [false,true])await assert.rejects(exportNativeResourceOverlay(path.join(directory,'stage'),result.manifestSha256,
  path.join(directory,'rejected-overlay-'+allowTestFixture),{allowTestFixture}),/not eligible/);
const report={status:'PASS_COMBINED_AUDITION_BUILD',source:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  root,stage:path.join(directory,'stage'),selection:path.join(directory,'selection.json'),manifestSha256:result.manifestSha256,
  files:manifest.files.length,mp3:133,wav:3,channel:manifest.channel,readyForRelease:false,sdkExportRejected:true,
  limitations:['No human materials approval, signature, installation or deployment.','Runtime and native SDK results are recorded separately.']};
await fs.writeFile(path.join(directory,'build-report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
