'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const hash=value=>createHash('sha256').update(value).digest('hex');
const fixture=()=>{
  const asset=Buffer.from('synthetic fixture bytes, not playable media'),rights=Buffer.from('synthetic public-rights evidence'),review=Buffer.from('synthetic human-review evidence; not a real review');
  return {asset,rights,review,record:{path:'/audio/synthetic.mp3',kind:'audio',sha256:hash(asset),gates:[],sources:['synthetic fixture']},approval:{path:'/audio/synthetic.mp3',sha256:hash(asset),scope:'public-distribution',rights:{status:'verified',source:'synthetic fixture only',evidence:{path:'docs/synthetic-rights.md',sha256:hash(rights)}},review:{status:'approved',reviewer:'synthetic-fixture-reviewer',reviewedAt:'2026-11-25T00:00:00Z',evidence:{path:'docs/synthetic-review.md',sha256:hash(review)}}},
    readAsset:async()=>asset,readEvidence:async file=>file==='docs/synthetic-rights.md'?rights:file==='docs/synthetic-review.md'?review:Promise.reject(Error('Missing fixture evidence'))};
};
const api=import('../scripts/public-materials-preflight.mjs');
async function audit(f,extra={}){return (await api).auditProjection({records:[f.record],approvals:[f.approval],readAsset:f.readAsset,readEvidence:f.readEvidence,...extra});}
test('synthetic approved asset and matching rights/review evidence pass only the material gate',async()=>{
  const result=await audit(fixture());assert.equal(result.exitCode,0);assert.equal(result.counts.APPROVED_EVIDENCE_MATCHED,1);assert.equal(result.readyForRelease,false);
});
test('approved image uses the same exact-hash public review gate',async()=>{
  const f=fixture();f.record.kind='image';f.record.path=f.approval.path='/images/synthetic.png';assert.equal((await audit(f)).exitCode,0);
});
test('explicit private/false admission overrides even a complete supplemental approval',async()=>{
  const f=fixture();f.record.gates=[{source:'synthetic-old-root',field:'publishAllowed',value:false}];
  const result=await audit(f,{readAsset:()=>{throw Error('Do not read withheld asset bytes');}});
  assert.equal(result.exitCode,1);assert.equal(result.counts.PUBLIC_BLOCKED,1);
});
test('missing evidence remains distinct from explicit prohibition',async()=>{
  const result=await audit(fixture(),{approvals:[]});assert.equal(result.exitCode,1);assert.equal(result.counts.EVIDENCE_MISSING,1);assert.equal(result.counts.PUBLIC_BLOCKED,0);
});
test('AI PASS or a design approval cannot replace public rights and named human review',async()=>{
  const f=fixture();delete f.approval.rights;f.approval.review.status='AI_PASS';assert.equal((await audit(f)).exitCode,1);
});
test('missing human review identity or time fails closed',async()=>{
  for(const field of ['reviewer','reviewedAt']){const f=fixture();delete f.approval.review[field];assert.equal((await audit(f)).exitCode,1);}
});
test('missing or changed evidence fails closed',async()=>{
  const result=await audit(fixture(),{readEvidence:async()=>Buffer.from('changed evidence')});assert.equal(result.exitCode,1);assert.equal(result.counts.EVIDENCE_MISSING,1);
});
test('asset corruption or disappearance fails despite approval',async()=>{
  const f=fixture();assert.equal((await audit(f,{readAsset:async()=>Buffer.from('changed asset')})).exitCode,1);
  assert.equal((await audit(f,{readAsset:async()=>{throw Error('ENOENT');}})).exitCode,1);
});
test('a changed inventory hash is not ignored',async()=>{
  const f=fixture();f.record.sha256=hash('other file');assert.equal((await audit(f)).exitCode,1);
});
test('withheld compiled index stays blocked when its media file is removed',async()=>{
  const f=fixture();f.record={path:'module:content/synthetic-private-index.json',kind:'index',gates:[{source:'private-fixture',field:'formalAllowed',value:false}]};
  const result=await audit(f);assert.equal(result.counts.PUBLIC_BLOCKED,1);assert.equal(result.exitCode,1);
});
test('unknown image or unlisted audio in the physical projection blocks the target',async()=>{
  const f=fixture();const result=await audit(f,{records:[f.record,{path:'/images/unlisted.png',kind:'image'}]});assert.equal(result.exitCode,1);assert.equal(result.counts.EVIDENCE_MISSING,1);
});
test('malformed admission fields cannot be bypassed by approval',async()=>{
  const f=fixture();f.record.gates=[{source:'broken',field:'publishAllowed',value:'true'}];const result=await audit(f);assert.equal(result.exitCode,1);assert.ok(result.issues.some(x=>x.code==='INVALID_ADMISSION_FIELD'));
});
test('duplicate identities and missing source data block rather than returning a zero state',async()=>{
  const f=fixture();assert.equal((await audit(f,{approvals:[f.approval,f.approval]})).exitCode,1);
  assert.equal((await audit(f,{records:[f.record,f.record]})).exitCode,1);
  assert.equal((await audit(f,{records:[]})).exitCode,1);
  assert.equal((await audit(f,{issues:[{code:'MISSING_OR_INVALID_INPUT',detail:'required actual admission absent'}]})).exitCode,1);
});
test('CLI entry rejects write/build flags and ambiguous arguments without inspecting a project',async()=>{
  const {runCli}=await api;
  for(const argv of [['--apply'],['--expected-version-code'],['--target','harmony','--target','hosted']]){
    const output=[];const code=await runCli(argv,{out:value=>output.push(JSON.parse(value)),root:'unused'});assert.equal(code,1);assert.equal(output[0].materialsGate,'BLOCKED');
  }
});
test('actual release manifest schema does not require an invented versionCode field',async()=>{
  const {versionMatches}=await api;
  const input={pkg:{version:'0.4.10'},release:{version:'0.4.10'},app:{bundleName:'com.lantern.toeic',versionCode:20081,versionName:'0.4.10'},expectedVersionCode:20081};
  assert.equal(versionMatches(input),true);
  assert.equal(versionMatches({...input,release:{...input.release,versionCode:20080}}),false);
  assert.equal(versionMatches({...input,expectedVersionCode:20080}),false);
});
test('a per-clip false gate overrides true pack flags and blocks its exposed index',async()=>{
  const {collectPackAdmission,runtimeIndexGates}=await api,f=fixture();
  const pack=collectPackAdmission({publishAllowed:true,humanAccepted:true,clips:[{sha256:f.approval.sha256,publishAllowed:false,humanAccepted:false}]},'synthetic-pack');
  f.record.gates=[...pack.parent,...pack.bySha.get(f.approval.sha256)];
  assert.equal((await audit(f)).counts.PUBLIC_BLOCKED,1);
  const index={path:'module:synthetic-manifest.json',kind:'index',gates:pack.index};
  assert.equal((await audit(f,{records:[index]})).counts.PUBLIC_BLOCKED,1);
  const compiled={path:'module:known-private-index.json',kind:'index',gates:runtimeIndexGates({publishAllowed:true,units:[{publishAllowed:false}]},'known-index',[{source:'known-index',field:'publishAllowed',value:true}])};
  assert.equal((await audit(f,{records:[compiled]})).counts.PUBLIC_BLOCKED,1);
});
test('project evidence reads reject traversal, absolute paths, hidden inputs and symlink escape',async t=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const container=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-preflight-fixture-'));
  t.after(()=>{const absolute=fs.realpathSync(container),allowed=fs.realpathSync(os.tmpdir())+path.sep;assert.ok(absolute.startsWith(allowed)&&path.basename(absolute).startsWith('lantern-preflight-fixture-'));fs.rmSync(absolute,{recursive:true,force:true});});
  const inside=path.join(container,'source'),outside=path.join(container,'outside');fs.mkdirSync(inside);fs.mkdirSync(outside);fs.mkdirSync(path.join(inside,'docs'));
  fs.writeFileSync(path.join(inside,'docs','evidence.md'),'synthetic evidence');fs.writeFileSync(path.join(outside,'evidence.md'),'synthetic outside');
  fs.symlinkSync(outside,path.join(inside,'linked'),process.platform==='win32'?'junction':'dir');
  const reader=await (await api).createSourceReader(inside);
  assert.equal((await reader.bytes('docs/evidence.md')).toString(),'synthetic evidence');
  for(const input of ['../outside/evidence.md','/absolute','C:/absolute','docs\\evidence.md','docs/.env','linked/evidence.md'])await assert.rejects(reader.bytes(input));
});
test('CLI refuses secret-shaped approval locations before reading them',async()=>{
  const {runCli}=await api;
  for(const input of ['.env','harmony/build-profile.json5','content/.env.json','docs/credentials.json']){
    const output=[];assert.equal(await runCli(['--approvals',input],{root:'unused',out:value=>output.push(JSON.parse(value))}),1);assert.match(output[0].issues[0].detail,/non-secret/);
  }
});
test('existing explicit HOLD and hash-HOLD cannot be replaced by supplemental approval',async()=>{
  const {collectPackAdmission}=await api;
  for(const metadata of [{qualityStatus:'HOLD'},{status:'WITHHELD'}]){
    const f=fixture(),pack=collectPackAdmission({clips:[{sha256:f.approval.sha256,...metadata}]},'synthetic-hold');
    f.record.gates=pack.bySha.get(f.approval.sha256);assert.equal((await audit(f)).counts.PUBLIC_BLOCKED,1);
  }
  const f=fixture(),pack=collectPackAdmission({knownAssetSha256Hold:[f.approval.sha256],clips:[]},'synthetic-held-hash');
  f.record.gates=pack.bySha.get(f.approval.sha256);assert.equal((await audit(f)).counts.PUBLIC_BLOCKED,1);
});
