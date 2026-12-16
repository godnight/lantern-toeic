'use strict';
// Isolated in-memory harness executing the real StudyWorkspace source.
function reviewProjection(fixtureApi, config) {
// Read-only integration probe of the actual StudyApp. No browser/storage/API I/O.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=process.env.LANTERN_REVIEW_ROOT || path.resolve(__dirname,'..');
const ts=require(path.join(root,'node_modules/typescript'));
const observedFiles={};
function load(file,imports={},globals={}) {
 imports={...require('./helpers/prepared-workspace-fixture.cjs').preparedWorkspaceImports(root),...imports};const fallback=require('./helpers/actual-source-loader.cjs').createSourceLoader({root,imports,globals,permitLearningAccess:true});
 const source=fs.readFileSync(path.join(root,file),'utf8');observedFiles[file]=crypto.createHash('sha256').update(source).digest('hex');
 const exports={},code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>{if(name==='@/lib/recording-capture-diagnostics')return {createRecordingCaptureTrace:()=>()=>{}};if(name==='@/lib/recording-media-diagnostics')return {recordingMediaTrace(){}};if(!(name in imports))return fallback.resolve(name,file);return imports[name];},Date,Intl,Set,Map,URLSearchParams,Blob,URL,crypto:require("node:crypto").webcrypto,...globals});return exports;
}
const model=load('lib/study-model.ts'),data=structuredClone(model.EMPTY_DATA);
const jsx=(type,props,key)=>({type,props,key}),proxy=new Proxy({},{get:(_,key)=>String(key)});
let slots=[],cursor=0,effects=[],frame=[],navigation=[],tree,nativeBack;
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
const hooks={useState(value){const i=cursor++;if(!(i in slots))slots[i]=typeof value==='function'?value():value;return[slots[i],next=>{slots[i]=typeof next==='function'?next(slots[i]):next;}];},useRef(value){const i=cursor++;if(!(i in slots))slots[i]={current:value};return slots[i];},useEffect(fn,deps){const i=cursor++,old=slots[i];if(!old||!same(old.deps,deps))effects.push(()=>{old?.cleanup?.();slots[i]={deps,cleanup:fn()};});}};
hooks.useLayoutEffect=hooks.useEffect;
Object.assign(hooks,require('./helpers/default-context-hooks.cjs').defaultContextHooks(root));
hooks.useCallback=(fn,deps)=>{const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps))slots[i]={value:fn,deps};return slots[i].value;};
hooks.useMemo=(create,deps)=>{const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps))slots[i]={value:create(),deps};return slots[i].value;};
 const listeners=new Map(),scrolls=[];let focused=null,controls=[];
class Element {
 constructor({tag='BUTTON',label='来源按钮',text='来源控件',identity='source'}={}){this.tagName=tag;this.label=label;this.textContent=text;this.identity=identity;this.isConnected=true;this.focusCount=0;}
 getAttribute(name){return name==='aria-label'?this.label:null;}
 focus(){this.focusCount++;focused=this;document.activeElement=this;}
}
const focus=new Element(),lookup=new Element({tag:'INPUT',label:'搜索单词或中文释义',text:'',identity:'lookup'});controls=[focus];
const documentListeners=new Map();
const document={activeElement:focus,querySelectorAll:()=>controls,querySelector:()=>shell()?.props.nav==='search'?lookup:null,addEventListener(name,fn){if(!documentListeners.has(name))documentListeners.set(name,new Set());documentListeners.get(name).add(fn);},removeEventListener(name,fn){documentListeners.get(name)?.delete(fn);}};
const window={location:{search:''},scrollY:0,scrollTo(x,y){this.scrollY=typeof x==='object'?x.top:y;scrolls.push(this.scrollY);},
 addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener(name,fn){listeners.get(name)?.delete(fn);},
 history:{entries:[{}],index:0,scrollRestoration:'auto',get state(){return this.entries[this.index];},
 pushState(value){this.entries.splice(this.index+1);this.entries.push(structuredClone(value));this.index++;},replaceState(value){this.entries[this.index]=structuredClone(value);},
 back(){navigation.push(()=>{if(!this.index)return;this.index--;for(const fn of [...listeners.get('popstate')||[]])fn({state:this.state});if(this.scrollRestoration==='auto')window.scrollTo(0,0);});}}
};
const appliedThemes=[];
const imports={'./account/account-form':{default:'AccountForm'},'./learn/legal-pages':{PublicInfoLinks:'PublicInfoLinks'},'./legal-pages':{PublicInfoLinks:'PublicInfoLinks'},'@/lib/lesson-audio':{prepareProductLessonAudio:async()=>undefined,stopLessonAudio(){}},react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'lucide-react':proxy,
 '@/lib/study-model':model,'@/lib/use-study':{useStudy:()=>fixtureApi},
 '@/lib/study-backup':{},'@/lib/speaking-recovery':load('lib/speaking-recovery.ts'),'@/lib/native-host':{registerNativeBack:fn=>{nativeBack=fn;return()=>{if(nativeBack===fn)nativeBack=null;};}},'@/lib/ui-theme':{applyDocumentTheme(theme){appliedThemes.push(theme);},UI_THEME_META:{paper:{name:'日间'},crystal:{name:'夜间'},hollow:{name:'空洞骑士'},silk:{name:'丝之歌'}}},
 sonner:{toast:{message(){},success(){},error(){}}},'./learn/workspace-shell':{WorkspaceShell:'WorkspaceShell',WorkspaceHeading:'WorkspaceHeading',BackToWorkspace:'BackToWorkspace'},
 './learn/ui-theme':{ThemeChooser:'ThemeChooser'},'./learn/vocabulary-library':{default:'VocabularyLibrary',VocabularyEntry:'VocabularyEntry',VocabularyReviewSummary:'VocabularyReviewSummary'},
 './learn/speaking':{default:'SpeakingRoom',SpeakingTaskCatalog:'SpeakingTaskCatalog',SpeakingRecordingHistory:'SpeakingRecordingHistory'},'./learn/recording-player':{RecordingPlayer:'RecordingPlayer'}};
