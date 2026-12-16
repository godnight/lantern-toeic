const assert = require('node:assert/strict');
const test = require('node:test');
const {randomUUID} = require('node:crypto');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');
const {applyCheckinPage, readCheckinProgress, readLocalCheckin, readStudySnapshot} =
  createSourceLoader({root: process.cwd()}).load('lib/cloud-sync/checkin-projection.ts');

const equalJson = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
const A = 'usr_' + randomUUID(), B = 'usr_' + randomUUID();
const key = owner => 'lantern-v1-' + owner;
const initial = {checkpoint: null, continuation: null};
const cursor = char => 'n1.' + char.repeat(2086);
const first = {checkpoint: null, continuation: cursor('c')};
const last = {checkpoint: cursor('d'), continuation: null};
const checkin = () => ({id: randomUUID(), date: '2026-11-29', minutes: 8, load: '刚好',
  note: '练习结算', createdAt: '2026-11-29T01:11:00.000Z'});

function store() {
  const rows = new Map();
  return {get length() { return rows.size; }, key: i => [...rows.keys()][i] ?? null,
    getItem: k => rows.get(k) ?? null, setItem: (k, v) => rows.set(k, String(v)), removeItem: k => rows.delete(k)};
}

test('one write persists the page and dedicated cursor, retries deduplicate, and a different owner sees neither', () => {
  const storage = store(), row = checkin();
  const write = storage.setItem;
  storage.setItem = () => { throw Error('quota'); };
  assert.throws(() => applyCheckinPage(storage, A, [row], initial, first), /quota/);
  assert.equal(storage.length, 0);
  equalJson(readCheckinProgress(storage, A), initial);
  storage.setItem = write;
  assert.equal(applyCheckinPage(storage, A, [row, row], initial, first), true);
  assert.equal(storage.length, 1);
  const original = storage.getItem(storage.key(0));
  assert.throws(() => applyCheckinPage(storage, A, [], initial, last), /进度已变更/);
  assert.throws(() => applyCheckinPage(storage, A, [checkin(), {...row, minutes: 1}], first, last), /内容不同/);
  assert.equal(storage.getItem(storage.key(0)), original);
  assert.equal(applyCheckinPage(storage, A, [row], first, last), false);
  equalJson(readStudySnapshot(storage, key(A), A).checkins, [row]);
  equalJson(readCheckinProgress(storage, A), last);
  assert.equal(readLocalCheckin(storage, B, row.id), undefined);
  equalJson(readCheckinProgress(storage, B), initial);
  equalJson(readStudySnapshot(storage, key('device'), null).checkins, []);
});

test('incoming checkins agree with the existing local journal and never generate upload operations', () => {
  const storage = store(), row = checkin(), opId = randomUUID();
  const outgoing = key(A) + ':op:' + opId;
  const bytes = JSON.stringify({owner: A, id: opId, type: 'checkin', data: row});
  storage.setItem(outgoing, bytes);
  assert.throws(() => applyCheckinPage(storage, A, [{...row, note: '新内容'}], initial, last), /内容不同/);
  assert.equal(storage.length, 1);
  assert.equal(applyCheckinPage(storage, A, [row], initial, last), false);
  assert.equal(storage.length, 2);
  assert.equal(storage.getItem(outgoing), bytes);
  equalJson(readLocalCheckin(storage, A, row.id), row);
});
