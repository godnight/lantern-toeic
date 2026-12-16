import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {labelAiMedia,verifyAiMediaDerivation} from '../scripts/aigc-media-metadata.mjs';
import {readSceneReview,selectThemeScenes,THEME_SCENE_DIGEST} from '../scripts/select-theme-scenes.mjs';
import {prepareAiReleaseMetadata,validateAiDerivations} from '../scripts/ai-release-metadata.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const root=fileURLToPath(new URL('../',import.meta.url));
const meta={Label:'1',ContentProducer:'TEST fixture & "" <syntax>',ProduceID:'fixture/123',ReservedCode1:'',
  ContentPropagator:'TEST only',PropagateID:'test/no-distribution',ReservedCode2:''};
const mime='image/webp';
const sample=()=>readFile(root+'public/design-r1/hollow-home.webp');

test('all selected WebP containers round-trip the source VP8 frame in memory without any rights assertion',async()=>{
  const {assets}=await selectThemeScenes(root,{channel:'theme-review-only',manifestSha256:THEME_SCENE_DIGEST});
  assert.equal(assets.size,45);
  for(const [name,source] of assets){
    const {bytes,receipt}=labelAiMedia(source,mime,meta);
    assert.equal(verifyAiMediaDerivation(bytes,receipt),true,name);
    assert.deepEqual(labelAiMedia(bytes,mime,meta),{bytes,receipt},name);
    assert.equal(receipt.originalSha256,sha(source));
    assert.equal(bytes.readUInt32LE(4),bytes.length-8);
    assert.equal(bytes.subarray(12,16).toString(),'VP8X');
    assert.equal(bytes[20],4);
    const raw=source.subarray(12),start=30+raw.length;
    assert.deepEqual(bytes.subarray(30,start),raw,name);
    assert.equal(bytes.subarray(start,start+4).toString(),'XMP ');
    assert.equal(receipt.invariants.nonXmpChunksSha256,sha(raw));
    assert.equal(bytes.readUIntLE(24,3)+1,source.readUInt16LE(26));
    assert.equal(bytes.readUIntLE(27,3)+1,source.readUInt16LE(28));
    assert.equal(bytes.length%2,0);
  }
});

test('malformed or contradictory WebP metadata fails even when the outer digest is replaced',async()=>{
  const source=await sample(),{bytes,receipt}=labelAiMedia(source,mime,meta);
  for(const offset of [0,4,8,12,16,20,21,24,27,30,34,38,41,48,bytes.length-1]){
    const damaged=Buffer.from(bytes);
    damaged[offset]^=1;
    assert.throws(()=>verifyAiMediaDerivation(damaged,{...receipt,sha256:sha(damaged)}),/WebP|invariant|identity/);
  }
  assert.throws(()=>labelAiMedia(bytes,mime,{...meta,ContentProducer:'other'}),/conflicting/);
  assert.throws(()=>verifyAiMediaDerivation(bytes,{...receipt,originalBytes:source.length-1}),/source identity/);
  assert.throws(()=>verifyAiMediaDerivation(bytes,{...receipt,originalSha256:'d'.repeat(64)}),/source identity/);
  const extra=Buffer.concat([bytes,Buffer.from('EXIF'),Buffer.alloc(4)]);
  extra.writeUInt32LE(extra.length-8,4);
  assert.throws(()=>labelAiMedia(extra,mime,meta),/WebP/);
  const scaled=Buffer.from(source);scaled[27]|=64;
  assert.throws(()=>labelAiMedia(scaled,mime,meta),/scaling/);
});

test('private runs cannot consume a public supplement, and an absent or partial supplement grants nothing',async()=>{
  const options={channel:'theme-device-qa',manifestSha256:THEME_SCENE_DIGEST,reviewSha256:'0'.repeat(64)};
  await assert.rejects(selectThemeScenes(root,options),/public review requires/);
  await assert.rejects(selectThemeScenes(root,{...options,channel:'public-release',reviewSha256:undefined}),/rights or human review missing/);
});

test('a separate source registry attaches only to matching scenario bytes and produces a verifiable asset disclosure',async()=>{
  // Mocks a source record, not the rights review or the public release selection.
  const name='resources/rawfile/web/images/fixture-only.webp',original=await sample(),proof=Buffer.from('synthetic generation receipt');
  const file='content/synthetic.json',assets=new Map([[name,original]]);
  const row={path:name,kind:'image',bytes:original.length,sha256:sha(original),
    origin:{knownAi:true,producer:'test only',productionId:'test/fixture',evidence:{path:file,sha256:sha(proof)}}};
  const load=async(rows,change=false)=>{
    const bytes=Buffer.from(JSON.stringify({schemaVersion:1,manifestSha256:THEME_SCENE_DIGEST,assets:rows}));
    return readSceneReview({bytes:async p=>p===file?proof:bytes},change?'a'.repeat(64):sha(bytes),assets);
  };
  await assert.rejects(load([row],true),/changed/);
  await assert.rejects(load([]),/Incomplete/);
  await assert.rejects(load([{...row,bytes:7}]),/review image mismatch/);
  await assert.rejects(load([{...row,origin:{...row.origin,knownAi:false}}]),/Unverified/);
  await assert.rejects(load([{...row,origin:{...row.origin,evidence:{path:file,sha256:sha('other')}}}]),/Unverified/);
  const themeReview=await load([row]);
  const data={assets,themeReview,questions:[],words:[],clips:[]};
  const receipt=await prepareAiReleaseMetadata({root,data,channel:'public-release'});
  assert.deepEqual(receipt.sourceRegistries.at(-1),themeReview.pin);
  const derived=assets.get(name),record=receipt.derivations[0];
  assert.equal(record.mime,mime);
  assert.equal(data.aiProvenance.assets['/images/fixture-only.webp'].image,true);
  assert.equal(record.metadata.ProduceID,row.origin.productionId);
  const files=[{path:name,sha256:sha(derived),bytes:derived.length}];
  validateAiDerivations(receipt,files);
  assert.equal(verifyAiMediaDerivation(derived,record),true);
  const wrong=structuredClone(receipt);
  wrong.derivations[0].invariants={};
  assert.throws(()=>validateAiDerivations(wrong,files),/preservation invariant/);
});
