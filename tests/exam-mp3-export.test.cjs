'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {IDBFactory} = require('fake-indexeddb');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');
const syntheticExam = require('./fixtures/synthetic-exam.cjs');

const root = path.resolve(__dirname, '..');
const stamp = Date.parse('2026-12-10T00:00:00Z');
const savedAt = stamp + 1000;
const plain = value => JSON.parse(JSON.stringify(value));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const aigcFields = ['Label', 'ContentProducer', 'ProduceID', 'ReservedCode1', 'ContentPropagator', 'PropagateID', 'ReservedCode2'];
const nodeMedia = import(pathToFileURL(path.join(root, 'scripts/aigc-media-metadata.mjs')).href);
const synchsafe = value => Buffer.from([(value >>> 21) & 127, (value >>> 14) & 127, (value >>> 7) & 127, value & 127]);
const readSynchsafe = bytes => [...bytes].reduce((value, byte) => value * 128 + byte, 0);

function frame(id, body) {
  return Buffer.concat([Buffer.from(id, 'ascii'), synchsafe(body.length), Buffer.alloc(2), body]);
}
function id3(frames, audio) {
  const content = Buffer.concat(frames);
  return Buffer.concat([Buffer.from([73, 68, 51, 4, 0, 0]), synchsafe(content.length), content, audio]);
}
function mp3Sample() {
  // Structural fixture: legal ID3v2.4 TSSE plus synthetic MPEG payload. This
  // tests byte-preserving metadata, not decoding, listening or a real paper.
  const encoder = frame('TSSE', Buffer.concat([Buffer.from([3]), Buffer.from('Synthetic fixture encoder')]));
  const audio = Buffer.concat([Buffer.from([255, 251, 144, 0]), Buffer.alloc(413, 37)]);
  return id3([encoder], audio);
}
function parseId3(bytes) {
  assert.equal(bytes.toString('ascii', 0, 3), 'ID3');
  assert.equal(bytes[3], 4);
  const end = 10 + readSynchsafe(bytes.subarray(6, 10));
  assert(end <= bytes.length);
  const frames = [];
  for (let at = 10; at < end;) {
    assert(at + 10 <= end);
    const size = readSynchsafe(bytes.subarray(at + 4, at + 8));
    assert(at + 10 + size <= end);
    frames.push({id: bytes.toString('ascii', at, at + 4), bytes: bytes.subarray(at, at + 10 + size), body: bytes.subarray(at + 10, at + 10 + size)});
    at += 10 + size;
  }
  return {frames, audio: bytes.subarray(end)};
}
function aigcFrame(parsed) {
  const rows = parsed.frames.filter(row => row.id === 'TXXX' && row.body[0] === 3 && row.body.subarray(1, 6).equals(Buffer.from('AIGC\0')));
  assert.equal(rows.length, 1);
  return {frame: rows[0], value: JSON.parse(rows[0].body.subarray(6).toString('utf8'))};
}
function exam(id) {
  const pack = syntheticExam(id);
  Object.assign(pack.assets.find(asset => asset.id === pack.listeningAudioId), {mime: 'audio/mpeg', base64: mp3Sample().toString('base64')});
  return pack;
}
const audioAsset = pack => pack.assets.find(asset => asset.id === pack.listeningAudioId);
const audioBytes = pack => Buffer.from(audioAsset(pack).base64, 'base64');
const backupFile = backup => new Blob([JSON.stringify(backup)], {type: 'application/json'});

