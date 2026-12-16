'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const configRelative = 'harmony/entry/src/main/ets/auth/AuthConfiguration.ets';
const storePath = path.join(root, 'harmony/entry/src/main/ets/auth/AuthSessionStore.ets');
const generator = path.join(root, 'harmony/scripts/prepare-auth-configuration.mjs');
const origin = 'https://auth.example.test';
const alias = 'synthetic-asset-v1';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-auth-build-'));
  t.after(() => {
    const tempRoot = fs.realpathSync(os.tmpdir());
    const target = fs.realpathSync(dir);
    assert.ok(target.startsWith(tempRoot + path.sep));
    fs.rmSync(target, { recursive: true });
  });
  const stage = path.join(dir, 'stage');
  const target = path.join(stage, ...configRelative.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, ...configRelative.split('/')), target);
  fs.copyFileSync(storePath, path.join(path.dirname(target), 'AuthSessionStore.ets'));
  const config = path.join(dir, 'private-input.json');
  fs.writeFileSync(config, JSON.stringify({ schemaVersion: 1, apiOrigin: origin, sessionAlias: alias }));
  return { dir, stage, target, config };
}
function run(config, stage) {
  return spawnSync(process.execPath, [generator, '--config', config, '--staging-root', stage],
    { cwd: root, encoding: 'utf8', windowsHide: true });
}

function storeRuntime(configAlias, records) {
  const Tag = { ALIAS: 'alias', SECRET: 'secret', RETURN_TYPE: 'return', ACCESSIBILITY: 'access', SYNC_TYPE: 'sync' };
  const key = query => Buffer.from(query.get(Tag.ALIAS)).toString('ascii');
  const asset = { Tag, ReturnType: { ALL: 1 }, Accessibility: { DEVICE_UNLOCKED: 1 }, SyncType: { NEVER: 1 },
    async query(query) { const value = records.get(key(query)); if (!value) throw { code: 24000002 }; return [new Map([[Tag.SECRET, value]])]; },
    async add(values) { const k = key(values); if (records.has(k)) throw { code: 24000003 }; records.set(k, values.get(Tag.SECRET)); },
    async update(query, values) { records.set(key(query), values.get(Tag.SECRET)); },
    async remove(query) { const k = key(query); if (!records.delete(k)) throw { code: 24000002 }; }
  };
  const source = fs.readFileSync(storePath, 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const exports = {};
  vm.runInNewContext(js, { exports, require: id => {
    if (id === '@ohos.security.asset') return { __esModule: true, default: asset };
    if (id === './AuthConfiguration') return { AUTH_SESSION_ALIAS: configAlias };
    if (id === '@kit.BasicServicesKit') return {};
    throw Error('Unexpected module');
  }, Uint8Array, Map, Date, JSON, Number, String, Error });
  return new exports.AuthSessionStore();
}

test('explicit protected build config changes only an isolated staging copy and does not print values', t => {
  const f = fixture(t);
  const original = fs.readFileSync(path.join(root, ...configRelative.split('/')), 'utf8');
  const result = run(f.config, f.stage);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!result.stdout.includes(origin) && !result.stdout.includes(alias));
  assert.equal(result.stderr, '');
  const generated = fs.readFileSync(f.target, 'utf8');
  assert.match(generated, /export const AUTH_API_ORIGIN: string = 'https:\/\/auth\.example\.test';/);
  assert.match(generated, /export const AUTH_SESSION_ALIAS: string = 'synthetic-asset-v1';/);
  assert.match(generated, /export const AUTH_PRACTICE_SYNC_TRIAL: boolean = false;/);
  assert.equal(fs.readFileSync(path.join(root, ...configRelative.split('/')), 'utf8'), original);
  assert.notEqual(run(f.config, f.stage).status, 0, 'unknown or already configured staged source is not overwritten');
});

test('the scoped trial explicitly pairs the account origin and alias with practice v2 in staging', t => {
  const f = fixture(t);
  fs.writeFileSync(f.config, JSON.stringify({ schemaVersion: 1, apiOrigin: origin, sessionAlias: alias,
    practiceSync: 'native-practice-v2' }));
  const result = run(f.config, f.stage);
  assert.equal(result.status, 0, result.stderr);
  const generated = fs.readFileSync(f.target, 'utf8');
  assert.match(generated, /export const AUTH_PRACTICE_SYNC_TRIAL: boolean = true;/);
  assert.match(generated, /AUTH_WORD_RATING_TRIAL: boolean = false;/);
  assert.match(generated, /AUTH_PRACTICE_GROUP_TRIAL: boolean = false;/);
  assert.ok(generated.includes(`AUTH_API_ORIGIN: string = '${origin}';`));
  assert.ok(generated.includes(`AUTH_SESSION_ALIAS: string = '${alias}';`));
});

test('only the paired word-card-v1 option enables word ratings', t => {
  const f=fixture(t);
  fs.writeFileSync(f.config, JSON.stringify({schemaVersion:1,apiOrigin:origin,sessionAlias:alias,
    practiceSync:'native-practice-v2',wordRatingSync:'word-card-v1'}));
  assert.equal(run(f.config,f.stage).status,0);
  const generated=fs.readFileSync(f.target,'utf8');
  assert.match(generated,/AUTH_PRACTICE_SYNC_TRIAL: boolean = true;/);
  assert.match(generated,/AUTH_WORD_RATING_TRIAL: boolean = true;/);
  assert.match(generated,/AUTH_PRACTICE_GROUP_TRIAL: boolean = false;/);
});

