'use strict';
// Explicit local A3 qualification. Actual repositories, stream importer/exporter
// and source registry; only IndexedDB is an isolated fake. No personal records.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url'),{Readable}=require('node:stream'),{pipeline}=require('node:stream/promises'),{spawnSync}=require('node:child_process');
const {IDBFactory}=require('fake-indexeddb');
const root=path.resolve(__dirname,'..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),plain=v=>JSON.parse(JSON.stringify(v));
const table={schemaVersion:1,questions:{},words:{},ears:{},exams:{},assets:{}};
const loader=require('./helpers/actual-source-loader.cjs').createSourceLoader({root,imports:{'./ai-content-provenance-data':{AI_CONTENT_PROVENANCE:table}}});
const api=loader.load('lib/exam-storage.ts'),hashFactory=()=>{const h=crypto.createHash('sha256');return {update:b=>h.update(b),hex:()=>h.digest('hex')};};
const fileInput=file=>({size:fs.statSync(file).size,stream:()=>Readable.toWeb(fs.createReadStream(file,{highWaterMark:64*1024}))});
async function main(){
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-a3-marked-export-'));
  const a=await api.openExamRepository('synthetic-marked-a3',{factory:new IDBFactory(),name:'source',hashFactory});
  const b=await api.openExamRepository('synthetic-marked-a3',{factory:new IDBFactory(),name:'restore',hashFactory});
  try{
    const sourceSha='2cb00b208ebcacb49964b47523c2ea4b256dc9335c0d8d84d29c77bf6a5abc09';
    const file=path.join(root,'content/exams/public-packages',sourceSha+'.json'),raw=fs.readFileSync(file);assert.equal(sha(raw),sourceSha);
    const {summary}=await a.importPackageFile(fileInput(file));
    const {prepareAiReleaseMetadata}=await import(pathToFileURL(path.join(root,'scripts/ai-release-metadata.mjs')));
    const selected={assets:new Map([['resources/rawfile/web/exams/'+sourceSha+'.json',raw]]),questions:[],words:[],clips:[],bundledExams:[{examId:summary.id,version:summary.version,fingerprint:summary.fingerprint,sha256:sourceSha,path:'/exams/'+sourceSha+'.json'}]};
    await prepareAiReleaseMetadata({root,data:selected,channel:'public-release'});Object.assign(table,selected.aiProvenance);
    const known=table.exams[summary.id+'@'+summary.version+':'+summary.fingerprint];assert(known);
    const assetId='original-mock-a-listening-final',original=Buffer.from(await (await a.getAssetBlob(summary.key,assetId)).arrayBuffer());
    assert.equal(original.length,31870989);assert.equal(sha(original),'d758d30b095fac4f4ce9fa4d4ad05a32d66d73fbc1667bd5cc615f37da0709ab');
    const now=Date.parse('2026-12-10T00:00:00Z');await a.startAttempt(summary.key,now,'synthetic-first');await a.answer('synthetic-first',1,1,now+1000);
    const before=plain(await a.listAttempts());
    const blob=await a.exportBackupBlob(),backup=path.join(out,'exported-backup.json');await pipeline(Readable.fromWeb(blob.stream()),fs.createWriteStream(backup,{flags:'wx'}));
    const exported=JSON.parse(await blob.text()),asset=exported.packages[0].assets.find(row=>row.id===assetId),marked=Buffer.from(asset.base64,'base64');
    const {labelAiMedia,verifyAiMediaDerivation}=await import(pathToFileURL(path.join(root,'scripts/aigc-media-metadata.mjs')));
    const expected=labelAiMedia(original,'audio/mpeg',known.assets[assetId].AIGC);assert(marked.equals(expected.bytes));verifyAiMediaDerivation(marked,expected.receipt);
    const markedFile=path.join(out,'A3-marked.mp3');fs.writeFileSync(markedFile,marked,{flag:'wx'});
    assert.deepEqual(plain(exported.attempts),before.map(row=>row.attempt));
    const result=await b.importBackupFile(fileInput(backup),now+1000);assert.deepEqual(plain(result),{packagesAdded:1,attemptsAdded:1});
    assert.equal((await b.listPackages())[0].fingerprint,summary.fingerprint);assert.deepEqual(plain(await b.listAttempts()),before);
    const recovered=Buffer.from(await (await b.getAssetBlob(summary.key,assetId)).arrayBuffer());assert(recovered.equals(original));
    assert.equal(sha(Buffer.from(await (await a.getAssetBlob(summary.key,assetId)).arrayBuffer())),sha(original));
    assert.deepEqual(plain(await b.importBackupFile(fileInput(backup),now+1000)),{packagesAdded:0,attemptsAdded:0});
    const probe=spawnSync(process.env.LANTERN_FFPROBE||'ffprobe',['-v','error','-show_format','-show_streams','-of','json',markedFile],{encoding:'utf8'});
    fs.writeFileSync(path.join(out,'ffprobe.stdout.json'),probe.stdout||'');fs.writeFileSync(path.join(out,'ffprobe.stderr.txt'),probe.stderr||'');assert.equal(probe.status,0,probe.error?.message||probe.stderr);
    const probed=JSON.parse(probe.stdout);assert.equal(Number(probed.format.duration),2655.817167);assert.equal(probed.streams[0].sample_rate,'24000');assert.equal(probed.streams[0].channels,1);assert(probed.format.tags.AIGC);
    const decode=spawnSync(process.env.LANTERN_FFMPEG||'ffmpeg',['-hide_banner','-nostdin','-v','error','-xerror','-err_detect','explode','-i',markedFile,'-map','0:a:0','-f','null','-'],{encoding:'utf8'});
    fs.writeFileSync(path.join(out,'decode.stderr.txt'),decode.stderr||'');assert.equal(decode.status,0,decode.error?.message||decode.stderr);
    const sourceFiles=['lib/exam-storage.ts','lib/exam-stream-adapter.ts','lib/exam-stream/importer.mjs','lib/exam-stream/ai-media.mjs','lib/exam-stream/aigc-mp3.mjs','tests/ai-export-real-mp3.cjs'];
    const report={status:'PASS_REAL_A3_PRODUCT_EXPORT_RESTORE',scope:'Node actual exportBackupBlob/importBackupFile + isolated fake IndexedDB; not UI/ArkWeb/SDK',sourceFiles:sourceFiles.map(file=>({path:file,sha256:sha(fs.readFileSync(path.join(root,file)))})),sourcePackage:{sha256:sourceSha,id:summary.id,version:summary.version,fingerprint:summary.fingerprint},backup:{path:backup,bytes:blob.size,sha256:sha(fs.readFileSync(backup))},markedAudio:{path:markedFile,...expected.receipt},decode:{exitCode:decode.status,duration:probed.format.duration,rate:probed.streams[0].sample_rate,channels:probed.streams[0].channels,tags:probed.format.tags},restored:{originalAudioSha256:sha(recovered),originalFingerprint:true,attemptUnchanged:true,repeatAdded:0},originalDatabaseUnchanged:true,externalRequests:0};
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output:out,status:report.status}));
  }finally{a.close();b.close();}
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
