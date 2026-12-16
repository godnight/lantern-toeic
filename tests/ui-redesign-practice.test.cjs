// Executes shipped Practice TSX and study-model; React hooks, widgets, clock and Native Back
// are simulated. No browser, learner storage, media, API or device acceptance is claimed.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const root = process.env.LANTERN_REVIEW_ROOT || path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));

function load(file, imports, globals = {}) {
 imports={...require('./helpers/prepared-workspace-fixture.cjs').preparedWorkspaceImports(root),...imports};const fallback=require('./helpers/actual-source-loader.cjs').createSourceLoader({root,imports,globals,permitLearningAccess:true});
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file==='app/learn/practice.tsx' && process.env.LANTERN_PRACTICE_COMPONENT ? process.env.LANTERN_PRACTICE_COMPONENT : path.join(root, file), 'utf8'), {
    fileName:file,compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}
  }).outputText;
  vm.runInNewContext(code, {exports, require(name) {
    if(!Object.hasOwn(imports,name))return fallback.resolve(name,file);
    return imports[name];
  }, Date, Map, Set, TextEncoder, structuredClone, crypto: webcrypto, ...globals}, {filename: file});
  return exports;
}

function nodes(tree, predicate) {
  const found = [], todo = [tree];
  while (todo.length) {
    const node = todo.shift();
    if (node == null || typeof node === 'boolean') continue;
    if (Array.isArray(node)) {todo.push(...node); continue;}
    if (typeof node === 'object') {
      // Closed widget portals are not rendered. Do not mistake their controls for visible UI.
      if (node.type === 'Dialog' && node.props.open === false) continue;
      if (predicate(node)) found.push(node);
      todo.push(node.props?.children);
    }
  }
  return found;
}
function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return Array.isArray(node) ? node.map(textOf).join('') : textOf(node.props?.children);
}

function harness({attempts = [], outcomes = [true], queue, browser, lookup = false, durable, onContinue} = {}) {
  let now = Date.parse('2026-10-13T09:00:00Z'), slots = [], cursor = 0, effects = [], tree;
  let closed = 0,activeSource=null,catalogPhase='idle'; const finishes = [], calls = [], saved = [], lookups = [], backs = new Map();
  class Clock extends Date {
    constructor(...args) {super(...(args.length ? args : [now]));}
    static now() {return now;}
  }
  const model = load('lib/study-model.ts', {}, {Date: Clock});
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial) {const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => slots[i] = typeof value === 'function' ? value(slots[i]) : value];},
    useRef(initial) {const i = cursor++; if (!(i in slots)) slots[i] = {current: initial}; return slots[i];},
    useEffect(fn, deps) {const i = cursor++; if (!slots[i] || !same(slots[i].deps, deps)) {const old = slots[i]; slots[i] = {deps,setup:fn}; effects.push(() => {old?.cleanup?.(); slots[i].cleanup = fn();});}}
  };
  react.useLayoutEffect=react.useEffect;
  const jsx = (type, props, key) => typeof type==='function'&&['PracticeFrame','AiMarkedImage'].includes(type.name)?type(props):({type, props, key});
  const stubs = new Proxy({}, {get: (_, name) => String(name)});
  const imports = {
    react, 'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'}, 'lucide-react': stubs,
    sonner: {toast: {error(){}}}, '@/lib/study-model': model,
    '@/lib/lesson-audio': {bundledLessonAudio: () => activeSource?'/fixture.mp3':null,bundledLessonSource:()=>activeSource,productLessonAudioState:()=>({phase:catalogPhase}),stopLessonAudio(){},createBundledPlayback: () => null},
    '@/lib/explicit-bundled-playback': {createExplicitBundledPlayback: () => { assert.fail('Unexpected media activation in Practice persistence fixture'); }},
    '@/lib/native-host': {subscribeNativeState:()=>()=>{},registerNativeBack(fn, priority) {backs.set(priority, fn); return () => backs.delete(priority);}}
  };
  for (const widget of ['dialog', 'tabs', 'radio-group', 'select', 'progress']) imports['@/components/ui/' + widget] = stubs;
  const canonical=load('lib/domain-command.ts',{}),training=load('lib/practice-training.ts',{'./domain-command':canonical});
  const draft=load('lib/practice-training-draft.ts',{'./practice-training':training,'./study-model':model});
  const window=browser?.window||{speechSynthesis:{cancel(){}},addEventListener(){},removeEventListener(){}};
  const globals={Date:Clock,window,setTimeout:browser?.setTimeout||setTimeout,clearTimeout:browser?.clearTimeout||clearTimeout};
  const hook=load('app/learn/use-practice-training.ts',{react,'@/lib/practice-training-draft':draft},globals);
  imports['@/lib/domain-command']=canonical;imports['@/lib/practice-training']=training;imports['./use-practice-training']=hook;
  const Practice=load('app/learn/practice.tsx',imports,globals).default;
  const questions = queue || [
    {id:'review-fixture-one', part:1, title:'Original picture', prompt:'Which scene is described?', options:['A fixture answer','B fixture answer','C fixture answer','D fixture answer'], correctIndex:1, explanation:'Original explanation fixture', evidence:'Evidence fixture', skill:'图片信息', difficulty:'起步', image:'/review-fixture-picture.svg', transcript:'The woman is opening a box.'},
    {id:'review-fixture-two', part:7, title:'Original reading', prompt:'When will the work start?', options:['At eight.','At nine.','At ten.','At noon.'], correctIndex:0, explanation:'Second explanation fixture', evidence:'At eight.', skill:'阅读依据', difficulty:'起步', passage:'Original long material fixture. '.repeat(30)}
  ];
  const props = {queue: questions, attempts, durable, onContinue, lookupActive:false, onLookup:lookup?term=>{lookups.push(term);props.lookupActive=true;}:undefined, onAttempt(a) {calls.push(structuredClone(a)); const ok = outcomes[Math.min(calls.length - 1, outcomes.length - 1)]; if (ok) saved.push(structuredClone(a)); return ok;}, onClose(){closed++;}, onFinish(minutes){finishes.push(minutes);}};
  const render = () => {cursor = 0; tree = Practice(props); const pending = effects; effects = []; pending.forEach(fn => fn()); return tree;};
  const one = predicate => {const matches = nodes(tree, predicate); assert.equal(matches.length, 1, 'Expected exactly one matching control'); return matches[0];};
  const button = label => one(n => n.type === 'button' && (n.props['aria-label'] === label || textOf(n) === label));
  const click = label => {const control = button(label); assert.ok(!control.props.disabled, 'Disabled control: ' + label); control.props.onClick(); return render();};
  const choose = value => {const radio = one(n => n.type === 'RadioGroup'); assert.ok(!radio.props.disabled); radio.props.onValueChange(String(value)); return render();};
  const nativeBack = () => {assert.deepEqual([...backs.keys()], [10]); assert.equal(backs.get(10)(), true); return render();};
  render();
  return {render, one, button, click, choose, nativeBack, durable(value){props.durable=value;return render();}, scope(value){props.mediaScope=value;return render();}, source(value){activeSource=value;}, catalog(value){catalogPhase=value;}, calls, saved, finishes, lookups, lookupActive(value){props.lookupActive=value;return render();}, nativeResult(){const handled=backs.get(10)();render();return handled;}, strictReplay(){const active=slots.filter(slot=>slot?.setup);active.forEach(slot=>{slot.cleanup?.();slot.cleanup=undefined;});active.forEach(slot=>{slot.cleanup=slot.setup();});return render();}, get tree(){return tree;}, get closed(){return closed;}, advance(ms){now += ms;}, dismissMain(){const page=nodes(tree,n=>n.props?.className==='listening-practice-header')[0];if(page){const close=nodes(page,n=>n.type==='button'&&textOf(n)==='返回')[0];close.props.onClick();}else one(n => n.type === 'Dialog' && n.props.open && nodes(n, x => x.props?.className === 'practice-dialog').length).props.onOpenChange(false); return render();}, unmount(){slots.forEach(slot => slot?.cleanup?.()); assert.equal(backs.size, 0);}};
}

