import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {whaleSceneModule} from './whale-scenes.mjs';
import {gzipSync} from 'node:zlib';
import {withLaunchScreen} from '../launch-screen.mjs';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {FORMAL_HARMONY_CAPABILITIES} from '../../scripts/release-capabilities.mjs';
import {validateVocabularyProjection,vocabularyProjectionModule,hasCompleteVocabularyPlans} from '../../scripts/public-vocabulary-inputs.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const catalog=path.join(here,'catalog.ts');
const sources=new Set([
  'lib/learning-word-views', 'lib/question-catalog', 'lib/prepare-study-content', 'lib/vocabulary-content-catalog',
  'lib/natural-audio-catalog','lib/word-audio-bindings-v040','lib/question-audio-bindings-v040',
  'lib/question-audio-dispatch-v041','lib/load-dictionary','lib/discovery-feed','lib/speaking-audio-bindings',
]);
const allowedContent=new Set(['content/legal/privacy.json','content/legal/terms.json','content/local-asr-profile.json']);
const forward=value=>value.replaceAll('\\','/');
const idPattern=/^[A-Za-z0-9-]{1,128}$/;
const hashPattern=/^[a-f0-9]{64}$/;
// Hash the exact JSON projection emitted by the selector, independently of
// the on-device verifier. Object keys, unlike array elements, are unordered.
function selectedVersion(rows){
  if(!Array.isArray(rows))throw Error('Missing selected question catalogue');
  const json=JSON.stringify(rows,(_key,value)=>{
    if(!value||typeof value!=='object'||Array.isArray(value))return value;
    return Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]]));
  });
  return 'practice-v1:'+createHash('sha256').update(json).digest('hex');
}
function keyed(rows,label){
  if(!Array.isArray(rows))throw Error('Invalid '+label+' selection');
  const map=new Map();
  for(const row of rows){
    if(!row||!idPattern.test(row.id)||map.has(row.id))throw Error('Invalid or duplicate '+label+' ID');
    map.set(row.id,row);
  }
  return map;
}

