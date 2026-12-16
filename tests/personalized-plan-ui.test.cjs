'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const {nodes,text}=require('./helpers/plan-ui-harness.cjs');
const root=process.env.LANTERN_REVIEW_ROOT||path.resolve(__dirname,'..'),tick=()=>new Promise(resolve=>setImmediate(resolve));
const domain=createSourceLoader({root}).load('lib/personalized-plan.ts');
const today='2026-11-25';
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const controller=(overrides={})=>({value:null,ready:true,busy:false,error:'',save:async()=>true,refresh:async()=>{},...overrides});
function savedPlan(){return domain.preparePersonalPlan(null,{lr:{enabled:true,target:650,deadline:{kind:'date',date:'2027-01-30'}},speaking:{enabled:true,target:130,deadline:{kind:'cycle',weeks:6,startDate:'2026-11-04'}},minutes:25,weekdays:[1,2,3,4,5],diagnostic:'not-taken'},'2026-11-04');}
function harness(name,initial){
  let props=initial,slots=[],cursor=0,effects=[],tree,nextTimer=0,mounted=true,lateWrites=0;
  const timers=new Map(),same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  const react={useState(value){const i=cursor++;if(!(i in slots))slots[i]=typeof value==='function'?value():value;return [slots[i],next=>{if(!mounted){lateWrites++;return;}slots[i]=typeof next==='function'?next(slots[i]):next;}];},useRef(value){const i=cursor++;return slots[i]??(slots[i]={current:value});},useEffect(fn,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){const old=slots[i];slots[i]={deps};effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}}};
  const jsx=(type,props)=>typeof type==='function'&&['PlanEditorActions','PlanExitPrompt','PersonalPlanSummary'].includes(type.name)?type(props):{type,props};
  const imports={react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'lucide-react':new Proxy({},{get:()=>function Icon(){}})};
  const globals={document:{activeElement:null},HTMLElement:class HTMLElement{},requestAnimationFrame:fn=>fn(),setTimeout:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)};
  const component=createSourceLoader({root,imports,globals}).load('app/learn/personalized-plan.tsx')[name];
  const render=()=>{if(!mounted)return;cursor=0;tree=component(props);const pending=effects;effects=[];pending.forEach(fn=>fn());return tree;};
  const find=predicate=>nodes(tree,predicate),control=label=>find(n=>n.props?.['aria-label']===label&&['input','select'].includes(n.type))[0];
  render();render();
  return {get tree(){return tree;},get lateWrites(){return lateWrites;},timers,render,find,control,button:label=>find(n=>n.type==='button'&&text(n).trim()===label)[0],change(label,value){const n=control(label);assert.ok(n,'control '+label);n.props.onChange({target:{value:String(value),checked:!!value}});render();render();},click(label){const n=this.button(label);assert.ok(n,'button '+label);assert.notEqual(n.props.disabled,true,'disabled button '+label);n.props.onClick?.();render();render();},submit(){find(n=>n.type==='form')[0].props.onSubmit({preventDefault(){}});render();render();},update(next){props={...props,...next};render();render();},async flush(){await tick();render();render();await tick();render();render();},timeout(){const timer=[...timers.values()].find(t=>t.ms===15000);assert.ok(timer,'15s watchdog');timer.fn();render();render();},unmount(){mounted=false;slots.forEach(s=>s?.cleanup?.());}};
}
function editor(overrides={}){return harness('PersonalGoalEditor',{controller:controller(),today,onLeave(){},onSaved(){},...overrides});}
function fillListening(h){h.change('开启听读目标',true);h.change('听读目标分数','650');h.change('听读考试日期','2027-01-30');}

test('new goals stay unchecked and blank, opening and skipping a diagnostic write nothing',()=>{
  let writes=0;const h=editor({controller:controller({save:async()=>{writes++;return true;}})});
  for(const goal of ['听读','口语']){assert.equal(h.control(`开启${goal}目标`).props.checked,false);assert.equal(h.control(`${goal}目标分数`).props.value,'');assert.equal(h.control(`${goal}考试日期`).props.value,'');assert.equal(h.control(`${goal}目标分数`).props.disabled,true);}
  assert.equal(h.find(n=>n.props?.['aria-label']==='每天共享可用分钟').length,1);assert.equal(h.find(n=>n.type==='input'&&/^周/.test(n.props?.['aria-label']||'')).length,7);
  h.click('跳过摸底');assert.match(text(h.tree),/已跳过摸底，未生成能力分数/);assert.equal(writes,0);h.submit();assert.equal(writes,0);assert.doesNotMatch(text(h.tree),/当前能力|预计得分/);h.unmount();
});

