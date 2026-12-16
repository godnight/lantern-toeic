'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),test=require('node:test');
const ts=require('typescript'),React=require('react'),runtime=require('react/jsx-runtime'),{renderToStaticMarkup}=require('react-dom/server');
const file=path.join(__dirname,'../app/learn/ai-origin-label.tsx'),exportsObject={};
const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
vm.runInNewContext(compiled,{exports:exportsObject,require:name=>{if(name==='react')return React;if(name==='react/jsx-runtime')return runtime;if(name.endsWith('.css'))return {};throw Error(name);}});
const render=props=>renderToStaticMarkup(React.createElement(exportsObject.AiContentLabel,props));
test('unknown, image-only and user content do not acquire a text/audio label',()=>{
 assert.equal(render({}), '');assert.equal(render({disclosure:{text:false,audio:false,image:true,label:'AI 生成'}}),'');
});
test('synthetic voice alone never claims the dictionary text or example was generated',()=>{
 assert.match(render({textName:'例句',disclosure:{text:false,audio:true,image:false,label:'AI 生成'}}),/>语音 AI 生成</);
});
test('generated and assisted text retain distinct, short source descriptions',()=>{
 assert.match(render({textName:'题文',disclosure:{text:true,audio:true,image:false,label:'AI 生成',textLabel:'AI 辅助'}}),/>题文 AI 辅助生成 · 语音 AI 生成</);
 assert.match(render({disclosure:{text:true,audio:true,image:false,label:'AI 生成'}}),/>文本、语音 AI 生成</);
});
test('unmarked image keeps its src, alt, and original image element without an overlay',()=>{
 const html=renderToStaticMarkup(React.createElement(exportsObject.AiMarkedImage,{src:'/original.png',alt:'原图',className:'question-image'}));
 assert.match(html,/<img[^>]*src="\/original.png"[^>]*alt="原图"/);assert.doesNotMatch(html,/ai-image-(?:surface|label)/);
});
