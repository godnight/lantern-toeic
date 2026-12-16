import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {FORMAL_ICON_ADAPTATION_DECISION,FORMAL_ICON_DESIGN_DELIVERY,FORMAL_ICON_SOURCE,FORMAL_ICON_ADAPTATION_FILE,originalBrandingReview,formalIconBrandingReview,selectedNativeBrandingSource,validateOriginalBrandingReview} from '../scripts/original-branding-choice.mjs';
import {prepareAiReleaseMetadata,validateAiDerivations} from '../scripts/ai-release-metadata.mjs';
import {verifyAiMediaDerivation} from '../scripts/aigc-media-metadata.mjs';
import {verifyPublicStage,exportNativeResourceOverlay} from '../scripts/build-public-release.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),sha=b=>createHash('sha256').update(b).digest('hex');
const web='resources/rawfile/web/';
async function fixture(review){
  const assets=new Map();
  for(const file of review.branding.files){
    const source=file.path.startsWith(web)?'public/'+file.path.slice(web.length):selectedNativeBrandingSource(file.path,review);
    assets.set(file.path,await readFile(path.join(root,source)));
  }
  return {materialReview:review,assets,questions:[],words:[],clips:[]};
}
function pngChunks(bytes){const types=[];for(let at=8;at<bytes.length;){types.push(bytes.toString('ascii',at+4,at+8));at+=bytes.readUInt32BE(at)+12;}return types;}

test('the flat desktop derivative binds the original AI master without copying its signed container',async()=>{
  const data=await fixture(formalIconBrandingReview()),original=new Map(data.assets);
  assert(!pngChunks(original.get(FORMAL_ICON_ADAPTATION_FILE.path)).includes('caBX'));
  const receipt=await prepareAiReleaseMetadata({root,data,channel:'public-release'});
  assert.equal(receipt.derivations.length,2,'only desktop and unchanged login image are labelled');
  assert.equal(receipt.unresolved.length,1);assert.equal(receipt.unresolved[0].path,'resources/base/media/start_window_icon.png');
  assert.deepEqual(receipt.sourceRegistries.slice(2),[FORMAL_ICON_ADAPTATION_DECISION,FORMAL_ICON_DESIGN_DELIVERY]);
  const desktop=receipt.derivations.find(row=>row.path===FORMAL_ICON_ADAPTATION_FILE.path);
  const login=receipt.derivations.find(row=>row.path.endsWith('login-approved.png'));
  assert.equal(desktop.originalSha256,FORMAL_ICON_ADAPTATION_FILE.sha256);assert.equal(desktop.originalBytes,982477);
  assert.equal(desktop.metadata.ContentProducer,'OpenAI Media Service API');
  assert.equal(desktop.metadata.ProduceID,login.metadata.ProduceID);
  assert.notEqual(desktop.metadata.PropagateID,login.metadata.PropagateID);
  assert.equal(desktop.invariants.c2paSignatureRevalidated,false);
  assert(!pngChunks(data.assets.get(desktop.path)).includes('caBX'),'resizing did not inherit a signed C2PA claim');
  for(const row of receipt.derivations)verifyAiMediaDerivation(data.assets.get(row.path),row);
  assert.deepEqual(data.assets.get('resources/base/media/start_window_icon.png'),original.get('resources/base/media/start_window_icon.png'));
  const inventory=[...data.assets].map(([path,bytes])=>({path,bytes:bytes.length,sha256:sha(bytes)}));
  validateAiDerivations(receipt,inventory);validateOriginalBrandingReview(data.materialReview,inventory,'public-release',receipt);

  // Exercise the exact labelled PNG through the shared stage, overlay and final
  // resource verifier. This is a tiny unsigned container, never an SDK release.
  const out=await mkdtemp(path.join(tmpdir(),'lantern-formal-icon-ai-')),stage=path.join(out,'stage');
  data.assets.set(web+'index.html',Buffer.from('<!doctype html><title>Isolated icon verification</title>'));
  data.assets.set(web+'bundle-manifest.json',Buffer.from(JSON.stringify({materialReview:data.materialReview,aiMetadata:receipt})));
  const files=[...data.assets].map(([path,bytes])=>({path,bytes:bytes.length,sha256:sha(bytes)})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const manifest={schemaVersion:1,channel:'public-release',readyForRelease:false,materialReview:data.materialReview,aiMetadata:receipt,files};
  for(const [name,bytes]of data.assets){const file=path.join(stage,name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,bytes);}
  const manifestFile=path.join(stage,'material-manifest.json'),encoded=Buffer.from(JSON.stringify(manifest));await writeFile(manifestFile,encoded);
  await verifyPublicStage(stage,sha(encoded));const overlay=await exportNativeResourceOverlay(stage,sha(encoded),path.join(out,'overlay'));
  assert.deepEqual(await readFile(path.join(out,'overlay/AppScope',desktop.path)),data.assets.get(desktop.path));
  const python=`import pathlib,zipfile,json,sys\np=pathlib.Path(sys.argv[1]);s=p/'stage';m=json.loads((s/'material-manifest.json').read_text(encoding='utf-8'))\nwith zipfile.ZipFile(p/'synthetic.hap','w') as z:\n for row in m['files']: z.write(s/row['path'],row['path'])\n z.writestr('module.json',json.dumps({'module':{'name':'entry','type':'entry'}}))\n`;
  const zipped=spawnSync('python',['-c',python,out],{encoding:'utf8'});assert.equal(zipped.status,0,zipped.stderr);
  const result=spawnSync('python',[path.join(root,'harmony/scripts/verify-public-materials.py'),path.join(out,'synthetic.hap'),'--manifest',manifestFile,'--manifest-sha256',sha(encoded),'--report',path.join(out,'hap-verification.json')],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr+result.stdout);
  const report={status:'PASS_ICON_DELTA_ONLY',desktop,unresolved:receipt.unresolved,privateSourceUnchanged:true,overlay,hap:JSON.parse(await readFile(path.join(out,'hap-verification.json'))),sdkBuild:false,device:false};
  await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output:out,status:report.status,derivedDesktopSha256:desktop.sha256,derivedDesktopBytes:desktop.bytes}));
});

test('legacy icon metadata remains compatible and unapproved resized or changed bytes reject',async()=>{
  const legacy=await fixture(originalBrandingReview());
  const receipt=await prepareAiReleaseMetadata({root,data:legacy,channel:'public-release'});
  assert.equal(receipt.derivations.length,1);assert.equal(receipt.unresolved.length,2);assert.equal(receipt.sourceRegistries.length,2);
  for(const change of [async data=>data.assets.set(FORMAL_ICON_ADAPTATION_FILE.path,await readFile(path.join(root,FORMAL_ICON_SOURCE))),async data=>{const bytes=Buffer.from(data.assets.get(FORMAL_ICON_ADAPTATION_FILE.path));bytes[40]^=1;data.assets.set(FORMAL_ICON_ADAPTATION_FILE.path,bytes);}]){
    const data=await fixture(originalBrandingReview());await change(data);await assert.rejects(prepareAiReleaseMetadata({root,data,channel:'public-release'}),/image source mismatch/);
  }
  const forged=await fixture(formalIconBrandingReview());forged.materialReview.branding.adaptation.layeredIconVerified=true;
  await assert.rejects(prepareAiReleaseMetadata({root,data:forged,channel:'public-release'}),/review status or scope/);
  const privateData=await fixture(originalBrandingReview()),before=new Map(privateData.assets);
  assert.equal(await prepareAiReleaseMetadata({root,data:privateData,channel:'private'}),undefined);
  assert.deepEqual(privateData.assets,before);
});