function bodyAvailability(h,generation,state){
 const player=h.one(n=>typeof n.type==='function'&&n.type.name==='SpeechPlayer'&&n.props.onAvailability);
 const p=player.props,selector={assetKey:p.audioKey,materialId:p.materialId,segmentId:p.segmentId,voiceProfileId:p.voiceProfileId,contextHash:p.contextHash};
 const sourceId='missing:'+load('lib/domain-command.ts',{}).canonicalHash(p.text+JSON.stringify(selector));
 p.onAvailability({sourceId,generation,state});h.render();return player.props.onAvailability;
}

test('confidence is optional, frozen with the answer, and resets on the next question',()=>{
 const h=harness({outcomes:[false,true,true]});h.choose(1);
 const control=()=>h.one(n=>n.type==='input'&&n.props.type==='checkbox');
 assert.equal(control().props.checked,false);control().props.onChange({target:{checked:true}});h.render();
 h.click('确认答案');assert.equal(h.calls[0].confidence,'uncertain');assert.equal(control().props.disabled,true);
 h.click('重试保存答案');assert.equal(h.saved.length,1);assert.equal(h.saved[0].id,h.calls[0].id);assert.equal(h.saved[0].confidence,'uncertain');
 h.click('下一题');assert.equal(control().props.checked,false);h.choose(0);h.click('确认答案');assert.equal(h.saved[1].confidence,'certain');assert.notEqual(h.saved[1].contentHash,h.saved[0].contentHash);h.unmount();
});
test('saving and reopening an unanswered durable session restores the choice and confidence without an attempt',async()=>{
 const q={id:'draft-one',part:5,title:'Reading',prompt:'Choose',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'read',difficulty:'basic'},training=load('lib/practice-training.ts',{}),writes=[];
 const state={cursor:0,choice:null,submitted:false,finished:false,correct:0,busy:false,training:training.initialPracticeTraining([q],0),steps:[{choice:null,status:'unanswered'}],updateTraining:async value=>{writes.push(structuredClone(value));return {status:'updated',sessionId:'s',revision:writes.length+1};},submit:async()=>true,next:async()=>true};
 const first=harness({queue:[q],durable:state});first.choose(1);first.one(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});first.render();first.dismissMain();first.click('保存并返回');await new Promise(setImmediate);first.render();assert.equal(first.closed,1);assert.equal(first.calls.length,0);assert.equal(writes.length,1);assert.equal(writes[0].training.answerDraft.choice,1);assert.equal(writes[0].training.answerDraft.confidence,'uncertain');first.unmount();
 const second=harness({queue:[q],durable:{...state,training:writes[0].training}});assert.equal(second.one(n=>n.type==='RadioGroup').props.value,'1');assert.equal(second.one(n=>n.type==='input'&&n.props.type==='checkbox').props.checked,true);assert.equal(second.calls.length,0);second.unmount();
});
test('same session identity in separate owner mounts displays only its own draft, while a same-owner rerender retains it',()=>{
 const q={id:'same-owner-draft',part:5,title:'Reading',prompt:'Choose',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'read',difficulty:'basic'},training=load('lib/practice-training.ts',{}),model=load('lib/study-model.ts',{}),hash=model.questionContentHash(q);
 const state=choice=>{const value=training.initialPracticeTraining([q],0);value.answerDraft={qid:q.id,contentHash:hash,choice,confidence:choice===1?'uncertain':'certain'};return {cursor:0,choice:null,submitted:false,finished:false,correct:0,busy:false,training:value,steps:[{choice:null,status:'unanswered'}],submit:async()=>true,next:async()=>true};};
 const alice=harness({queue:[q],durable:state(1)});alice.scope('alice:same-session');assert.equal(alice.one(n=>n.type==='RadioGroup').props.value,'1');alice.render();assert.equal(alice.one(n=>n.type==='input'&&n.props.type==='checkbox').props.checked,true);alice.unmount();
 const bob=harness({queue:[q],durable:state(2)});bob.scope('bob:same-session');assert.equal(bob.one(n=>n.type==='RadioGroup').props.value,'2');assert.equal(bob.one(n=>n.type==='input'&&n.props.type==='checkbox').props.checked,false);bob.unmount();
 const returned=harness({queue:[q],durable:state(1)});assert.equal(returned.one(n=>n.type==='RadioGroup').props.value,'1');assert.equal(returned.one(n=>n.type==='input'&&n.props.type==='checkbox').props.checked,true);returned.unmount();
});
test('a media failure during draft flush preserves the selection and never calls submit',async()=>{
 const q={id:'draft-audio',part:2,title:'Listen',prompt:'Choose',audioText:'Ready?',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'listen',difficulty:'basic'},training=load('lib/practice-training.ts',{});let release,submits=0;
 const state={cursor:0,choice:null,submitted:false,finished:false,correct:0,busy:false,training:training.initialPracticeTraining([q],0),steps:[{choice:null,status:'unanswered'}],updateTraining:()=>new Promise(resolve=>{release=resolve;}),submit:async()=>{submits++;return true;},next:async()=>true};
 const h=harness({queue:[q],durable:state});h.choose(1);h.click('确认答案');assert.equal(typeof release,'function');bodyAvailability(h,90,'observe');bodyAvailability(h,90,'failed');release({status:'updated',sessionId:'s',revision:1});await new Promise(setImmediate);h.render();assert.equal(submits,0);assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'1');assert.equal(h.button('确认答案').props.disabled,true);h.unmount();
});
test('pagehide drains the local non-scoring answer draft immediately',async()=>{
 const q={id:'draft-home',part:5,title:'Reading',prompt:'Choose',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'read',difficulty:'basic'},training=load('lib/practice-training.ts',{}),writes=[],browser=browserHarness();
 const state={cursor:0,choice:null,submitted:false,finished:false,correct:0,busy:false,training:training.initialPracticeTraining([q],0),steps:[{choice:null,status:'unanswered'}],updateTraining:async value=>{writes.push(structuredClone(value));return {status:'updated',sessionId:'s',revision:1};},submit:async()=>true,next:async()=>true};
 const h=harness({queue:[q],durable:state,browser});h.choose(2);h.one(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();browser.dispatch('pagehide');await new Promise(setImmediate);assert.equal(writes.length,1);assert.equal(writes[0].training.answerDraft.choice,2);assert.equal(writes[0].training.answerDraft.confidence,'uncertain');assert.equal(h.calls.length,0);h.unmount();
});
test('a prepared answer retries without depending on a failing draft write or later media error',()=>{
 const q={id:'draft-prepared',part:2,title:'Listen',prompt:'Choose',audioText:'Ready?',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'listen',difficulty:'basic'},training=load('lib/practice-training.ts',{});let writes=0,submitted;
 const value=training.initialPracticeTraining([q],0);value.answerDraft={qid:q.id,contentHash:load('lib/study-model.ts',{}).questionContentHash(q),choice:1,confidence:'uncertain'};
 const state={cursor:0,choice:1,submitted:false,finished:false,correct:0,busy:false,training:value,steps:[{choice:1,status:'pending',confidence:'uncertain'}],updateTraining:async()=>{writes++;return {status:'blocked',reason:'no-storage'};},submit:async(choice,seconds,_permit,confidence)=>{submitted={choice,confidence};return false;},next:async()=>true};
 const h=harness({queue:[q],durable:state});bodyAvailability(h,70,'observe');bodyAvailability(h,70,'failed');assert.equal(h.button('确认答案').props.disabled,false);h.click('确认答案');assert.deepEqual(submitted,{choice:1,confidence:'uncertain'});assert.equal(writes,0);h.unmount();
});

test('failed Part 1 picture blocks new answers until the current retry loads; stale callbacks and choice remain safe',()=>{
 const h=harness();h.choose(1);const old=h.one(n=>n.type==='img'&&n.props.className==='question-image');old.props.onError();h.render();
 assert.equal(h.button('确认答案').props.disabled,true);assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'1');assert.equal(h.calls.length,0);
 h.click('重试加载图片');old.props.onLoad();h.render();assert.equal(h.button('确认答案').props.disabled,true);
 h.one(n=>n.type==='img'&&n.props.className==='question-image').props.onLoad();h.render();assert.equal(h.button('确认答案').props.disabled,false);h.click('确认答案');assert.equal(h.saved.length,1);assert.equal(h.saved[0].choice,1);h.unmount();
});

