const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {IDBFactory} = require('fake-indexeddb');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');

const root = process.env.LANTERN_REVIEW_ROOT || path.resolve(__dirname, '..');
const canonical = createSourceLoader({root}).load('lib/domain-command.ts');
const scope = {kind: 'harmony-owner', ownerId: 'synthetic-cache'};
const id = i => 'command-' + String(i).padStart(4, '0');
const command = (i, size) => ({
  commandId: id(i), occurredAt: '2026-12-18T12:00:00.000Z', payload: {intent: 'test'},
  expected: [{collection: 'sessions', id: 'session', revision: i - 1 || null}],
  writes: [{collection: 'sessions', id: 'session', revision: i, value: {cursor: i, text: 'x'.repeat(size)}}],
});

async function fixture(t, count, size) {
  let validations = 0;
  const {openLearningDomainRepository, workflowScopeKey} = createSourceLoader({root, imports: {
    './domain-command': {...canonical, canonicalHash(value) {
      validations++;
      return canonical.canonicalHash(value);
    }},
  }}).load('lib/learning-domain-repository.ts');
  const factory = new IDBFactory(), name = 'receipt-cache';
  const repo = await openLearningDomainRepository(scope, {factory, name});
  t.after(() => repo.close());
  for (let i = 1; i <= count; i++) assert.equal((await repo.commit(command(i, size))).status, 'committed');

  async function read() {
    validations = 0;
    const snapshot = await repo.readSnapshot();
    return {snapshot, validations};
  }
  async function edit(i, change) {
    const db = await new Promise((resolve, reject) => {
      const request = factory.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('receipts', 'readwrite'), store = tx.objectStore('receipts');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        const key = [workflowScopeKey(scope), id(i)], request = store.get(key);
        request.onsuccess = () => {
          const value = change(request.result);
          if (value === null) store.delete(key);
          else store.put(value);
        };
      });
    } finally { db.close(); }
  }
  return {repo, read, edit};
}

test('one receipt above the count limit costs one full validation on each warm scan', async t => {
  const {repo, read, edit} = await fixture(t, 257, 40);
  const first = await read();
  assert.equal(first.validations, 257);
  for (let i = 0; i < 2; i++) {
    const warm = await read();
    assert.equal(warm.validations, 1);
    assert.deepEqual(warm.snapshot, first.snapshot);
  }
  assert.equal((await repo.commit(command(257, 40))).status, 'replayed');
  await edit(1, () => null);
  const pruned = await read();
  assert.equal(pruned.snapshot.commands.length, 256);
  assert.ok(!pruned.snapshot.commands.some(row => row.command.commandId === id(1)));
  assert.equal((await read()).validations, 0);
});

test('large receipts stay within the character budget without evicting the next hit during a scan', async t => {
  const {read, edit} = await fixture(t, 56, 20000);
  const first = await read();
  assert.equal(first.validations, 56);
  const warm = await read();
  // Each text occurs twice in the input and twice in the output. 53 rows alone
  // exceed 4 Mi characters, and 50 rows including this fixture's metadata fit.
  assert.ok(warm.validations >= 4 && warm.validations <= 6, String(warm.validations));
  warm.snapshot.commands[0].command.writes[0].value.text = 'mutated by caller';
  const again = await read();
  assert.equal(again.validations, warm.validations);
  assert.deepEqual(again.snapshot, first.snapshot);
  for (const i of [1, 56]) {
    let original;
    await edit(i, row => {
      original = row;
      return {...row, receipt: {...row.receipt, payloadHash: '0'.repeat(64)}};
    });
    await assert.rejects(read(), error => error.reason === 'corrupt');
    await edit(i, () => original);
    assert.deepEqual((await read()).snapshot, first.snapshot);
  }
});