for(const file of ['dialog','tabs','select','radio-group','progress','sonner'])imports['@/components/ui/'+file]=proxy;
for(const file of ['resource-library','exam-collection','mock-exam','practice'])imports['./learn/'+file]={default:file};
for(const file of ['questions','speaking'])imports['@/content/'+file+'.json']={default:JSON.parse(fs.readFileSync(path.join(root,'content',file+'.json'),'utf8'))};
imports['@/release-manifest.json']={default:JSON.parse(fs.readFileSync(path.join(root,'release-manifest.json'),'utf8'))};
Object.assign(imports,require('./helpers/phase2-shell-fixture.cjs').workflowShellFixture(hooks,load('lib/practice-selection.ts',{'./study-model':model})));
imports['@/public/build-identity.json']={default:JSON.parse(fs.readFileSync(path.join(root,'public/build-identity.json'),'utf8'))};
Object.assign(imports,require('./helpers/prepared-workspace-fixture.cjs').preparedWorkspaceImports(root));

imports['@/lib/learning-access']={useLearningAccess:()=>()=>config.access!==false};
if(config.practice)imports['@/lib/use-practice-workflow']={usePracticeWorkflow:options=>config.practice(options)};
imports['@/lib/use-vocabulary']={useVocabulary:()=>config.vocabulary};
imports['@/lib/use-vocabulary-workflow']={useVocabularyWorkflow:options=>({...config.plan,scopeKey:JSON.stringify([options.nativeMode,options.owner])})};
let currentOwner=config.owner||'alice';
 const app=load('app/study-workspace.tsx',imports,{window,document,HTMLElement:Element,navigator:{},requestAnimationFrame:fn=>frame.push(fn),setInterval:()=>1,clearInterval(){}}).StudyWorkspace;
function render(){for(let i=0;i<3;i++){cursor=0;effects=[];tree=app({owner:currentOwner,nativeMode:false});effects.forEach(fn=>fn());}const current=frame;frame=[];current.forEach(fn=>fn());return tree;}
function nodes(node){if(!node||typeof node!=='object')return[];if(Array.isArray(node))return node.flatMap(nodes);return[node,...nodes(node.props?.children)];}
function shell(){return nodes(tree).find(node=>node.type==='WorkspaceShell');}
function settle(){let count=0;while(navigation.length){assert.ok(++count<20);navigation.shift()();render();}render();}
function key(values={}){let prevented=false;const event={key:'k',ctrlKey:true,metaKey:false,isComposing:false,keyCode:0,preventDefault(){prevented=true;},...values};for(const fn of [...listeners.get('keydown')||[]])fn(event);render();return prevented;}


render();
return {render, nodes, shell, get tree(){return tree;},
 navigate(nav){shell().props.onNavigate(nav);return render();},
 owner(owner){currentOwner=owner;return render();},
 back(){window.history.back();settle();return tree;},
 unmount(){slots.forEach(slot=>slot?.cleanup?.());}};
}
exports.create=reviewProjection;