function setup() {
  const sources = new Map();
  const identity = summary => summary.id + '@' + summary.version + ':' + summary.fingerprint;
  const loader = createSourceLoader({root, imports: {'./ai-content-provenance': {
    getExamAiSource: summary => sources.get(identity(summary)),
    getWordAiSource: () => undefined,
    getQuestionAiSource: () => undefined,
  }}});
  const storage = loader.load('lib/exam-storage.ts');
  const metadata = tag => ({Label: '1', ContentProducer: '微光英语', ProduceID: tag, ReservedCode1: '', ContentPropagator: '微光英语', PropagateID: tag, ReservedCode2: ''});
  let serial = 0;
  return {
    sources, identity,
    open: (owner = 'alice') => storage.openExamRepository(owner, {factory: new IDBFactory(), name: 'exam-mp3-export-' + ++serial}),
    allow(summary, canonical) {
      const asset = audioAsset(canonical);
      const source = {text: true, audio: false, image: false, label: 'AI 辅助生成', textLabel: 'AI 辅助', sourceSha256: summary.fingerprint.slice(7), AIGC: metadata('synthetic-package'), assets: {
        [asset.id]: {text: false, audio: true, image: false, label: 'AI 生成', sourceSha256: sha(Buffer.from(asset.base64, 'base64')), AIGC: metadata('synthetic-audio')},
      }};
      // The real normalized package fingerprint and actual original asset SHA
      // bind this synthetic trusted registry, never backup-supplied metadata.
      sources.set(identity(summary), source);
      return source;
    },
  };
}
async function prepare(h, repo, id = 'trusted-mp3') {
  const {summary} = await repo.importPackage(exam(id), stamp);
  const canonical = plain(await repo.getPackage(summary.key));
  const source = h.allow(summary, canonical);
  await repo.startAttempt(summary.key, stamp, 'original-attempt');
  await repo.answer('original-attempt', 1, 2, savedAt);
  await repo.answer('original-attempt', 2, 0, savedAt);
  await repo.markInterrupted('original-attempt', 'background', savedAt);
  const attempts = plain((await repo.listAttempts()).map(row => row.attempt));
  const blob = await repo.exportBackupBlob();
  return {summary, canonical, source, attempts, blob, backup: JSON.parse(await blob.text())};
}
async function snapshot(repo) {
  const summaries = plain(await repo.listPackages());
  return {summaries, packages: await Promise.all(summaries.map(async summary => plain(await repo.getPackage(summary.key)))), attempts: plain(await repo.listAttempts())};
}
async function seedActive(repo) {
  const {summary} = await repo.importPackage(exam('existing-target-package'), stamp);
  await repo.startAttempt(summary.key, stamp, 'existing-target-attempt');
  await repo.answer('existing-target-attempt', 1, 1, savedAt);
  return snapshot(repo);
}

test('actual MP3 backup contains exact seven-field TXXX, preserves TSSE/MPEG bytes and restores original identity and answers', async () => {
  const h = setup(), source = await h.open(), target = await h.open();
  try {
    const p = await prepare(h, source);
    const original = audioBytes(p.canonical), exported = audioBytes(p.backup.packages[0]);
    const before = parseId3(original), after = parseId3(exported), marking = aigcFrame(after);
    assert.deepEqual(Object.keys(marking.value), aigcFields);
    assert.deepEqual(marking.value, p.source.assets[p.canonical.listeningAudioId].AIGC);
    assert.deepEqual(after.frames.filter(row => row.id !== 'TXXX').map(row => row.bytes), before.frames.map(row => row.bytes));
    assert.deepEqual(after.audio, before.audio);
    assert.equal(sha(after.audio), sha(before.audio));
    const oracle = (await nodeMedia).labelAiMedia(original, 'audio/mpeg', marking.value);
    assert.deepEqual(exported, oracle.bytes);
    assert.equal(p.backup.metadata.AIGC.members.find(row => row.kind === 'audio').sourceSha256, sha(original));
    assert.deepEqual(p.backup.attempts, p.attempts);
    assert.deepEqual(plain(await source.getPackage(p.summary.key)), p.canonical);
    assert.deepEqual(plain(await target.importBackupFile(p.blob, savedAt)), {packagesAdded: 1, attemptsAdded: 1});
    assert.equal((await target.listPackages())[0].fingerprint, p.summary.fingerprint);
    const restored = plain(await target.getPackage(p.summary.key));
    assert.deepEqual(restored, p.canonical);
    assert.equal(sha(audioBytes(restored)), sha(original));
    assert.deepEqual(plain((await target.listAttempts()).map(row => row.attempt)), p.attempts);
    assert.deepEqual((await target.listAttempts())[0].attempt.answers, p.attempts[0].answers);
    assert.equal((await target.listAttempts())[0].attempt.listeningDeadline, p.attempts[0].listeningDeadline);
    assert.equal((await target.listAttempts())[0].attempt.readingDeadline, p.attempts[0].readingDeadline);
    const settled = await snapshot(target);
    assert.deepEqual(plain(await target.importBackupFile(p.blob, savedAt)), {packagesAdded: 0, attemptsAdded: 0});
    assert.deepEqual(await snapshot(target), settled);
    const again = JSON.parse(await (await target.exportBackupBlob()).text());
    assert.deepEqual(audioBytes(again.packages[0]), exported);
    assert.equal(parseId3(audioBytes(again.packages[0])).frames.filter(row => row.id === 'TXXX').length, 1);
  } finally {source.close(); target.close();}
});

test('old unmarked MP3 backups, with or without descriptive index, restore without granting provenance', async t => {
  const h = setup(), source = await h.open();
  try {
    const p = await prepare(h, source);
    h.sources.clear();
    for (const withIndex of [false, true]) await t.test(withIndex ? 'old outer index' : 'legacy no index', async () => {
      const target = await h.open();
      try {
        const old = plain(p.backup); old.packages[0] = p.canonical;
        if (!withIndex) delete old.metadata;
        assert.deepEqual(plain(await target.importBackupFile(backupFile(old), savedAt)), {packagesAdded: 1, attemptsAdded: 1});
        assert.equal((await target.listPackages())[0].fingerprint, p.summary.fingerprint);
        assert.deepEqual(plain((await target.listAttempts()).map(row => row.attempt)), p.attempts);
        const next = JSON.parse(await (await target.exportBackupBlob()).text());
        assert.equal(next.metadata, undefined);
        assert.deepEqual(audioBytes(next.packages[0]), audioBytes(p.canonical));
      } finally {target.close();}
    });
  } finally {source.close();}
});

