const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../entry/src/main/ets/NativeDownloads.ets'), 'utf8');
const code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022}}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture({attach = true} = {}) {
  const files = new Map(), removed = [], notices = [], pickers = [], reads = [];
  let allowed = true, uuid = 0, delegate;
  class Delegate {
    onBeforeDownload(fn) { this.before = fn; }
    onDownloadFinish(fn) { this.finish = fn; }
    onDownloadFailed(fn) { this.failed = fn; }
  }
  class Picker {
    save(options) {
      assert.equal(options.pickerMode, 1);
      return new Promise(resolve => pickers.push(resolve));
    }
  }
  const fileIo = {
    OpenMode: {CREATE:64, WRITE_ONLY:1},
    accessSync: value => files.has(value),
    unlinkSync(value) { removed.push(value); files.delete(value); },
    openSync(value) { files.set(value, 0); return {fd:value}; },
    writeSync(value, buffer) { files.set(value, files.get(value) + buffer.byteLength); return buffer.byteLength; },
    closeSync() {},
    statSync(value) { if (!files.has(value)) throw Error('missing'); return {size:files.get(value), isFile:()=>true}; },
  };
  const imports = {
    '@kit.AbilityKit': {},
    '@kit.ArkWeb': {webview:{WebDownloadDelegate:Delegate}},
    '@kit.CoreFileKit': {fileIo, picker:{DocumentViewPicker:Picker, DocumentPickerMode:{DOWNLOAD:1}}, fileUri:{FileUri:class {
      constructor(uri) { this.path = uri.replace('file://docs', ''); }
    }}},
    '@kit.ArkTS': {util:{generateRandomUUID:()=>`uuid-${++uuid}`}},
  };
  const exports = {}, errors = [];
  vm.runInNewContext(code, {exports, Uint8Array, ArrayBuffer, Error, console:{error:message=>errors.push(message)}, require:name=>imports[name]});
  const manager = new exports.NativeDownloads(() => ({resourceManager:{
    async getRawFileContent(name) { reads.push(name); return new Uint8Array([1,2,3,4]); },
  }}), () => allowed, message => notices.push(message));
  const controller = {setDownloadDelegate:value=>{delegate=value;}};
  if (attach) manager.attach(controller);
  return {manager, controller, errors, files, removed, notices, pickers, reads, get delegate(){return delegate;}, setAllowed(value){allowed=value;}};
}
let nextGuid = 0;
function item(overrides={}) {
  return {
    guid:`download-${++nextGuid}`, url:'blob:https://lantern.local/record',
    name:'lantern-my-study-records.json', mime:'application/json', received:5,
    started:'', cancelled:0, fullPath:'',
    getGuid(){return this.guid;}, getUrl(){return this.url;}, getSuggestedFileName(){return this.name;},
    getMimeType(){return this.mime;}, getReceivedBytes(){return this.received;}, getFullPath(){return this.fullPath;},
    start(value){this.started=value;}, cancel(){this.cancelled++;}, ...overrides,
  };
}
const directory = 'file://docs/storage/Download/com.lantern.toeic';

test('history recordings exported by the learning page reach the download directory', async () => {
  const id = '7e288c53-0179-4631-be84-9fb15522c54e';
  const names = [
    ['speaking-2026-10-15T08-14-31-000Z-' + id + '.m4a', 'audio/mp4'],
    ['speaking-2026-10-19T11-27-19-000Z-227cecc0-c512-4aaa-9324-dff8cb478039.wav', 'audio/wav'],
    ['speaking-2026-10-15T08-14-31-000Z-legacy_id-1.webm', 'audio/webm;codecs=opus'],
    ['speaking-2026-10-15T08-14-31-000Z-legacy_id-2.ogg', 'application/ogg'],
    ['speaking-2026-10-15T08-14-31-000Z-a.wav', 'audio/x-wav'],
    ['speaking-2026-10-15T08-14-31-000Z-b.m4a', 'audio/x-m4a'],
  ];
  for (const [name, mime] of names) {
    const h = fixture();
    const request = item({name, mime});
    h.delegate.before(request);
    assert.equal(h.pickers.length, 1, name);
    h.pickers[0]([directory]);
    await tick();
    assert.equal(request.started, '/storage/Download/com.lantern.toeic/' + name.replace(/\.[^.]+$/, '-uuid-1$&'));
    request.fullPath = request.started;
    h.files.set(request.started, request.received);
    h.delegate.finish(request);
    assert.match(h.notices[0], /已保存/);
  }
});

