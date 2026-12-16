import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {publicCoursePlugin} from '../mobile/public-release/build.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const packages=[['original-mock-a',3],['lantern-original-mock-b',3],['lantern-original-mock-c',1]].map(([examId,version])=>{
  const bytes=Buffer.from(JSON.stringify({fixture:'wiring-only',examId,version})),sha256=hash(bytes);
  return {bytes:bytes.toString('base64'),descriptor:{examId,version,title:examId,displayTitle:'Synthetic '+examId,
    path:'/exams/'+sha256+'.json',bytes:bytes.length,sha256,fingerprint:'sha256:'+sha256,decodedBytes:0}};
});

async function stageBuilderFixture(){
  // Execute the original builder and writeStage. Material selectors are isolated
  // inputs; replace the expensive frontend compilation only at its public API.
  // All output remains an isolated-build-test channel, never a release artifact.
  const selectionSeams=`
    const packages=${JSON.stringify(packages)};
    export const createSourceReader=async()=>({});
    export const selectThemeScenes=async()=>{throw Error('Unexpected theme selection in exam fixture');};
    export const selectPublicInputs=async()=>({questions:[{id:'synthetic-p5',part:5}],words:[],clips:[],images:[],assets:new Map(),attributions:[]});
    export const selectEarListeningInputs=async()=>({catalog:{schemaVersion:1,playlists:[]},assets:new Map(),attributions:[]});
    export const selectCapacityDailyInputs=async()=>({input:{reading:null,listening:null,tracks:[]},questions:[],assets:new Map(),attributions:[]});
    export const readCapacityAnswerRevision=async(_io,_selection,value)=>value;
    export const readCapacityAuCompletion=async(_io,_selection,value)=>value;
    export const readCapacityAuRevision=async(_io,_selection,value)=>value;
    export const appendDailyQuestions=(questions,extra)=>({questions:[...questions,...extra]});
    export const selectPublicExamInputs=async(_root,selection)=>({bundledExams:selection?packages.map(p=>p.descriptor):[],assets:new Map(selection?packages.map(p=>['resources/rawfile/web'+p.descriptor.path,Buffer.from(p.bytes,'base64')]):[]),attributions:[]});
    export const readPublicVocabularyInputs=async()=>{throw Error('Unused vocabulary path');};
  `;
  const compilerSeam=`export const calls=[];export async function buildPublicFrontend(input){calls.push(input);return new Map([['index.html',Buffer.from('<!doctype html>')],['assets/fixture.js',Buffer.from('/* isolated compiler boundary */')]]);}`;
  const bundle=await build({stdin:{contents:"export {buildPublicReleaseStage,verifyPublicStage} from './scripts/build-public-release.mjs';export {calls} from 'test:compiler';",resolveDir:root,loader:'js'},
    bundle:true,platform:'node',format:'esm',write:false,external:['../tests/browser/formal-theme-startup.mjs'],define:{'import.meta.url':JSON.stringify(pathToFileURL(path.join(root,'scripts/build-public-release.mjs')).href)},
    plugins:[{name:'isolated-builder-boundaries',setup(b){
      b.onResolve({filter:/^(?:\.\/select-|\.\/read-|\.\/public-materials-preflight\.mjs|\.\/public-vocabulary-inputs\.mjs)/},()=>({path:'selectors',namespace:'test'}));
      b.onResolve({filter:/^(?:test:compiler|\.\.\/mobile\/public-release\/build\.mjs)$/},()=>({path:'compiler',namespace:'test'}));
      b.onResolve({filter:/\.\/select-photo-audition\.mjs$/},()=>({path:'selectors',namespace:'test'}));
      b.onLoad({filter:/.*/,namespace:'test'},args=>({contents:args.path==='compiler'?compilerSeam:selectionSeams+'\nexport const selectPhotoAuditionInputs=async()=>{throw Error("Unused audition path");};',loader:'js'}));
    }}]});
  return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
}

test('actual stage builder forwards all selected exam descriptors to the frontend and keeps exact package bytes',async()=>{
  const api=await stageBuilderFixture(),directory=path.join(await mkdtemp(path.join(tmpdir(),'lantern-exam-wiring-')),'stage');
  const result=await api.buildPublicReleaseStage({directory,qualificationSelection:{questions:[{id:'synthetic-p5'}],examPackages:{schemaVersion:1,packages:packages.map(p=>({examId:p.descriptor.examId,version:p.descriptor.version}))}}});
  assert.equal(result.manifest.channel,'isolated-build-test');assert.equal(result.manifest.readyForRelease,false);
  assert.equal(api.calls.length,1);assert.deepEqual(api.calls[0].bundledExams,packages.map(p=>p.descriptor));
  for(const p of packages)assert.deepEqual(await readFile(path.join(directory,'resources/rawfile/web'+p.descriptor.path)),Buffer.from(p.bytes,'base64'));
  await api.verifyPublicStage(directory,result.manifestSha256);
  const projection=await build({stdin:{contents:"export {BUNDLED_EXAMS} from '@/lib/bundled-exam-input';",resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':root},plugins:[publicCoursePlugin(root,api.calls[0],{})]});
  const projected=await import('data:text/javascript;base64,'+Buffer.from(projection.outputFiles[0].contents).toString('base64'));
  assert.deepEqual(projected.BUNDLED_EXAMS,packages.map(p=>p.descriptor));
});

test('stage builder without a selected exam directory passes an explicit empty directory',async()=>{
  const api=await stageBuilderFixture(),directory=path.join(await mkdtemp(path.join(tmpdir(),'lantern-no-exam-wiring-')),'stage'),before=api.calls.length;
  const result=await api.buildPublicReleaseStage({directory,qualificationSelection:{questions:[{id:'synthetic-p5'}]}});
  assert.equal(api.calls.length,before+1);assert.deepEqual(api.calls.at(-1).bundledExams,[]);
  assert(!result.manifest.files.some(row=>row.path.includes('/exams/')));
});
