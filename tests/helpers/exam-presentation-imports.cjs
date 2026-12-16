const path=require('node:path');
const {createSourceLoader}=require('./actual-source-loader.cjs');

// Use the product's private (empty) bundled catalogue and marking components
// for both the static renderer and the interactive exam test fixtures.
module.exports=function examPresentationImports(root,load,react,runtime) {
  const dependencies=createSourceLoader({root});
  return {
    '@/lib/bundled-exam-input':dependencies.load('lib/bundled-exam-input.ts'),
    '@/lib/bundled-exam-loader':dependencies.load('lib/bundled-exam-loader.ts'),
    '@/lib/ai-content-provenance':dependencies.load('lib/ai-content-provenance.ts'),
    './ai-origin-label':load(path.join(root,'app/learn/ai-origin-label.tsx'),{
      react,'react/jsx-runtime':runtime,'./ai-origin-label.css':{},
    }),
  };
};
