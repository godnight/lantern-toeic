import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {selectPublicInputs} from '../scripts/select-public-release-inputs.mjs';
import {ORIGINAL_BRANDING_DECISION,ORIGINAL_BRANDING_FILES,FORMAL_ICON_ADAPTATION_DECISION,FORMAL_ICON_ADAPTATION_FILE,
  readOriginalBrandingChoice,originalBrandingReview,formalIconBrandingReview,selectedNativeBrandingSource,validateOriginalBrandingReview} from '../scripts/original-branding-choice.mjs';
import {verifyPublicStage,exportNativeResourceOverlay} from '../scripts/build-public-release.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const input='art/branding/formal-20261210/app-icon-approved-1024-flat.png';
const member='resources/base/media/app_icon.png';
const expected={path:member,bytes:982477,sha256:'528eed2bd731ef3bea9d33b56f6444a0273ce5b46251741c7508fd0e62957aad'};
const approved=JSON.parse(await readFile(path.join(root,'content/public-release-selection.json')));
const ledger=JSON.parse(await readFile(path.join(root,'content/formal-materials-approvals.json')));
const question=approved.questions.find(q=>q.id==='v040-b03-p5-01');
const approval=ledger.assets.find(row=>row.path==='content/questions-v040-b03-r2.json#'+question.id);
assert.ok(approval,'actual content approval remains required');
const selection={schemaVersion:1,questions:[question],words:[],clips:[],
  images:[{role:'login-brand',sha256:ORIGINAL_BRANDING_FILES.find(row=>row.path.endsWith('login-approved.png')).sha256}],
  icons:[{name:'app_icon.png',sha256:expected.sha256},{name:'start_window_icon.png',sha256:ORIGINAL_BRANDING_FILES.find(row=>row.path.endsWith('start_window_icon.png')).sha256}],
  brandingChoice:{...FORMAL_ICON_ADAPTATION_DECISION}};
const select=(change={})=>selectPublicInputs({root,selection:{...selection,...change},approvals:[approval]});
const privateFiles=ORIGINAL_BRANDING_FILES.filter(row=>row.path.startsWith('resources/base/media/'));
async function privatePins(){return Promise.all(privateFiles.map(async row=>{const bytes=await readFile(path.join(root,'harmony/AppScope',row.path));return {path:row.path,bytes:bytes.length,sha256:hash(bytes)};}));}

test('the formal adaptation is a distinct exact decision and actual 1024 RGB PNG',async()=>{
 const review=formalIconBrandingReview(),bytes=await readFile(path.join(root,input));
 assert.equal(bytes.length,expected.bytes);assert.equal(hash(bytes),expected.sha256);
 assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(bytes.subarray(12,16).toString(),'IHDR');assert.equal(bytes.readUInt32BE(16),1024);assert.equal(bytes.readUInt32BE(20),1024);
 assert.equal(bytes[25],2,'RGB PNG with no alpha channel');
 assert.equal(FORMAL_ICON_ADAPTATION_FILE.sha256,expected.sha256);assert.equal(FORMAL_ICON_ADAPTATION_FILE.bytes,expected.bytes);
 assert.notDeepEqual(FORMAL_ICON_ADAPTATION_DECISION,ORIGINAL_BRANDING_DECISION);
 assert.deepEqual(review.branding.files.find(row=>row.path===member),expected);
 assert.equal(review.allMaterialsRightsVerified,false);assert.equal(review.branding.rightsVerified,false);
 const io={bytes:p=>readFile(path.join(root,p))};
 assert.deepEqual(await readOriginalBrandingChoice(io,FORMAL_ICON_ADAPTATION_DECISION),review);
 assert.deepEqual(await readOriginalBrandingChoice(io,ORIGINAL_BRANDING_DECISION),originalBrandingReview());
 assert.deepEqual(approved.brandingChoice,FORMAL_ICON_ADAPTATION_DECISION);
 assert.deepEqual(approved.icons,selection.icons);
 for(const pin of [{...FORMAL_ICON_ADAPTATION_DECISION,sha256:'0'.repeat(64)},{...FORMAL_ICON_ADAPTATION_DECISION,path:'docs/other-choice.json'},{...FORMAL_ICON_ADAPTATION_DECISION,approved:true}])await assert.rejects(readOriginalBrandingChoice(io,pin));
 await assert.rejects(readOriginalBrandingChoice({bytes:async()=>Buffer.from('changed decision')},FORMAL_ICON_ADAPTATION_DECISION),/changed/);
 for(const invalidated of [ORIGINAL_BRANDING_DECISION.path,'art/branding/formal-20261210/delivery.json','public/icons/login-approved.png']){
  await assert.rejects(readOriginalBrandingChoice({bytes:p=>p===invalidated?Promise.resolve(Buffer.from('changed evidence')):io.bytes(p)},FORMAL_ICON_ADAPTATION_DECISION),/changed/);
 }
});

