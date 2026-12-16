import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {readAuditionWordExample} from '../scripts/audition-word-example.mjs';
import {createSourceReader} from '../scripts/public-materials-preflight.mjs';

const io = await createSourceReader(fileURLToPath(new URL('../', import.meta.url)));
const word = (await io.json('content/vocabulary.json')).find(row => row.id === 'v-document');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const input = {wordId: word.id, role: 'example',
  sourceSha256: sha(await io.bytes('content/natural-audio-manifest.json')),
  sha256: '9ec1fbfaf4ed98c25684e1338554799e1ffb85425dbaa85587ac84283973c8ac'};

test('selects the same audio for the corrected word and exact original saved translation', async () => {
  const {bytes, clip, sourceId} = await readAuditionWordExample(io, word, input);
  assert.equal(sourceId, 'natural:v040-kokoro-d236949c055e:af1e935901e2ad4f7a633ba499493ed00ee5a472a5880d2668246d7e8bcc9bc1:' + input.sha256);
  assert.equal(bytes.length, 28416);
  assert.equal(sha(bytes), input.sha256);
  assert.equal(clip.text, word.example);
  assert.equal(clip.path, 'audio/offline/9ec1fbfaf4ed98c25684.mp3');
  const original = {...word, translation: '请留存一份这份文件的副本，以备查阅。'};
  const old = await readAuditionWordExample(io, original, input);
  assert.deepEqual(old.bytes, bytes);
  assert.equal(old.sourceId, sourceId);
});

test('a changed sense, different edition or changed recording is rejected', async () => {
  await assert.rejects(readAuditionWordExample(io, {...word, meaning: '写下'}, input), /Unrecognized/);
  await assert.rejects(readAuditionWordExample(io, {...word, translation: '任意其它译文'}, input), /Unrecognized/);
  await assert.rejects(readAuditionWordExample(io, word, {...input, sourceSha256: '0'.repeat(64)}), /edition/);
  const damaged = {...io, bytes: file => file.endsWith('.mp3') ? Buffer.alloc(28416) : io.bytes(file)};
  await assert.rejects(readAuditionWordExample(damaged, word, input), /recording mismatch/);
});

test('a later hold on these exact encoded bytes excludes them from audition', async () => {
  const catalog = await io.json('content/natural-audio-catalog-v1.json');
  const held = {...io, json: async () => ({...catalog, blockedAssetSha256: [input.sha256]})};
  await assert.rejects(readAuditionWordExample(held, word, input), /unavailable/);
});
