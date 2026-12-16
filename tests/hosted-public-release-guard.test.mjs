import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile,mkdtemp,mkdir,writeFile,symlink,unlink,rm,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {requireVerifiedHostedProjection} from '../scripts/assert-hosted-public-release.mjs';

const admittedSourceOnly={target:'hosted',version:{versionCode:20081},materialsGate:'PASS',exitCode:0,issues:[],counts:{PUBLIC_BLOCKED:0,EVIDENCE_MISSING:0},projection:'SOURCE_PROJECTION_ONLY',artifactVerified:false,networkAndRangeVerified:false,readyForRelease:false};
test('declared source approval alone cannot authorize built or edge artifacts',()=>{
 assert.throws(()=>requireVerifiedHostedProjection(admittedSourceOnly,20081),/PUBLIC_PROJECTION_ACTUAL_ARTIFACT_UNVERIFIED/);
});
test('holds, missing evidence, malformed results and version mismatch fail closed',()=>{
 for(const change of [
  {materialsGate:'BLOCKED',exitCode:1}, {counts:{PUBLIC_BLOCKED:1,EVIDENCE_MISSING:0}},
  {counts:{PUBLIC_BLOCKED:0,EVIDENCE_MISSING:1}}, {issues:[{code:'UNKNOWN'}]},
  {target:'harmony'}, {version:{versionCode:20080}}, {artifactVerified:true},
 ]) assert.throws(()=>requireVerifiedHostedProjection({...admittedSourceOnly,...change},20081),/PUBLIC_PROJECTION_/);
 assert.throws(()=>requireVerifiedHostedProjection(null,20081),/PUBLIC_PROJECTION_/);
 assert.throws(()=>requireVerifiedHostedProjection(admittedSourceOnly,NaN),/PUBLIC_PROJECTION_INVALID_VERSION/);
});
test('current real hosted source cannot pass without actual artifact and edge proof',async()=>{
 const code=JSON.parse(await readFile(new URL('../harmony/AppScope/app.json5',import.meta.url),'utf8')).app.versionCode;
 const run=spawnSync(process.execPath,['--import','./tests/helpers/public-materials-readonly-guard.mjs','scripts/assert-hosted-public-release.mjs','--expected-version-code',String(code)],{encoding:'utf8',timeout:30000});
 assert.equal(run.status,1);assert.match(run.stderr,/PUBLIC_PROJECTION_(?:MATERIALS_BLOCKED|ACTUAL_ARTIFACT_UNVERIFIED)/);assert.doesNotMatch(run.stderr,/\.p12|password|token/i);
});
test('official publishing CLI evaluates gate before creating its network client',async()=>{
 const source=await readFile(new URL('../scripts/publish-source-release.mjs',import.meta.url),'utf8');
 const main=source.slice(source.indexOf('async function main()'));
 assert(main.indexOf('await assertHostedPublicationReady(')>0);
 assert(main.indexOf('await assertHostedPublicationReady(')<main.indexOf('githubClient('));
});


test('official CLI rejects an unapproved synthetic repository before any network',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'lantern-public-cli-'));
 try{
  const out=join(temp,'release-assets');await mkdir(out);await mkdir(join(temp,'public'));await mkdir(join(temp,'harmony','AppScope'),{recursive:true});
  await writeFile(join(temp,'package.json'),JSON.stringify({version:'0.1.0'}));
  await writeFile(join(temp,'release-manifest.json'),JSON.stringify({version:'0.1.0',prerelease:true,nativeHapAvailable:true,notes:'docs/releases/v0.1.0.md'}));
  await writeFile(join(temp,'harmony','AppScope','app.json5'),JSON.stringify({app:{bundleName:'com.lantern.toeic',versionName:'0.1.0',versionCode:20081}}));
  await symlink(resolve('node_modules'),join(temp,'node_modules'),process.platform==='win32'?'junction':'dir');
  const version='0.1.0',sourceCommit='a'.repeat(40),sourceTree='b'.repeat(40);
  const names=[`lantern-v${version}-web-build.zip`,`lantern-v${version}-harmony-unsigned.hap`,`lantern-v${version}-source.zip`,'QA.md','package-verification.json','build-info.json','SHA256SUMS.txt'];
  const blobs=new Map(names.map(name=>[name,Buffer.from(name)]));
  blobs.set('build-info.json',Buffer.from(JSON.stringify({schemaVersion:1,versionCode:20081,version,sourceCommit,sourceTree,hapSigning:'unsigned',signatureBlockAbsent:true})));
  const plan={schemaVersion:1,version,sourceCommit,sourceTree,assets:[]};
  for(const name of names){const bytes=blobs.get(name);await writeFile(join(out,name),bytes);plan.assets.push({name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}
  await writeFile(join(out,'release-assets.json'),JSON.stringify(plan));
  const script=resolve('scripts/publish-source-release.mjs'),guard=pathToFileURL(resolve('tests/helpers/public-materials-readonly-guard.mjs')).href;
  const run=spawnSync(process.execPath,['--import',guard,script,out],{cwd:temp,encoding:'utf8',timeout:30000,env:{...process.env,GITHUB_REPOSITORY:'godnight/lantern-toeic',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'push',GITHUB_SHA:sourceCommit,GH_TOKEN:'synthetic-not-a-credential'}});
  assert.equal(run.status,1);assert.match(run.stderr,/PUBLIC_PROJECTION_MATERIALS_BLOCKED/);
  assert.match(run.stderr,/"forbiddenAttempts":\[\]/);assert.doesNotMatch(run.stderr,/synthetic-not-a-credential/);
 }finally{
  const base=await realpath(tmpdir()),target=await realpath(temp);assert(target.startsWith(base));assert(target.split(/[\\/]/).at(-1).startsWith('lantern-public-cli-'));await unlink(join(temp,'node_modules')).catch(error=>{if(error.code!=='ENOENT')throw error;});await rm(temp,{recursive:true,force:true});
 }
});
