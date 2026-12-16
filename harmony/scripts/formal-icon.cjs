'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(ok,message)=>{if(!ok)throw Error('Formal icon: '+message);};
const PATH='resources/base/media/app_icon.png';
const SOURCE={bytes:983166,sha256:'7434c714023fdecf1f16203b62f2d577af99b2ba47cb77e2f6b3bd01959edb33'};
const SDK_SCALED={bytes:260759,sha256:'53d6bb5f6ec6ab0f36e6f070f44e3cb927231315cec49c4722f522f675daa31e'};
const STARTUP='b4a4b686612841343de74a8606497b1dc157a2c812d0133d523303b0bd082ce7';
const TASK_NAME='default@RestoreApprovedFormalIcon';
const matches=(bytes,pin)=>bytes.length===pin.bytes&&sha(bytes)===pin.sha256;
function readFile(root,relative){const file=path.join(root,relative),stat=fs.lstatSync(file),real=fs.realpathSync(file),base=fs.realpathSync(root);
  const fromRoot=path.relative(base,real);check(stat.isFile()&&!stat.isSymbolicLink()&&!fromRoot.startsWith('..')&&!path.isAbsolute(fromRoot),'file outside expected project: '+relative);
  return fs.readFileSync(file);
}
function formalIconTaskEnabled(root){
  const name='entry/src/main/resources/rawfile/web/bundle-manifest.json';
  if(!fs.existsSync(path.join(root,name)))return false;
  const manifest=JSON.parse(readFile(root,name));if(!['public-release','theme-device-qa'].includes(manifest.channel))return false;
  const review=manifest.materialReview?.branding,decision=review?.decision;
  check(decision?.path==='docs/reviews/branding-20261210/size-adaptation.json'&&decision.sha256==='56d780bd52255119ca2539ad7e48efe56ab0da9e2c0bd72147949fd210e24f11','missing exact icon decision');
  const rows=manifest.aiMetadata?.derivations?.filter(row=>row.path===PATH)??[];
  check(rows.length===1,'missing exact derived icon');const row=rows[0];
  check(row.bytes===SOURCE.bytes&&row.sha256===SOURCE.sha256&&row.originalBytes===982477&&row.originalSha256==='528eed2bd731ef3bea9d33b56f6444a0273ce5b46251741c7508fd0e62957aad'&&row.mime==='image/png','icon derivation pin mismatch');
  return true;
}
function approvedPng(bytes){
  check(matches(bytes,SOURCE),'source PNG pin mismatch');
  check(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&bytes.toString('ascii',12,16)==='IHDR'&&bytes.readUInt32BE(16)===1024&&bytes.readUInt32BE(20)===1024&&bytes[25]===2,'source PNG format');
  let labels=0;for(let at=8;at<bytes.length;){const size=bytes.readUInt32BE(at),end=at+12+size;check(end<=bytes.length,'PNG chunk size');
    if(bytes.toString('ascii',at+4,at+8)==='iTXt'){const body=bytes.subarray(at+8,end-4);if(body.subarray(0,18).toString()==='XML:com.adobe.xmp\0'&&body.includes(Buffer.from('TC260:AIGC=')))labels++;}at=end;
  }
  check(labels===1,'source PNG AIGC metadata missing');
}
/** Runs after the SDK resource task and before either downstream pack task.
 * No SDK files, ZIPs, private assets or resource indexes are changed. */
function restoreApprovedFormalIcon(root){
  if(!formalIconTaskEnabled(root))return {status:'NOT_FORMAL'};
  const compiled='entry/build/default/intermediates/res/default/';
  const source=readFile(root,'AppScope/'+PATH);approvedPng(source);
  const target=readFile(root,compiled+PATH);check(matches(target,SOURCE)||matches(target,SDK_SCALED),'unrecognized compiled icon bytes');
  const index=readFile(root,compiled+'resources.index'),startup=readFile(root,compiled+'resources/base/media/start_window_icon.png');
  check(sha(startup)===STARTUP&&sha(readFile(root,'AppScope/resources/base/media/start_window_icon.png'))===STARTUP,'startup changed');
  const unchanged=matches(target,SOURCE);
  if(!unchanged)fs.writeFileSync(path.join(root,compiled+PATH),source);
  check(readFile(root,compiled+'resources.index').equals(index),'resource index changed');
  check(readFile(root,compiled+'resources/base/media/start_window_icon.png').equals(startup),'compiled startup changed');
  check(readFile(root,'AppScope/'+PATH).equals(source),'source changed during task');
  check(readFile(root,compiled+PATH).equals(source),'compiled icon not exact');
  return {status:unchanged?'ALREADY_EXACT':'RESTORED',sha256:SOURCE.sha256,bytes:SOURCE.bytes,indexSha256:sha(index),startupSha256:STARTUP};
}
function registerFormalIconTask(node,root){
  if(!formalIconTaskEnabled(root))return false;
  check(node&&typeof node.afterNodeEvaluate==='function','Hvigor module node unavailable');
  node.afterNodeEvaluate(evaluated=>evaluated.registerTask({name:TASK_NAME,run:()=>{
    const result=restoreApprovedFormalIcon(root);console.info('LANTERN_FORMAL_ICON '+JSON.stringify(result));
  },dependencies:['default@CompileResource'],postDependencies:['default@ProcessCompiledResources','default@PackageHap']}));
  return true;
}
module.exports={formalIconTaskEnabled,restoreApprovedFormalIcon,registerFormalIconTask,TASK_NAME};
