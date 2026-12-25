import {createHash} from 'node:crypto';
import {auditProjection, collectPackAdmission, createSourceReader} from './public-materials-preflight.mjs';
import {readPublicVocabularyInputs} from './public-vocabulary-inputs.mjs';
import {auditPublishedProjection} from './formal-publication.mjs';
import {readOriginalBrandingChoice,isSelectedOriginalBranding,validateOriginalBrandingReview,selectedNativeBrandingSource,selectedLoginBrandingSource} from './original-branding-choice.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const web = 'resources/rawfile/web/';
const questionFile = 'content/questions-v040-b03-r2.json';
const wordFile = 'content/vocabulary.json';
const clipManifest = 'mobile/offline-audio/manifest.json';
const photoFile = 'content/questions-v041-part1-twelve.json';
const photoGateFile = 'content/questions-v041-part1-twelve-gate.json';
const photoMediaFile = 'content/questions-v041-part1-twelve-media.json';
const iconNames = ['app_icon.png', 'start_window_icon.png'];

// Bind the source editions independently of the selection file (LF/CRLF
// checkout is allowed). Every selection must also pin the actual disk bytes.
const sourceDigests = {
  [questionFile]: '865269557412895c3141ecaa573bd83869303cbdc64bb968371ef5183906d6e7',
  [wordFile]: '2137379f0ba263b7af404bd99e5d6cd42eae1e1f5c5b333d5cef257ea8265292',
  [clipManifest]: 'ef532f6ad7b30fad96e9a3b1bb60639f988a5445a3e9cfa99b3979c066794086',
  [photoFile]: 'cc279c8e50a7ccce4d3f90b0b756b2fcd8acb571d8e82dcafafaa9fa10086e2d',
};

function requireInput(ok, message) {
  if (!ok) throw Error('Public material not admitted: ' + message);
}
function fields(value, names) {
  requireInput(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k)),
  'expected fields ' + names.join(', '));
}
async function source(io, file) {
  const bytes = await io.bytes(file), text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  requireInput(hash(text.replace(/\r\n/g, '\n')) === sourceDigests[file], 'source edition changed: ' + file);
  return {rows: JSON.parse(text), sha: hash(bytes)};
}
function selectRows(entries, catalogue, file, record) {
  const selected = new Set();
  for (const entry of entries) {
    fields(entry, ['id', 'sourceSha256', 'sha256']);
    requireInput(typeof entry.id === 'string' && !selected.has(entry.id), 'invalid or duplicate ID in ' + file);
    const row = catalogue.rows.find(item => item.id === entry.id);
    requireInput(row && entry.sourceSha256 === catalogue.sha, 'unknown row or source mismatch: ' + entry.id);
    record(file + '#' + row.id, 'text', Buffer.from(JSON.stringify(row)), entry.sha256);
    selected.add(row.id);
  }
  // In particular, preserve the source order of group questions.
  return catalogue.rows.filter(row => selected.has(row.id));
}