test('only the formal app icon source changes; original native startup and private inputs remain exact',async()=>{
 assert.equal(selectedNativeBrandingSource(member,formalIconBrandingReview()),input);
 assert.equal(selectedNativeBrandingSource(member,originalBrandingReview()),'harmony/AppScope/'+member);
 assert.equal(selectedNativeBrandingSource(member,undefined),'harmony/AppScope/'+member);
 const startup='resources/base/media/start_window_icon.png';
 assert.equal(selectedNativeBrandingSource(startup,formalIconBrandingReview()),'harmony/AppScope/'+startup);
 assert.throws(()=>selectedNativeBrandingSource('resources/base/media/extra.png',formalIconBrandingReview()),/unknown native branding/);
 assert.deepEqual(await privatePins(),privateFiles);
 const data=await select();assert.deepEqual(data.materialReview,formalIconBrandingReview());
 assert.deepEqual(data.assets.get(member),await readFile(path.join(root,input)));
 for(const unchanged of ORIGINAL_BRANDING_FILES.filter(row=>row.path!==member)){
  const bytes=data.assets.get(unchanged.path);assert.equal(bytes.length,unchanged.bytes);assert.equal(hash(bytes),unchanged.sha256);
 }
 assert.equal(data.audit.decisions.filter(row=>row.status==='APPROVED_EVIDENCE_MATCHED').length,1);
 assert.deepEqual(await privatePins(),privateFiles,'selection has no write path into private assets');
});

test('formal icon selection refuses old approval, mismatched pins, arbitrary sources, extra icons and other channels',async()=>{
 await assert.rejects(select({brandingChoice:ORIGINAL_BRANDING_DECISION}));
 const oldApp=ORIGINAL_BRANDING_FILES.find(row=>row.path===member);
 await assert.rejects(select({icons:[{name:'app_icon.png',sha256:oldApp.sha256},selection.icons[1]]}));
 await assert.rejects(select({icons:[{...selection.icons[0],sha256:'0'.repeat(64)},selection.icons[1]]}));
 await assert.rejects(select({icons:[{...selection.icons[0],source:'public/other.png'},selection.icons[1]]}));
 await assert.rejects(select({icons:[...selection.icons,{name:'extra.png',sha256:'0'.repeat(64)}]}));
 await assert.rejects(select({images:[]}));
 for(const mode of [{qualification:true},{inspectionOnly:true}])await assert.rejects(selectPublicInputs({root,selection,approvals:[approval],...mode}),/specific release selection/);
 const {brandingChoice,...unapproved}=selection;
 await assert.rejects(selectPublicInputs({root,selection:unapproved,approvals:[approval]}));
 await assert.rejects(selectPublicInputs({root,selection,approvals:[]}),/No exact public-rights/);
});

async function stage({review=formalIconBrandingReview(),embedded=review,override=new Map()}={}){
 const directory=path.join(await mkdtemp(path.join(tmpdir(),'lantern-formal-icon-stage-')),'stage');
 const files=new Map([['resources/rawfile/web/index.html',Buffer.from('<!doctype html><title>Isolated icon fixture</title>')]]);
 for(const row of formalIconBrandingReview().branding.files){
  const source=row.path===member?input:row.path.startsWith('resources/rawfile/web/')?'public/'+row.path.slice('resources/rawfile/web/'.length):'harmony/AppScope/'+row.path;
  files.set(row.path,await readFile(path.join(root,source)));
 }
 files.set('resources/rawfile/web/bundle-manifest.json',Buffer.from(JSON.stringify({materialReview:embedded})));
 for(const [name,bytes] of override)files.set(name,bytes);
 const manifest={schemaVersion:1,channel:'public-release',readyForRelease:false,materialReview:review,
  files:[...files].map(([path,bytes])=>({path,bytes:bytes.length,sha256:hash(bytes)})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)};
 for(const [name,bytes]of files){const target=path.join(directory,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes);}
 const bytes=Buffer.from(JSON.stringify(manifest));await writeFile(path.join(directory,'material-manifest.json'),bytes);
 return {directory,pin:hash(bytes),manifest};
}

