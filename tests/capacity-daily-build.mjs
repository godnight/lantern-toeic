// Build the existing exact 37-question audition selection, with/without explicit daily course.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildPhotoAuditionStage,exportNativeResourceOverlay} from '../scripts/build-public-release.mjs';
import {selectPhotoAuditionInputs} from '../scripts/select-photo-audition.mjs';
import {selectCapacityDailyInputs,appendDailyQuestions} from '../scripts/select-capacity-daily.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),hash=b=>createHash('sha256').update(b).digest('hex');
const selection=JSON.parse(await readFile(process.argv[2])),dailyCourse=JSON.parse(await readFile(path.join(root,'docs/reviews/capacity-daily-20261202/selection.json')));
const out=await mkdtemp(path.join(tmpdir(),'lantern-capacity-selected-'));
const base=await selectPhotoAuditionInputs(root,selection),daily=await selectCapacityDailyInputs(root,dailyCourse,{channel:'audition-only'});
const model=appendDailyQuestions(base.questions,daily.questions);
assert.equal(base.questions.length,37);assert.equal(model.questions.length,352);
await writeFile(path.join(out,'catalogs.json'),JSON.stringify({schemaVersion:1,source:'2234635c1af224c85bcbf485b9aee7a55b5f6331',currentVersion:model.catalogVersion,
 catalogs:[{catalogVersion:model.previousCatalogVersion,questions:base.questions},{catalogVersion:model.catalogVersion,questions:model.questions}],
 note:'Exact client selection; append to the server grader while preserving its existing historical catalogues. Not deployed.'},null,2)+'\n');
const report={status:'RUNNING',out,model:{previousVersion:model.previousCatalogVersion,currentVersion:model.catalogVersion,questions:352},artifacts:{}};
for(const [name,chosen] of [['without',selection],['with',{...selection,dailyCourse}]]){
 const result=await buildPhotoAuditionStage({directory:path.join(out,name),selection:chosen});
 assert.equal(result.manifest.channel,'audition-only');
 const dailyAssets=result.manifest.files.filter(f=>f.path.includes('/audio/cap01-daily/'));
 assert.equal(dailyAssets.length,name==='with'?49:0);
 const js=await readFile(path.join(result.directory,'resources/rawfile/web/assets/course.js'),'utf8');
 assert.equal(js.includes('rb1-p5-001'),name==='with');assert.equal(js.includes('lb1-p2-01-q1'),name==='with');
 for(const allowTestFixture of [false,true])await assert.rejects(exportNativeResourceOverlay(result.directory,result.manifestSha256,path.join(out,name+'-sdk'),{allowTestFixture}),/not eligible/);
 report.artifacts[name]={directory:result.directory,manifestSha256:result.manifestSha256,files:result.manifest.files.length,dailyAudio:dailyAssets.length};
}
report.status='PASS_EXPLICIT_DAILY_AUDITION';report.model.sha256=hash(await readFile(path.join(out,'catalogs.json')));
await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
