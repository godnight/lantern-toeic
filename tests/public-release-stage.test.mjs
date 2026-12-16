import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,stat,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {buildPublicReleaseStage,verifyPublicStage,exportNativeResourceOverlay} from '../scripts/build-public-release.mjs';
import {selectPublicInputs} from '../scripts/select-public-release-inputs.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),sha=v=>createHash('sha256').update(v).digest('hex');
async function source(filename){
  const bytes=await readFile(path.join(root,filename));
  return {rows:JSON.parse(bytes),digest:sha(bytes)};
}
function select(data,id){
  const row=data.rows.find(item=>item.id===id);
  assert.ok(row,id);
  return {id,sourceSha256:data.digest,sha256:sha(JSON.stringify(row))};
}
const questions=await source('content/questions-v040-b03-r2.json'),words=await source('content/vocabulary.json');
const voices=await source('mobile/offline-audio/manifest.json');
const voice=voices.rows.clips.find(c=>c.references.some(r=>r.kind==='vocabulary'&&r.id==='v-document'));
const icons=await Promise.all(['app_icon.png','start_window_icon.png'].map(async name=>({name,
  sha256:sha(await readFile(path.join(root,'harmony/AppScope/resources/base/media',name)))})));
const selection={schemaVersion:1,questions:[select(questions,'v040-b03-p5-01')],words:[select(words,'v-document')],
  clips:[{wordId:'v-document',role:'word',sourceSha256:voices.digest,sha256:voice.sha256}],images:[],icons};

test('empty release selection stops before compiler and destination creation',async()=>{
  const directory=path.join(await mkdtemp(path.join(os.tmpdir(),'lantern-empty-release-')),'stage');
  await assert.rejects(()=>buildPublicReleaseStage({directory,qualificationSelection:{schemaVersion:1,questions:[]}}),/选择为空/);
  await assert.rejects(()=>stat(directory),{code:'ENOENT'});
});

test('selected sources, rows, grouped passages and native icons require exact identity',async()=>{
  const validate=s=>selectPublicInputs({root,selection:s,qualification:true});
  for(const changed of [
    {...selection,questions:[{...selection.questions[0],sha256:'0'.repeat(64)}]},
    {...selection,words:[{...selection.words[0],sourceSha256:'0'.repeat(64)}]},
    {...selection,questions:[select(questions,'v040-b03-p7-01')]},
    {...selection,questions:[select(questions,'v040-b03-p1-01')]},
    {...selection,icons:[icons[0],icons[0]]},
    {...selection,icons:[icons[0],{...icons[1],sha256:'0'.repeat(64)}]},
    {...selection,images:[{source:'public/images/office-practice.webp',sha256:'0'.repeat(64)}]},
    {...selection,clips:[{...selection.clips[0],wordId:'v-file'}]},
  ])await assert.rejects(()=>validate(changed));
  await assert.rejects(()=>selectPublicInputs({root,selection,approvals:[]}));
});

test('the native application compiler emits only the selected real text, vocabulary and resources',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'lantern-public-release-'));
  const out=await buildPublicReleaseStage({directory:path.join(dir,'stage'),qualificationSelection:selection});
  assert.equal(out.manifest.channel,'isolated-build-test');
  assert.equal(out.manifest.readyForRelease,false);
  const compiled=out.manifest.files.filter(f=>f.path.endsWith('.js'));
  const js=(await Promise.all(compiled.map(f=>readFile(path.join(out.directory,f.path),'utf8')))).join('\n');
  assert.ok(!js.includes('lantern-original-mock-b'));
  assert.ok(!js.includes('88c9729ada4a8b37889f15d42761d903e05924ba88614ecc97617bd2ab5733c6'));
  assert.ok(js.includes(selection.questions[0].id));
  assert.ok(js.includes('The new packing method uses _____ cardboard'));
  assert.ok(js.includes(words.rows[0].example));
  for(const row of questions.rows.filter(row=>row.id!==selection.questions[0].id)){
    assert.ok(!js.includes(row.id),'Unselected question '+row.id);
  }
  assert.ok(!js.includes(questions.rows.find(q=>q.id==='v040-b03-p5-02').prompt));
  assert.ok(!js.includes('v041-word-96ea0d74a16fa8a4e331'));
  assert.ok(!js.includes(words.rows[1].example));
  assert.deepEqual(out.manifest.files.filter(f=>f.path.startsWith('resources/base/media/')).map(f=>f.sha256),icons.map(i=>i.sha256));
  assert.deepEqual(out.manifest.files.filter(f=>f.path.endsWith('.mp3')),[{
    path:'resources/rawfile/web/audio/offline/'+voice.file,bytes:voice.bytes,sha256:voice.sha256
  }]);
  assert.ok(!out.manifest.files.some(f=>f.path.endsWith('.webp')));
  await verifyPublicStage(out.directory,out.manifestSha256);
  const overlay=path.join(dir,'sdk-inputs');
  await assert.rejects(()=>exportNativeResourceOverlay(out.directory,out.manifestSha256,overlay),/channel/);
  const sdk=await exportNativeResourceOverlay(out.directory,out.manifestSha256,overlay,{allowTestFixture:true});
  assert.equal(sdk.files,out.manifest.files.length+1);
  assert.equal(sdk.nativeCapabilities.onlineLearningAssistant,false);
  // Exercise the pack-member verifier with the exact compiled bytes. This
  // container is deliberately unsigned and is not an installable Harmony app.
  const python=process.env.PYTHON??(process.platform==='win32'?'python':'python3');
  const app=path.join(dir,'material-test.app');
  execFileSync(python,['-c',[
    'import io, json, pathlib, sys, zipfile',
    'src, dest = map(pathlib.Path, sys.argv[1:])',
    'hap = io.BytesIO()',
    'with zipfile.ZipFile(hap, "w", compression=zipfile.ZIP_DEFLATED) as z:',
    ' z.writestr("module.json", json.dumps({"module": {"name": "entry", "type": "entry"}}))',
    ' for row in json.loads((src/"material-manifest.json").read_text("utf-8"))["files"]:',
    '  z.writestr(row["path"], (src/row["path"]).read_bytes())',
    'with zipfile.ZipFile(dest, "x") as z:',
    ' z.writestr("pack.info", json.dumps({"packages":[{"name":"entry-default","moduleType":"entry"}],"summary":{"modules":[{"distro":{"moduleType":"entry","moduleName":"entry"}}]}}))',
    ' z.writestr("entry-default.hap", hap.getvalue())',
  ].join('\n'),out.directory,app]);
  execFileSync(python,['-B',path.join(root,'harmony/scripts/verify-public-materials.py'),app,
    '--manifest',path.join(out.directory,'material-manifest.json'),'--manifest-sha256',out.manifestSha256,
    '--allow-test-fixture','--report',path.join(dir,'archive-material-report.json')]);
  await assert.rejects(()=>verifyPublicStage(out.directory,'0'.repeat(64)));
  // Preserve the exact successful stage as evidence; tamper with a test copy.
  const {cp}=await import('node:fs/promises');
  const changed=path.join(dir,'extra-file');
  await cp(out.directory,changed,{recursive:true});
  await writeFile(path.join(changed,'resources/rawfile/web/extra.txt'),'unlisted test item');
  await assert.rejects(()=>verifyPublicStage(changed,out.manifestSha256),/member/);
  await assert.rejects(()=>buildPublicReleaseStage({directory:out.directory,qualificationSelection:selection}),/new staging/);
  await writeFile(path.join(dir,'result.json'),JSON.stringify({status:'passed',...out},null,2));
  console.log('Verified isolated native material stage:',dir);
});
