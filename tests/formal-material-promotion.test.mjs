import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {auditPublishedProjection,publicationGatesSha256,resolvePublicationRecords} from '../scripts/formal-publication.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value));
function fixture({field = 'publishAllowed'} = {}) {
  const source = 'content/candidates/cap01-reading-12w/source.json';
  const review = 'docs/synthetic-review.txt',rights = 'content/synthetic-rights.txt';
  const publication = 'content/formal-release-20261204/publication.json';
  const files = new Map([[source,encode({publishAllowed:false})],[review,Buffer.from('SYNTHETIC REVIEW ONLY')],[rights,Buffer.from('SYNTHETIC RIGHTS ONLY')]]);
  const record = {path:'content/candidates/cap01-reading-12w/questions.json',kind:'text',sha256:sha('Q1'),gates:[{source:source+'#items/0',field,value:false}]};
  const proof = path => ({path,sha256:sha(files.get(path))});
  const member = {path:record.path,sha256:record.sha256,priorGatesSha256:publicationGatesSha256(record.gates),
    sources:[proof(source)],supersedes:[{source:record.gates[0].source,field,from:false,to:true}]};
  const manifest = {schemaVersion:1,releaseId:'synthetic-test-only',review:proof(review),members:[member]};
  const approval = {path:record.path,sha256:record.sha256,scope:'public-distribution',
    rights:{status:'verified',source:'SYNTHETIC TEST ONLY',evidence:proof(rights)},
    review:{status:'approved',reviewer:'SYNTHETIC TEST ONLY',reviewedAt:'2026-12-04T00:00:00+08:00',evidence:proof(review)}};
  const seal = () => { files.set(publication,encode(manifest)); approval.publication = proof(publication); };
  seal(); const io = {bytes:async path => { assert(files.has(path),'unknown path '+path); return files.get(path); }};
  const run = channel => auditPublishedProjection({io,records:[record],approvals:[approval],channel,
    readAsset:async () => Buffer.from('Q1'),readEvidence:io.bytes});
  return {source,review,rights,publication,files,record,member,manifest,approval,seal,io,run};
}

test('exact public successor approves one selected asset without editing its source',async()=>{
  const f=fixture(),before=Buffer.from(f.files.get(f.source));
  const result=await f.run('public-release');assert.equal(result.materialsGate,'PASS');
  assert.deepEqual(f.files.get(f.source),before);assert.equal(f.record.gates[0].value,false);
});
test('qualification and audition do not acquire publication authority',async()=>{
  for(const channel of ['isolated-build-test','audition-only'])assert.equal((await fixture().run(channel)).materialsGate,'BLOCKED');
});
test('the same member cannot approve a second member from its pack',async()=>{
  const f=fixture(),second={...f.record,path:f.record.path+'#other'};
  await assert.rejects(resolvePublicationRecords({io:f.io,records:[second],approvals:[{...f.approval,path:second.path}]}),/asset or exact/);
});
test('wrong asset, source, or manifest SHA is rejected',async()=>{
  for(const which of ['asset','source','manifest']){
    const f=fixture();
    if(which==='asset')f.record.sha256=sha('other');
    if(which==='source')f.files.set(f.source,Buffer.from('changed'));
    if(which==='manifest')f.approval.publication.sha256=sha('other');
    await assert.rejects(f.run('public-release'),/changed/);
  }
});
test('changing an exact declaration or dropping one is rejected',async()=>{
  const f=fixture();f.record.gates.push({source:f.source+'#items/0',field:'humanReviewed',value:false});
  await assert.rejects(f.run('public-release'),/prior declarations/);
  const g=fixture();g.member.supersedes=[];g.seal();await assert.rejects(g.run('public-release'),/member/);
});
test('true HOLD and unknown gate fields cannot be promoted',async()=>{
  for(const field of ['hold','knownAssetSha256Hold','unknownPolicy'])await assert.rejects(fixture({field}).run('public-release'),/HOLD or unsupported/);
});
test('missing rights, missing review and changed evidence are rejected',async()=>{
  for(const which of ['rights','review','bytes']){
    const f=fixture();
    if(which==='rights')f.approval.rights.status='pending';
    if(which==='review')f.approval.review.status='pending';
    if(which==='bytes')f.files.set(f.rights,Buffer.from('changed'));
    await assert.rejects(f.run('public-release'),/rights|review/);
  }
});
test('broad or duplicate members and replacement declarations are rejected',async()=>{
  for(const which of ['wildcard','duplicate','replacement','source']){
    const f=fixture();
    if(which==='wildcard')f.member.path='*';
    if(which==='duplicate')f.manifest.members.push({...f.member});
    if(which==='replacement')f.member.supersedes.push({...f.member.supersedes[0]});
    if(which==='source')f.member.sources.push({...f.member.sources[0]});
    f.seal();await assert.rejects(f.run('public-release'),/broad|duplicate/);
  }
});
test('third party/private catalogue outside reviewed source families is rejected',async()=>{
  const f=fixture(),source='content/questions-v041-listening150-media.json';
  f.files.set(source,f.files.get(f.source));f.record.gates[0].source=source;
  f.member.sources[0].path=source;f.member.supersedes[0].source=source;
  f.member.priorGatesSha256=publicationGatesSha256(f.record.gates);f.seal();
  await assert.rejects(f.run('public-release'),/unknown source/);
});
test('ordinary old audit still rejects private content without an explicit successor',async()=>{
  const f=fixture();delete f.approval.publication;assert.equal((await f.run('public-release')).materialsGate,'BLOCKED');
});

test('sensitive-shaped reviewer evidence is refused before any attempt to read it',async()=>{
 const f=fixture();f.manifest.review={path:'docs/secret.txt',sha256:sha('not a secret')};f.seal();
 const original=f.io.bytes;let attempted=false;
 f.io.bytes=async p=>{if(p==='docs/secret.txt'){attempted=true;throw Error('must not read');}return original(p);};
 await assert.rejects(f.run('public-release'),/publication review/);assert.equal(attempted,false);
});
