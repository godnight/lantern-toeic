import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {publicCoursePlugin} from '../mobile/public-release/build.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const source=JSON.parse(await readFile(new URL('../content/candidates/cap01-reading-12w/questions.json',import.meta.url),'utf8'))[0];
const current={...source,prompt:'New edition',options:[...source.options].reverse()};
const {outputFiles:[bundle]}=await build({
  stdin:{resolveDir:root,contents:`
    export {QUESTIONS,PRACTICE_QUESTION_CATALOGS} from '@/lib/question-catalog';
    export {practiceCatalogIdentity} from '@/lib/practice-catalog-identity';
  `},
  bundle:true,platform:'node',format:'cjs',write:false,alias:{'@':root},
  plugins:[publicCoursePlugin(root,{questions:[current],compatibleCatalogs:[[source]],words:[],clips:[]},{})],
});
const load=code=>{
  const module={exports:{}};
  new Function('module','exports',code)(module,module.exports);
  return module.exports;
};

test('the public build pins current and historical arrays, never mutable copies',()=>{
  const {QUESTIONS,PRACTICE_QUESTION_CATALOGS:catalogs,practiceCatalogIdentity:identity}=load(bundle.text);
  assert.equal(catalogs.length,2);
  assert.ok(Object.isFrozen(catalogs));
  assert.equal(catalogs[1],QUESTIONS);
  assert.notEqual(identity(catalogs[0]),identity(QUESTIONS));
  for(const questions of catalogs){
    assert.ok(Object.isFrozen(questions)&&Object.isFrozen(questions[0].options));
    const editable=structuredClone(questions);
    assert.equal(identity(questions),identity(editable));
    editable[0].options[0]+='!';
    assert.notEqual(identity(questions),identity(editable));
  }
});

test('an incorrect expected digest for either edition fails before use',()=>{
  const pins=bundle.text.match(/practice-v1:[0-9a-f]{64}/g);
  assert.equal(pins.length,2);
  for(const pin of pins)assert.throws(()=>load(bundle.text.replace(pin,'practice-v1:'+'0'.repeat(64))),/question-catalog-snapshot-mismatch/);
});
