// Executes the real TSX and vocabulary model. React lifecycle, native widgets and I/O are simulated;
// this is component behavior coverage, not browser/device rendering or audio acceptance.
const assert=require('node:assert/strict'), test=require('node:test'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm'), crypto=require('node:crypto');
const root=process.env.LANTERN_REVIEW_ROOT||path.resolve(__dirname,'..');
const ts=require(path.join(root,'node_modules/typescript'));
const componentFile=process.env.LANTERN_SEARCH_COMPONENT||path.join(root,'app/learn/vocabulary-library.tsx');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function load(file,imports={},globals={}){
 imports={...require('./helpers/prepared-workspace-fixture.cjs').preparedWorkspaceImports(root),...imports};
 const exports={};const code=ts.transpileModule(fs.readFileSync(file==='app/learn/vocabulary-library.tsx'?componentFile:path.join(root,file),'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>{if(!Object.hasOwn(imports,name))return require('./helpers/actual-source-loader.cjs').createSourceLoader({root,imports,globals:globals,permitLearningAccess:true}).resolve(name,file);return imports[name];},Date,Map,Set,Intl,Error,crypto:crypto.webcrypto,setTimeout,clearTimeout,...globals},{filename:file});return exports;
}
const study=load('lib/study-model.ts'),vocab=load('lib/vocabulary-model.ts',{'./study-model':study}),dict=load('lib/dictionary-model.ts',{'./vocabulary-model':vocab});
const sourceEntry={id:'dict-0123456789abcdef0123',word:'foobarquux',phonetics:[],forms:['foobarquuxed'],senses:[{pos:'noun',meaning:'字典首义'},{pos:'verb',meaning:'预订座位独特'}]};
function nodes(tree,predicate){const result=[],queue=[tree];while(queue.length){const node=queue.shift();if(!node)continue;if(Array.isArray(node)){queue.push(...node);continue;}if(typeof node==='object'){if(predicate(node))result.push(node);queue.push(node.props?.children);}}return result;}
function textOf(node){if(node==null||typeof node==='boolean')return '';if(typeof node==='string'||typeof node==='number')return String(node);return Array.isArray(node)?node.map(textOf).join(''):textOf(node.props?.children);}
function harness({entries=[sourceEntry],native=false,loadPromise,initialEvents=[],componentProps={}}={}){
 let slots=[],cursor=0,pending=[],events=initialEvents;const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  useId(){const i=cursor++;if(!(i in slots))slots[i]='qa-dictionary-'+i;return slots[i];},
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>slots[i]=typeof value==='function'?value(slots[i]):value];},
  useRef(initial){const i=cursor++;if(!(i in slots))slots[i]={current:initial};return slots[i];},
  useMemo(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps))slots[i]={value:fn(),deps};return slots[i].value;},
  useDeferredValue(value){return value;},
  useEffect(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){const old=slots[i];slots[i]={deps};pending.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}}
 };
 // Run the real hook-free attribution component so text/link assertions inspect its rendered output.
 // Other children remain platform stubs; do not silently execute future components with their own hooks.
 const jsx=(type,props)=>typeof type==='function'&&['DictionarySources','DictionaryPronunciation','LocalSystemPronunciation'].includes(type.name)?type(props):({type,props}),stubs=new Proxy({},{get:(_,name)=>String(name)});
 const imports={'./vocabulary-redesign.css':{},react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'lucide-react':stubs,'@/components/ui/dialog':stubs,'@/components/ui/select':stubs,sonner:{toast:{success(){},error(){}}},'@/lib/native-host':{registerNativeBack:()=>()=>{},isNativeForeground:()=>true,subscribeNativeState:()=>()=>{}},'@/lib/vocabulary-model':vocab,'@/lib/dictionary-model':dict,'@/lib/load-dictionary':{loadDictionary:()=>loadPromise||Promise.resolve({entries})},'@/lib/lesson-audio':{bundledLessonAudio:()=>null,naturalLessonDescriptor:()=>null,productLessonAudioState:()=>({phase:'ready'}),naturalAudioRegistry:{isBlocked:()=>false},subscribeProductLessonAudio:()=>()=>{},stopLessonAudio(){}},'./practice':{SpeechPlayer:'SpeechPlayer'},'@/lib/use-vocabulary':{useVocabulary:()=>({events,ready:true,error:'',sync:'local',mark(wordId,starred){const revision=vocab.vocabularyState(events,wordId).revision+1;events=vocab.mergeVocabularyEvents(events,[{id:crypto.randomUUID(),wordId,createdAt:new Date().toISOString(),type:'mark',starred,revision}]);return true;},review(wordId,grade,id){events=vocab.mergeVocabularyEvents(events,[{id,wordId,grade,createdAt:new Date().toISOString(),type:'review'}]);return true;},backup:()=>({kind:'lantern-vocabulary',schemaVersion:1,events}),retry(){}})}};
 for(const name of ['vocabulary','questions','vocabulary-expansion','dictionary-metadata'])imports['@/content/'+name+'.json']={default:JSON.parse(fs.readFileSync(path.join(root,'content',name+'.json'),'utf8'))};
 imports['./interactive-example']=load('app/learn/interactive-example.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'}});
 const component=load('app/learn/vocabulary-library.tsx',imports,{document:{hidden:false,addEventListener(){},removeEventListener(){}},window:{__LANTERN_HARMONY__:native,scrollTo(){},addEventListener(){},removeEventListener(){}},setInterval:()=>1,clearInterval(){}}).default;
 let tree;const render=()=>{cursor=0;tree=component({owner:null,onQuestion(){},...componentProps});const batch=pending;pending=[];batch.forEach(fn=>fn());return tree;};
 const click=label=>{const button=nodes(tree,node=>node.type==='button'&&textOf(node)===label)[0];assert.ok(button,'Missing button '+label);button.props.onClick();return render();};
 const search=value=>{nodes(tree,node=>node.type==='input'&&node.props['aria-label']==='搜索单词或中文释义')[0].props.onChange({target:{value}});return render();};
 return {render,click,search,get tree(){return tree;},get events(){return events;},star(){nodes(tree,node=>node.type==='button'&&node.props['aria-label']==='加入生词本：foobarquux')[0].props.onClick();return render();},unmount(){slots.forEach(slot=>slot?.cleanup?.());}};
}

