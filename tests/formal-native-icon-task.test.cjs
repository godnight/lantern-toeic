'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {formalIconTaskEnabled,restoreApprovedFormalIcon,registerFormalIconTask,TASK_NAME}=require('../harmony/scripts/formal-icon.cjs');

// Task-function tests, not an Hvigor or SDK build. The optional scaled icon is
// copied into an isolated project; the supplied SDK output is never written.
const repo=path.resolve(__dirname,'..');
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-formal-native-icon-task-'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const icon='resources/base/media/app_icon.png';
const compiled='entry/build/default/intermediates/res/default/';
const manifestPath='entry/src/main/resources/rawfile/web/bundle-manifest.json';
const startupPath='resources/base/media/start_window_icon.png';
const sourcePin={bytes:983166,sha256:'7434c714023fdecf1f16203b62f2d577af99b2ba47cb77e2f6b3bd01959edb33'};
const originalPin={bytes:982477,sha256:'528eed2bd731ef3bea9d33b56f6444a0273ce5b46251741c7508fd0e62957aad'};
const scaledPin={bytes:260759,sha256:'53d6bb5f6ec6ab0f36e6f070f44e3cb927231315cec49c4722f522f675daa31e'};
const startupSha='b4a4b686612841343de74a8606497b1dc157a2c812d0133d523303b0bd082ce7';
const sdkInput=process.env.LANTERN_SDK_SCALED_ICON;
const lighthouseInput=process.env.LANTERN_SDK_SCALED_LIGHTHOUSE;
const lighthouseSha='d4e88e32681dbcc6e3b2d900002c37aeb7b385e99dcb17132ba4f64c9db736b3';
const login='resources/rawfile/web/icons/login-approved.png';
const report={scope:'isolated task functions; not actual Hvigor execution',temporary,sdkSample:sdkInput?'provided':'NOT_RUN: LANTERN_SDK_SCALED_ICON absent',cases:[]};
let original,source,startup,scaled,sdkIndex;
function write(root,relative,bytes){const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);}
function manifest(){return {channel:'public-release',materialReview:{branding:{decision:{path:'docs/reviews/branding-20261210/size-adaptation.json',sha256:'56d780bd52255119ca2539ad7e48efe56ab0da9e2c0bd72147949fd210e24f11'}}},aiMetadata:{derivations:[{path:icon,...sourcePin,originalBytes:originalPin.bytes,originalSha256:originalPin.sha256,mime:'image/png'}]}};}
function fixture(name,{target=source,index=sdkIndex??Buffer.from('synthetic resource index; preserved verbatim')}={}){
 const root=fs.mkdtempSync(path.join(temporary,name+'-'));
 write(root,manifestPath,JSON.stringify(manifest()));
 write(root,'AppScope/'+icon,source);write(root,compiled+icon,target);
 write(root,'AppScope/'+startupPath,startup);write(root,compiled+startupPath,startup);
 write(root,compiled+'resources.index',index);return root;
}
function snapshot(root){return Object.fromEntries([manifestPath,'AppScope/'+icon,'AppScope/'+startupPath,compiled+icon,compiled+startupPath,compiled+'resources.index'].map(relative=>[relative,sha(fs.readFileSync(path.join(root,relative)))]));}
function unchangedReject(root,pattern){const before=snapshot(root);assert.throws(()=>restoreApprovedFormalIcon(root),pattern);assert.deepEqual(snapshot(root),before);}
async function lighthouseFixture(target,index){
 const {lighthouseBrandingReview}=await import('../scripts/original-branding-choice.mjs');
 const materialReview=lighthouseBrandingReview(),decision=materialReview.branding.decision;
 const png=fs.readFileSync(path.join(repo,'art/branding/lighthouse-20261222/icon.png'));
 assert.equal(sha(png),lighthouseSha);assert.equal(png.length,234488);
 assert.equal(sha(fs.readFileSync(path.join(repo,decision.path))),decision.sha256);
 const root=fixture('lighthouse',{target:target??png,index});
 const value={channel:'public-release',materialReview,aiMetadata:{derivations:[],unresolved:[]}};
 write(root,manifestPath,JSON.stringify(value));
 for(const relative of ['AppScope/'+icon,'AppScope/'+startupPath,compiled+startupPath,'entry/src/main/'+login])write(root,relative,png);
 return {root,value,png};
}
before(async()=>{
 const {labelAiMedia}=await import(pathToFileURL(path.join(repo,'scripts/aigc-media-metadata.mjs')).href);
 original=fs.readFileSync(path.join(repo,'art/branding/formal-20261210/app-icon-approved-1024-flat.png'));
 assert.equal(original.length,originalPin.bytes);assert.equal(sha(original),originalPin.sha256);
 const metadata={Label:'1',ContentProducer:'OpenAI Media Service API',ProduceID:'xmp:iid:623e59e7-34d5-4271-8acf-eb65ea98764d',ReservedCode1:'',ContentPropagator:'微光英语',PropagateID:'com.lantern.toeic:sha256:'+originalPin.sha256,ReservedCode2:''};
 source=Buffer.from(labelAiMedia(original,'image/png',metadata).bytes);
 assert.equal(source.length,sourcePin.bytes);assert.equal(sha(source),sourcePin.sha256);
 startup=fs.readFileSync(path.join(repo,'harmony/AppScope/'+startupPath));assert.equal(sha(startup),startupSha);
 if(sdkInput){
  scaled=fs.readFileSync(sdkInput);assert.equal(scaled.length,scaledPin.bytes);assert.equal(sha(scaled),scaledPin.sha256);
  sdkIndex=fs.readFileSync(path.resolve(path.dirname(sdkInput),'../../..','resources.index'));
  report.sdkInputSha256=sha(scaled);report.sdkIndexSha256=sha(sdkIndex);report.sdkIndexBytes=sdkIndex.length;
 }
});
after(()=>{const output=path.join(temporary,'report.json');fs.writeFileSync(output,JSON.stringify(report,null,2));console.info('FORMAL_NATIVE_ICON_TASK_REPORT '+output);});