test('audio failure blocks only a new attempt, retry remains blocked, and stale generations cannot clear it',()=>{
 const q={id:'audio-two',part:2,title:'Listen',prompt:'Choose the answer',audioText:'How are you?',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'listen',difficulty:'basic'};
 const h=harness({queue:[q]});h.choose(0);assert.equal(h.button('确认答案').props.disabled,false);
 bodyAvailability(h,10,'observe');bodyAvailability(h,10,'failed');assert.equal(h.button('确认答案').props.disabled,true);
 bodyAvailability(h,11,'observe');bodyAvailability(h,11,'retrying');bodyAvailability(h,10,'ready');assert.equal(h.button('确认答案').props.disabled,true);
 bodyAvailability(h,11,'ready');assert.equal(h.button('确认答案').props.disabled,false);h.click('确认答案');assert.equal(h.saved.length,1);h.unmount();
});

test('a newly registered audio source updates the current permit even before the parent rerenders',async()=>{
 const q={id:'audio-registry',part:2,title:'Listen',prompt:'Choose',audioText:'Ready?',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'listen',difficulty:'basic'};
 let permit;const state={cursor:0,choice:null,submitted:false,finished:false,correct:0,busy:false,steps:[{choice:null,status:'unanswered'}],submit:async(_choice,_seconds,check)=>{permit=check;return false;},next:async()=>true};
 const h=harness({queue:[q],durable:state});h.choose(0);h.click('确认答案');await new Promise(setImmediate);assert.equal(permit(),true);
 const old=h.one(n=>typeof n.type==='function'&&n.type.name==='SpeechPlayer'&&n.props.onAvailability).props.onAvailability;
 h.source('natural:new-revision');old({sourceId:'natural:new-revision',generation:55,state:'observe'});old({sourceId:'natural:new-revision',generation:55,state:'failed'});
 assert.equal(permit(),false,'the transaction guard sees the newly failed resource before React renders');h.render();assert.equal(h.button('确认答案').props.disabled,true);assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'0');h.unmount();
});

test('a terminal missing catalog remains blocked through source recovery until real audio confirmation',()=>{
 const q={id:'audio-catalog',part:2,title:'Listen',prompt:'Choose',audioText:'Ready?',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'listen',difficulty:'basic'};
 const h=harness({queue:[q]});h.choose(0);const old=bodyAvailability(h,70,'observe');bodyAvailability(h,70,'catalog-failed');assert.equal(h.button('确认答案').props.disabled,true);bodyAvailability(h,70,'catalog-retrying');assert.equal(h.button('确认答案').props.disabled,true);
 h.source('natural:recovered');old({sourceId:'natural:recovered',generation:71,state:'observe'});h.render();assert.equal(h.button('确认答案').props.disabled,true,'metadata recovery alone cannot clear the failure');
 old({sourceId:'natural:recovered',generation:71,state:'retrying'});h.render();assert.equal(h.button('确认答案').props.disabled,true);old({sourceId:'natural:recovered',generation:71,state:'ready'});h.render();assert.equal(h.button('确认答案').props.disabled,false);assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'0');h.unmount();
});
test('the transaction permit sees terminal missing audio before a component effect or rerender',async()=>{
 const q={id:'audio-terminal',part:2,title:'Listen',prompt:'Choose',audioText:'Ready?',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'listen',difficulty:'basic'};
 let permit;const state={cursor:0,choice:null,submitted:false,finished:false,correct:0,busy:false,steps:[{choice:null,status:'unanswered'}],submit:async(_choice,_seconds,check)=>{permit=check;return false;},next:async()=>true};
 const h=harness({queue:[q],durable:state});h.choose(0);h.click('确认答案');await new Promise(setImmediate);h.catalog('loading');assert.equal(permit(),true);h.catalog('error');assert.equal(permit(),false);h.render();assert.equal(h.button('确认答案').props.disabled,true);h.source('ready:source');assert.equal(permit(),true,'an unrelated catalog error cannot block a playable current clip');h.unmount();
});

test('old account media callbacks cannot affect the new scope and prepared answers remain retryable',()=>{
 const q={id:'audio-pending',part:2,title:'Listen',prompt:'Choose',audioText:'Ready?',options:['A','B','C'],correctIndex:0,explanation:'reason',evidence:'evidence',skill:'listen',difficulty:'basic'};
 let submits=0;const state={cursor:0,choice:0,submitted:false,finished:false,correct:0,busy:false,steps:[{choice:0,status:'pending'}],submit:async()=>{submits++;return false;},next:async()=>true};
 const h=harness({queue:[q],durable:state});const old=bodyAvailability(h,20,'observe');bodyAvailability(h,20,'failed');assert.equal(h.button('确认答案').props.disabled,false);
 h.click('确认答案');assert.equal(submits,1);h.scope('other-owner');const player=h.one(n=>typeof n.type==='function'&&n.type.name==='SpeechPlayer'&&n.props.onAvailability),p=player.props,selector={assetKey:p.audioKey,materialId:p.materialId,segmentId:p.segmentId,voiceProfileId:p.voiceProfileId,contextHash:p.contextHash};old({sourceId:'missing:'+load('lib/domain-command.ts',{}).canonicalHash(p.text+JSON.stringify(selector)),generation:20,state:'failed'});h.render();assert.equal(h.button('确认答案').props.disabled,false);h.unmount();
});

