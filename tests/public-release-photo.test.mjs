import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {selectPublicInputs} from '../scripts/select-public-release-inputs.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const questionFile = 'content/questions-v041-part1-twelve.json';
const gateFile = 'content/questions-v041-part1-twelve-gate.json';
const mediaFile = 'content/questions-v041-part1-twelve-media.json';
const audioInventoryFile = 'worker/local-candidate-media-manifest.json';
const imageInventoryFile = 'scripts/local-candidate-images-manifest.json';
const catalogueFile = 'content/natural-audio-catalog-v1.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const original = file => readFileSync(path.join(project, file));
const json = file => JSON.parse(original(file));

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
  }
  return value;
}
const canonicalSha = value => sha(JSON.stringify(sorted(value)));

// Install a different, internally consistent pack identity in the temporary
// source tree. Keep the selected question, image and MP3 bytes unchanged.
function syntheticSource(root, {clipReviewed = true, held = false} = {}) {
  function write(file, value) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), {recursive: true});
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    writeFileSync(target, bytes);
    return {sha256: sha(bytes), bytes: bytes.length};
  }
  const icons = ['app_icon.png','start_window_icon.png'].map(name => {
    const file = 'harmony/AppScope/resources/base/media/' + name;
    return {name, sha256: write(file, original(file)).sha256};
  });
  for (const file of [questionFile, 'content/questions-v040-b03-r2.json', 'content/questions-v040-b03-r2-gates.json', 'content/vocabulary.json']) {
    write(file, original(file));
  }

  const question = json(questionFile)[0], gates = json(gateFile), media = json(mediaFile);
  const row = gates.questions.find(q => q.qid === question.id), unit = media.units.find(u => u.qid === question.id);
  const catalogue = json(catalogueFile), audioInventory = json(audioInventoryFile), imageInventory = json(imageInventoryFile);
  const packDir = id => '/audio/natural/' + id + '/';
  const oldPack = unit.packId, sourceDir = 'public' + packDir(oldPack);
  const pack = json(sourceDir + 'manifest.json'), admission = json(sourceDir + 'admission.json');
  const clip = pack.clips.find(c => c.sha256 === unit.body.mp3Sha256);

  const released = {formalAllowed:true, publishAllowed:true, humanReviewed:true};
  Object.assign(gates, released);
  Object.assign(media, released, {humanListeningPerformed:true, distribution:'public-distribution'});
  Object.assign(pack, {publishAllowed:true, humanAccepted:true, status:'PUBLIC_APPROVED'});
  Object.assign(clip, {publishAllowed:true, humanAccepted:clipReviewed});
  if (held) pack.knownAssetSha256Hold.push(clip.sha256);
  clip.provenance.humanListeningPerformed = true;
  clip.provenanceSha256 = canonicalSha(clip.provenance);
  clip.references.find(ref => ref.materialId === question.id).contentReleaseEligible = true;
  admission.entries.find(entry => entry.materialId === question.id).provenanceSha256 = clip.provenanceSha256;

  const {packId, manifestSha256, ...semantic} = pack;
  const manifestHash = canonicalSha(semantic), newPack = 'v040-natural-' + manifestHash.slice(0,12);
  Object.assign(pack, {packId:newPack, manifestSha256:manifestHash});
  Object.assign(admission, {packId:newPack, manifestSha256:manifestHash});
  Object.assign(audioInventory, {packId:newPack, status:'PUBLIC_APPROVED'});
  imageInventory.status = 'PUBLIC_APPROVED';
  for (const entry of audioInventory.entries) entry.path = entry.path.replace(oldPack,newPack);
  for (const item of media.units) item.packId = newPack;
  const descriptor = catalogue.packs.find(p => p.packId === oldPack);
  Object.assign(descriptor, {packId:newPack, manifestSha256:manifestHash});
  for (const [data,key] of [[pack,'manifest'],[admission,'admission']]) {
    const relative = packDir(newPack) + key + '.json';
    const identity = write('public' + relative, data);
    Object.assign(audioInventory.entries.find(e => e.path === relative), identity);
    descriptor[key+'Path'] = relative;
    descriptor[key+'FileSha256'] = identity.sha256;
    descriptor[key+'Bytes'] = identity.bytes;
  }

  const gateSha = write(gateFile, gates).sha256, mediaSha = write(mediaFile, media).sha256;
  write(catalogueFile, catalogue);
  write(audioInventoryFile, audioInventory);
  write(imageInventoryFile, imageInventory);
  write('public' + row.image.url, original('public' + row.image.url));
  write('public' + packDir(newPack) + clip.sha256 + '.mp3', original(sourceDir + clip.sha256 + '.mp3'));
  const selection = {
    schemaVersion:1, words:[], icons,
    questions:[{id:question.id, sourceSha256:sha(original(questionFile)), sha256:sha(JSON.stringify(question))}],
    images:[{questionId:question.id, sourceSha256:gateSha, sha256:row.image.sha256}],
    clips:[{questionId:question.id, role:'body', sourceSha256:mediaSha, sha256:clip.sha256}],
  };
  return {selection, catalogue, write};
}