test('public lighthouse registers without inherited image labels and keeps exact 1024 desktop, startup and login',async()=>{
 const {root,png}=await lighthouseFixture();
 const before=snapshot(root);let task;
 assert.equal(registerFormalIconTask({afterNodeEvaluate:cb=>cb({registerTask:t=>{task=t;}})},root),true);
 assert.equal(task.name,TASK_NAME);assert.deepEqual(task.dependencies,['default@CompileResource']);
 assert.deepEqual(task.postDependencies,['default@ProcessCompiledResources','default@PackageHap']);
 const result=restoreApprovedFormalIcon(root);
 assert.equal(result.status,'ALREADY_EXACT');assert.equal(result.sha256,lighthouseSha);
 assert.equal(result.startupSha256,lighthouseSha);assert.deepEqual(snapshot(root),before);
 assert.deepEqual(fs.readFileSync(path.join(root,'entry/src/main/'+login)),png);
 report.cases.push({name:'lighthouse-approved',status:'PASS',result});
});

test('lighthouse rejects mismatched branding slots, channel, decision and inherited AI records',async()=>{
 const {root,value,png}=await lighthouseFixture();
 for(const change of [
  m=>m.channel='theme-device-qa',m=>m.materialReview.branding.decision.sha256='0'.repeat(64),
  m=>m.materialReview.branding.rightsVerified=true,m=>m.materialReview.branding.files.reverse(),
  m=>m.materialReview.branding.files[1].bytes++,m=>m.materialReview.branding.files.splice(2),
  ...[icon,startupPath,login].flatMap(path=>['derivations','unresolved'].map(field=>m=>m.aiMetadata[field].push({path})))
 ]){
  const next=structuredClone(value);change(next);write(root,manifestPath,JSON.stringify(next));
  unchangedReject(root,/Formal icon:/);
 }
 write(root,manifestPath,JSON.stringify(value));
 for(const file of ['AppScope/'+icon,compiled+icon,'AppScope/'+startupPath,compiled+startupPath,'entry/src/main/'+login]){
  write(root,file,source);unchangedReject(root,/Formal icon:/);write(root,file,png);
 }
 report.cases.push({name:'lighthouse-negative',status:'PASS'});
});

test('SDK lighthouse sample restores only the known desktop transformation and leaves the index intact',
 {skip:lighthouseInput?false:'Set LANTERN_SDK_SCALED_LIGHTHOUSE to an isolated restool output'},async()=>{
 const target=fs.readFileSync(lighthouseInput);
 const index=fs.readFileSync(path.resolve(path.dirname(lighthouseInput),'../../..','resources.index'));
 assert.equal(target.readUInt32BE(16),512);assert.equal(target.readUInt32BE(20),512);
 const {root,png}=await lighthouseFixture(target,index),before=snapshot(root);
 const first=restoreApprovedFormalIcon(root),second=restoreApprovedFormalIcon(root);
 assert.equal(first.status,'RESTORED');assert.equal(second.status,'ALREADY_EXACT');
 assert.equal(first.indexSha256,sha(index));assert.equal(first.startupSha256,lighthouseSha);
 assert.deepEqual(fs.readFileSync(path.join(root,compiled+icon)),png);
 assert.deepEqual(snapshot(root),{...before,[compiled+icon]:lighthouseSha});
 assert.deepEqual(fs.readFileSync(lighthouseInput),target);
 report.cases.push({name:'sdk-lighthouse',scaledSha256:sha(target),status:'PASS',first,second});
});

