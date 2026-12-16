'use strict';
// Source-level React events and real planner/adapter, not browser pixels or device evidence.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const root=path.resolve(__dirname,'..'),tick=()=>new Promise(resolve=>setImmediate(resolve));
const plain=x=>JSON.parse(JSON.stringify(x));
function nodes(tree,predicate=()=>true){const out=[],q=[tree];while(q.length){const n=q.shift();if(Array.isArray(n))q.push(...n);else if(n&&typeof n==='object'){if(predicate(n))out.push(n);q.push(n.props?.children);}}return out;}
function text(tree){return tree==null||typeof tree==='boolean'?'':Array.isArray(tree)?tree.map(text).join(''):typeof tree==='object'?text(tree.props?.children):String(tree);}
const goal=()=>({target:600,startDate:'2026-11-26',examDate:'2027-02-18',slots:[1,2,3,4,5].map(weekday=>({id:'slot-'+weekday,weekday,minutes:30}))});
function context(extra={}){return {today:'2026-11-26',evidence:[{id:'near-report',assessedOn:'2026-11-20',kind:'official-report',reference:'synthetic-reviewed-report',verification:'verified',listening:310,reading:270}],units:Array.from({length:12},(_,i)=>['l','r'].map(side=>({id:side+String(i+1).padStart(2,'0'),part:side==='l'?3:7,questionIds:['a','b','c'].map(s=>side+(i+1)+s),minutes:6,skills:[side==='l'?'details':'pace'],clearance:'approved',rightsRef:'synthetic-fixture-only'}))).flat(),...extra};}
function harness(overrides={}){
  let props,tree,slots=[],cursor=0,dirty=false,effects=[];
  const observations=[];
  let current={scopeKey:'synthetic-owner-A:1',canAccess:true,context:context()};
  const calls={practice:[],continue:[],words:[],review:[],goal:[]};
  props={initial:goal(),scopeKey:current.scopeKey,context:current.context,current:()=>current,
    onPractice:async(ids,requestId)=>{calls.practice.push({ids:[...ids],requestId});return {status:'applied'};},
    onContinue:async id=>{calls.continue.push(id);return {status:'applied'};},
    onWords:count=>calls.words.push(count),onReview:ids=>calls.review.push([...ids]),onGoal:g=>calls.goal.push(plain(g)),...overrides};
  if(overrides.context)current.context=overrides.context;
  const react={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;dirty=true;}];},useRef(initial){const i=cursor++;return slots[i]??(slots[i]={current:initial});},useEffect(fn,deps){const i=cursor++,old=slots[i];if(!old||!deps||deps.some((v,j)=>!Object.is(v,old.deps?.[j]))){effects.push(()=>{old?.cleanup?.();slots[i]={deps,cleanup:fn()};});}}};
  const jsx=(type,props)=>({type,props});
  const loader=createSourceLoader({root,imports:{react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'}}});
  // Observe the actual pure function's input/output without changing either or substituting its model.
  const actualModel=loader.load('lib/lr-goal-v2.ts'),build=actualModel.buildLrGoalV2;
  actualModel.buildLrGoalV2=(g,c)=>{const result=build(g,c);observations.push({goal:plain(g),context:plain(c),result});return result;};
  const Component=loader.load('app/learn/lr-goal-v2.tsx').LrGoalPlannerV2;
  const render=()=>{for(let n=0;n<8;n++){cursor=0;dirty=false;tree=Component(props);const pending=effects;effects=[];pending.forEach(fn=>fn());if(!dirty)return tree;}throw Error('Render did not stabilize');};
  const button=(label,index=0)=>nodes(tree,n=>n.type==='button'&&text(n).trim()===label)[index];
  render();
  return {calls,get tree(){return tree;},get text(){return text(tree);},get current(){return current;},get observation(){return observations.at(-1);},setCurrent(next){current={...current,...next};},render,button,
    click(label,index=0){const node=button(label,index);assert(node,'Missing button '+label);node.props.onClick?.();render();return node;},
    change(label,value){const node=nodes(tree,n=>n.type==='input'&&n.props['aria-label']===label)[0];assert(node,'Missing field '+label);node.props.onChange({target:{value}});render();},
    submit(){const form=nodes(tree,n=>n.type==='form')[0];form.props.onSubmit({preventDefault(){}});render();},
    update(next){props={...props,...next};render();},
    unmount(){for(const slot of slots)slot?.cleanup?.();},async flush(){await tick();render();await tick();render();}
  };
}

test('actual target/date/time fields reevaluate 600 to 650 and submit only the isolated goal',async()=>{
  const h=harness(),original=JSON.stringify(h.current.context);
  assert.match(h.text,/已核成绩：听力 310 \/ 阅读 270/);assert.match(h.text,/150–210 分钟/);
  h.change('听读目标分','650');h.submit();await h.flush();
  assert.match(h.text,/210–300 分钟/);assert.match(h.text,/比建议时间少 60 分钟/);assert.equal(h.calls.goal.length,1);assert.equal(h.calls.goal[0].target,650);
  h.change('固定考试日','2027-02-25');h.change('时段slot-1分钟','60');h.submit();await h.flush();
  // Latest authorized copy distinguishes user-entered availability from unconfirmed suggested slots.
  assert.equal(h.calls.goal[1].examDate,'2027-02-25');assert.equal(h.calls.goal[1].slots[0].minutes,60);assert.match(h.text,/你已安排 180 分钟/);
  assert.equal(JSON.stringify(h.current.context),original,'The form does not mutate learning evidence or original records');
});

test('unknown baseline stays pending and never presents a score or time-to-attainment prediction',()=>{
  const h=harness({context:context({evidence:[]})});
  assert.match(h.text,/待摸底/);assert.match(h.text,/暂不能估算达标时间/);assert.match(h.text,/先按建议开始练习/);
  // Revised scope allows starting practice while calibrated full-form evidence remains pending.
  assert.match(h.text,/阅读记录较少/);assert.match(h.text,/完整校准测评暂未开放/);assert.match(h.text,/完整模考需要连续120分钟/);
  assert.equal((h.text.match(/第\d+周 · /g)||[]).length,12);
});

test('actual start button carries the complete approved group and a distinct operation ID',async()=>{
  const h=harness(),snapshot=JSON.stringify(h.current.context);
  h.click('开始此组');await h.flush();
  assert.equal(h.calls.practice.length,1);assert.deepEqual(h.calls.practice[0].ids,['r1a','r1b','r1c']);assert.match(h.calls.practice[0].requestId,/^[a-f0-9-]{36}$/);
  assert.match(h.text,/已进入练习/);assert.equal(JSON.stringify(h.current.context),snapshot);
});

test('synchronous repeated click while the first open is in-flight calls the entry only once',async()=>{
  const calls=[];let complete;
  const h=harness({onPractice:(ids,id)=>{calls.push({ids:[...ids],id});return new Promise(resolve=>{complete=resolve;});}});
  const oldButton=h.button('开始此组');oldButton.props.onClick();oldButton.props.onClick();h.render();
  assert.equal(calls.length,1);assert.equal(h.button('开始此组').props.disabled,true);
  complete({status:'applied'});await h.flush();assert.equal(h.button('开始此组').props.disabled,false);
});

for(const firstOutcome of ['pending','throw'])test(`a ${firstOutcome} result retries the same request ID and refuses a different new group`,async()=>{
  const calls=[];
  const h=harness({onPractice:async(ids,id)=>{calls.push({ids:[...ids],id});if(calls.length===1){if(firstOutcome==='throw')throw Error('Synthetic uncertain outcome');return {status:'pending'};}return {status:'applied'};}});
  const sameButton=h.button('开始此组');sameButton.props.onClick();await h.flush();assert.equal(calls.length,1);
  h.click('开始此组',1);await h.flush();assert.equal(calls.length,1);assert.match(h.text,/上一组尚未打开/);
  sameButton.props.onClick();await h.flush();assert.equal(calls.length,2);assert.equal(calls[0].id,calls[1].id);assert.deepEqual(calls[0].ids,calls[1].ids);assert.match(h.text,/已进入练习/);
});

test('the click rechecks current progress and does not launch a stale completed group',async()=>{
  const h=harness(),stale=h.button('开始此组');
  h.setCurrent({context:{...h.current.context,completedQuestionIds:['r1a','r1b','r1c']}});
  stale.props.onClick();await h.flush();assert.equal(h.calls.practice.length,0);assert.match(h.text,/记录或计划已更新/);
});

test('owner loss before an event rejects practice, goal save, words and review entry',async()=>{
  const h=harness({context:context({dueCards:[{id:'due-card-A',minutes:1}]})});
  h.setCurrent({canAccess:false});h.click('开始此组');h.click('学习单词');h.click('开始复习');h.submit();await h.flush();
  assert.equal(h.calls.practice.length+h.calls.words.length+h.calls.review.length+h.calls.goal.length,0);assert.match(h.text,/账号已切换/);
});

test('revocation while the real entry promise is pending never displays applied success',async()=>{
  let complete;const h=harness({onPractice:()=>new Promise(resolve=>{complete=resolve;})});
  h.click('开始此组');h.setCurrent({canAccess:false});complete({status:'applied'});await h.flush();
  assert.doesNotMatch(h.text,/已进入练习/);assert.equal(h.button('开始此组').props.disabled,false);
});

test('owner switch discards old recommendation and ignores the previous owner completion',async()=>{
  let complete;const h=harness({onPractice:()=>new Promise(resolve=>{complete=resolve;})});
  h.click('开始此组');const bContext=context({evidence:[]});h.setCurrent({scopeKey:'synthetic-owner-B:2',context:bContext});
  h.update({scopeKey:'synthetic-owner-B:2',context:bContext,initial:{...goal(),target:650}});complete({status:'applied'});await h.flush();
  assert.match(h.text,/待摸底/);assert.match(h.text,/目标650/);assert.doesNotMatch(h.text,/已核成绩：听力 310|已进入练习/);
});

test('continue, original vocabulary and due-review callbacks retain their exact identities',async()=>{
  const original=context({dueCards:[{id:'existing-card-A',minutes:1}],activeSessions:[{id:'existing-session-A',questionIds:['l1a','l1b','l1c'],remainingMinutes:6}]});
  const snapshot=JSON.stringify(original),h=harness({context:original});
  h.click('开始复习');h.click('继续练习');await h.flush();h.click('学习单词');
  assert.deepEqual(h.calls.review,[['existing-card-A']]);assert.deepEqual(h.calls.continue,['existing-session-A']);assert.equal(h.calls.words.length,1);assert.equal(h.calls.practice.length,0);assert.equal(JSON.stringify(original),snapshot);
});

test('invalid targets fail closed at the actual form and show no actionable new-practice queue',()=>{
  const h=harness();h.change('听读目标分','651');h.submit();
  assert.equal(h.calls.goal.length,0);assert.equal(h.button('开始此组'),undefined);assert(nodes(h.tree,n=>n.props?.role==='alert').length>0);
});

function minimalContext(){return {today:'2026-11-26',units:context().units};}
function minimalGoal(){return {target:600,examDate:'2027-02-18'};}

test('target and date alone allow an actionable complete group without baseline or supplied slots',async()=>{
  const initial=minimalGoal(),source=minimalContext(),snapshot=JSON.stringify({initial,source});
  const h=harness({initial,context:source});
  assert.match(h.text,/待摸底/);assert.equal(h.button('开始此组').props.disabled,false);
  assert.equal(h.observation.result.recommendation.availabilityProvided,false);assert.equal(h.observation.goal.slots,undefined);assert.equal(h.observation.context.evidence,undefined);
  h.click('开始此组');await h.flush();assert.equal(h.calls.practice.length,1);assert.equal(h.calls.practice[0].ids.length,3);
  assert(context().units.some(u=>JSON.stringify(u.questionIds)===JSON.stringify(h.calls.practice[0].ids)));
  assert.equal(JSON.stringify({initial,source}),snapshot,'Optional defaults do not write back to supplied inputs');
});

test('the only required UI fields are the personal target and fixed date',()=>{
  const h=harness({initial:minimalGoal(),context:minimalContext()});
  const required=nodes(h.tree,n=>['input','select','textarea'].includes(n.type)&&n.props.required===true).map(n=>n.props['aria-label']).sort();
  assert.deepEqual(required,['听读目标分','固定考试日'].sort());
  for(const name of ['听力分数','阅读分数','成绩日期'])assert.equal(nodes(h.tree,n=>n.type==='input'&&n.props['aria-label']===name)[0].props.required,undefined);
  assert(nodes(h.tree,n=>n.type==='input'&&/^时段.*分钟$/.test(n.props['aria-label']||'')).every(n=>n.props.required!==true));
});

test('optional self-reported scores are retained only as unverified and do not manufacture a trusted baseline',()=>{
  const source=minimalContext(),snapshot=JSON.stringify(source),h=harness({initial:minimalGoal(),context:source});
  h.change('听力分数','320');h.change('阅读分数','280');h.change('成绩日期','2026-11-20');h.click('记下成绩');
  const {context:observed,result}=h.observation;
  assert.equal(observed.evidence.length,1);assert.equal(observed.evidence[0].kind,'self-report');assert.equal(observed.evidence[0].verification,'unverified');assert.equal(observed.evidence[0].listening,320);assert.equal(observed.evidence[0].reading,280);assert.equal(observed.evidence[0].assessedOn,'2026-11-20');
  assert.equal(result.baseline,null);assert.equal(result.assessment.observedTotal,null);assert.equal(result.assessment.baselineStatus,'pending-baseline');
  assert.match(h.text,/成绩已记下，核实后用于调整计划/);assert.match(h.text,/待摸底/);assert.doesNotMatch(h.text,/已核成绩：听力 320/);assert.equal(h.button('开始此组').props.disabled,false);assert.equal(JSON.stringify(source),snapshot);
});

test('sampling is explicitly skippable and uses the same complete approved group entry',async()=>{
  const h=harness({initial:minimalGoal(),context:minimalContext()});
  const quick=h.button('先练一组');assert(quick);assert.equal(quick.props.disabled,false);
  h.submit();await h.flush();assert.equal(h.calls.practice.length,0,'Saving a goal does not force a diagnostic');assert.equal(h.calls.goal.length,1);
  h.click('先练一组');await h.flush();assert.equal(h.calls.practice.length,1);assert.equal(h.calls.practice[0].ids.length,3);assert(context().units.some(u=>JSON.stringify(u.questionIds)===JSON.stringify(h.calls.practice[0].ids)));
  assert.match(h.text,/练习表现仅用于训练建议/);
});

test('suggested slots remain unconfirmed and never claim the learner entered their availability',()=>{
  const h=harness({initial:minimalGoal(),context:minimalContext()});
  assert.match(h.text,/暂按 150 分钟安排，可按自己的时间调整/);assert.doesNotMatch(h.text,/你已安排/);
  h.render();h.submit();h.render();assert.equal(h.observation.result.recommendation.availableMinutes,150);assert.equal(h.observation.result.recommendation.availabilityProvided,false);assert.equal(h.calls.goal[0].slots,undefined);
});

test('weekly plus30 is explicit and preserves the target, exam date and all original learning inputs',async()=>{
  const source=context({completedQuestionIds:['completed-before-v2'],dueCards:[{id:'original-due',minutes:1}],activeSessions:[{id:'original-session',questionIds:['saved-one','saved-two'],remainingMinutes:4}]}),snapshot=JSON.stringify(source);
  const h=harness({initial:goal(),context:source});
  h.render();h.submit();await h.flush();assert.equal(h.observation.result.recommendation.availableMinutes,150);assert.equal(h.calls.goal[0].slots.length,5);
  h.click('每周增加30分钟');assert.equal(h.observation.result.recommendation.availableMinutes,180);assert.match(h.text,/已增加每周学习时间/);h.submit();await h.flush();
  assert.equal(h.calls.goal[1].target,600);assert.equal(h.calls.goal[1].examDate,'2027-02-18');assert.equal(h.calls.goal[1].slots.length,6);assert.equal(h.calls.goal[1].slots.reduce((n,s)=>n+s.minutes,0),180);assert.equal(h.calls.goal[1].slots.at(-1).minutes,30);
  h.render();h.render();assert.equal(h.observation.result.recommendation.availableMinutes,180,'Rendering does not apply another automatic increase');assert.equal(JSON.stringify(source),snapshot);
});

test('no removed purpose or selectable-stage template entry remains while automatic stages are kept',()=>{
  const h=harness({initial:minimalGoal(),context:minimalContext()});
  const entryText=nodes(h.tree,n=>['button','summary','legend','select'].includes(n.type)).map(text).join('\n');
  assert.doesNotMatch(entryText,/就业|升学|机构|来源|交分|阶段选择|阶段标准|用途|总分≥300|听力≥300/);
  assert.doesNotMatch(h.text,/就业|升学|机构|交分|用途|ETS官方及格线/);assert.match(h.text,/学习阶段/);assert.equal((h.text.match(/第\d+周 · /g)||[]).length,12);
});

test('formal entry waits for a durable save before it opens practice and refuses a synchronous double click',async()=>{
  let resolveSave,saves=0;const gate=new Promise(resolve=>{resolveSave=resolve;});
  const h=harness({persistBeforePractice:true,onGoal:async()=>{saves++;return gate;}});
  h.click('开始此组');h.click('开始此组');assert.equal(saves,1);assert.equal(h.calls.practice.length,0);assert.doesNotMatch(h.text,/听读计划已保存/);
  resolveSave({status:'committed'});await h.flush();assert.equal(h.calls.practice.length,1);assert.match(h.text,/已进入练习/);h.unmount();
});
for(const status of ['pending','conflict','blocked'])test('formal '+status+' save keeps the draft and never opens a practice session',async()=>{
  const h=harness({persistBeforePractice:true,onGoal:async()=>({status,message:'合成未确认结果'})});h.click('开始此组');await h.flush();assert.equal(h.calls.practice.length,0);assert.match(h.text,/合成未确认结果/);assert.doesNotMatch(h.text,/听读计划已保存/);h.unmount();
});
test('formal save reports success only after its committed response, and a thrown response stays unknown',async()=>{
  let resolveSave;const gate=new Promise(resolve=>{resolveSave=resolve;});const h=harness({onGoal:async()=>gate,saveLabel:'保存听读计划'});
  h.submit();assert.doesNotMatch(h.text,/听读计划已保存/);resolveSave({status:'committed'});await h.flush();assert.match(h.text,/听读计划已保存/);h.unmount();
  const failed=harness({onGoal:async()=>{throw Error('synthetic reply lost');}});failed.submit();await failed.flush();assert.match(failed.text,/保存尚未确认/);assert.doesNotMatch(failed.text,/听读计划已保存/);failed.unmount();
});
test('revocation or unmount while the formal save is pending cannot start practice',async()=>{
  for(const reason of ['revoked','unmounted']){let resolveSave;const gate=new Promise(resolve=>{resolveSave=resolve;});const h=harness({persistBeforePractice:true,onGoal:async()=>gate});h.click('开始此组');if(reason==='revoked')h.setCurrent({canAccess:false});else h.unmount();resolveSave({status:'committed'});await h.flush();assert.equal(h.calls.practice.length,0);assert.doesNotMatch(h.text,/听读计划已保存|已进入练习/);h.unmount();}
});
test('a completed queue arriving during plan save is rechecked before opening the original practice entry',async()=>{
  let resolveSave;const gate=new Promise(resolve=>{resolveSave=resolve;});const h=harness({persistBeforePractice:true,onGoal:async()=>gate});
  const task=h.observation.result.firstWeek.flatMap(row=>row.tasks).find(row=>row.kind==='practice');h.click('开始此组');h.setCurrent({context:context({completedQuestionIds:task.questionIds})});resolveSave({status:'committed'});await h.flush();
  assert.equal(h.calls.practice.length,0);assert.match(h.text,/保存期间记录已更新/);h.unmount();
});
test('an old owner completion cannot unlock the next owner in-flight practice operation',async()=>{
 let resolveOld,resolveNew,calls=0;const oldGate=new Promise(r=>{resolveOld=r;}),newGate=new Promise(r=>{resolveNew=r;});
 const h=harness({onPractice:async()=>++calls===1?oldGate:newGate});h.click('开始此组');const nextContext=context({evidence:[]});h.setCurrent({scopeKey:'synthetic-owner-B:2',context:nextContext});h.update({scopeKey:'synthetic-owner-B:2',context:nextContext,initial:goal()});
 assert.equal(h.button('开始此组').props.disabled,false);h.click('开始此组');assert.equal(calls,2);resolveOld({status:'applied'});await h.flush();assert.equal(h.button('开始此组').props.disabled,true,'old finally does not clear the new owner lock');
 resolveNew({status:'applied'});await h.flush();assert.equal(h.button('开始此组').props.disabled,false);h.unmount();
});