for(const query of ['预订座位独特','foobarquuxed'])test(`dictionary search retains secondary sense/form result after switching to starred: ${query}`,async()=>{
 const h=harness();h.render();await tick();h.render();h.click('英汉查词');h.search(query);await tick();h.render();
 assert.equal(nodes(h.tree,n=>n.props?.className==='word-row').length,1);
 h.star();h.click('我的生词');assert.equal(h.events.length,1);
 assert.equal(nodes(h.tree,n=>n.props?.className==='word-row').length,1,'The same matched word must remain visible after starring/filtering');h.unmount();
});

test('a new dictionary word enters actual flashcard UI and writes the original review event',async()=>{
 const h=harness();h.render();await tick();h.render();h.click('英汉查词');h.search('foobarquux');await tick();h.render();h.star();h.click('词卡自测 · 1 词');
 assert.match(textOf(h.tree),/先回想，再翻卡/);h.click('查看释义与例句');h.click('记住了');
 assert.equal(h.events.length,2);const state=vocab.vocabularyState(h.events,sourceEntry.id);assert.equal(state.starred,true);assert.equal(state.level,1);assert.match(textOf(h.tree),/这一组，复习完成/);h.unmount();
});

test('native dictionary detail without bundled audio gives the accurate unavailable system-voice limitation',async()=>{
 const h=harness({native:true});h.render();await tick();h.render();h.click('英汉查词');h.search('foobarquux');await tick();h.render();
 nodes(h.tree,n=>n.type==='button'&&n.props.className==='word-open')[0].props.onClick();h.render();
 assert.match(textOf(h.tree),/此设备暂不支持系统发音/);assert.equal(nodes(h.tree,n=>n.type==='button'&&n.props['aria-label']==='用设备系统发音')[0].props.disabled,true);assert.equal(nodes(h.tree,n=>n.type==='SpeechPlayer').length,0);assert.match(textOf(h.tree),/词源参考不等于记忆联想/);
 const links=nodes(h.tree,n=>n.type==='a').map(n=>n.props.href);
 assert.ok(links.includes('https://zh.wiktionary.org/wiki/foobarquux'));
 assert.ok(links.includes('https://zh.wiktionary.org/w/index.php?title=foobarquux&action=history'));
 assert.ok(links.includes('https://creativecommons.org/licenses/by-sa/4.0/'));h.unmount();
});