test('a failed shared Part 3 body remains blocked when moving to the next question',async()=>{
 const canonical=load('lib/domain-command.ts',{}),training=load('lib/practice-training.ts',{'./domain-command':canonical});
 const queue=lookupQuestions().map(q=>({...q,groupId:'shared-media',part:3,image:undefined,audioText:'The shared announcement.',transcript:'The shared announcement.'}));
 const initial=training.initialPracticeTraining(queue,1);initial.viewIndex=0;
 const state={revision:1,training:initial,steps:[{choice:1,status:'applied'},{choice:null,status:'unanswered'}],cursor:1,choice:null,submitted:false,finished:false,correct:1,busy:false,submit:async()=>true,next:async()=>true,updateTraining:async()=>({status:'updated',sessionId:'s',revision:2})};
 const h=harness({queue,durable:state});const old=bodyAvailability(h,30,'observe');bodyAvailability(h,30,'failed');h.click('查看下一题');await new Promise(resolve=>setImmediate(resolve));h.render();h.choose(0);
 bodyAvailability(h,31,'observe');assert.equal(h.button('确认答案').props.disabled,true);
 const player=h.one(n=>typeof n.type==='function'&&n.type.name==='SpeechPlayer'&&n.props.onAvailability),p=player.props,selector={assetKey:p.audioKey,materialId:p.materialId,segmentId:p.segmentId,voiceProfileId:p.voiceProfileId,contextHash:p.contextHash};
 old({sourceId:'missing:'+canonical.canonicalHash(p.text+JSON.stringify(selector)),generation:30,state:'ready'});h.render();assert.equal(h.button('确认答案').props.disabled,true);
 bodyAvailability(h,31,'ready');assert.equal(h.button('确认答案').props.disabled,false);h.unmount();
});

test('failed save retains the same answer and attempt identity; retry gates feedback and next question', () => {
  const h = harness({outcomes:[false,false,true]}); h.advance(12000); h.choose(1); h.click('确认答案');
  const original = h.calls[0];
  assert.equal(h.one(n => n.type === 'RadioGroup').props.value, '1');
  assert.equal(h.one(n => n.type === 'Progress').props.value, 0);
  assert.match(textOf(h.one(n => n.props?.role === 'alert')), /待保存 B/);
  assert.equal(nodes(h.tree, n => n.props?.className === 'answer-feedback').length, 0);
  assert.equal(nodes(h.tree, n => n.type === 'button' && textOf(n) === '下一题').length, 0);
  assert.equal(h.saved.length, 0);
  h.advance(30000); h.click('重试保存答案'); h.advance(50000); h.click('重试保存答案');
  assert.deepEqual(h.calls, [original, original, original], 'Retry must reuse id, occurrence time, choice and elapsed time');
  assert.equal(h.saved.length, 1);
  assert.equal(h.one(n => n.type === 'RadioGroup').props.disabled, true);
  assert.equal(h.one(n => n.type === 'Progress').props.value, 50);
  assert.match(textOf(h.one(n => n.props?.className === 'answer-feedback')), /判断正确/);
  h.click('下一题');
  assert.match(textOf(h.one(n => n.type === 'DialogDescription')), /2 \/ 2 · 首次作答/);assert.equal(h.saved.length,1);
  assert.equal(h.one(n => n.type === 'RadioGroup').props.value, ''); h.unmount();
});

test('changing an unsaved answer discards only that draft, then creates a fresh attempt', () => {
  const h = harness({outcomes:[false,true]}); h.choose(1); h.click('确认答案'); const failed = h.calls[0];
  h.advance(4000); h.choose(0);
  assert.equal(nodes(h.tree, n => n.props?.role === 'alert').length, 0);
  h.click('确认答案');
  assert.notEqual(h.calls[1].id, failed.id); assert.equal(h.calls[1].choice, 0);
  assert.equal(h.calls[1].correct, false); assert.equal(h.saved.length, 1);
  assert.equal(h.saved[0].id, h.calls[1].id); assert.equal(h.one(n => n.type === 'Progress').props.value, 50); h.unmount();
});

test('submitted count and score advance once per saved question, preserving first versus review mode', () => {
  const prior = {id:'prior',qid:'review-fixture-one',choice:0,correct:false,createdAt:'2026-10-12T08:00:00Z',seconds:10,mode:'first'};
  const attempts = [prior], h = harness({attempts}); h.choose(1); h.click('确认答案');
  assert.equal(h.calls[0].mode, 'review'); h.click('下一题'); h.choose(1); h.click('确认答案');
  assert.equal(h.calls[1].mode, 'first');
  assert.equal(h.one(n => n.type === 'Progress').props.value, 100);
  assert.match(textOf(h.one(n => n.type === 'DialogDescription')), /2 \/ 2 · 首次作答/);assert.equal(h.saved.length,2);
  h.click('完成本组答题');
  assert.match(textOf(h.one(n => n.props?.className === 'session-complete')), /1 \/ 2 题/);
  assert.equal(h.calls.length, 2); assert.deepEqual(attempts, [prior]);
  assert.equal(h.finishes.length, 0, 'Finishing questions must not invent a checkin'); h.unmount();
});

test('Dialog close and Native Back use the exit guard without advancing or losing an unsaved choice', () => {
  const h = harness({outcomes:[false]}); h.choose(1); h.click('确认答案'); h.dismissMain();
  assert.equal(h.closed, 0); assert.match(textOf(h.tree), /暂时退出练习/);
  h.click('继续练习'); h.nativeBack(); assert.equal(h.closed, 0);
  h.nativeBack();
  assert.equal(nodes(h.tree, n => n.type === 'DialogTitle' && textOf(n) === '暂时退出练习？').length, 0);
  assert.equal(h.one(n => n.type === 'RadioGroup').props.value, '1');
  assert.equal(h.one(n => n.type === 'Progress').props.value, 0); assert.equal(h.calls.length, 1); h.unmount();
});

test('Native Back closes the enlarged picture before opening exit confirmation', () => {
  const h = harness(); h.choose(2); h.click('放大本题配图');
  assert.equal(nodes(h.tree, n => n.props?.className === 'practice-image-dialog').length, 1);
  h.nativeBack(); assert.equal(h.closed, 0);
  assert.equal(nodes(h.tree, n => n.props?.className === 'practice-image-dialog').length, 0);
  assert.equal(nodes(h.tree, n => n.type === 'DialogTitle' && textOf(n) === '暂时退出练习？').length, 0);
  assert.equal(h.one(n => n.type === 'RadioGroup').props.value, '2');
  h.nativeBack(); h.click('保存并返回'); assert.equal(h.closed, 1);
  assert.equal(h.calls.length, 0); assert.equal(h.finishes.length, 0); h.unmount();
});

