import {createHash} from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestPath = 'content/natural-audio-manifest.json';
const packId = 'v040-natural-d6b00608bbf5';
const mp3 = '9ec1fbfaf4ed98c25684e1338554799e1ffb85425dbaa85587ac84283973c8ac';
const context = 'f1ccf7b10a73251c75b81dbbed8006e02ba8aac1e664e26a5c58d70d06ea83b6';
const wordEditions = new Set([
  '0e8ee8c6210219f5e53f0d280d22ba824ac0a3ccf2d807719f1eb07c2a53db9e',
  'f9ca5c6c72641427bbe5da47aa57a8c345ba9183d2431ca8e9b98899c0ec274c',
]);

// The private 20085 card resolves this scene-word snapshot through the base
// pack's material/segment pair. A second pack uses the same MP3 for another
// word context. Matching sentence text or MP3 bytes alone would select both.
async function readAuditionWordClip(io, word, input, role, digest, text) {
  const identity = word && [word.id, word.word, word.pos, word.meaning, word.example, word.translation];
  if (!identity || !wordEditions.has(sha(JSON.stringify(identity))) ||
      input?.wordId !== word.id || input.role !== role || input.sha256 !== digest) {
    throw Error('Unrecognized word example for audition');
  }

  const raw = await io.bytes(manifestPath);
  const source = raw.toString('utf8').replaceAll('\r\n', '\n');
  if (sha(raw) !== input.sourceSha256 || sha(source) !== 'bc63f0d6dfbb5834eff889d4b9e382baaf53374d623ea2ee3f5839326857b8c0') {
    throw Error('Word example source differs from the selected edition');
  }
  const pack = JSON.parse(source);
  const matches = pack.clips.filter(row => row.sha256 === digest && row.text === text &&
    row.references.some(ref => ref.materialId === word.id && ref.segmentId === role && ref.contextHash === context));
  const clip = matches.length === 1 && matches[0];
  if (pack.packId !== packId || !clip || pack.publishAllowed !== false || clip.publishAllowed !== false) {
    throw Error('Private example recording could not be identified');
  }
  const catalog = await io.json('content/natural-audio-catalog-v1.json');
  if (catalog.basePackId !== packId ||
      [digest, clip.sourceWavSha256].some(digest => catalog.blockedAssetSha256.includes(digest)) ||
      catalog.blockedContexts.some(([id, hash]) => id === word.id && hash === context)) {
    throw Error('Word example unavailable in the current audio catalogue');
  }
  if (clip.engine !== 'kokoro' || clip.textSha256 !== sha(text) ||
      clip.voiceProfileId !== 'kokoro-82m-v1.0/am_michael') throw Error('Word voice provenance mismatch');
  const bytes = await io.bytes('public/audio/natural/' + packId + '/' + digest + '.mp3');
  if (sha(bytes) !== digest || bytes.length !== clip.bytes) throw Error('Word example recording mismatch');
  const file = digest.slice(0, 20) + '.mp3';
  return {bytes, sourceId: clip.legacySourceId, clip: {
    wordId: word.id, role, text, file, path: 'audio/offline/' + file, sha256: digest,
  }};
}

export async function readAuditionWordExample(io, word, input) {
  return readAuditionWordClip(io, word, input, 'example', mp3, word?.example);
}

// Explicit candidate selection only. Existing SAPI bytes and private records
// stay intact; this one known recording is not a formal-publication approval.
export async function readAuditionWordHeadword(io, word, input) {
  return readAuditionWordClip(io, word, input, 'headword',
    '3f2a8173be86b301421cf5286efdb8edc2933ae1bf7590ff199c63868379ed26', word?.word);
}
