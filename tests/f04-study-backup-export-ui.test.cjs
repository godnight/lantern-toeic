'use strict';

// Run with LANTERN_REVIEW_ROOT=<site> node --test <this file>.
// Actual StudyWorkspace + study-backup/model + pure navigation components execute.
// Browser I/O, useStudy and unrelated business children are explicitly simulated.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');

const root=path.resolve(process.env.LANTERN_REVIEW_ROOT||path.resolve(__dirname,'..'));
const ts = require(path.join(root, 'node_modules/typescript'));
const genericError = '备份暂时无法生成，当前记录未改。';
const successMessage = '学习记录备份已生成，请确认文件已保存。';
const entries = [
  {name:'resources', label:'导出学习记录', route:['设置','数据管理']},
  {name:'backups', label:'导出学习记录', route:['设置','数据管理']},
];

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const code = ts.transpileModule(source, {fileName:file,compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX,
  }}).outputText;
  vm.runInNewContext(code, {exports, require(name) {
    if(!Object.hasOwn(imports,name))return require('./helpers/actual-source-loader.cjs').createSourceLoader({permitLearningAccess:true,root,imports,globals:globals}).resolve(name,file);
    return imports[name];
  }, Date, Intl, Map, Set, structuredClone, crypto:{randomUUID}, Blob, URL,
  URLSearchParams, AbortController, ...globals}, {filename:file});
  return exports;
}

const model = load('lib/study-model.ts');
const backup = load('lib/study-backup.ts', {
  './study-model':model, zod:require(path.join(root,'node_modules/zod')),
});
const plain = value => JSON.parse(JSON.stringify(value));
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
function fixture(kind = 'valid') {
  const data = structuredClone(model.EMPTY_DATA);
  Object.assign(data.profile, {name:'F04 synthetic learner', examDate:'2026-10-31', onboarded:true});
  data.attempts.push({id:'10000000-0000-4000-8000-000000000001',qid:'synthetic-q',choice:0,
    correct:true,createdAt:'2026-10-15T10:00:00.000Z',seconds:8,mode:'first'});
  data.checkins.push({id:'20000000-0000-4000-8000-000000000002',date:'2026-10-15',
    minutes:5,load:'刚好',note:'synthetic note',createdAt:'2026-10-15T10:01:00.000Z'});
  data.recordings.push({id:'30000000-0000-4000-8000-000000000003',promptId:'synthetic-p',
    title:'metadata only',createdAt:'2026-10-15T10:02:00.000Z',duration:0.12,mime:'audio/webm',uploaded:false});
  if (kind === 'profile') data.profile.examDate = '2026-02-30';
  if (kind === 'checkin') data.checkins[0].date = '2026-02-30';
  return deepFreeze(data);
}
function nodes(tree, predicate) {
  const queue = [tree], result = [];
  while (queue.length) {
    const node = queue.shift();
    if (!node) continue;
    if (Array.isArray(node)) {queue.push(...node);continue;}
    if (typeof node === 'object') {
      if (predicate(node)) result.push(node);
      queue.push(node.props?.children);
    }
  }
  return result;
}
function textOf(value) {
  if (value == null || typeof value === 'boolean') return '';
  if (Array.isArray(value)) return value.map(textOf).join('');
  return typeof value === 'object' ? textOf(value.props?.children) : String(value);
}