test('restored dictionary marks remain intact and are visibly pending until lazy content arrives',async()=>{
 let resolve;const loadPromise=new Promise(done=>{resolve=done;});
 const initialEvents=[{id:'restored-star',wordId:sourceEntry.id,createdAt:'2026-01-01T00:00:00.000Z',type:'mark',starred:true,revision:1}];
 const h=harness({loadPromise,initialEvents});h.render();h.click('我的生词');h.render();
 assert.match(textOf(h.tree),/正在读取历史生词对应的词典内容/);assert.match(textOf(h.tree),/结果尚未完整读入|正在准备词典/);
 assert.equal(h.events.length,1);resolve({entries:[sourceEntry]});await tick();h.render();
 assert.equal(nodes(h.tree,n=>n.props?.className==='word-row').length,1);assert.equal(h.events.length,1);h.unmount();
});

test('a dictionary load failure leaves authored vocabulary searchable and restored history unchanged',async()=>{
 const h=harness({loadPromise:Promise.reject(Error('词典文件未能读取，请重试。'))});h.render();h.click('英汉查词');h.search('reservation');await tick();h.render();h.click('托业场景词');
 assert.match(textOf(h.tree),/场景词仍可使用/);assert.ok(nodes(h.tree,n=>n.props?.className==='word-row').length>0);assert.equal(h.events.length,0);h.unmount();
});

test('real attribution component preserves source and author-history links for every merged case variant',async()=>{
 const metadata=JSON.parse(fs.readFileSync(path.join(root,'content/dictionary-metadata.json'),'utf8'));
 const [key,variants]=Object.entries(metadata.headwordCaseVariants).find(([head,forms])=>head.includes(' ')&&forms.length>1);
 const payload=JSON.parse(fs.readFileSync(path.join(root,'public/dictionaries',metadata.file),'utf8'));
 const entry=payload.entries.find(row=>vocab.searchText(row.word)===key);assert.ok(entry,'Real merged headword is in the bundled dictionary');
 const h=harness({entries:[entry]});h.render();await tick();h.render();h.click('英汉查词');h.search(entry.word);await tick();h.render();
 nodes(h.tree,n=>n.type==='button'&&n.props.className==='word-open'&&textOf(n).includes(entry.word))[0].props.onClick();h.render();
 const links=nodes(h.tree,n=>n.type==='a').map(n=>n.props.href);
 for(const variant of variants){assert.ok(links.includes('https://zh.wiktionary.org/wiki/'+encodeURIComponent(variant)),variant+' original source');assert.ok(links.includes('https://zh.wiktionary.org/w/index.php?title='+encodeURIComponent(variant)+'&action=history'),variant+' contributor history');}
 assert.ok(links.includes(metadata.licenseUrl));assert.match(textOf(h.tree),/中文维基词典贡献者/);assert.match(textOf(h.tree),/词源参考不等于记忆联想/);h.unmount();
});