test('explicit exit after a failed save preserves only durable answers and creates no learning time', () => {
  const h = harness({outcomes:[true,false]}); h.choose(1); h.click('确认答案'); h.click('下一题'); h.choose(0); h.click('确认答案');
  h.dismissMain(); h.click('保存并返回'); assert.equal(h.closed, 1);
  assert.equal(h.saved.length, 1); assert.equal(h.saved[0].qid, 'review-fixture-one');
  assert.equal(h.calls.length, 2); assert.equal(h.finishes.length, 0); h.unmount();
});

test('learning-time handoff happens only through the explicit completed-session action', () => {
  const h = harness(); h.choose(1); h.click('确认答案'); h.click('下一题'); h.choose(0); h.click('确认答案'); h.click('完成本组答题');
  h.advance(120000); h.click('记录时间与收获'); assert.deepEqual(h.finishes, [2]);
  assert.equal(h.saved.length, 2); assert.equal(h.closed, 0); h.unmount();
});

test('dictation remains post-save feedback and does not create a second question attempt', async () => {
  const h = harness(); h.choose(1); h.click('确认答案');
  const textarea = h.one(n => n.type === 'textarea' && n.props['aria-label'] === '听写答案');
  textarea.props.onChange({target:{value:'the woman is opening a box'}}); h.render(); h.click('核对听写'); await new Promise(resolve=>setImmediate(resolve));h.render();
  assert.match(textOf(h.tree), /听写核对一致/); assert.equal(h.calls.length, 1); assert.equal(h.finishes.length, 0); h.unmount();
});

test('picture and long passage use the material/response layout without changing question content', () => {
  const h = harness();
  assert.match(h.one(n => n.props?.className?.startsWith('question-scroll')).props.className, /practice-with-material/);
  h.choose(1); h.click('确认答案'); h.click('下一题');
  const passage = h.one(n => n.props?.className === 'passage'); assert.equal(passage.props.lang, 'en');
  assert.equal(textOf(passage), 'Original long material fixture. '.repeat(30));
  assert.equal(nodes(h.tree, n => n.props?.className === 'practice-response').length, 1); h.unmount();
});

// History adapter deliberately queues navigation after cleanup timers, matching
// history.back() asynchronous traversal; widgets/ReactDOM are still simulated.
function browserHarness(initial={lanternWorkspaceView:'search',lanternVocabularyView:{token:'fixture-detail',view:'detail'}}) {
  let stateIndex=1,timerId=0,pushCalls=0,backCalls=0;const entries=[{lanternWorkspaceView:'resources'},structuredClone(initial)];
  const listeners=[],timers=new Map(),navigation=[],dispatched=[];
  const document={getElementById:()=>({focus(){}}),createElement:()=>({click(){}})};
  const window={location:{href:'https://study.test/'},scrollY:380,speechSynthesis:{cancel(){}},matchMedia:()=>({matches:true,addEventListener(){},removeEventListener(){}}),
    scrollTo(x,y){this.scrollY=typeof x==='object'?x.top:y;},
    addEventListener(type,fn,capture=false){listeners.push({type,fn,capture:typeof capture==='object'?!!capture.capture:!!capture,once:typeof capture==='object'&&capture.once});},
    removeEventListener(type,fn){const index=listeners.findIndex(item=>item.type===type&&item.fn===fn);if(index>=0)listeners.splice(index,1);},
    history:{get state(){return entries[stateIndex];},pushState(state){pushCalls++;entries.splice(stateIndex+1);entries.push(structuredClone(state));stateIndex++;},
      replaceState(state){entries[stateIndex]=structuredClone(state);},back(){backCalls++;navigation.push(()=>{if(!stateIndex)return;stateIndex--;dispatch('popstate',{state:structuredClone(entries[stateIndex])});});}}
  };
  function dispatch(type,values={}) {let stopped=false;const event={...values,stopImmediatePropagation(){stopped=true;},preventDefault(){}};
    for(const item of [...listeners].filter(item=>item.type===type).sort((a,b)=>Number(b.capture)-Number(a.capture))){if(item.once)window.removeEventListener(type,item.fn);item.fn(event);if(stopped)break;}dispatched.push({type,state:event.state,stopped});event.wasStopped=stopped;return event;}
  const b={window,document,dispatch,setTimeout(fn){const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),
    flushTimers(){const batch=[...timers.values()];timers.clear();batch.forEach(fn=>fn());},
    flushHistory(){let count=0;while(navigation.length){assert.ok(++count<30,'History traversal did not settle');navigation.shift()();}},
    flush(){this.flushTimers();this.flushHistory();},get pushCalls(){return pushCalls;},get backCalls(){return backCalls;},get depth(){return entries.length;},get index(){return stateIndex;},get popListeners(){return listeners.filter(item=>item.type==='popstate').length;},dispatched};
  return b;
}

test('StrictMode replay retains one Practice entry and never opens an exit confirmation on mount',()=>{
  const browser=browserHarness(),h=harness({browser});const token=browser.window.history.state.lanternPracticeView;
  assert.ok(token);h.strictReplay();browser.flush();h.render();
  assert.equal(browser.pushCalls,1);assert.equal(browser.backCalls,0);assert.equal(browser.popListeners,1);
  assert.equal(browser.window.history.state.lanternPracticeView,token);
  assert.equal(nodes(h.tree,n=>n.type==='DialogTitle'&&textOf(n)==='暂时退出练习？').length,0);
  assert.equal(h.closed,0);assert.equal(h.calls.length,0);h.unmount();browser.flush();
  assert.equal(browser.backCalls,1);assert.equal(browser.window.history.state.lanternPracticeView,undefined);assert.equal(browser.window.history.state.lanternVocabularyView.token,'fixture-detail');
});

test('StrictMode replay followed by immediate final unmount releases the owned history entry exactly once',()=>{
  const browser=browserHarness(),h=harness({browser});h.strictReplay();h.unmount();
  assert.equal(browser.backCalls,0,'Traversal waits until cleanup can distinguish replay from final unmount');browser.flush();
  assert.equal(browser.backCalls,1,'Multiple delayed replay/final cleanups must not issue two asynchronous traversals');
  assert.equal(browser.window.history.state.lanternWorkspaceView,'search');
  assert.equal(browser.window.history.state.lanternVocabularyView.token,'fixture-detail');assert.equal(browser.popListeners,0);
  assert.equal(h.closed,0);assert.equal(h.calls.length,0);assert.equal(h.finishes.length,0);
});