function workspace(data, {failDownload = false, planState} = {}) {
  let slots = [], cursor = 0, effects = [], tree, sequence = 0;
  const same = (a,b) => a && b && a.length === b.length && a.every((v,i)=>Object.is(v,b[i]));
  const react = {
    ...require('./helpers/default-context-hooks.cjs').defaultContextHooks(root), useMemo: create => create(),
    useState(initial) {const i=cursor++;if (!(i in slots)) slots[i]=typeof initial==='function'?initial():initial;
      return [slots[i], value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},
    useRef(initial) {const i=cursor++;if (!(i in slots)) slots[i]={current:initial};return slots[i];},
    useCallback(fn,deps) {const i=cursor++;if (!slots[i]||!same(slots[i].deps,deps))slots[i]={value:fn,deps};return slots[i].value;},
    useEffect(fn,deps) {const i=cursor++;if (!slots[i]||!same(slots[i].deps,deps)) {
      const old=slots[i];slots[i]={deps};effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}},
  };
  react.useLayoutEffect=react.useEffect;
  const messages = {success:[],error:[]}, events = [], downloads = [], blobs = new Map();
  const storage = new Map([['f04-synthetic-study', JSON.stringify({data})],['f04-unrelated','keep-exact']]);
  const before = {data:JSON.stringify(data), storage:JSON.stringify([...storage])};
  const localStorage = {
    getItem:key=>storage.get(key)??null, key:i=>[...storage.keys()][i]??null,
    get length(){return storage.size;},
    setItem(key,value){events.push(['storage-write',key]);storage.set(key,String(value));},
    removeItem(key){events.push(['storage-remove',key]);storage.delete(key);},
    clear(){events.push(['storage-clear']);storage.clear();},
  };
  const toast = Object.assign(()=>{}, {
    success:message=>messages.success.push(message), error:message=>messages.error.push(message),
    message:message=>messages.error.push(message),
  });
  class SyntheticURL extends URL {
    static createObjectURL(blob) {
      events.push(['create-object-url']);
      if (failDownload) throw Error('synthetic download failure');
      const url=`blob:f04-synthetic-${++sequence}`;blobs.set(url,blob);return url;
    }
    static revokeObjectURL(url){events.push(['revoke-object-url',url]);}
  }
  const document = {
    documentElement:{dataset:{},style:{setProperty(){}}},body:{dataset:{},style:{}},hidden:false,addEventListener(){},removeEventListener(){},
    querySelector:()=>null,querySelectorAll:()=>[],
    createElement(tag) {
      assert.equal(tag,'a','Only the real saveFile download anchor is permitted.');
      return {href:'',download:'',click(){downloads.push({name:this.download,blob:blobs.get(this.href)});}};
    },
  };
  const browser = {document,localStorage,URL:SyntheticURL,
    window:{location:{search:'',origin:'https://f04.invalid'},scrollY:0,matchMedia:()=>({matches:false,addEventListener(){},removeEventListener(){}}),
      history:{state:null,pushState(value){this.state=value;},replaceState(value){this.state=value;}},
      addEventListener(){},removeEventListener(){},scrollTo(){}},
    navigator:{onLine:false},setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},
    requestAnimationFrame:fn=>fn(),HTMLElement:class {},fetch(){throw Error('No network allowed in F04 synthetic UI tests');},
  };
  const pure = new Set(), jsx = (type,props,key)=>(pure.has(type)||type?.name==='SettingsRow')?type(props):({type,props,key});
  const runtime = {jsx,jsxs:jsx,Fragment:'fragment'};
  const stubs = new Proxy({}, {get:(_,name)=>String(name)});
  const theme = load('lib/ui-theme.ts', {}, browser);
  const themeUi = load('app/learn/ui-theme.tsx', {
    react,'react/jsx-runtime':runtime,'lucide-react':stubs,'@/lib/ui-theme':theme,
  }, browser);
  Object.values(themeUi).filter(value=>typeof value==='function'&&value!==themeUi.ThemeScene).forEach(value=>pure.add(value));
  const shell = load('app/learn/workspace-shell.tsx', {
    react,'react/jsx-runtime':runtime,'lucide-react':stubs,'./ui-theme':themeUi,
  }, browser);
  Object.values(shell).filter(value=>typeof value==='function').forEach(value=>pure.add(value));
  const mutation = name => (...args)=>{events.push(['study-mutation',name,args]);throw Error(`Unexpected study mutation: ${name}`);};
  const api = {data,ready:true,recordsReadable:true,sync:'local',issues:[],remoteReadState:'confirmed',
    profileSetup:'confirmed',timezoneSource:'profile',
    ...Object.fromEntries(['syncNow','recheckSession','retryIssue','skipProfileSetup','saveProfile','saveTheme',
      'addAttempt','addCheckin','addRecording'].map(name=>[name,mutation(name)])),
    readAttempt:async()=>null,readCheckin:async()=>null,recordingUrl:async()=>{throw Error('No recording reads allowed');},
  };
  const personal=load('app/learn/personal-settings.tsx',{react,'react/jsx-runtime':runtime,'lucide-react':stubs,'@/lib/ui-theme':theme,'./ui-theme':themeUi,'./legal-pages':{PublicInfoLinks:'PublicInfoLinks'}},browser);Object.values(personal).filter(value=>typeof value==='function').forEach(value=>pure.add(value));
  const imports = {
    './learn/personal-settings':personal,'./account/account-form':{default:'AccountForm'},'./learn/legal-pages':{PublicInfoLinks:'PublicInfoLinks'},'./legal-pages':{PublicInfoLinks:'PublicInfoLinks'},
    react,'react/jsx-runtime':runtime,'lucide-react':stubs,sonner:{toast},
    '@/lib/use-study':{useStudy:()=>api},'@/lib/study-model':model,'@/lib/study-backup':backup,
    '@/lib/native-host':{registerNativeBack:()=>()=>{}},'@/lib/ui-theme':theme,
    '@/lib/speaking-recovery':{getSpeakingRecovery:()=>null,hasSpeakingRecovery:()=>false,
      retainSpeakingRecovery(){},releaseSpeakingRecovery(){},subscribeSpeakingRecovery:()=>()=>{}},
    './learn/recording-player':{RecordingPlayer:'RecordingPlayer'},
    '@/lib/recording-media-diagnostics':{recordingMediaTrace(){}},
    '@/lib/lesson-audio':{prepareProductLessonAudio:async()=>undefined,stopLessonAudio(){}},
    './learn/workspace-shell':shell,'./learn/ui-theme':themeUi,
    './learn/exam-collection':{default:'ExamCollection'},'./learn/resource-library':{default:'ResourceLibrary'},
    './learn/practice':{default:'Practice'},'./learn/speaking':{default:'SpeakingRoom',
      SpeakingTaskCatalog:'SpeakingTaskCatalog',SpeakingRecordingHistory:'SpeakingRecordingHistory'},
    './learn/vocabulary-library':{default:'VocabularyLibrary',VocabularyEntry:'VocabularyEntry',VocabularyReviewSummary:'VocabularyReviewSummary'},
    './learn/mock-exam':{default:'MockExam'},
    './learn/account-center':{FirstVisit:'FirstVisit',AccountCenter:'AccountCenter',SaveAndSync:'SaveAndSync',AboutProject:'AboutProject'},
  };
  for (const file of ['content/questions.json','content/speaking.json','public/build-identity.json','release-manifest.json']) {
    imports['@/'+file]={default:JSON.parse(fs.readFileSync(path.join(root,file),'utf8'))};
  }
  for (const name of ['dialog','tabs','select','radio-group','progress','sonner'])imports['@/components/ui/'+name]=stubs;
  const selection=load('lib/practice-selection.ts',{'./study-model':model},browser);
  Object.assign(imports,require(path.join(root,'tests/helpers/phase2-shell-fixture.cjs')).workflowShellFixture(react,selection));
  Object.assign(imports,require('./helpers/prepared-workspace-fixture.cjs').preparedWorkspaceImports(root));
  if (planState) {
    const permit=()=>planState.allowed;
    imports['@/lib/learning-access']={useLearningAccess:()=>permit};
    imports['@/lib/use-study']={useStudy:()=>({...api,recordsReadable:planState.readable})};
    imports['@/lib/use-vocabulary']={useVocabulary:()=>planState.legacy};
    imports['@/lib/use-vocabulary-workflow']={useVocabularyWorkflow:()=>planState.workflow};
    browser.window.location.reload=()=>planState.retries.push('study');
  }
 const app=load('app/study-workspace.tsx',imports,browser);
  function render(){cursor=0;tree=app.StudyWorkspace({owner:null,nativeMode:true});const pending=effects;effects=[];pending.forEach(run=>run());return tree;}
  function button(label){const found=nodes(tree,node=>node.type==='button'&&(textOf(node)===label||label==='我的'&&node.props['aria-label']==='打开个人信息与设置'))[0];assert.ok(found,`Missing real UI button: ${label}`);return found;}
  function preserved(){assert.equal(JSON.stringify(data),before.data,'Input study data changed.');
    assert.equal(JSON.stringify([...storage]),before.storage,'Synthetic storage changed.');
    assert.equal(events.some(([event])=>event.startsWith('storage-')||event==='study-mutation'),false,'Export invoked a persistence mutation.');}
  render();render();
  return {messages,events,downloads,button,render,preserved,
    async click(label){const selected=button(label);assert.notEqual(selected.props.disabled,true,`${label} unexpectedly disabled`);
      assert.equal(typeof selected.props.onClick,'function',`${label} is not wired`);await selected.props.onClick();render();},
    async open(entry){for(const label of entry.route)await this.click(label);button(entry.label);},
  };
}