export function projectPublicCourse(questions,words,clips,images,dailyCourse,activeQuestionIds,wordProjection){
  const questionById=keyed(questions,'question'),wordById=keyed(words,'word');
  if(wordProjection)validateVocabularyProjection(wordProjection,words);
  if(activeQuestionIds!==undefined){
    if(!Array.isArray(activeQuestionIds)||new Set(activeQuestionIds).size!==activeQuestionIds.length||activeQuestionIds.some(id=>!questionById.has(id)))throw Error('Invalid active question selection');
    const active=new Set(activeQuestionIds),groups=new Map();
    for(const q of questions){const key=q.groupId?'group:'+q.part+':'+q.groupId:'question:'+q.id;const flags=groups.get(key)||new Set();flags.add(active.has(q.id));groups.set(key,flags);}
    if([...groups.values()].some(flags=>flags.size>1))throw Error('Active question selection splits a material group');
  }
  const daily=new Map();
  for(const item of dailyCourse?.tracks||[]){
    const q=questionById.get(item.question?.id),track=item.track;
    if(!q||JSON.stringify(q)!==JSON.stringify(item.question)||daily.has(q.id)||
       !/^\/audio\/cap01-daily\/[a-f0-9]{64}\.(mp3|wav)$/.test(track?.url)||
       track.sourceId!=='daily-audio:'+track.url.split('/').at(-1).split('.')[0])throw Error('Invalid selected daily recording');
    daily.set(q.id,track);
  }
  const imageById=new Map(),slots=new Set();
  let brand=false;
  for(const image of images){
    if(!hashPattern.test(image.sha256))throw Error('Invalid image digest');
    if(image.role==='login-brand'&&!image.questionId&&image.path==='icons/login-approved.png'){
      if(brand)throw Error('Duplicate login brand');
      brand=true;continue;
    }
    if(!questionById.has(image.questionId)||imageById.has(image.questionId)||
      !['images/'+image.sha256+'.webp','images/'+image.sha256+'.png','listening12/'+image.sha256+'.png'].includes(image.path)||
      questionById.get(image.questionId).image!=='/'+image.path)throw Error('Invalid selected question image');
    imageById.set(image.questionId,image.path);
  }
  for(const clip of clips){
    const q=questionById.has(clip.questionId)&&clip.wordId===undefined;
    const word=wordById.has(clip.wordId)&&clip.questionId===undefined;
    if((!q&&!word)||!(q?['body','prompt']:['headword','example']).includes(clip.role)||
      typeof clip.text!=='string'||!clip.text.trim()||!hashPattern.test(clip.sha256)||
      !/^[a-f0-9]{20}\.mp3$/.test(clip.file)||clip.path!=='audio/offline/'+clip.file)throw Error('Invalid selected audio slot');
    if(clip.sourceId!==undefined&&(!/^natural:v040-(?:kokoro|natural)-[a-f0-9]{12}:[a-f0-9]{64}:[a-f0-9]{64}$/.test(clip.sourceId)||
        !clip.sourceId.endsWith(':'+clip.sha256)))throw Error('Invalid selected recording identity');
    if(word&&wordProjection&&(!hashPattern.test(clip.selectionKey)||!wordProjection.bindings.some(b=>Object.keys(clip).every(k=>b[k]===clip[k]))))throw Error('Unselected vocabulary recording');
    const slot=(q?'q:'+clip.questionId:'w:'+clip.wordId)+':'+clip.role+(word&&wordProjection?':'+clip.selectionKey:'');
    if(slots.has(slot))throw Error('Duplicate selected audio slot');
    slots.add(slot);
  }
  for(const row of questions){
    if(row.image&&!imageById.has(row.id))throw Error('Question references an unselected image');
    if(row.part<=4&&!slots.has('q:'+row.id+':body')&&!daily.has(row.id))throw Error('Missing selected listening audio');
    if(row.part===1&&!imageById.has(row.id))throw Error('Missing selected Part 1 photo');
  }
  return {questions,words,clips,brand};
}

// Only the full public product uses the async entry. Tools that consume the
// projection as synchronous modules keep their existing interface. Collect
// tables in source order, independent of esbuild's concurrent loader order.
function courseTables(pack){
  const packets=[],byText=new Map();
  function encode(value){
    const json=JSON.stringify(value);
    if(json===undefined)return 'undefined';
    if(!pack||json.length<32768)return json;
    if(!byText.has(json)){
      const bytes=Buffer.from(json,'utf8');
      byText.set(json,packets.length);
      packets.push([bytes.length,gzipSync(bytes,{level:6}).toString('base64'),0,createHash('sha256').update(bytes).digest('hex')]);
    }
    const index=byText.get(json);
    packets[index][2]++;
    return 'readCourseTable('+index+')';
  }
  return {packets,encode,header:pack?"import {readCourseTable} from '@/mobile/public-release/packed-course';\n":''};
}

/** Catalogue and file paths in this map are the only build-time data substitutions.
 * UI, workflows, journal, authenticated host and storage come from the mobile product entry. */
