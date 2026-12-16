import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {publicCoursePlugin,projectPublicCourse} from '../mobile/public-release/build.mjs';
import {selectPwaProductInputs} from './select-pwa-product-inputs.mjs';
import {buildPwaOfflineCandidate} from './build-pwa-offline-candidate.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
/** Compiles the actual Web product root with existing material projection.
 * No identity/private SSR, API response, signing key, audio or photos are cached.
 * Only ordinary text questions may be opened by the product's local lease. */
export async function buildPwaProduct({root,selection,trust,outDir,channel='isolated-candidate',gradingModelFile}){
 if(trust.enabled!==true||trust.algorithm!=='ECDSA-P256-SHA256'||Object.keys(trust).sort().join(',')!=='algorithm,enabled,keyId,origin,publicKey'||Object.keys(trust.publicKey).sort().join(',')!=='crv,kty,x,y')throw Error('explicit public build trust required');
 const {selected,catalogVersion,publication,gradingModelVerified}=await selectPwaProductInputs({root,selection,channel,gradingModelFile});
 const input={...projectPublicCourse(selected.questions,selected.words,selected.clips,selected.images),attributions:selected.attributions,brand:false};
 await fs.mkdir(outDir,{recursive:false});const entryDir=path.join(outDir,'entry'),dist=path.join(outDir,'compiled');await fs.mkdir(entryDir);await fs.mkdir(path.join(dist,'assets'),{recursive:true});
 const entry=path.join(entryDir,'product.jsx');
 await fs.writeFile(entry,`import React from 'react';import {createRoot} from 'react-dom/client';import PwaTextStudy from '@/app/learn/pwa-text-study';import '@/app/globals.css';const config=${JSON.stringify(trust)};createRoot(document.getElementById('root')).render(<PwaTextStudy config={config}/>);`);
 const built=await build({absWorkingDir:root,entryPoints:[entry],outfile:path.join(dist,'assets','product.js'),bundle:true,platform:'browser',format:'iife',target:'es2022',minify:true,write:false,metafile:true,nodePaths:[path.join(root,'node_modules')],alias:{'@':root},plugins:[publicCoursePlugin(root,input,{buildId:'pwa-product-preparation',versionName:'candidate',versionCode:0})],jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env.DEV':'false','__LANTERN_INTERNAL_EXAM_REMEDY__':'false'}});
 const sourceInputs=Object.keys(built.metafile.inputs).filter(n=>!n.includes('node_modules')&&!n.startsWith('course-'));
 const sourcePins=Object.fromEntries(await Promise.all(sourceInputs.map(async n=>[n,sha(await fs.readFile(path.resolve(root,n)))])));
 for(const file of built.outputFiles){
  if(file.path.endsWith('.css')){const candidates=sourceInputs.filter(n=>/\.tsx$/.test(n)).map(n=>'@source '+JSON.stringify(path.resolve(root,n).replaceAll('\\','/'))+';');const result=await postcss([tailwind({base:root,optimize:{minify:true}})]).process(['@import "tailwindcss" source(none);','@import "tw-animate-css";',...candidates,new TextDecoder().decode(file.contents)].join('\n'),{from:path.join(root,'public-product.css')});await fs.writeFile(file.path,result.css);}
  else await fs.writeFile(file.path,file.contents);
 }
 await fs.writeFile(path.join(dist,'index.html'),'<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="./assets/product.css"><link rel="manifest" href="./app-manifest.json"></head><body><div id="root"></div><script defer src="./assets/product.js"></script></body></html>');
 await fs.writeFile(path.join(dist,'app-manifest.json'),JSON.stringify({name:'微光英语离线练习',short_name:'微光英语',id:'/offline-candidate/',start_url:'/offline-candidate/',scope:'/offline-candidate/',display:'standalone',lang:'zh-CN'}));
 const files=[];for(const name of await fs.readdir(dist,{recursive:true})){const file=path.join(dist,name);if((await fs.stat(file)).isFile()){const bytes=await fs.readFile(file);files.push({path:name.replaceAll('\\','/'),bytes:bytes.length,sha256:sha(bytes),contentType:{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'}[path.extname(name)]});}}
 const result=await buildPwaOfflineCandidate({entryDir:dist,manifest:{schemaVersion:1,entryPath:'index.html',files},outDir:path.join(outDir,'public'),publication});
 const descriptor={schemaVersion:1,algorithm:trust.algorithm,keyId:trust.keyId,origin:trust.origin,publicKey:trust.publicKey,manifestSha256:result.manifestDigest};
 const report={status:'COMPILED_PRODUCT_DEFAULT_OPT_OUT',manifest:result,descriptor,referenceCatalogCount:selected.questions.length,catalogVersion,gradingModelVerified,onlineScope:'ordinary-text-practice-and-checkin',offlineQuestionIds:selected.questions.filter(q=>q.part===5&&!q.groupId&&!q.image).slice(0,5).map(q=>q.id),sourceInputs,sourcePins,materialsGate:publication?'PASS':'PENDING',readyForRelease:false};
 await fs.writeFile(path.join(outDir,'build-report.json'),JSON.stringify(report,null,2));return report;
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 const [selectionFile,trustFile,outDir,gradingModelFile]=process.argv.slice(2);if(!outDir)throw Error('usage: selection.json|--formal public-trust.json NEW_OUTPUT [PINNED_GRADING_MODEL]');
 const formal=selectionFile==='--formal';
 const report=await buildPwaProduct({root:path.resolve(import.meta.dirname,'..'),...(formal?{channel:'public-release'}:{selection:JSON.parse(await fs.readFile(selectionFile,'utf8'))}),trust:JSON.parse(await fs.readFile(trustFile,'utf8')),outDir:path.resolve(outDir),gradingModelFile});console.log(JSON.stringify({output:outDir,manifestDigest:report.manifest.manifestDigest,channel:report.manifest.channel,materialsGate:report.materialsGate,readyForRelease:false}));
}