function planReadFixture() {
  const retries=[];
  return {allowed:true,readable:true,retries,
    legacy:{ready:true,error:'',events:[],retry:()=>retries.push('legacy')},
    workflow:{ready:false,refreshing:false,error:'',projection:null,activeSession:null,refresh:()=>retries.push('workflow')}};
}
const savedPlan={plan:{bookId:'general-base-1.2',dailyNew:100,goal:1000,weekdays:[1,2]},
  counts:{remaining:1000},daily:{newDone:0,newRemaining:100,reviewRemaining:0}};
test('Settings and data management: pending and refreshing plans never export an unconfirmed snapshot',async()=>{
  const state=planReadFixture(),ui=workspace(fixture(),{planState:state});
  await ui.click('设置');
  assert.match(textOf(ui.render()),/学习计划读取中…/);
  assert.doesNotMatch(textOf(ui.render()),/尚未设定/);
  await ui.click('数据管理');
  const exportLabel='导出计划文本';
  function assertPending(){
    const page=textOf(ui.render());
    assert.match(page,/正在读取单词计划…/);assert.doesNotMatch(page,/暂无计划/);
    const button=ui.button(exportLabel);
    assert.equal(button.props.disabled,true);
    button.props.onClick();
    assert.equal(ui.downloads.length,0);
  }
  assertPending();
  state.workflow.ready=true;
  assertPending();
  Object.assign(state.workflow,{projection:savedPlan,refreshing:true});
  assertPending();
  state.workflow.refreshing=false;
  assert.match(textOf(ui.render()),/可阅读，不用于恢复/);
  const action=ui.button(exportLabel).props.onClick;
  await ui.click(exportLabel);
  assert.equal(ui.downloads.length,1);
  assert.match(await ui.downloads[0].blob.text(),/每日新词：100/);
  state.allowed=false;
  action();
  assert.equal(ui.downloads.length,1);
  ui.preserved();
});
test('Settings and data management: only a readable empty plan can be described as empty',async()=>{
  const state=planReadFixture(),ui=workspace(fixture(),{planState:state});
  await ui.click('设置');
  Object.assign(state.workflow,{ready:true,projection:savedPlan});
  assert.match(textOf(ui.render()),/学习计划每天 100 词/);
  state.workflow.projection={...savedPlan,plan:null};
  state.workflow.refreshing=true;
  assert.match(textOf(ui.render()),/学习计划读取中…/);
  state.workflow.refreshing=false;
  assert.match(textOf(ui.render()),/学习计划尚未设定/);
  await ui.click('数据管理');
  assert.match(textOf(ui.render()),/暂无计划/);
  assert.equal(ui.button('导出计划文本').props.disabled,true);
  ui.preserved();
});
test('Settings and data management: failed reads hide stale data and retry the failed layer only',async()=>{
  const state=planReadFixture(),ui=workspace(fixture(),{planState:state});
  await ui.click('设置');
  Object.assign(state.workflow,{ready:true,projection:savedPlan,error:'unreadable'});
  state.legacy.error='unreadable';
  state.readable=false;
  assert.match(textOf(ui.render()),/学习计划暂时无法读取/);
  await ui.click('数据管理');
  for (const [scope,label] of [['study','学习记录'],['legacy','词库记录'],['workflow','单词计划']]) {
    const page=textOf(ui.render());
    assert.ok(page.includes(label+'暂时无法读取'));
    assert.doesNotMatch(page,/暂无计划|每天 100 词/);
    assert.equal(ui.button('导出计划文本').props.disabled,true);
    ui.button('导出计划文本').props.onClick();
    await ui.click('重新读取计划');
    assert.deepEqual(state.retries.splice(0),[scope]);
    if(scope==='study')state.readable=true;
    if(scope==='legacy')state.legacy.error='';
  }
  state.allowed=false;
  await ui.click('重新读取计划');
  assert.deepEqual(state.retries,[]);
  assert.equal(ui.downloads.length,0);
  ui.preserved();
});

