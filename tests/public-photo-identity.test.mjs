import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {auditProjection} from '../scripts/public-materials-preflight.mjs';
import {selectedPhotoPath} from '../scripts/select-public-release-inputs.mjs';
import {projectPublicCourse} from '../mobile/public-release/build.mjs';

const require=createRequire(import.meta.url);
const {practiceCatalogIdentity}=require('tsx/cjs/api').require('../lib/practice-catalog-identity.ts',import.meta.url);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
// Inline fixture: one pixel, new text and ID. No course material or approval ledger is read.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+lJZkAAAAASUVORK5CYII=','base64');
const imageSha=sha(png),original='/listening12/'+imageSha+'.png';
const q={id:'synthetic-single-pixel',part:1,image:original,prompt:'Select a label for the fixture.',options:['First','Second','Third','Fourth'],correctIndex:0};
const recordingSha=sha('synthetic recording identifier'),file=recordingSha.slice(0,20)+'.mp3';
const clip={questionId:q.id,role:'body',text:'Fixture statements.',sha256:recordingSha,file,path:'audio/offline/'+file};

test('an admitted synthetic photo keeps the original graded question bytes and staging path',async()=>{
  const path=selectedPhotoPath(q,imageSha),record={path:'resources/rawfile/web/'+path,kind:'image',sha256:imageSha,gates:[]};
  const note=Buffer.from('Automated synthetic one-pixel test only.'),evidence={path:'docs/synthetic-photo-test.txt',sha256:sha(note)};
  const approval={path:record.path,sha256:imageSha,scope:'public-distribution',
    rights:{status:'verified',source:'synthetic test',evidence},review:{status:'approved',reviewer:'synthetic test',reviewedAt:'2026-11-30T00:00:00Z',evidence}};
  const audit=async(record,approvals)=>auditProjection({records:[record],approvals,readAsset:async()=>png,readEvidence:async()=>note});
  assert.equal((await audit(record,[])).decisions[0].status,'EVIDENCE_MISSING');
  assert.equal((await audit(record,[approval])).decisions[0].status,'APPROVED_EVIDENCE_MATCHED');
  assert.equal((await audit({...record,gates:[{source:'fixture',field:'publishAllowed',value:false}]},[approval])).decisions[0].status,'PUBLIC_BLOCKED');
  const image={questionId:q.id,path,sha256:imageSha};
  const projected=projectPublicCourse([q],[],[clip],[image]);
  assert.equal(JSON.stringify(projected.questions),JSON.stringify([q]));
  assert.equal(practiceCatalogIdentity(projected.questions),practiceCatalogIdentity([q]));
  const alias='images/'+imageSha+'.png';
  assert.notEqual(practiceCatalogIdentity([{...q,image:'/'+alias}]),practiceCatalogIdentity([q]));
  assert.throws(()=>projectPublicCourse([q],[],[clip],[{...image,path:alias}]),/Invalid selected question image/);
  assert.throws(()=>selectedPhotoPath({...q,image:'/'+alias},imageSha),/original photograph path/);
  assert.throws(()=>selectedPhotoPath(q,'0'.repeat(64)),/original photograph path/);
});

test('release projection rejects unknown and split active groups without deleting historical rows',()=>{
 const group=[{id:'old-a',groupId:'old',part:6},{id:'old-b',groupId:'old',part:6}],next={id:'new',part:5};
 const all=[...group,next],before=JSON.stringify(all);
 assert.deepEqual(projectPublicCourse(all,[],[],[],undefined,[next.id]).questions,all);
 assert.equal(JSON.stringify(all),before);
 assert.throws(()=>projectPublicCourse(all,[],[],[],undefined,['unknown']),/Invalid active/);
 assert.throws(()=>projectPublicCourse(all,[],[],[],undefined,[next.id,next.id]),/Invalid active/);
 assert.throws(()=>projectPublicCourse(all,[],[],[],undefined,['old-a',next.id]),/splits/);
});