// Existing shipped dictionary IDs remain facts even after a new teaching base
// admits the same headword. This deliberately exercises the real merge + UI.
for(const word of ['apple','abandon'])test(`legacy dictionary ${word} marks and review remain visible through the current teaching word without rewriting facts`,async()=>{
 const metadata=JSON.parse(fs.readFileSync(path.join(root,'content/dictionary-metadata.json'),'utf8'));
 const dictionary=JSON.parse(fs.readFileSync(path.join(root,'public/dictionaries',metadata.file),'utf8')).entries;
 const legacy=dictionary.find(entry=>entry.word===word);assert.ok(legacy);assert.match(legacy.id,/^dict-[a-f0-9]{20}$/);
 const original=[{id:'legacy-mark-'+word,wordId:legacy.id,type:'mark',starred:true,revision:7,createdAt:'2026-01-01T00:00:00.000Z'},
  {id:'legacy-review-'+word,wordId:legacy.id,type:'review',grade:'again',createdAt:'2026-01-01T00:00:01.000Z'}];
 const before=JSON.stringify(original),h=harness({entries:[legacy],initialEvents:original});h.render();h.click('我的生词');h.search(word);await tick();h.render();h.render();
 const row=nodes(h.tree,node=>node.type==='button'&&node.props.className==='word-open'&&textOf(node).startsWith(word))[0];
 assert.ok(row,'The legacy mark must remain represented by the visible current '+word+' row');
 row.props.onClick();h.render();assert.ok(nodes(h.tree,node=>node.type==='button'&&textOf(node).trim()==='已加入生词本').length);
 assert.equal(JSON.stringify(h.events),before,'Projection never migrates or rewrites stored events');
 h.click('到期复习');h.search(word);await tick();h.render();
 assert.ok(nodes(h.tree,node=>node.props?.className==='word-open'&&textOf(node).startsWith(word)).length,'Old review due state remains visible');
 assert.equal(JSON.stringify(h.events),before);h.unmount();
});


test('due review opens the original due queue only after the saved dictionary word resolves',async()=>{
 let resolve;const loadPromise=new Promise(done=>{resolve=done;}),initialEvents=[{id:'due-original',wordId:sourceEntry.id,type:'review',grade:'again',createdAt:'2026-01-01T00:00:00.000Z'}];let returned=0;
 const h=harness({loadPromise,initialEvents,componentProps:{initialFilter:'due',autoStartDue:true,onBack(){returned++;}}});h.render();h.render();
 assert.equal(nodes(h.tree,n=>n.props?.className==='word-flashcard panel').length,0,'Do not invent an empty queue before the original entry resolves');assert.equal(h.events.length,1);
 resolve({entries:[sourceEntry]});await tick();h.render();h.render();assert.match(textOf(h.tree),/词卡自测 · 1 \/ 1/);assert.match(textOf(h.tree),/foobarquux/);assert.equal(h.events.length,1,'Opening a queue does not write a review');
 h.click('查看释义与例句');h.click('记住了');assert.equal(h.events.length,2);assert.match(textOf(h.tree),/这一组，复习完成/);h.click('返回复习');assert.equal(returned,1);h.unmount();
});
test('missing due words stay visible as unresolved and never create a partial automatic queue',async()=>{
 const missing={id:'due-missing',wordId:'missing-saved-id',type:'review',grade:'again',createdAt:'2026-01-01T00:00:00.000Z'},h=harness({entries:[],initialEvents:[missing],componentProps:{initialFilter:'due',autoStartDue:true,onBack(){}}});
 h.render();await tick();h.render();h.render();assert.match(textOf(h.tree),/到期词条暂未能定位/);assert.equal(nodes(h.tree,n=>n.props?.className==='word-flashcard panel').length,0);assert.equal(h.events.length,1);h.unmount();
});


test('empty due range never creates an automatic review or learning event',()=>{
 const h=harness({initialEvents:[],componentProps:{initialFilter:'due',autoStartDue:true,onBack(){}}});h.render();h.render();
 assert.equal(nodes(h.tree,n=>n.props?.className==='word-flashcard panel').length,0);assert.equal(h.events.length,0);h.unmount();
});