test('Browser Back closes picture then exit confirmation while retaining the same failed choice and history token',()=>{
  const browser=browserHarness(),h=harness({browser,outcomes:[false]});h.choose(1);h.click('确认答案');h.click('放大本题配图');
  const token=browser.window.history.state.lanternPracticeView;let bubblePops=0;
  browser.window.addEventListener('popstate',()=>bubblePops++);
  browser.window.history.back();browser.flushHistory();h.render();
  assert.equal(nodes(h.tree,n=>n.props?.className==='practice-image-dialog').length,0);
  assert.equal(nodes(h.tree,n=>n.type==='DialogTitle'&&textOf(n)==='暂时退出练习？').length,0);
  assert.equal(browser.window.history.state.lanternPracticeView,token);assert.equal(bubblePops,0);
  browser.window.history.back();browser.flushHistory();h.render();assert.match(textOf(h.tree),/暂时退出练习/);assert.equal(h.closed,0);
  browser.window.history.back();browser.flushHistory();h.render();
  assert.equal(nodes(h.tree,n=>n.type==='DialogTitle'&&textOf(n)==='暂时退出练习？').length,0);
  assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'1');assert.equal(h.one(n=>n.type==='Progress').props.value,0);
  assert.equal(h.saved.length,0);assert.equal(h.calls.length,1);assert.equal(h.finishes.length,0);assert.equal(bubblePops,0);
  h.unmount();browser.flush();assert.equal(browser.window.history.state.lanternVocabularyView.token,'fixture-detail');assert.equal(browser.popListeners,1);
});

test('final Practice cleanup cannot traverse a replacement destination that no longer owns its token',()=>{
  const browser=browserHarness(),h=harness({browser});h.unmount();
  browser.window.history.replaceState({lanternWorkspaceView:'settings'});browser.flush();
  assert.equal(browser.backCalls,0);assert.equal(browser.window.history.state.lanternWorkspaceView,'settings');assert.equal(browser.popListeners,0);
});

// Execute actual VocabularyLibrary with its own hook slots and the shared queued
// history surface. No lookup/mark/grade/storage/network writes are permitted here.
function vocabularyHistoryHarness(browser) {
  let slots=[],cursor=0,effects=[],tree,blocked=false,backHandler,questionId;
  const same=(a,b)=>a&&b&&a.length===b.length&&a.every((value,i)=>Object.is(value,b[i]));
  const hooks={useId(){const i=cursor++;if(!(i in slots))slots[i]='qa-practice-words-'+i;return slots[i];},useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],next=>slots[i]=typeof next==='function'?next(slots[i]):next];},
    useRef(initial){const i=cursor++;if(!(i in slots))slots[i]={current:initial};return slots[i];},
    useMemo(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps))slots[i]={value:fn(),deps};return slots[i].value;},
    useDeferredValue:value=>value,
    useEffect(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){const old=slots[i];slots[i]={deps};effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}}};
  const study=load('lib/study-model.ts',{}),vocab=load('lib/vocabulary-model.ts',{'./study-model':study}),dict=load('lib/dictionary-model.ts',{'./vocabulary-model':vocab});
  const jsx=(type,props)=>({type,props}),stubs=new Proxy({},{get:(_,name)=>String(name)});
  const imports={react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'lucide-react':stubs,sonner:{toast:{success(){},error(){}}},
    '@/lib/native-host':{registerNativeBack:fn=>{backHandler=fn;return()=>{backHandler=null;};}},'@/lib/vocabulary-model':vocab,'@/lib/dictionary-model':dict,
    '@/lib/lesson-audio':{bundledLessonAudio:()=>null},'./practice':{SpeechPlayer:'SpeechPlayer'},
    '@/lib/load-dictionary':{loadDictionary(){throw Error('Scene fixture must not fetch dictionary');}},
    '@/lib/use-vocabulary':{useVocabulary:()=>({events:[],ready:true,error:'',sync:'fixture-only',mark(){throw Error('No mark writes');},review(){throw Error('No review writes');}})}};
  for(const name of ['vocabulary','vocabulary-expansion','questions','dictionary-metadata'])imports['@/content/'+name+'.json']={default:JSON.parse(fs.readFileSync(path.join(root,'content',name+'.json'),'utf8'))};
  imports['./interactive-example']=load('app/learn/interactive-example.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'}});
  const component=load('app/learn/vocabulary-library.tsx',imports,{window:browser.window,document:browser.document,requestAnimationFrame:fn=>fn(),setInterval:()=>1,clearInterval(){},setTimeout:browser.setTimeout,clearTimeout:browser.clearTimeout}).default;
  function render(){for(let i=0;i<2;i++){cursor=0;tree=component({owner:null,initialMode:'learn',overlayBlocked:blocked,onQuestion:id=>{questionId=id;}});const batch=effects;effects=[];batch.forEach(fn=>fn());}return tree;}
  render();
  return {render,get tree(){return tree;},get questionId(){return questionId;},back:()=>backHandler(),block(value){blocked=value;render();},
    search(value){nodes(tree,n=>n.type==='input'&&n.props.type==='search')[0].props.onChange({target:{value}});render();},
    open(word){const button=nodes(tree,n=>n.props?.className==='word-open'&&textOf(n).startsWith(word))[0];assert.ok(button);button.props.onClick();render();},
    question(){const button=nodes(tree,n=>n.type==='button'&&textOf(n).startsWith('Part '))[0];assert.ok(button);button.props.onClick();},
    unmount(){slots.forEach(slot=>slot?.cleanup?.());}};
}

test('actual word detail survives Practice StrictMode, guarded Browser/Native/Escape and final return before list restoration',()=>{
  const browser=browserHarness({lanternWorkspaceView:'search'}),words=vocabularyHistoryHarness(browser);
  words.search('timetable');words.open('timetable');const detailToken=browser.window.history.state.lanternVocabularyView.token;
  assert.match(textOf(words.tree),/返回结果/);words.question();assert.ok(words.questionId);
  const all=JSON.parse(fs.readFileSync(path.join(root,'content/questions.json'),'utf8')),model=load('lib/study-model.ts',{});
  words.block(true);const practice=harness({browser,queue:model.expandQuestionGroups(all,new Set([words.questionId])),outcomes:[false]});
  practice.strictReplay();browser.flush();practice.render();
  assert.equal(nodes(practice.tree,n=>n.type==='DialogTitle'&&textOf(n)==='暂时退出练习？').length,0);
  assert.equal(words.back(),false,'Higher-priority word handler must defer to foreground Practice');practice.nativeBack();practice.click('继续练习');
  const escape=browser.dispatch('keydown',{key:'Escape'});assert.equal(escape.wasStopped,false,'Word capture must not consume Escape while Practice owns the overlay');
  practice.dismissMain();practice.click('继续练习');
  browser.window.history.back();browser.flushHistory();practice.render();words.render();assert.match(textOf(practice.tree),/暂时退出练习/);
  assert.equal(nodes(words.tree,n=>n.props?.['data-vocabulary-detail']==='true').length,1);assert.equal(practice.closed,0);
  practice.click('保存并返回');assert.equal(practice.closed,1);practice.unmount();words.block(false);browser.flush();words.render();
  assert.equal(browser.window.history.state.lanternPracticeView,undefined);assert.equal(browser.window.history.state.lanternVocabularyView.token,detailToken);
  assert.equal(nodes(words.tree,n=>n.props?.['data-vocabulary-detail']==='true').length,1);assert.equal(nodes(words.tree,n=>n.type==='input'&&n.props.type==='search').length,0);
  assert.equal(practice.calls.length,0);assert.equal(practice.finishes.length,0);
  assert.equal(words.back(),true);browser.flushHistory();words.render();
  assert.equal(nodes(words.tree,n=>n.props?.['data-vocabulary-detail']==='true').length,0);
  assert.equal(nodes(words.tree,n=>n.type==='input'&&n.props.type==='search')[0].props.value,'timetable');words.unmount();
});