test('Part 1 release admission binds one question, image and body track', async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'lantern-public-photo-test-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const {selection, catalogue, write} = syntheticSource(root);
  const isolated = {root, selection, qualification:true};
  await t.test('actual project retains its upstream prohibition in qualification', async () => {
    await assert.rejects(selectPublicInputs({...isolated, root:project}), /requires formalAllowed/);
  });

  const projected = await selectPublicInputs(isolated);
  const picture = projected.images[0], track = projected.clips[0], q = projected.questions[0];
  await t.test('isolated qualified pair projects only its exact source bytes', () => {
    assert.equal(projected.assets.size,4);
    assert.equal(picture.questionId,q.id);
    assert.equal(track.questionId,q.id);
    assert.equal(track.role,'body');
    for (const item of [picture,track]) assert.equal(sha(projected.assets.get('resources/rawfile/web/' + item.path)),item.sha256);
  });

  // This statement exists on disk only in the temporary fixture. Assertions
  // exercise matching and refusal, and convey no actual reviewer decision.
  const proofFile = 'docs/synthetic-fixture-only.txt';
  const proof = {path:proofFile, sha256:write(proofFile, Buffer.from('TEST FIXTURE ONLY. No rights or human review granted.')).sha256};
  const members = Array.from(projected.assets, ([name,bytes]) => ({path:name,sha256:sha(bytes)}));
  members.push({path:questionFile + '#' + q.id, sha256:selection.questions[0].sha256});
  const approvals = members.map(member => ({
    ...member, scope:'public-distribution',
    rights:{status:'verified',source:'SYNTHETIC TEST ONLY',evidence:proof},
    review:{status:'approved',reviewer:'SYNTHETIC TEST ONLY',reviewedAt:'2026-11-30T00:00:00Z',evidence:proof},
  }));
  await t.test('formal selection requires distinct matching evidence for every member', async () => {
    await assert.rejects(selectPublicInputs({root,selection}), /No exact public-rights/);
    const accepted = await selectPublicInputs({root,selection,approvals});
    assert.deepEqual(accepted.clips,projected.clips);
    for (const member of approvals) {
      await assert.rejects(selectPublicInputs({root,selection,approvals:approvals.filter(a => a !== member)}), /No exact public-rights/);
    }
  });
  await t.test('image and track each require a matching selection', async () => {
    for (const key of ['images','clips']) {
      await assert.rejects(selectPublicInputs({...isolated, selection:{...selection,[key]:[]}}), /missing or ambiguous selected/);
    }
  });
  await t.test('a blocked encoded SHA in the compiled catalogue survives matching evidence', async () => {
    catalogue.blockedAssetSha256.push(track.sha256);
    write(catalogueFile,catalogue);
    await assert.rejects(selectPublicInputs({root,selection,approvals}), /catalogue HOLD/);
  });
  await t.test('per-clip rejection and pack HOLD each survive an otherwise valid pair', async () => {
    for (const flags of [{clipReviewed:false},{held:true}]) {
      const scenario = syntheticSource(root, flags);
      await assert.rejects(selectPublicInputs({root,selection:scenario.selection,approvals}), /requires humanAccepted|pack identity or HOLD/);
    }
  });
});