for (const entry of entries) {
  test(`F04 ${entry.name}: valid export is strict-readable, successful, and read-only`,async()=>{
    const data=fixture(),ui=workspace(data);await ui.open(entry);await ui.click(entry.label);
    assert.equal(ui.downloads.length,1);assert.equal(ui.downloads[0].name,'lantern-my-study-records.json');
    const raw=await ui.downloads[0].blob.text(),decoded=JSON.parse(raw);
    assert.equal(decoded.audioIncluded,false);assert.equal(decoded.version,'2.0.0');
    assert.ok(Number.isFinite(Date.parse(decoded.exportedAt)),'Export must retain an ISO timestamp.');
    assert.deepEqual(plain(backup.parseStudyBackup(raw)),plain(data),'The actual strict reader must accept all exported study facts.');
    assert.deepEqual(ui.messages.success,[successMessage]);assert.deepEqual(ui.messages.error,[]);ui.preserved();
  });
  for (const kind of ['profile','checkin']) {
    test(`F04 ${entry.name}: legacy invalid ${kind} date shows its specific error and never downloads`,async()=>{
      const data=fixture(kind),ui=workspace(data);await ui.open(entry);
      await assert.doesNotReject(()=>ui.click(entry.label),'UI must catch date errors rather than leak an event-handler exception.');
      assert.equal(ui.downloads.length,0,'Invalid dates must not generate a backup download.');
      assert.equal(ui.events.some(([event])=>event==='create-object-url'),false,'saveFile was reached for invalid data.');
      assert.deepEqual(ui.messages.success,[]);assert.equal(ui.messages.error.length,1);
      assert.equal(typeof backup.StudyBackupDateError,'function','Actual backup module must expose the typed date error.');
      let expected;try{backup.createStudyBackup(data);}catch(error){expected=error;}
      assert.ok(expected instanceof backup.StudyBackupDateError,'Actual backup module must reject the invalid date.');
      assert.ok(expected.message&&expected.message!==genericError,'Date error must be specific.');
      assert.equal(ui.messages.error[0],expected.message,'UI must surface the actual typed date error message.');ui.preserved();
    });
  }
  test(`F04 ${entry.name}: generic download failure keeps the existing fallback and never reports success`,async()=>{
    const data=fixture(),ui=workspace(data,{failDownload:true});await ui.open(entry);
    await assert.doesNotReject(()=>ui.click(entry.label));
    assert.equal(ui.events.filter(([event])=>event==='create-object-url').length,1,'Real saveFile path must be exercised.');
    assert.equal(ui.downloads.length,0);assert.deepEqual(ui.messages.success,[]);
    assert.deepEqual(ui.messages.error,[genericError]);ui.preserved();
  });
}