test('history recording names require a matching audio format, local origin and a safe basename', () => {
  const h = fixture();
  const name = 'speaking-2026-10-15T08-14-31-000Z-legacy_id-1.m4a';
  for (const overrides of [
    {name, mime:'audio/wav'}, {name, mime:'application/octet-stream'},
    {name, mime:'audio/mp4', url:'blob:https://example.test/recording'},
    {name:'speaking-note.m4a', mime:'audio/mp4'},
    {name:name.replace('legacy_id-1', '../recording'), mime:'audio/mp4'},
    {name:name.replace('legacy_id-1', ''), mime:'audio/mp4'},
    {name:name + '.wav', mime:'audio/wav'},
  ]) {
    const request = item(overrides);
    h.delegate.before(request);
    assert.equal(request.cancelled, 1);
  }
  assert.equal(h.pickers.length, 0);
});
test('WAV recording downloads require the exact local name and audio MIME',async()=>{
 const h=fixture(),valid=item({name:'speaking-recording.wav',mime:'audio/wav'});h.delegate.before(valid);assert.equal(h.pickers.length,1);h.pickers[0]([directory]);await tick();assert.ok(valid.started.endsWith('.wav'));h.manager.invalidate();
 for(const overrides of [{name:'speaking-recording.wav',mime:'audio/webm'},{name:'other.wav',mime:'audio/wav'},{name:'../speaking-recording.wav',mime:'audio/wav'}]){const bad=item(overrides);h.delegate.before(bad);assert.equal(bad.cancelled,1);}assert.equal(h.pickers.length,1);
});

test('attachment failure is contained and a later valid attachment can export', async () => {
  const h = fixture({attach:false});
  assert.equal(h.manager.attach({setDownloadDelegate(){throw Object.assign(Error('unattached'), {code:17100001});}}), false);
  assert.equal(h.delegate, undefined);
  assert.deepEqual(h.errors, ['LANTERN download attachment failed: 17100001']);
  assert.deepEqual(h.notices, ['导出功能暂不可用，请重新打开应用后重试']);
  assert.equal(h.pickers.length, 0);
  assert.equal(h.files.size, 0);
  assert.equal(h.manager.attach(h.controller), true);
  const request = item();
  h.delegate.before(request); h.pickers[0]([directory]); await tick();
  request.fullPath = request.started; h.files.set(request.started, request.received);
  h.delegate.finish(request);
  assert.equal(h.notices.filter(message=>message.includes('已保存')).length, 1);
});

test('a local export succeeds only after the requested public file exists with the received bytes', async () => {
  const h = fixture(), request = item();
  h.delegate.before(request);
  h.pickers[0]([directory]); await tick();
  assert.equal(request.started, '/storage/Download/com.lantern.toeic/lantern-my-study-records-uuid-1.json');
  assert.equal(h.notices.length, 0);
  request.fullPath=request.started; h.files.set(request.started, 5);
  h.delegate.finish(request);
  assert.match(h.notices[0], /已保存/);
  h.manager.invalidate();
  assert.equal(h.files.size, 1, 'A completed user export must survive later page disposal');
});

test('remote, forged MIME and filename traversal requests never reach the picker', () => {
  const h = fixture();
  for (const overrides of [{url:'https://example.com/private'}, {url:'blob:https://lantern.local.evil/a'},
    {name:'../lantern-my-study-records.json'}, {mime:'text/html'}]) {
    const request = item(overrides); h.delegate.before(request); assert.equal(request.cancelled, 1);
  }
  assert.equal(h.pickers.length, 0);
});

test('page disposal during directory selection cannot revive a cancelled download', async () => {
  const h = fixture(), request = item();
  h.delegate.before(request); h.manager.invalidate();
  h.pickers[0]([directory]); await tick();
  assert.equal(request.started, ''); assert.equal(request.cancelled, 1);
  assert.equal(h.notices.length, 0);
});