function unique(rows, predicate, label) {
  const hits = rows.filter(predicate);
  requireInput(hits.length === 1, 'missing or ambiguous ' + label);
  return hits[0];
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const canonicalHash = value => hash(JSON.stringify(canonical(value)));
const shaPattern = /^[a-f0-9]{64}$/;

function checkGates(doc, label, required = [], declarations) {
  const gates = collectPackAdmission(doc, label).parent;
  for (const field of required) if (!gates.some(g => g.field === field)) gates.push({source:label,field,value:doc?.[field] === true});
  if (declarations) { declarations.push(...gates); if (declarations.defer === true) return; }
  requireInput(required.every(k => doc?.[k] === true), label + ': requires ' + required.join(', '));
  for (const gate of gates) requireInput(gate.value === true, label + ': ' + gate.field);
}

async function inventoriedBytes(io, inventory, url, type, sha, size, declarations, source) {
  const item = unique(inventory.entries, entry => entry.path === url, url);
  checkGates(item, (source || url) + '#entries/' + url, [], declarations);
  requireInput(item.sha256 === sha && item.bytes === size && item.contentType === type, 'inventory mismatch: ' + url);
  const bytes = await io.bytes('public' + url);
  requireInput(bytes.length === size && hash(bytes) === sha, 'asset mismatch: ' + url);
  return bytes;
}

// The displayed path is a graded field of the question. Use its original,
// content-addressed URL as the staged member after upstream admission.
export function selectedPhotoPath(question,sha256){
  requireInput(shaPattern.test(sha256)&&question.image==='/listening12/'+sha256+'.png','original photograph path: '+question.id);
  return question.image.slice(1);
}

async function loadPhotos(io, selected, selection, record, images, clips, deferPublicDecisions = false) {
  if (!selected.length) return [];
  const declarations = [], audioInventoryPath = 'worker/local-candidate-media-manifest.json', imageInventoryPath = 'scripts/local-candidate-images-manifest.json';
  declarations.defer = deferPublicDecisions;
  const gate = await io.json(photoGateFile), media = await io.json(photoMediaFile);
  checkGates(gate, photoGateFile, ['formalAllowed','humanReviewed','publishAllowed'], declarations);
  checkGates(media, photoMediaFile, ['formalAllowed','humanReviewed','humanListeningPerformed','publishAllowed'], declarations);
  const dataset = await source(io, photoFile);
  requireInput(gate.sourceQuestionsSha256 === sourceDigests[photoFile] && media.sourceQuestionsSha256 === gate.sourceQuestionsSha256 &&
    media.sourceManifestSha256 === gate.sourceManifestSha256 && shaPattern.test(gate.sourceManifestSha256) &&
    gate.sourceVersion === 'part1-original12-20261122-v1' && media.contentVersion === gate.sourceVersion &&
    JSON.stringify(media.questionIds) === JSON.stringify(dataset.rows.map(q => q.id)), 'photo catalogue identity changed');
  const rows = selectRows(selected, dataset, photoFile, (...args) => record(...args, declarations));
  const index = await io.json('content/natural-audio-catalog-v1.json');
  const audioInventory = await io.json('worker/local-candidate-media-manifest.json');
  const imageInventory = await io.json('scripts/local-candidate-images-manifest.json');
  for (const [inventory,source] of [[audioInventory,audioInventoryPath],[imageInventory,imageInventoryPath]]) {
    checkGates(inventory, source, [], declarations);
    requireInput(inventory.status === 'PUBLIC_APPROVED' || deferPublicDecisions && inventory.status === 'PRIVATE_LOCAL_ONLY', 'media inventory needs explicit public status');
  }
  for (const q of rows) {
    const selectedGates = [...declarations];
    selectedGates.defer = deferPublicDecisions;
    const row = unique(gate.questions, r => r.qid === q.id, 'image gate: ' + q.id);
    const unit = unique(media.units, u => u.qid === q.id, 'audio unit: ' + q.id);
    const image = row.image, body = unit.body, selector = body.audio;
    for (const [layer,source] of [[row,photoGateFile+'#questions/'+q.id],[image,photoGateFile+'#questions/'+q.id+'/image'],
      [unit,photoMediaFile+'#units/'+q.id],[body,photoMediaFile+'#units/'+q.id+'/body'],[selector,photoMediaFile+'#units/'+q.id+'/body/audio']]) checkGates(layer, source, [], selectedGates);
    requireInput(row.questionCanonicalSha256 === canonicalHash(q) && shaPattern.test(row.textReviewSha256) &&
      image.status === 'PASS_EXACT_SELECTED_IMAGE_AND_OPTIONS' && shaPattern.test(image.reviewSha256) &&
      shaPattern.test(image.sha256) && image.url === '/listening12/' + image.sha256 + '.png' && image.url === q.image,
    'image or text identity: ' + q.id);
    const photoInput = unique(selection.images, i => i.questionId === q.id, 'selected image: ' + q.id);
    fields(photoInput, ['questionId','sourceSha256','sha256']);
    requireInput(photoInput.sourceSha256 === hash(await io.bytes(photoGateFile)) && photoInput.sha256 === image.sha256, 'image selection mismatch');
    const imagePath = selectedPhotoPath(q,image.sha256);
    record(web + imagePath, 'image', await inventoriedBytes(io,imageInventory,image.url,'image/png',image.sha256,image.bytes,selectedGates,imageInventoryPath), image.sha256, [...selectedGates]);
    images.push({questionId:q.id,path:imagePath,sha256:image.sha256});

    const trackInput = unique(selection.clips, c => c.questionId === q.id, 'selected track: ' + q.id);
    fields(trackInput, ['questionId','role','sourceSha256','sha256']);
    const text = q.options.map((s,i) => 'ABCD'[i] + '. ' + s.trim()).join(' ');
    requireInput(q.part === 1 && q.options.length === 4 && q.transcript.replace(/\s+/g,' ') === text &&
      body.text === text && body.mediaTextSha256 === hash(text) && trackInput.role === 'body' &&
      trackInput.sourceSha256 === hash(await io.bytes(photoMediaFile)) && trackInput.sha256 === body.mp3Sha256 &&
      shaPattern.test(body.mp3Sha256) && selector.materialId === q.id && selector.segmentId === 'body' &&
      selector.contextHash === unit.contextHash && unit.materialId === q.id && unit.packId === audioInventory.packId &&
      /^v040-natural-[a-f0-9]{12}$/.test(unit.packId), 'track selection or text mismatch: ' + q.id);
    const dir = '/audio/natural/' + unit.packId + '/';
    const descriptor = unique(index.packs, p => p.packId === unit.packId, 'audio pack');
    const selectorSha = canonicalHash({assetKey:selector.audioKey,materialId:q.id,segmentId:'body',
      voiceProfileId:selector.voiceProfileId,contextHash:unit.contextHash,textSha256:body.mediaTextSha256});
    const route = [index.packs.indexOf(descriptor),selectorSha,body.mediaTextSha256,body.mp3Sha256,selector.audioKey,unit.contextHash,q.id];
    unique(index.routes[selector.audioKey] || [], r => JSON.stringify(r) === JSON.stringify(route), 'compiled audio route');
    requireInput(!index.blockedAssetSha256.includes(body.mp3Sha256) && !index.blockedAssetSha256.includes(body.sourceWavSha256) &&
      !index.blockedContexts.some(([id,ctx]) => id === q.id && ctx === unit.contextHash) &&
      descriptor.manifestPath === dir + 'manifest.json' && descriptor.admissionPath === dir + 'admission.json', 'catalogue HOLD or path mismatch');
    const pack = JSON.parse(await inventoriedBytes(io,audioInventory,descriptor.manifestPath,'application/json',descriptor.manifestFileSha256,descriptor.manifestBytes,selectedGates,audioInventoryPath));
    const admission = JSON.parse(await inventoriedBytes(io,audioInventory,descriptor.admissionPath,'application/json',descriptor.admissionFileSha256,descriptor.admissionBytes,selectedGates,audioInventoryPath));
    const {packId, manifestSha256, ...packContent} = pack;
    requireInput(canonicalHash(packContent) === manifestSha256 && packId === 'v040-natural-' + manifestSha256.slice(0,12) &&
      packId === unit.packId && admission.packId === unit.packId && manifestSha256 === descriptor.manifestSha256 &&
      admission.manifestSha256 === descriptor.manifestSha256 && !pack.knownAssetSha256Hold.includes(body.mp3Sha256) &&
      !pack.knownAssetSha256Hold.includes(body.sourceWavSha256), 'pack identity or HOLD');
    checkGates(pack, descriptor.manifestPath, ['humanAccepted','publishAllowed'], selectedGates);
    checkGates(admission, descriptor.admissionPath, [], selectedGates);
    const clip = unique(pack.clips, c => c.sha256 === body.mp3Sha256, 'pack clip');
    checkGates(clip, descriptor.manifestPath+'#clips/'+clip.id, ['humanAccepted','publishAllowed'], selectedGates);
    checkGates(clip.provenance, descriptor.manifestPath+'#clips/'+clip.id+'/provenance', ['humanListeningPerformed'], selectedGates);
    const ref = unique(clip.references, r => r.materialId === q.id && r.segmentId === 'body' && r.contextHash === unit.contextHash, 'clip reference');
    checkGates(ref, descriptor.manifestPath+'#clips/'+clip.id+'/references/'+q.id, ['contentReleaseEligible'], selectedGates);
    const entry = unique(admission.entries, e => e.materialId === q.id && e.segmentId === 'body', 'pack admission');
    checkGates(entry, descriptor.admissionPath+'#entries/'+q.id+'/body', [], selectedGates);
    requireInput(ref.activationAssetKey === selector.audioKey && entry.activationAssetKey === selector.audioKey &&
      clip.text === text && clip.textSha256 === body.mediaTextSha256 && entry.textSha256 === body.mediaTextSha256 &&
      clip.cacheKey === selector.audioKey && clip.id === entry.clipId && clip.voiceProfileId === selector.voiceProfileId &&
      entry.voiceProfileId === selector.voiceProfileId && entry.encodedSha256 === body.mp3Sha256 &&
      clip.sourceWavSha256 === body.sourceWavSha256 && entry.masterWavSha256 === body.sourceWavSha256 &&
      entry.contextHash === unit.contextHash && clip.provenanceSha256 === entry.provenanceSha256 &&
      canonicalHash(clip.provenance) === clip.provenanceSha256, 'audio admission mismatch');
    const file = body.mp3Sha256.slice(0,20) + '.mp3', path = 'audio/offline/' + file;
    record(web + path, 'audio', await inventoriedBytes(io,audioInventory,dir+body.mp3Sha256+'.mp3','audio/mpeg',body.mp3Sha256,clip.bytes,selectedGates,audioInventoryPath), body.mp3Sha256, selectedGates);
    clips.push({questionId:q.id,role:'body',path,text,file,sha256:body.mp3Sha256});
  }
  return rows;
}

export async function selectPublicInputs({root, selection, approvals = [], qualification = false, inspectionOnly = false}) {
  fields(selection, ['schemaVersion', 'questions', 'words', 'clips', 'images', 'icons',...(selection?.schemaVersion===2?['vocabulary']:[]),...(Object.hasOwn(selection??{},'brandingChoice')?['brandingChoice']:[])]);
  requireInput([1,2].includes(selection.schemaVersion) && ['questions', 'words', 'clips', 'images', 'icons']
    .every(key => Array.isArray(selection[key])), 'invalid selection');
  requireInput(selection.questions.length > 0, 'empty question selection');
  requireInput(typeof qualification === 'boolean' && typeof inspectionOnly === 'boolean' && Array.isArray(approvals), 'invalid release channel or approvals');
  const channel = inspectionOnly ? 'audition-only' : qualification ? 'isolated-build-test' : 'public-release';
  const io = await createSourceReader(root), assets = new Map(), contents = new Map();
  const materialReview=await readOriginalBrandingChoice(io,selection.brandingChoice);
  requireInput(!materialReview||channel==='public-release','original branding choice is a specific release selection');
  const records = [], clips = [], images = [], credits = new Set();
  function record(path, kind, bytes, sha256, gates = []) {
    requireInput(!contents.has(path) && hash(bytes) === sha256, 'duplicate entry or digest mismatch: ' + path);
    contents.set(path, bytes);
    records.push({path, kind, sha256, gates});
    if (kind !== 'text') assets.set(path, bytes);
  }

  const isPhoto = entry => /^v049-p1x12-/.test(entry?.id);
  const photos = await loadPhotos(io, selection.questions.filter(isPhoto), selection, record, images, clips,
    inspectionOnly || !qualification && approvals.some(approval => approval?.publication));
  const photoIds = new Set(photos.map(row => row.id));
  const catalogue = await source(io, questionFile);
  const gateFile = 'content/questions-v040-b03-r2-gates.json', gate = await io.json(gateFile);
  const upstream = collectPackAdmission(gate, gateFile).parent;
  requireInput(upstream.every(g => g.value === true) &&
    gate.sourceQuestionsSha256 === '776c071ab3ae2763c9c0a13ca71448ead7ebabb8d8a638dc0ac1e975e6758821' &&
    gate.license?.name === 'CC-BY-4.0', 'B03 text gate or licence changed');
  const questions = selectRows(selection.questions.filter(q => !isPhoto(q)), catalogue, questionFile, record);
  const ids = new Set(questions.map(q => q.id));
  for (const q of questions) {
    requireInput(q.part >= 5 && q.part <= 7 && gate.readingQuestionIds.includes(q.id) &&
      !gate.imageHoldQuestionIds.includes(q.id) && !gate.listeningTextQuestionIds.includes(q.id), 'reading gate: ' + q.id);
    if (q.groupId) {
      requireInput(catalogue.rows.every(peer => peer.groupId !== q.groupId || ids.has(peer.id)), 'incomplete group: ' + q.groupId);
    }
  }
  if (questions.length) credits.add('B03 原创题文及解析：' + gate.license.attribution + '，CC BY 4.0，' + gate.license.url + ' 。按题收录。');
  questions.push(...photos);
  let words,wordProjection;
  if(selection.schemaVersion===2){
    requireInput(selection.words.length===0&&!selection.clips.some(c=>Object.hasOwn(c,'wordId')),'full vocabulary cannot mix legacy word inputs');
    const chosen=await readPublicVocabularyInputs({root,selection:selection.vocabulary,channel,approvals});
    words=chosen.words;wordProjection=chosen.wordProjection;
    for(const [name,bytes] of chosen.assets){requireInput(!assets.has(name),'duplicate vocabulary asset');assets.set(name,bytes);}
    clips.push(...chosen.clips);chosen.attributions.forEach(text=>credits.add(text));
    records.push(...chosen.records);for(const [name,bytes] of chosen.recordContents)contents.set(name,bytes);
  }else{
    const wordCatalogue = await source(io, wordFile);
    words = selectRows(selection.words, wordCatalogue, wordFile, record);
    if (words.length) credits.add('LANTERN 微光托业场景词库 v1，CC BY 4.0，https://creativecommons.org/licenses/by/4.0/ 。按词收录。');
  }

  requireInput(selection.icons.length === iconNames.length || inspectionOnly && selection.icons.length === 0, 'both native icons required');
  for (const icon of selection.icons) {
    fields(icon, ['name', 'sha256']);
    requireInput(iconNames.includes(icon.name), 'unknown native icon');
    const member = 'resources/base/media/' + icon.name;
    record(member, 'image', await io.bytes(selectedNativeBrandingSource(member,materialReview)), icon.sha256);
  }
  for (const image of selection.images.filter(image => !photoIds.has(image.questionId))) {
    fields(image, ['role', 'sha256']);
    requireInput(image.role === 'login-brand', 'no admitted image mapping for this role');
    const path = 'icons/login-approved.png';
    record(web + path, 'image', await io.bytes(selectedLoginBrandingSource(materialReview)), image.sha256);
    images.push({...image, path});
  }
  const wordClips = selection.clips.filter(clip => !photoIds.has(clip.questionId));
  if (wordClips.length) {
    const {rows: manifest, sha} = await source(io, clipManifest);
    const admission = collectPackAdmission(manifest, clipManifest);
    for (const input of wordClips) {
      fields(input, ['wordId', 'role', 'sourceSha256', 'sha256']);
      const word = words.find(w => w.id === input.wordId);
      requireInput(word && input.role === 'word' && input.sourceSha256 === sha, 'unknown word audio mapping or manifest');
      const clip = manifest.clips.find(c => c.text === word.word &&
        c.references.some(ref => ref.kind === 'vocabulary' && ref.id === word.id));
      requireInput(clip && clip.textSha256 === hash(word.word) && clip.file === clip.textSha256.slice(0,20) + '.mp3' &&
        clip.sha256 === input.sha256 && clip.durationSeconds > 0, 'unverified offline audio: ' + word.id);
      const path = 'audio/offline/' + clip.file, bytes = await io.bytes('mobile/offline-audio/mp3/' + clip.file);
      requireInput(bytes.length === clip.bytes, 'offline audio size: ' + word.id);
      const gates = [...admission.parent, ...admission.bySha.get(clip.sha256)];
      record(web + path, 'audio', bytes, clip.sha256, gates);
      clips.push({wordId: word.id, role: 'headword', path, text: clip.text, file: clip.file, sha256: clip.sha256});
    }
  }
  if(materialReview)validateOriginalBrandingReview(materialReview,[...assets].map(([path,bytes])=>({path,bytes:bytes.length,sha256:hash(bytes)})),channel);
  const result = await auditPublishedProjection({io,channel,records, approvals, readAsset: r => contents.get(r.path), readEvidence: file => {
    requireInput(typeof file === 'string' && /^(?:docs|art|content)\/.+\.(?:md|json|txt)$/.test(file) &&
      !/(?:secret|credential|password|keystore|signing)/i.test(file), 'unsafe rights or review evidence');
    return io.bytes(file);
  }});
  requireInput(result.issues.length === 0, result.issues.map(i => i.code + ': ' + i.detail).join('; '));
  for (const decision of result.decisions) {
    if (inspectionOnly) continue;
    const approval = approvals.find(a => a.path === decision.path);
    if(materialReview&&!approval&&decision.status==='EVIDENCE_MISSING'&&isSelectedOriginalBranding(records.find(row=>row.path===decision.path),materialReview))continue;
    if (qualification && decision.status === 'EVIDENCE_MISSING' && !approval) continue;
    requireInput(decision.status === 'APPROVED_EVIDENCE_MATCHED', decision.path + ': ' + decision.reason);
    if (decision.kind !== 'text' || decision.path.startsWith(photoFile + '#')) credits.add(approval.rights.source);
  }
  return {questions, words, clips, images, assets, records,recordContents:contents,audit:result,attributions: [...credits],...(wordProjection?{wordProjection}:{}),...(materialReview?{materialReview}:{})};
}