test('unchecked filled inputs and enabled incomplete goals never create a plan',()=>{
  let writes=0;const h=editor({controller:controller({save:async()=>{writes++;return true;}})});
  h.change('听读目标分数','650');h.change('听读考试日期','2027-01-30');h.submit();assert.equal(writes,0);
  h.change('开启口语目标',true);h.submit();assert.equal(writes,0);assert.match(text(h.tree),/请填写目标分数和日期或周期/);h.unmount();
});

test('both independent goals save together with one time budget, weekdays and an explicit skipped diagnostic',async()=>{
  const calls=[];let saved=0;const h=editor({controller:controller({save:async(draft,day)=>{calls.push({draft,day});return true;}}),onSaved(){saved++;}});
  fillListening(h);h.change('开启口语目标',true);h.change('口语目标分数','130');h.change('口语安排方式','cycle');h.change('口语周期周数','8');h.change('每天共享可用分钟','45');h.change('周二',false);h.change('周四',false);h.change('周五',false);h.change('周日',true);h.click('跳过摸底');h.submit();await h.flush();
  assert.equal(calls.length,1);assert.equal(saved,1);assert.equal(calls[0].day,today);const d=calls[0].draft;
  assert.deepEqual(JSON.parse(JSON.stringify(d.lr)),{enabled:true,target:650,deadline:{kind:'date',date:'2027-01-30'}});assert.deepEqual(JSON.parse(JSON.stringify(d.speaking)),{enabled:true,target:130,deadline:{kind:'cycle',weeks:8,startDate:today}});assert.equal(d.minutes,45);assert.deepEqual(Array.from(d.weekdays),[1,3,7]);assert.equal(d.diagnostic,'skipped');h.submit();await h.flush();assert.equal(calls.length,1);h.unmount();
});

test('a midweek speaking-cycle edit preserves the listening fixed date and untouched cycle anchors',async()=>{
  for(const weeks of ['6','8']){const before=savedPlan();let result;const h=editor({controller:controller({value:before,save:async draft=>{result=domain.preparePersonalPlan(before,draft,today);return true;}})});h.change('口语周期周数',weeks);h.submit();await h.flush();assert.deepEqual(JSON.parse(JSON.stringify(result.lr)),JSON.parse(JSON.stringify(before.lr)));assert.equal(result.speaking.deadline.startDate,weeks==='6'?'2026-11-04':today);assert.equal(result.speaking.deadline.weeks,Number(weeks));assert.equal(result.createdOn,before.createdOn);h.unmount();}
});

test('pending saves lock duplicates and false needs readback without claiming success or saving again',async()=>{
  const request=deferred();let writes=0,reads=0,saved=0;const c=controller({save:()=>{writes++;return request.promise;},refresh:async()=>{reads++;c.value=savedPlan();}}),pending=[];
  const h=editor({controller:c,onSaved(){saved++;},onPendingChange:value=>pending.push(value)});fillListening(h);h.submit();h.submit();assert.equal(writes,1);assert.equal(h.button('保存中…').props.disabled,true);assert.equal(h.button('返回').props.disabled,true);assert.ok(pending.includes(true));
  request.resolve(false);await h.flush();assert.equal(saved,0);assert.equal(h.button('保存个性化计划').props.disabled,true);assert.match(text(h.tree),/保存结果尚未确认/);h.click('重新读取计划');await h.flush();assert.equal(reads,1);assert.equal(writes,1);assert.equal(saved,0);assert.match(text(h.tree),/重新读取不代表上一笔保存已确认/);h.click('保留草稿继续修改');assert.equal(h.control('听读目标分数').props.value,'650');assert.equal(h.button('保存个性化计划').props.disabled,false);h.unmount();
});

test('a throwing save retains the draft and attempted-exit warning, with conflict text and a read action',async()=>{
  let saved=0,left=0;const c=controller({save:async()=>{c.error='计划已在另一页面更新';throw Error('结果未知');}}),h=editor({controller:c,onSaved(){saved++;},onLeave(){left++;}});fillListening(h);h.submit();await h.flush();assert.equal(saved,0);assert.equal(h.control('听读目标分数').props.value,'650');assert.match(text(h.tree),/计划已在另一页面更新/);assert.ok(h.button('重新读取计划'));h.click('返回');assert.match(text(h.tree),/离开不会撤销已发操作/);h.click('仍返回');assert.equal(left,1);h.unmount();
});