test('a second request cannot displace the current export', async () => {
  const h = fixture(), first = item(), second = item();
  h.delegate.before(first); h.delegate.before(second);
  assert.equal(second.cancelled, 1); assert.equal(first.cancelled, 0);
  h.pickers[0]([directory]); await tick();
  assert.ok(first.started); h.manager.invalidate();
});

test('sandbox fallback and partial files never produce false success', async () => {
  for (const fallback of [true, false]) {
    const h = fixture(), request = item();
    h.delegate.before(request); h.pickers[0]([directory]); await tick();
    h.files.set(request.started, 3);
    request.fullPath = fallback ? '/private/sandbox/other-user-file.json' : request.started;
    h.delegate.finish(request);
    assert.equal(h.notices.some(message=>message.includes('已保存')), false);
    assert.deepEqual(h.removed, [request.started]);
  }
});

test('existing files are preserved if a generated filename collides', async () => {
  const h = fixture(), request = item();
  const existing='/storage/Download/com.lantern.toeic/lantern-my-study-records-uuid-1.json';
  h.files.set(existing, 99);
  h.delegate.before(request); h.pickers[0]([directory]); await tick();
  assert.equal(request.started, ''); assert.equal(h.files.get(existing), 99);
  assert.deepEqual(h.removed, []);
});

test('bundled art downloads copy rawfile bytes without fetching the internal origin', async () => {
  const h = fixture(), request = item({url:'https://lantern.local/art-packs/hollow-originals-v0.2.3.zip', name:'ignored.zip', mime:'application/octet-stream'});
  h.delegate.before(request); h.pickers[0]([directory]); await tick();
  assert.equal(request.cancelled, 1); assert.equal(request.started, '');
  assert.deepEqual(h.reads, ['web/art-packs/hollow-originals-v0.2.3.zip']);
  assert.match(h.notices[0], /已保存/); assert.equal([...h.files.values()][0], 4);
});

test('engine failure while the download directory is pending cannot cancel a bundled copy', async () => {
  const h = fixture(), request = item({url:'https://lantern.local/art-packs/silk-originals-v0.2.3.zip'});
  h.delegate.before(request);
  assert.equal(request.cancelled, 1, 'Take over the packaged download before awaiting the directory');
  h.delegate.failed(request);
  assert.equal(h.notices.length, 0);
  h.pickers[0]([directory]); await tick();
  assert.deepEqual(h.reads, ['web/art-packs/silk-originals-v0.2.3.zip']);
  assert.match(h.notices[0], /已保存/);
  assert.equal([...h.files.values()][0], 4);
});

test('the fixed exam backup filename saves locally with a unique name and confirmed byte count', async () => {
  const h = fixture(), request = item({name:'lantern-exam-backup.json', mime:'application/json; charset=utf-8', received:8192});
  h.delegate.before(request);
  assert.equal(h.pickers.length, 1, 'The supported exam backup reaches the existing download-directory flow');
  assert.equal(request.cancelled, 0);
  h.pickers[0]([directory]); await tick();
  assert.equal(request.started, '/storage/Download/com.lantern.toeic/lantern-exam-backup-uuid-1.json');
  assert.equal(h.notices.length, 0, 'Starting a download is not a successful save');
  request.fullPath = request.started; h.files.set(request.started, request.received);
  h.delegate.finish(request);
  assert.equal(h.notices.filter(message => message.includes('已保存')).length, 1);
  h.manager.invalidate();
  assert.equal(h.files.get(request.started), request.received, 'A completed private backup is retained');
});

test('exam backup allowlisting does not permit other MIME types, paths, timestamp names or origins', () => {
  const h = fixture();
  for (const overrides of [
    {name:'lantern-exam-backup.json', mime:'text/html'},
    {name:'lantern-exam-backup.json', mime:'application/octet-stream'},
    {name:'../lantern-exam-backup.json'},
    {name:'lantern-exam-backup-2026-10-11.json'},
    {name:'lantern-exam-backup.json', url:'blob:https://lantern.local.evil/backup'},
    {name:'lantern-exam-backup.json', url:'https://lantern.local/backup.json'},
  ]) {
    const request = item(overrides); h.delegate.before(request);
    assert.equal(request.cancelled, 1);
  }
  assert.equal(h.pickers.length, 0);
  assert.equal(h.files.size, 0);
});