export function publicCoursePlugin(root,input,identity,pack=false){
  input={compatibleCatalogs:[],dailyCourse:{reading:null,listening:null,tracks:[]},earCatalog:{schemaVersion:1,playlists:[]},bundledExams:[],aiProvenance:{schemaVersion:1,questions:{},words:{},ears:{},exams:{},assets:{}},...input};
  input.catalogVersions=[...input.compatibleCatalogs,input.questions].map(selectedVersion);
  if(input.wordProjection)validateVocabularyProjection(input.wordProjection,input.words);
  // No discovery source has been admitted by this release selector. Use this
  // same selected inventory for both the feed and the navigation capability.
  const discovery={entries:[],resources:[],bilibili:[]};
  const hasDiscoveryContent=discovery.entries.length+discovery.resources.length+discovery.bilibili.length>0;
  // Keep the five existing settings IDs recognizable when reading saved plans.
  // No private lemmas or original membership counts are copied.
  const savedBooks=[
    ['general-base-1.2','通用基础 NGSL 1.2'],
    ['toeic-supplement-1.2','托业备考补充 TSL 1.2'],
    ['ngsl-unranked-supplement','日期与数字补充'],
    ['combined-core-1.2','基础＋托业补充'],
    ['combined-with-supplement-1.2','合并（含日期与数字补充）'],
  ].map(([id,title])=>({id,title,lemmas:[],count:0}));
  const projected=new Map([
    ['lib/build-capabilities',{ONLINE_LEARNING_ASSISTANT_ENABLED:FORMAL_HARMONY_CAPABILITIES.onlineLearningAssistant}],
    ['content/exam-remedy/internal-reading-grants.json',{default:[]}],
    ['lib/public-course-edition',{INCLUDE_THEME_ART:false,PUBLIC_COURSE_EDITION:{wordCount:input.words.length,attributions:input.attributions,hasLoginBrand:input.brand,...(input.themeScenes?{hasThemeScenes:true}:{}),...(input.whaleThemesOnly?{whaleThemesOnly:true}:{}),hasCompleteVocabularyPlans:hasCompleteVocabularyPlans(input.wordProjection),hasDiscoveryContent}}],
    ...(input.whaleThemesOnly?[['lib/private-theme-copy',{
      GAME_THEME_META:{hollow:{name:'夜间',description:'',game:false,colorScheme:'dark'},silk:{name:'夜间',description:'',game:false,colorScheme:'dark'}},
      PRIVATE_BRAND:{},PRIVATE_THEME_CREDIT:''
    }]]:[]),
    ...(!input.themeScenes?[['app/learn/theme-art',{ASSETS:{}}]]:[]),
    ['public/build-identity.json',{default:identity}],
    ['public/audio/ear-listening/catalog.json',{default:input.earCatalog}],
    ['lib/capacity-daily-input',{CAPACITY_DAILY_INPUT:input.dailyCourse}],
    ['lib/bundled-exam-input',{BUNDLED_EXAMS:input.bundledExams}],
    ['lib/ai-content-provenance-data',{AI_CONTENT_PROVENANCE:input.aiProvenance}],
    ['content/questions.json',{default:input.questions}],
    ['mobile/offline-audio/manifest.json',{default:{clips:[]}}],
    ['content/natural-audio-manifest.json',{default:{}}],
    ['content/wordlists/merged-memberships.json',{default:[]}],
    ['content/wordlists/wordbooks.json',{default:savedBooks}],
    ['content/wordlists/source-metadata.json',{default:{}}],
    ['content/word-card-reference.json',{default:{entries:{},sources:{}}}],
    ['content/dictionary-metadata.json',{default:{count:0,headwordCaseVariants:{}}}],
    ['content/speaking.json',{default:[]}],
    ['content/exams/catalogue.json',{default:[]}],
    ['content/resources-v2',{resources:discovery.resources}],
    ['content/discovery-reviewed-bilibili.json',{default:{schemaVersion:1,items:discovery.bilibili}}],
    ['content/discovery-catalog.json',{default:{schemaVersion:1,entries:discovery.entries}}],
    ['art/references.json',{default:{references:[]}}],
  ]);
  if(input.wordProjection){
    const metadata=input.wordProjection.metadata;
    projected.set('content/wordlists/wordbooks.json',{default:metadata.memberBooks});
    projected.set('content/wordlists/merged-memberships.json',{default:metadata.memberships});
    projected.set('content/wordlists/source-metadata.json',{default:metadata.sourceMetadata});
    projected.set('content/word-card-reference.json',{default:metadata.references});
  }
  const {packets,encode,header}=courseTables(pack);
  const selection=header+['questions','words','clips','compatibleCatalogs','catalogVersions','activeQuestionIds']
    .map(key=>'export const '+key+'='+encode(input[key])+';').join('\n')+'\nexport const discovery='+JSON.stringify(discovery)+';';
  const vocabulary=input.wordProjection?header+vocabularyProjectionModule(input.wordProjection,encode):null;
  const modules=new Map();
  for(const [name,values] of projected){
    const exports=Object.entries(values).map(([key,value])=>
      (key==='default'?'export default ':'export const '+key+'=')+encode(value)+';');
    if(name==='app/learn/theme-art')exports.push('export const sceneAsset=()=>null,foregroundSceneAsset=()=>null;');
    modules.set(name,header+exports.join('\n'));
  }
  if(input.whaleThemesOnly&&!input.themeScenes)throw Error('Whale themes require the reviewed scene inventory');
  return {name:'public-product-inputs',setup(builder){
    if(input.whaleThemesOnly)builder.onLoad({filter:/[\\/]app[\\/]learn[\\/]theme-art\.ts$/},async()=>({
      loader:'js',contents:await whaleSceneModule(root)
    }));
    builder.onResolve({filter:/^lantern-public-inputs$/},()=>({path:'selection',namespace:'course-data'}));
    builder.onLoad({filter:/.*/,namespace:'course-data'},()=>({loader:'js',contents:selection,resolveDir:root}));
    if(pack){
      builder.onResolve({filter:/^lantern-packed-tables$/},()=>({path:'packed',namespace:'course-tables'}));
      builder.onLoad({filter:/.*/,namespace:'course-tables'},()=>({loader:'js',contents:'export default '+JSON.stringify(packets)}));
    }
    builder.onResolve({filter:/^(?:@\/|\.)/},args=>{
      const file=args.path.startsWith('@/')?path.join(root,args.path.slice(2)):path.resolve(args.resolveDir,args.path);
      const relative=forward(path.relative(root,file));
      if(input.wordProjection&&['lib/learning-word-views','lib/vocabulary-content-catalog','lib/word-audio-bindings-v040'].includes(relative))return {path:'selected-word-views',namespace:'course-word-views'};
      if(sources.has(relative))return {path:catalog};
      if(projected.has(relative))return {path:relative,namespace:'course-projection'};
      if(relative==='lib/dictionary-legacy-ids')return {path:path.join(here,'dictionary-ids.ts')};
      if(/^(?:content\/|art\/|public\/|mobile\/offline-audio\/)/.test(relative)&&!allowedContent.has(relative)){
        throw Error('Unselected application input: '+relative);
      }
    });
    builder.onLoad({filter:/.*/,namespace:'course-word-views'},()=>({loader:'js',contents:vocabulary,resolveDir:root}));
    builder.onLoad({filter:/.*/,namespace:'course-projection'},args=>({loader:'js',contents:modules.get(args.path),resolveDir:root}));
    // Keep the CSS cascade and responsive layout. Decorative art has its own
    // release scope. A new URL outside these known CSS roots requires review.
    builder.onLoad({filter:/\.css$/},async args=>{
      if(args.path.includes('node_modules'))return;
      const sheet=postcss.parse(await readFile(args.path,'utf8'),{from:args.path});
      sheet.walkAtRules('import',rule=>{
        if(['"tailwindcss"','"tw-animate-css"'].includes(rule.params))rule.remove();
      });
      sheet.walkDecls(decl=>{
        if(!/url\(/i.test(decl.value))return;
        const urls=[...decl.value.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)];
        if(!urls.length||urls.some(match=>!/^\/(?:images|phase2-theme)\//.test(match[1])))throw Error('Unreviewed stylesheet URL in '+args.path);
        decl.remove();
      });
      return {loader:'css',contents:sheet.toString(),resolveDir:path.dirname(args.path)};
    });
    builder.onResolve({filter:/.*/},args=>{
      if(args.kind==='url-token')throw Error('Unselected stylesheet resource: '+args.path);
    });
  }};
}

export async function buildPublicFrontend({root,questions,words,wordProjection,clips=[],images=[],attributions=[],earCatalog={schemaVersion:1,playlists:[]},dailyCourse={reading:null,listening:null,tracks:[]},compatibleCatalogs=[],activeQuestionIds,bundledExams=[],aiProvenance,themeScenes=false,whaleThemesOnly=false,pageNotice=false,sceneNotice=false}){
  if(sceneNotice&&(!pageNotice||!themeScenes))throw Error('Theme notice requires the disclosed scene edition');
  root=path.resolve(root);
  const input={...projectPublicCourse(questions,words,clips,images,dailyCourse,activeQuestionIds,wordProjection),wordProjection,attributions,earCatalog,dailyCourse,compatibleCatalogs,activeQuestionIds,bundledExams,themeScenes,whaleThemesOnly,...(aiProvenance?{aiProvenance}:{})};
  const {app}=JSON.parse(await readFile(path.join(root,'harmony/AppScope/app.json5'),'utf8'));
  const marker='LAN_PUBLIC_PRODUCT_BUILD_FINGERPRINT';
  const identity={buildId:marker,versionName:app.versionName,versionCode:app.versionCode};
  const output=await build({absWorkingDir:root,entryPoints:['mobile/public-release/start.ts'],outfile:path.join(root,'assets','course.js'),
    bundle:true,platform:'browser',format:'iife',target:'es2022',charset:'utf8',minify:true,legalComments:'inline',write:false,metafile:true,
    alias:{'@':root},plugins:[publicCoursePlugin(root,input,identity,true)],jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env.DEV':'false','__LANTERN_INTERNAL_EXAM_REMEDY__':'false'}});
  const ownSources=Object.keys(output.metafile.inputs).filter(name=>!name.includes('node_modules')&&!name.startsWith('course-projection:')&&!name.startsWith('course-data:'));
  for(const file of ownSources)if(/^(?:content\/|public\/|art\/|mobile\/offline-audio\/)/.test(file)&&!allowedContent.has(file))throw Error('Unexpected course input: '+file);
  for(const required of ['mobile/src/main.tsx','mobile/src/NativeAccountRoot.tsx','app/study-app.tsx','app/study-workspace.tsx']){
    if(!ownSources.includes(required))throw Error('Missing product entry in compilation: '+required);
  }
  const files=new Map(output.outputFiles.map(file=>[forward(path.relative(root,file.path)),Buffer.from(file.contents)]));
  const license=await readFile(path.join(root,'node_modules/fflate/LICENSE'),'utf8');
  files.set('assets/course.js',Buffer.concat([Buffer.from('/*! fflate\n'+license+' */\n'),files.get('assets/course.js')]));
  // Resolve Tailwind source candidates from these actual product components only.
  const candidates=ownSources.filter(name=>/\.tsx$/.test(name)).map(name=>'@source "'+forward(path.resolve(root,name))+'";');
  const css=await postcss([tailwind({base:root,optimize:{minify:true}})]).process(
    ['@import "tailwindcss" source(none);','@import "tw-animate-css";',...candidates,files.get('assets/course.css').toString()].join('\n'),{from:path.join(root,'public-product.css')});
  files.set('assets/course.css',Buffer.from(css.css+(pageNotice?await readFile(path.join(root,'mobile/public-release/page-notice.css'),'utf8'):'')));
  const digest=createHash('sha256').update(files.get('assets/course.js')).update(files.get('assets/course.css')).digest('hex');
  files.set('assets/course.js',Buffer.from(files.get('assets/course.js').toString().replace(marker,'public-'+app.versionCode+'-'+digest.slice(0,16))));
  files.set('index.html',Buffer.from(withLaunchScreen('<!doctype html><html lang="zh-CN"'+(sceneNotice?' data-ai-scenes':'')+' data-ui-theme="day" style="background-color:var(--ui-canvas,#f5f5f5);color-scheme:light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>微光英语</title><link rel="stylesheet" href="./assets/course.css"></head><body data-ui-theme="day"><div id="root"></div>'+(pageNotice?'<footer id="ai-page-notice">本页部分内容由 AI 生成</footer>':'')+'<script defer src="./assets/course.js"></script></body></html>')));
  return files;
}