function lookupQuestions() {
  return [
    {id:'lookup-fixture-one',part:3,prompt:'Which detail is correct?',options:['A original','B original','C original','D original'],correctIndex:1,
      explanation:'Original lookup explanation',evidence:'The reservation is confirmed.',skill:'细节依据',difficulty:'起步',image:'/lookup-fixture-original.svg',
      passage:'Unchanged source material for lookup return.',transcript:'The reservation is confirmed.',vocabulary:[{word:'reservation',meaning:'预约',example:'Please confirm the reservation.'}]},
    {id:'lookup-fixture-two',part:5,prompt:'Second original question',options:['A','B','C','D'],correctIndex:0,explanation:'Second original explanation',evidence:'A',skill:'语法',difficulty:'起步'}
  ];
}

test('I09: lookup is absent before a durable answer and after save failure, then sends only the submitted expression',()=>{
  const h=harness({queue:lookupQuestions(),lookup:true,outcomes:[false,true]});
  assert.equal(nodes(h.tree,n=>n.type==='button'&&n.props['aria-label']==='查词 reservation').length,0);
  h.choose(1);h.click('确认答案');assert.equal(h.saved.length,0);
  assert.equal(nodes(h.tree,n=>n.type==='button'&&n.props['aria-label']==='查词 reservation').length,0);
  assert.deepEqual(h.lookups,[]);h.click('重试保存答案');h.click('查词 reservation');
  assert.deepEqual(h.lookups,['reservation']);assert.equal(h.saved.length,1);assert.equal(h.calls.length,2);
  assert.equal(h.one(n=>n.type==='RadioGroup').props.disabled,true);assert.equal(h.closed,0);assert.equal(h.finishes.length,0);h.unmount();
});

test('I09: controlled lookup leaves Practice mounted with identical question, answer, material, dictation and image state on return',async()=>{
  const questions=lookupQuestions(),original=structuredClone(questions),h=harness({queue:questions,lookup:true});
  h.choose(1);h.click('确认答案');const answer=structuredClone(h.saved[0]);
  h.one(n=>n.type==='textarea'&&n.props['aria-label']==='听写答案').props.onChange({target:{value:'the reservation is confirmed'}});h.render();h.click('核对听写');await new Promise(resolve=>setImmediate(resolve));h.render();
  const main=h.one(n=>n.props?.className==='question-scroll practice-with-material');
  assert.equal(main.key,'lookup-fixture-one');
  h.click('查词 reservation');h.dismissMain();assert.equal(h.closed,0);
  assert.equal(nodes(h.tree,n=>n.type==='DialogTitle'&&textOf(n)==='暂时退出练习？').length,0);
  assert.equal(h.nativeResult(),false,'Nested dictionary owns Native Back while active');
  assert.equal(h.one(n=>n.props?.className==='question-scroll practice-with-material').key,main.key);
  assert.equal(nodes(h.tree,n=>n.props?.className==='listening-practice-page').length,1,'Listening practice remains mounted');
  h.lookupActive(false);
  assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'1');assert.equal(h.one(n=>n.type==='Progress').props.value,50);
  assert.equal(h.one(n=>n.type==='textarea'&&n.props['aria-label']==='听写答案').props.value,'the reservation is confirmed');
  assert.match(textOf(h.tree),/听写核对一致/);assert.equal(textOf(h.one(n=>n.props?.className==='passage')),original[0].passage);
  assert.equal(h.one(n=>n.props?.className==='question-image').props.src,original[0].image);
  assert.deepEqual(h.saved,[answer]);assert.deepEqual(questions,original);assert.equal(h.calls.length,1);assert.equal(h.finishes.length,0);
  h.click('放大本题配图');h.nativeBack();assert.equal(nodes(h.tree,n=>n.props?.className==='practice-image-dialog').length,0);
  h.click('下一题');assert.match(textOf(h.tree),/2 \/ 2 · 首次作答/);assert.equal(h.saved.length,1);h.unmount();
});

test('I09: Practice history capture yields during nested lookup and resumes its original guard after controlled return',()=>{
  const browser=browserHarness(),h=harness({queue:lookupQuestions(),lookup:true,browser});h.choose(1);h.click('确认答案');
  const token=browser.window.history.state.lanternPracticeView;
  h.click('查词 reservation');browser.window.history.pushState({...browser.window.history.state,lanternNestedLookup:'test-only'},'');
  const pushes=browser.pushCalls;let parentReturns=0;browser.window.addEventListener('popstate',()=>parentReturns++);
  browser.window.history.back();browser.flushHistory();h.render();
  assert.equal(parentReturns,1,'Root/dictionary return handler receives the nested traversal');assert.equal(browser.pushCalls,pushes);
  assert.equal(browser.window.history.state.lanternPracticeView,token);assert.equal(h.closed,0);
  assert.equal(nodes(h.tree,n=>n.type==='DialogTitle'&&textOf(n)==='暂时退出练习？').length,0);
  h.lookupActive(false);browser.window.history.back();browser.flushHistory();h.render();
  assert.equal(parentReturns,1,'Practice regains capture ownership after lookup return');assert.match(textOf(h.tree),/暂时退出练习/);
  assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'1');assert.equal(h.saved.length,1);assert.equal(h.calls.length,1);
  h.click('继续练习');h.unmount();browser.flush();
});

test('I09: repeated lookup does not advance the question or create attempts/checkins while lookup is active',()=>{
  const h=harness({queue:lookupQuestions(),lookup:true});h.choose(1);h.click('确认答案');
  const staleNext=h.button('下一题');h.click('查词 reservation');
  staleNext.props.onClick();h.render();assert.deepEqual(h.lookups,['reservation']);
  assert.match(textOf(h.one(n=>n.props?.className==='listening-practice-header')),/1 \/ 2 · 首次作答/);assert.equal(h.saved.length,1);
  assert.equal(h.button('查词 reservation').props.disabled,true);assert.equal(h.calls.length,1);assert.equal(h.finishes.length,0);
  h.lookupActive(false);h.click('查词 reservation');assert.deepEqual(h.lookups,['reservation','reservation']);
  assert.equal(h.saved.length,1);h.unmount();
});