test('native overlay contains the actual formal PNG, preserving startup and private source bytes',async()=>{
 const value=await stage(),verified=await verifyPublicStage(value.directory,value.pin);
 assert.deepEqual(verified.materialReview,formalIconBrandingReview());
 const destination=path.join(path.dirname(value.directory),'overlay');
 const overlay=await exportNativeResourceOverlay(value.directory,value.pin,destination);
 assert.deepEqual(overlay.materialReview,formalIconBrandingReview());
 const actual=await readFile(path.join(destination,'AppScope',member));
 assert.equal(actual.length,expected.bytes);assert.equal(hash(actual),expected.sha256);
 assert.deepEqual(actual,await readFile(path.join(root,input)));
 const startup=privateFiles.find(row=>row.path.endsWith('start_window_icon.png'));
 assert.equal(hash(await readFile(path.join(destination,'AppScope',startup.path))),startup.sha256);
 assert.deepEqual(await privatePins(),privateFiles);
});

test('stage verification cannot relabel an old icon or forged review as the adaptation',async()=>{
 const wrong=await stage({override:new Map([[member,await readFile(path.join(root,'harmony/AppScope',member))]])});
 await assert.rejects(verifyPublicStage(wrong.directory,wrong.pin),/missing or changed/);
 const wrongEmbedded=await stage({embedded:originalBrandingReview()});
 await assert.rejects(verifyPublicStage(wrongEmbedded.directory,wrongEmbedded.pin),/Embedded material review differs/);
 for(const change of [review=>{review.branding.rightsVerified=true;},review=>{review.branding.files[0].sha256='0'.repeat(64);},review=>{review.branding.files.push({...expected,path:'resources/base/media/extra.png'});}]){
  const review=formalIconBrandingReview();change(review);const bad=await stage({review});await assert.rejects(verifyPublicStage(bad.directory,bad.pin),/review status or scope/);
 }
 const extra=await stage({override:new Map([['resources/base/media/extra.png',Buffer.from('unselected')]])});
 await assert.rejects(exportNativeResourceOverlay(extra.directory,extra.pin,path.join(path.dirname(extra.directory),'overlay')),/Unexpected native project input/);
 assert.throws(()=>validateOriginalBrandingReview(formalIconBrandingReview(),ORIGINAL_BRANDING_FILES,'public-release'),/missing or changed/);
 assert.throws(()=>validateOriginalBrandingReview(formalIconBrandingReview(),formalIconBrandingReview().branding.files,'isolated-build-test'),/scope/);
});

test('Python HAP verifier checks actual new PNG bytes and rejects old PNG or forged rights',async()=>{
 const python=process.env.PYTHON??(process.platform==='win32'?'python':'python3');
 const fixtures=[{label:'new',value:await stage(),pass:true}];
 fixtures.push({label:'old-icon',value:await stage({override:new Map([[member,await readFile(path.join(root,'harmony/AppScope',member))]])}),pass:false});
 const forged=formalIconBrandingReview();forged.branding.rightsVerified=true;
 fixtures.push({label:'forged-rights',value:await stage({review:forged}),pass:false});
 for(const {label,value,pass}of fixtures){
  const hap=path.join(path.dirname(value.directory),'isolated-'+label+'.hap');
  execFileSync(python,['-B','-c',[
   'import json,pathlib,sys,zipfile',
   'src,dest=map(pathlib.Path,sys.argv[1:])',
   'with zipfile.ZipFile(dest,"x",compression=zipfile.ZIP_DEFLATED) as z:',
   ' z.writestr("module.json",json.dumps({"module":{"name":"entry","type":"entry"}}))',
   ' for row in json.loads((src/"material-manifest.json").read_text("utf-8"))["files"]:',
   '  z.writestr(row["path"],(src/row["path"]).read_bytes())',
  ].join('\n'),value.directory,hap]);
  const report=path.join(path.dirname(value.directory),'hap-report.json');
  const result=spawnSync(python,['-B',path.join(root,'harmony/scripts/verify-public-materials.py'),hap,
   '--manifest',path.join(value.directory,'material-manifest.json'),'--manifest-sha256',value.pin,'--report',report],{encoding:'utf8'});
  assert.equal(result.error,undefined);assert.equal(result.status,pass?0:1,result.stdout+result.stderr);
  const verified=JSON.parse(await readFile(report,'utf8'));assert.equal(verified.status,pass?'PASS':'FAIL');
  if(pass){assert.deepEqual(verified.materialReview,formalIconBrandingReview());assert.equal(verified.verifiedFiles,value.manifest.files.length);}
  console.log(JSON.stringify({scope:'unsigned isolated ZIP HAP material verifier, not SDK/sign/device',label,report,status:verified.status}));
 }
});
