import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {build} from 'esbuild';
import {publicCoursePlugin} from './build.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const [word]=JSON.parse(await readFile(new URL('../../content/vocabulary.json',import.meta.url),'utf8')).filter(row=>row.id==='v-document');
const audio=JSON.parse(await readFile(new URL('../offline-audio/manifest.json',import.meta.url),'utf8')).clips.find(clip=>
  clip.text===word.word&&clip.references.some(ref=>ref.kind==='vocabulary'&&ref.id===word.id));
const clip={wordId:word.id,role:'headword',text:audio.text,file:audio.file,path:'audio/offline/'+audio.file,sha256:audio.sha256};
const compiled=await build({
  stdin:{contents:[
    "export {getWorkflowCatalog,getWorkflowBook,isWorkflowBookId} from '@/lib/workflow-catalog';",
    "export {vocabularyPlanMembers,validateVocabularyWorkflowBackup} from '@/lib/vocabulary-workflow';",
    "export {DOMAIN_COLLECTIONS} from '@/lib/learning-domain-repository';",
    "export {getWordAudioBindingForSnapshot} from '@/lib/word-audio-bindings-v040';",
    "export {naturalAudioCatalogRegistry as audio} from '@/lib/natural-audio-catalog';",
  ].join('\n'),resolveDir:root,loader:'ts'},
  bundle:true,format:'esm',platform:'node',write:false,alias:{'@':root},
  plugins:[publicCoursePlugin(root,{questions:[],words:[word],clips:[clip],attributions:[],brand:false},{})],
});
const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));

test('saved book IDs remain readable without shipping any of their original members',()=>{
  assert.deepEqual(api.getWorkflowCatalog('scene'),[word]);
  for(const id of ['general-base-1.2','toeic-supplement-1.2','ngsl-unranked-supplement','combined-core-1.2','combined-with-supplement-1.2']){
    const plan={schemaVersion:1,id:'vocab:plan',bookId:id,revision:7,goal:200,dailyNew:10,weekdays:[1,3,5],
      createdAt:'2026-10-01T09:00:00Z',updatedAt:'2026-10-15T09:00:00Z'};
    const records=Object.fromEntries(api.DOMAIN_COLLECTIONS.map(name=>[name,[]]));
    records.plans.push({id:plan.id,revision:plan.revision,value:plan});
    const snapshot={kind:'lantern-workflow',schemaVersion:1,scope:{kind:'harmony-device',partition:'existing-device'},records,commands:[]};
    const before=JSON.stringify(snapshot);
    assert.equal(api.isWorkflowBookId(id),true);
    assert.equal(api.getWorkflowBook(id).capacity,0);
    assert.deepEqual(api.getWorkflowCatalog(id),[]);
    api.validateVocabularyWorkflowBackup(snapshot);
    assert.equal(JSON.stringify(snapshot),before);
  }
  assert.equal(api.isWorkflowBookId('unknown-book'),false);
  const oldCandidate={kind:'new',word:{...word,meaning:'older teaching context'}};
  assert.deepEqual(api.vocabularyPlanMembers('general-base-1.2',[oldCandidate]),[]);
});

test('only the approved slot and matching teaching snapshot can resolve a local recording',async()=>{
  const binding=api.getWordAudioBindingForSnapshot(word,'headword');
  assert.equal(binding.text,word.word);
  const selector={assetKey:binding.audioKey,materialId:binding.materialId,segmentId:binding.segmentId};
  assert.equal(api.audio.resolve(word.word,selector).url,'/'+clip.path);
  assert.equal(api.audio.resolve(word.word,selector).sourceId,'bundled:'+clip.file+':'+clip.sha256);
  assert.equal((await api.audio.prepare(word.word,selector)).url,'/'+clip.path);
  assert.equal(api.getWordAudioBindingForSnapshot({...word,meaning:'another sense'},'headword'),null);
  assert.equal(api.getWordAudioBindingForSnapshot(word,'example'),null);
  for(const wrong of [{materialId:word.id,segmentId:'headword'},{...selector,assetKey:'stale'},{...selector,segmentId:'example'},{...selector,materialId:'other-word'}]){
    assert.equal(api.audio.resolve(word.word,wrong),null);
    await assert.rejects(api.audio.prepare(word.word,wrong),{name:'NaturalAudioUnavailableError'});
  }
  const lease=await api.audio.pinSelectors([]);lease.release();
});