test('unrelated user MP3 and same-id edited paper remain byte-identical and unlabelled', async () => {
  const h = setup(), trusted = await h.open(), user = await h.open();
  try {
    const p = await prepare(h, trusted);
    const changed = plain(p.canonical); changed.questions[0].explanation = 'User-authored replacement explanation.';
    const {summary} = await user.importPackage(changed, stamp);
    assert.notEqual(summary.fingerprint, p.summary.fingerprint);
    await user.importPackage(exam('unrelated-user-mp3'), stamp);
    const backup = JSON.parse(await (await user.exportBackupBlob()).text());
    assert.equal(backup.metadata, undefined);
    for (const pack of backup.packages) {
      assert.deepEqual(audioBytes(pack), mp3Sample());
      assert.equal(parseId3(audioBytes(pack)).frames.some(row => row.id === 'TXXX'), false);
    }
  } finally {trusted.close(); user.close();}
});

test('another owner cannot restore Alice MP3 backup or disturb existing active exam', async () => {
  const h = setup(), source = await h.open(), bob = await h.open('bob');
  try {
    const p = await prepare(h, source), before = await seedActive(bob);
    await assert.rejects(bob.importBackupFile(p.blob, savedAt), /其他账号|cross-owner/);
    assert.deepEqual(await snapshot(bob), before);
  } finally {source.close(); bob.close();}
});

test('export rejects a trusted registry asset SHA mismatch and leaves source bytes/attempt unchanged', async () => {
  const h = setup(), source = await h.open();
  try {
    const p = await prepare(h, source), before = await snapshot(source);
    p.source.assets[p.canonical.listeningAudioId].sourceSha256 = '0'.repeat(64);
    await assert.rejects(source.exportBackupBlob(), /原媒体与可信来源不符/);
    assert.deepEqual(await snapshot(source), before);
  } finally {source.close();}
});

test('tampered MP3 backups fail before publishing and preserve target active package and attempt', async t => {
  const h = setup(), source = await h.open();
  try {
    const p = await prepare(h, source), {labelAiMedia} = await nodeMedia;
    const cases = [
      ['matching forged inner and outer AIGC cannot grant provenance', backup => {
        const forged = {...p.source.assets[p.canonical.listeningAudioId].AIGC, ContentProducer: 'Untrusted producer'};
        audioAsset(backup.packages[0]).base64 = labelAiMedia(audioBytes(p.canonical), 'audio/mpeg', forged).bytes.toString('base64');
        backup.metadata.AIGC.members.find(row => row.kind === 'audio').AIGC = forged;
      }, /无法核验该题包音频来源/],
      ['wrong original source SHA', backup => {
        backup.metadata.AIGC.members.find(row => row.kind === 'audio').sourceSha256 = '0'.repeat(64);
      }, /模考音频标识校验失败|AIGC|ID3/],
      ['changed MPEG payload', backup => {
        const bytes = audioBytes(backup.packages[0]); bytes[bytes.length - 1] ^= 1;
        audioAsset(backup.packages[0]).base64 = bytes.toString('base64');
      }, /模考音频标识校验失败|AIGC|ID3/],
      ['duplicate AIGC frame', backup => {
        const parsed = parseId3(audioBytes(backup.packages[0]));
        audioAsset(backup.packages[0]).base64 = id3([...parsed.frames.map(row => row.bytes), aigcFrame(parsed).frame.bytes], parsed.audio).toString('base64');
      }, /重复|multiple|AIGC/],
      ['changed question text no longer matches trusted normalized fingerprint', backup => {
        backup.packages[0].questions[0].explanation = 'Changed after the original exam was approved.';
      }, /无法核验该题包音频来源/],
      ['removed trusted registry rejects derivative despite intact outer index', () => {
        h.sources.clear();
      }, /无法核验该题包音频来源/],
    ];
    for (const [name, alter, expected] of cases) await t.test(name, async () => {
      const target = await h.open();
      try {
        const before = await seedActive(target), backup = plain(p.backup);
        // No incoming attempt: a second-active-attempt conflict must not mask
        // failure to verify the audio's actual normalized source identity.
        backup.attempts = [];
        alter(backup);
        await assert.rejects(target.importBackupFile(backupFile(backup), savedAt), expected);
        assert.deepEqual(await snapshot(target), before);
      } finally {
        h.sources.set(h.identity(p.summary), p.source);
        target.close();
      }
    });
  } finally {source.close();}
});
