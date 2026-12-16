import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {build} from 'esbuild';
import {publicCoursePlugin} from '../mobile/public-release/build.mjs';
import nativeCapabilities from '../harmony/scripts/build-capabilities.cjs';
import {FORMAL_NATIVE_CAPABILITIES_SOURCE,NATIVE_CAPABILITIES_PATH} from '../scripts/release-capabilities.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
async function load(formal){
 const output=await build({stdin:{contents:`
  export {ONLINE_LEARNING_ASSISTANT_ENABLED} from './lib/build-capabilities';
  export {HAS_DISCOVERY_CONTENT,availableWorkspaceNav} from './lib/workspace-capabilities';
  export {assistantRequest} from './lib/learning-assistant';
  export {startAssistantSpeech} from './lib/assistant-speech';
 `,resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'cjs',write:false,alias:{'@':root},
 plugins:formal?[publicCoursePlugin(root,{words:[],questions:[],clips:[],attributions:[]},{})]:[]});
 const out={};let windowReads=0;
 const context={module:{exports:out},exports:out,Error,Promise};
 Object.defineProperty(context,'window',{get(){windowReads++;throw Error('Host must not be read');}});
 vm.runInNewContext(output.outputFiles[0].text,context);
 return {api:context.module.exports,windowReads:()=>windowReads};
}
test('formal compiler disables assistant transports before touching a host and derives empty discovery routing',async()=>{
 const {api,windowReads}=await load(true);
 assert.equal(api.ONLINE_LEARNING_ASSISTANT_ENABLED,false);
 assert.equal(api.HAS_DISCOVERY_CONTENT,false);
 for(const action of ['status','save','clear','test','ask'])await assert.rejects(api.assistantRequest('synthetic',action),/unavailable/);
 await assert.rejects(api.startAssistantSpeech('synthetic',new AbortController().signal,()=>assert.fail()).result,/unavailable/);
 assert.equal(windowReads(),0);
 assert.equal(api.availableWorkspaceNav('resources'),'today');
 for(const nav of ['today','train','review','progress','vocabulary','profile','backups'])assert.equal(api.availableWorkspaceNav(nav),nav);
});
test('private and Web compilation retains the existing capability and discovery route',async()=>{
 const {api}=await load(false);
 assert.equal(api.ONLINE_LEARNING_ASSISTANT_ENABLED,true);
 assert.equal(api.HAS_DISCOVERY_CONTENT,true);
 assert.equal(api.availableWorkspaceNav('resources'),'resources');
});
test('native build refuses a formal resources-only copy, accepts exact disabled overlay, leaves private build enabled',async()=>{
 const project=await mkdtemp(path.join(tmpdir(),'lantern-capability-build-'));
 const manifest=path.join(project,'entry/src/main/resources/rawfile/web/bundle-manifest.json');
 const config=path.join(project,NATIVE_CAPABILITIES_PATH);
 await mkdir(path.dirname(manifest),{recursive:true});await mkdir(path.dirname(config),{recursive:true});
 const original=await readFile(path.join(root,'harmony',NATIVE_CAPABILITIES_PATH),'utf8');
 await writeFile(config,original);
 await writeFile(manifest,JSON.stringify({schemaVersion:1}));
 assert.equal(nativeCapabilities.verifyBuildCapabilities(project).channel,'private');
 for(const channel of ['public-release','isolated-build-test','audition-only']){
  await writeFile(manifest,JSON.stringify({channel}));
  assert.throws(()=>nativeCapabilities.verifyBuildCapabilities(project),/capabilities/);
 }
 await writeFile(config,FORMAL_NATIVE_CAPABILITIES_SOURCE);
 assert.equal(nativeCapabilities.verifyBuildCapabilities(project).onlineLearningAssistant,false);
 await writeFile(config,FORMAL_NATIVE_CAPABILITIES_SOURCE.replace('false','true'));
 assert.throws(()=>nativeCapabilities.verifyBuildCapabilities(project),/capabilities/);
 const hvigor=await readFile(path.join(root,'harmony/hvigorfile.ts'),'utf8');
 assert.match(hvigor,/verifyBuildCapabilities\(__dirname\)/);
});