test('group handoff needs both explicitly selected protocols in staging', t => {
  const f=fixture(t);
  fs.writeFileSync(f.config,JSON.stringify({schemaVersion:1,apiOrigin:origin,sessionAlias:alias,
    practiceSync:'native-practice-v2',practiceGroups:'practice-group-v1'}));
  const result=run(f.config,f.stage);
  assert.equal(result.status,0,result.stderr);
  const generated=fs.readFileSync(f.target,'utf8');
  assert.match(generated,/AUTH_PRACTICE_GROUP_TRIAL: boolean = true;/);
  assert.match(generated,/AUTH_PRACTICE_SYNC_TRIAL: boolean = true;/);
  assert.match(generated,/AUTH_WORD_RATING_TRIAL: boolean = false;/);
});

test('unsafe config, unexpected fields and Git checkouts fail without modifying staged source', t => {
  const f = fixture(t);
  const original = fs.readFileSync(f.target, 'utf8');
  for (const candidate of [
    { schemaVersion: 1, apiOrigin: 'http://auth.example.test', sessionAlias: alias },
    { schemaVersion: 1, apiOrigin: 'https://lantern.local', sessionAlias: alias },
    { schemaVersion: 1, apiOrigin: 'https://auth.example.test/path', sessionAlias: alias },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: "bad'alias" },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias, password: 'not-accepted' },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias, practiceSync: true },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias, wordRatingSync: 'word-card-v1' },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias, practiceSync:'native-practice-v2',wordRatingSync:true },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias, practiceGroups: 'practice-group-v1' },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias, practiceGroups: true, practiceSync:'native-practice-v2' },
    { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias, practiceSync: 'native-m2a-v1' },
  ]) {
    fs.writeFileSync(f.config, JSON.stringify(candidate));
    const result = run(f.config, f.stage);
    assert.notEqual(result.status, 0);
    assert.ok(!result.stderr.includes(candidate.sessionAlias) && !result.stderr.includes(candidate.apiOrigin));
    assert.equal(fs.readFileSync(f.target, 'utf8'), original);
  }
  fs.writeFileSync(f.config, JSON.stringify({ schemaVersion: 1, apiOrigin: origin, sessionAlias: alias }));
  fs.writeFileSync(path.join(f.stage, '.git'), 'gitdir: synthetic');
  assert.notEqual(run(f.config, f.stage).status, 0);
  assert.equal(fs.readFileSync(f.target, 'utf8'), original);
});

test('one paired staging configuration can enable both independent channels', t => {
  const f=fixture(t);
  fs.writeFileSync(f.config,JSON.stringify({schemaVersion:1,apiOrigin:origin,sessionAlias:alias,
    practiceSync:'native-practice-v2',practiceGroups:'practice-group-v1',wordRatingSync:'word-card-v1'}));
  const result=run(f.config,f.stage);
  assert.equal(result.status,0,result.stderr);
  const generated=fs.readFileSync(f.target,'utf8');
  for(const name of ['AUTH_PRACTICE_SYNC_TRIAL','AUTH_WORD_RATING_TRIAL','AUTH_PRACTICE_GROUP_TRIAL'])
    assert.ok(generated.includes('export const '+name+': boolean = true;'),name);
});

test('missing or unreviewed staged Asset store cannot silently use a different namespace', t => {
  const f = fixture(t);
  const original = fs.readFileSync(f.target, 'utf8');
  const stagedStore = path.join(path.dirname(f.target), 'AuthSessionStore.ets');
  fs.writeFileSync(stagedStore, fs.readFileSync(storePath, 'utf8').replace('ascii(AUTH_SESSION_ALIAS)', "ascii('old-synthetic-alias')"));
  assert.notEqual(run(f.config, f.stage).status, 0);
  assert.equal(fs.readFileSync(f.target, 'utf8'), original);
  fs.unlinkSync(stagedStore);
  assert.notEqual(run(f.config, f.stage).status, 0);
  assert.equal(fs.readFileSync(f.target, 'utf8'), original);
});

test('nested Git checkout around the staged destination is never overwritten', t => {
  const f = fixture(t);
  const original = fs.readFileSync(f.target, 'utf8');
  fs.writeFileSync(path.join(f.stage, 'harmony', '.git'), 'gitdir: synthetic');
  const result = run(f.config, f.stage);
  assert.notEqual(result.status, 0);
  assert.ok(!result.stdout.includes(origin) && !result.stderr.includes(alias));
  assert.equal(fs.readFileSync(f.target, 'utf8'), original);
});

test('template substitution preserves additional exports and rejects ambiguous targets', async () => {
  const { renderAuthConfiguration } = await import('../harmony/scripts/prepare-auth-configuration.mjs');
  const current = fs.readFileSync(path.join(root, ...configRelative.split('/')), 'utf8');
  const value = { schemaVersion: 1, apiOrigin: origin, sessionAlias: alias };
  const extra = '\nexport const AUTH_FUTURE_SETTING: boolean = true;\n';
  assert.ok(renderAuthConfiguration(value, current + extra).endsWith(extra));
  assert.throws(() => renderAuthConfiguration(value, current + "\nexport const AUTH_SESSION_ALIAS: string = 'duplicate';\n"));
  assert.throws(() => renderAuthConfiguration(value, current.replace('AUTH_SESSION_ALIAS', 'AUTH_NOT_ALIAS')));
});

test('configured Asset namespace reuses the existing session without copying its token', async () => {
  const records = new Map();
  const token = 'a'.repeat(64);
  const original = storeRuntime(alias, records);
  await original.save(origin, token, 60);
  assert.equal(await storeRuntime(alias, records).load(origin), token);
  assert.equal(await storeRuntime('other-synthetic-alias', records).load(origin), undefined);
  assert.equal(records.size, 1);
});