test('durable feedback stays hidden until confirmed, then a failed cursor write retains the saved answer',async()=>{
 const submissions=[],advances=[];
 const state={cursor:0,choice:null,submitted:false,finished:false,correct:0,busy:false,submit:async(choice,seconds)=>{submissions.push({choice,seconds});return false;},next:async()=>{advances.push(0);return false;}};
 const h=harness({durable:state});h.choose(1);h.click('确认答案');await new Promise(resolve=>setImmediate(resolve));h.render();
 assert.equal(submissions.length,1);assert.equal(nodes(h.tree,n=>n.props?.className==='answer-feedback').length,0);assert.equal(h.calls.length,0);
 h.durable({...state,choice:1});assert.equal(h.one(n=>n.type==='RadioGroup').props.disabled,true);assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'1');
 h.durable({...state,choice:1,submitted:true,correct:1});assert.equal(nodes(h.tree,n=>n.props?.className==='answer-feedback').length,1);
 h.click('下一题');await new Promise(resolve=>setImmediate(resolve));h.render();assert.equal(advances.length,1);assert.match(textOf(h.tree),/下一步尚未保存/);assert.equal(h.one(n=>n.type==='RadioGroup').props.value,'1');
 h.unmount();
});

test('an already-visible durable session whose legacy reference becomes unverified fails closed and Native Back returns',()=>{
 const state={cursor:0,choice:1,submitted:true,finished:false,correct:1,busy:false,submit:async()=>true,next:async()=>true};
 const h=harness({durable:state});assert.equal(nodes(h.tree,n=>n.props?.className==='answer-feedback').length,1);
 h.durable({...state,submitted:false,blocked:'Legacy reference missing'});assert.match(textOf(h.tree),/这组记录还需要核对/);assert.equal(nodes(h.tree,n=>n.props?.className==='answer-feedback').length,0);
 h.nativeBack();assert.equal(h.closed,1);assert.equal(h.calls.length,0);assert.equal(h.finishes.length,0);h.unmount();
});

test('both unanswered navigation controls reset shared material stage while retaining draft/check/audio',async()=>{
 const canonical=load('lib/domain-command.ts',{}),training=load('lib/practice-training.ts',{'./domain-command':canonical});const queue=lookupQuestions().map(q=>({...q,groupId:'shared',part:3,transcript:'Shared material.'}));
 for(const navigation of ['查看下一题','2 · 待答']){const initial=training.initialPracticeTraining(queue,1);initial.viewIndex=0;Object.assign(initial.materials[0],{step:'dictation',dictationDraft:'shared draft',checkedDraft:'shared draft',audio:{trackId:'sentence:0',sourceId:'tts:'+canonical.canonicalHash('Shared material.'),kind:'tts',capability:'sentence',positionSeconds:0,rate:1}});const writes=[];
  const state={revision:1,training:initial,steps:[{choice:1,status:'applied'},{choice:null,status:'unanswered'}],cursor:1,choice:null,submitted:false,finished:false,correct:1,busy:false,submit:async()=>true,next:async()=>true,updateTraining:async value=>{writes.push(structuredClone(value));return {status:'updated',sessionId:'s',revision:2};}};
  const h=harness({queue,durable:state});h.click(navigation);await new Promise(resolve=>setImmediate(resolve));h.render();assert.equal(writes.at(-1).training.viewIndex,1);assert.equal(writes.at(-1).training.materials[0].step,'answer');assert.equal(writes.at(-1).training.materials[0].dictationDraft,'shared draft');assert.equal(writes.at(-1).training.materials[0].checkedDraft,'shared draft');assert.deepEqual(writes.at(-1).training.materials[0].audio,initial.materials[0].audio);assert.equal(h.calls.length,0);h.unmount();
 }
});
test('same-owner read failure retains visible input, pauses new answering/navigation and offers recovery',()=>{
 const queue=lookupQuestions(),state={cursor:0,choice:1,submitted:true,finished:false,correct:1,busy:false,submit:async()=>true,next:async()=>true};const h=harness({queue,durable:state});h.one(n=>n.type==='textarea').props.onChange({target:{value:'unconfirmed local text'}});h.render();let retries=0;h.durable({...state,readError:'storage temporarily unavailable',retryRead:()=>retries++});assert.equal(h.one(n=>n.type==='textarea').props.value,'unconfirmed local text');assert.equal(h.button('下一题').props.disabled,true);assert.match(textOf(h.tree),/本页输入保留/);h.click('重新读取，保留本页草稿');assert.equal(retries,1);assert.equal(h.one(n=>n.type==='textarea').props.value,'unconfirmed local text');h.unmount();
});
test('read failure pauses both debounce and blur writes; recovery saves the retained draft once',async()=>{
 const canonical=load('lib/domain-command.ts',{}),training=load('lib/practice-training.ts',{'./domain-command':canonical}),queue=lookupQuestions(),initial=training.initialPracticeTraining(queue,0),writes=[];
 const state={revision:1,training:initial,steps:[{choice:1,status:'applied'},{choice:null,status:'unanswered'}],cursor:0,choice:1,submitted:true,finished:false,correct:1,busy:false,submit:async()=>true,next:async()=>true,updateTraining:async value=>{writes.push(value);return {status:'updated',sessionId:'s',revision:2};}};
 const h=harness({queue,durable:state});h.one(n=>n.type==='textarea').props.onChange({target:{value:'still here'}});h.render();h.durable({...state,readError:'read-failed'});await new Promise(resolve=>setTimeout(resolve,550));h.one(n=>n.type==='textarea').props.onBlur();await new Promise(resolve=>setImmediate(resolve));assert.equal(writes.length,0);assert.equal(h.one(n=>n.type==='textarea').props.value,'still here');h.durable(state);await new Promise(resolve=>setTimeout(resolve,550));h.render();assert.equal(writes.length,1);assert.equal(writes[0].training.materials[0].dictationDraft,'still here');h.unmount();
});


test('completed long group presents next actions before one collapsed material list', () => {
  const queue=Array.from({length:200},(_,i)=>({id:'long-'+i,part:7,title:'Material '+i,prompt:'Choose.',options:['A','B','C','D'],correctIndex:0,explanation:'Reason',evidence:'Evidence',skill:'Reading',difficulty:'Basic',...(i<136?{groupId:'material-'+Math.floor(i/2)}:{})}));
  const durable={cursor:200,choice:null,submitted:false,finished:true,correct:180,busy:false,steps:queue.map(()=>({choice:0,status:'applied'})),submit:async()=>true,next:async()=>true};
  const h=harness({queue,durable,onContinue(){}}),complete=h.one(n=>n.props?.className==='session-complete');
  const ordered=nodes(complete,()=>true),actions=ordered.findIndex(n=>n.props?.className==='practice-complete-actions'),materials=ordered.findIndex(n=>n.type==='details'&&n.props?.className==='practice-complete-materials');
  assert.ok(actions>=0&&materials>actions,'Main actions must precede the optional material list');
  const detail=ordered[materials];assert.notEqual(detail.props.open,true,'Material list is initially collapsed');assert.equal(nodes(detail,n=>n.type==='button'&&textOf(n).startsWith('返回材料深练')).length,132,'Every material remains available exactly once');
  assert.equal(nodes(complete,n=>n.type==='button'&&textOf(n)==='继续一组').length,1);assert.equal(nodes(complete,n=>n.type==='button'&&textOf(n)==='先休息一下').length,1);assert.equal(h.finishes.length,0);assert.equal(h.calls.length,0);h.unmount();
});