test('a 15-second unknown result permits guarded exit and a late true cannot close the editor',async()=>{
  const request=deferred();let saved=0,left=0;const h=editor({controller:controller({save:()=>request.promise}),onSaved(){saved++;},onLeave(){left++;}});fillListening(h);h.submit();h.timeout();assert.match(text(h.tree),/15秒/);assert.equal(h.button('返回').props.disabled,false);request.resolve(true);await h.flush();assert.equal(saved,0);assert.equal(h.button('保存个性化计划').props.disabled,true);h.click('返回');h.click('仍返回');assert.equal(left,1);h.unmount();
});

test('unmount and an unreadable owner transition discard late successful results',async()=>{
  for(const mode of ['unmount','owner-unreadable']){const request=deferred();let saved=0;const c=controller({save:()=>request.promise}),h=editor({controller:c,onSaved(){saved++;}});fillListening(h);h.submit();if(mode==='unmount')h.unmount();else h.update({controller:controller({ready:false})});request.resolve(true);await h.flush();assert.equal(saved,0,mode);assert.equal(h.lateWrites,0,mode);if(mode!=='unmount')h.unmount();}
});

test('dirty exit keeps edits until explicit discard and never writes without submission',()=>{
  let writes=0,left=0;const h=editor({controller:controller({save:async()=>{writes++;return true;}}),onLeave(){left++;}});fillListening(h);h.click('返回');assert.match(text(h.tree),/尚未提交的修改将被放弃/);h.click('继续编辑');assert.equal(h.control('听读考试日期').props.value,'2027-01-30');assert.equal(writes,0);h.click('返回');h.click('放弃修改');assert.equal(left,1);assert.equal(writes,0);h.unmount();
});

test('a delayed first read hydrates the existing plan and adopting readback is never a save',async()=>{
  const c=controller({ready:false});let writes=0,saved=0;c.save=async()=>{writes++;return true;};const h=editor({controller:c,onSaved(){saved++;}});assert.equal(h.button('保存个性化计划').props.disabled,true);assert.equal(h.button('返回').props.disabled,false);h.update({controller:{...c,ready:true,value:savedPlan()}});assert.equal(h.control('听读目标分数').props.value,'650');assert.equal(h.control('口语周期周数').props.value,'6');h.unmount();assert.equal(writes,0);assert.equal(saved,0);
  const d=controller({value:savedPlan(),save:async()=>false});const v=editor({controller:d});v.change('口语周期周数','8');v.submit();await v.flush();v.click('重新读取计划');await v.flush();v.click('采用读回计划');assert.equal(v.control('口语周期周数').props.value,'6');assert.match(text(v.tree),/尚未再次提交/);v.unmount();
});

test('shared budget and weekday validation reject impossible drafts without resetting either goal',()=>{
  let writes=0;const h=editor({controller:controller({save:async()=>{writes++;return true;}})});fillListening(h);for(const value of ['','4','121','5.5']){h.change('每天共享可用分钟',value);h.submit();assert.equal(writes,0);}h.change('每天共享可用分钟','25');for(const day of ['周一','周二','周三','周四','周五'])h.change(day,false);h.submit();assert.equal(writes,0);assert.equal(h.control('听读考试日期').props.value,'2027-01-30');h.unmount();
});

test('summary never invents an enabled goal or ability and explains local-only coverage',()=>{
  let edited=0;const h=harness('PersonalPlanSummary',{plan:null,onEdit(){edited++;}});assert.match(text(h.tree),/尚未制定个性化计划/);assert.doesNotMatch(text(h.tree),/650|130/);assert.match(text(h.tree),/JSON 备份和云同步暂不包含/);h.click('制定个性化计划');assert.equal(edited,1);h.update({plan:savedPlan()});assert.match(text(h.tree),/听读：目标 650 分.*2027-01-30/);assert.match(text(h.tree),/口语：目标 130 分.*6 周/);assert.match(text(h.tree),/共享每天 25 分钟/);assert.match(text(h.tree),/不承诺达到目标分数/);h.unmount();
});
