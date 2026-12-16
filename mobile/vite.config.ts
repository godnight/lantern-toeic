import {defineConfig} from 'vite';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
import {privateCandidatePlugin} from './private-release/plugin.mjs';
import {withLaunchScreen} from './launch-screen.mjs';
// Exact JSON leaves keep immutable teaching data below the static-asset cap.
// Retain Rolldown's dependency inclusion and automatic handling of other modules.
const privateDataCodeSplitting = {
  groups: [
    {name: "data-word-audio-bindings-v040", test: /[\\/]content[\\/]word-audio-bindings-v040\.json(?:\?.*)?$/, minSize: 0, minShareCount: 1},
    {name: "data-vocabulary-full4109-private", test: /[\\/]content[\\/]vocabulary-full4109-private\.json(?:\?.*)?$/, minSize: 0, minShareCount: 1},
    {name: "data-natural-audio-catalog-v1", test: /[\\/]content[\\/]natural-audio-catalog-v1\.json(?:\?.*)?$/, minSize: 0, minShareCount: 1},
    {name: "data-natural-audio-manifest", test: /[\\/]content[\\/]natural-audio-manifest\.json(?:\?.*)?$/, minSize: 0, minShareCount: 1},
    {name: "data-natural-audio-admission-v2", test: /[\\/]content[\\/]natural-audio-admission-v2\.json(?:\?.*)?$/, minSize: 0, minShareCount: 1},
    {name: "data-vocabulary-v040-b02-private", test: /[\\/]content[\\/]vocabulary-v040-b02-private\.json(?:\?.*)?$/, minSize: 0, minShareCount: 1},
    {name: "data-merged-memberships", test: /[\\/]content[\\/]wordlists[\\/]merged-memberships\.json(?:\?.*)?$/, minSize: 0, minShareCount: 1}
  ],
};

export default defineConfig(async()=>{
 const directory=process.env.LANTERN_PRIVATE_CANDIDATE,manifestSha256=process.env.LANTERN_PRIVATE_CANDIDATE_SHA256;
 if(!!directory!==!!manifestSha256)throw Error('Private candidate requires both directory and exact manifest SHA');
 const candidate=directory?await privateCandidatePlugin({root:fileURLToPath(new URL('..',import.meta.url)),directory,manifestSha256}):null;
 return {define:{__LANTERN_INTERNAL_EXAM_REMEDY__:JSON.stringify(process.env.LANTERN_INTERNAL_EXAM_REMEDY==='1'),__LANTERN_WORKFLOW_DIAGNOSTICS__:JSON.stringify(!!candidate&&process.env.LANTERN_WORKFLOW_DIAGNOSTICS==='1')},root:fileURLToPath(new URL('.',import.meta.url)),base:'./',publicDir:'../public',plugins:[...(candidate?[candidate]:[]),react(),{name:'launch-screen',transformIndexHtml:withLaunchScreen}],css:{postcss:{plugins:[tailwind()]}},resolve:{alias:{'@':fileURLToPath(new URL('..',import.meta.url))},dedupe:['react','react-dom']},build:{outDir:'dist',emptyOutDir:true,rolldownOptions:{output:{codeSplitting:privateDataCodeSplitting}}}};
});