test('exact reviewed PNG is independently labeled as 1024 RGB with one AIGC iTXt and accepted',()=>{
 assert.equal(source.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(source.readUInt32BE(16),1024);assert.equal(source.readUInt32BE(20),1024);assert.equal(source[25],2);
 const xmp=[];for(let at=8;at<source.length;){const size=source.readUInt32BE(at),end=at+size+12;assert.ok(end<=source.length);if(source.toString('ascii',at+4,at+8)==='iTXt')xmp.push(source.subarray(at+8,end-4));at=end;}
 assert.equal(xmp.filter(body=>body.subarray(0,18).toString()==='XML:com.adobe.xmp\0'&&body.includes(Buffer.from('TC260:AIGC='))).length,1);
 const root=fixture('exact'),before=snapshot(root);assert.equal(formalIconTaskEnabled(root),true);
 const result=restoreApprovedFormalIcon(root);assert.equal(result.status,'ALREADY_EXACT');assert.equal(result.sha256,sourcePin.sha256);assert.equal(result.bytes,sourcePin.bytes);
 assert.deepEqual(snapshot(root),before);report.cases.push({name:'exact-approved-source',status:'PASS'});
});

test('absent or private manifest disables task and never reads native source or compiled resources',()=>{
 for(const channel of [null,'private','private-test']){
  const root=fs.mkdtempSync(path.join(temporary,'private-'));
  if(channel)write(root,manifestPath,JSON.stringify({channel,materialReview:{branding:'not-approved'}}));
  const reads=[],read=fs.readFileSync;fs.readFileSync=function(file,...args){reads.push(path.resolve(String(file)));return read.call(this,file,...args);};
  try{assert.equal(formalIconTaskEnabled(root),false);assert.deepEqual(restoreApprovedFormalIcon(root),{status:'NOT_FORMAL'});assert.equal(registerFormalIconTask(null,root),false);}finally{fs.readFileSync=read;}
  assert.ok(reads.every(file=>file===path.resolve(root,manifestPath)));assert.equal(fs.existsSync(path.join(root,'AppScope')),false);assert.equal(fs.existsSync(path.join(root,'entry/build')),false);
 }
 report.cases.push({name:'private-zero-native-reads',status:'PASS'});
});

test('formal manifests with missing, duplicate, stale or substituted icon approval fail closed',()=>{
 const variants=[
  value=>delete value.materialReview,
  value=>value.materialReview.branding.decision.path='docs/reviews/other.json',
  value=>value.materialReview.branding.decision.sha256='0'.repeat(64),
  value=>delete value.aiMetadata,
  value=>value.aiMetadata.derivations.push({...value.aiMetadata.derivations[0]}),
  value=>value.aiMetadata.derivations[0].path='resources/base/media/other.png',
  value=>value.aiMetadata.derivations[0].bytes++,
  value=>value.aiMetadata.derivations[0].sha256=scaledPin.sha256,
  value=>value.aiMetadata.derivations[0].originalBytes++,
  value=>value.aiMetadata.derivations[0].originalSha256='0'.repeat(64),
  value=>value.aiMetadata.derivations[0].mime='image/jpeg'
 ];
 for(const [index,change] of variants.entries()){
  const root=fixture('bad-manifest-'+index),value=manifest();change(value);write(root,manifestPath,JSON.stringify(value));
  unchangedReject(root,/Formal icon:/);let registered=false;
  assert.throws(()=>registerFormalIconTask({afterNodeEvaluate(){registered=true;}},root),/Formal icon:/);assert.equal(registered,false);
 }
 report.cases.push({name:'manifest-negative-variants',count:variants.length,status:'PASS'});
});

test('unlabeled or mutated source, unknown compiled icon and changed startup never get overwritten',()=>{
 const variants=[
  ['unlabeled-source','AppScope/'+icon,()=>original,/source PNG pin mismatch/],
  ['dimensions','AppScope/'+icon,()=>{const bytes=Buffer.from(source);bytes.writeUInt32BE(512,16);return bytes;},/source PNG pin mismatch/],
  ['label-mutation','AppScope/'+icon,()=>{const bytes=Buffer.from(source);const at=bytes.indexOf(Buffer.from('TC260:AIGC='));assert.ok(at>0);bytes[at]=88;return bytes;},/source PNG pin mismatch/],
  ['compiled-unknown',compiled+icon,()=>Buffer.from('unknown SDK image'),/unrecognized compiled icon/],
  ['source-startup','AppScope/'+startupPath,()=>Buffer.from('changed startup'),/startup changed/],
  ['compiled-startup',compiled+startupPath,()=>Buffer.from('changed startup'),/startup changed/]
 ];
 for(const [name,relative,bytes,pattern]of variants){const root=fixture(name);write(root,relative,bytes());unchangedReject(root,pattern);}
 report.cases.push({name:'resource-negative-variants',count:variants.length,status:'PASS'});
});

test('missing or non-file resource index prevents restoration and leaves the compiled icon untouched',()=>{
 for(const kind of ['missing','directory']){
  const root=fixture('index-'+kind),file=path.join(root,compiled+'resources.index'),before=sha(fs.readFileSync(path.join(root,compiled+icon)));
  fs.unlinkSync(file);if(kind==='directory')fs.mkdirSync(file);
  assert.throws(()=>restoreApprovedFormalIcon(root),kind==='missing'?/ENOENT/:/file outside expected project/);
  assert.equal(sha(fs.readFileSync(path.join(root,compiled+icon))),before);
 }
 report.cases.push({name:'index-missing-or-nonfile',status:'PASS'});
});

test('task registers after resource compilation and before both package consumers, without incremental output skipping',()=>{
 const root=fixture('registration');let deferred,task,registrations=0;
 assert.equal(registerFormalIconTask({afterNodeEvaluate(callback){deferred=callback;}},root),true);assert.equal(registrations,0);assert.equal(typeof deferred,'function');
 deferred({registerTask(value){task=value;registrations++;}});assert.equal(registrations,1);assert.equal(task.name,TASK_NAME);
 assert.deepEqual(task.dependencies,['default@CompileResource']);assert.deepEqual(task.postDependencies,['default@ProcessCompiledResources','default@PackageHap']);
 assert.equal(Object.hasOwn(task,'inputs'),false);assert.equal(Object.hasOwn(task,'outputs'),false);
 assert.deepEqual(Object.keys(task).sort(),['dependencies','name','postDependencies','run']);
 const before=snapshot(root),messages=[],info=console.info;console.info=message=>messages.push(message);
 try{task.run();task.run();}finally{console.info=info;}
 assert.deepEqual(snapshot(root),before);assert.equal(messages.length,2);assert.ok(messages.every(message=>JSON.parse(message.slice('LANTERN_FORMAL_ICON '.length)).status==='ALREADY_EXACT'));
 assert.throws(()=>registerFormalIconTask({},root),/Hvigor module node unavailable/);
 report.cases.push({name:'registration-and-repeated-task-invocation',status:'PASS',actualHvigor:false});
});

test('actual SDK scaled output restores the exact reviewed bytes, then runs independently as already exact',{skip:sdkInput?false:'Set LANTERN_SDK_SCALED_ICON to a read-only SDK sample'},()=>{
 const root=fixture('actual-scaled',{target:scaled,index:sdkIndex}),before=snapshot(root),externalBefore={icon:sha(fs.readFileSync(sdkInput)),index:sha(fs.readFileSync(path.resolve(path.dirname(sdkInput),'../../..','resources.index')))};
 const first=restoreApprovedFormalIcon(root);assert.equal(first.status,'RESTORED');assert.deepEqual(fs.readFileSync(path.join(root,compiled+icon)),source);assert.equal(first.indexSha256,sha(sdkIndex));assert.equal(first.startupSha256,startupSha);
 const second=restoreApprovedFormalIcon(root);assert.equal(second.status,'ALREADY_EXACT');assert.equal(second.sha256,sourcePin.sha256);
 const after=snapshot(root);for(const relative of Object.keys(before))if(relative!==compiled+icon)assert.equal(after[relative],before[relative]);
 assert.deepEqual({icon:sha(fs.readFileSync(sdkInput)),index:sha(fs.readFileSync(path.resolve(path.dirname(sdkInput),'../../..','resources.index')))},externalBefore);
 report.cases.push({name:'actual-sdk-scaled-input',status:'PASS',first,second});
});

test('concurrent index, startup or source change during restoration refuses a successful task receipt',{skip:sdkInput?false:'Set LANTERN_SDK_SCALED_ICON to exercise the actual restoration write'},()=>{
 for(const [relative,pattern]of [[compiled+'resources.index',/resource index changed/],[compiled+startupPath,/compiled startup changed/],['AppScope/'+icon,/source changed during task/]]){
  const root=fixture('changed-during-write',{target:scaled}),target=path.resolve(root,compiled+icon),writeFile=fs.writeFileSync;let injected=false;
  fs.writeFileSync=function(file,...args){const result=writeFile.call(this,file,...args);if(path.resolve(String(file))===target&&!injected){injected=true;writeFile.call(this,path.join(root,relative),Buffer.from('synthetic concurrent change'));}return result;};
  try{assert.throws(()=>restoreApprovedFormalIcon(root),pattern);}finally{fs.writeFileSync=writeFile;}
  assert.equal(injected,true);assert.deepEqual(fs.readFileSync(target),source,'the completed icon write is not falsely described as rolled back');
 }
 report.cases.push({name:'concurrent-resource-mutation-rejected',status:'PASS',rollbackClaimed:false});
});
