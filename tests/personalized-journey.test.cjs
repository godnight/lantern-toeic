const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const jsx=(type,props)=>({type,props}),loader=require('./helpers/actual-source-loader.cjs').createSourceLoader({root:path.resolve(__dirname,'..'),imports:{'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'}}});
const {PersonalJourney}=loader.load('app/learn/personalized-journey.tsx'),{preparePersonalPlan}=loader.load('lib/personalized-plan.ts');
const plan=()=>preparePersonalPlan(null,{lr:{enabled:true,target:650,deadline:{kind:'date',date:'2027-01-01'}},speaking:{enabled:true,target:130,deadline:{kind:'cycle',weeks:6,startDate:'2026-11-25'}},minutes:90,weekdays:[1,2,3,4,5,6,7],diagnostic:'skipped'},'2026-11-25');
const input=()=>({today:'2026-11-25',questions:[{id:'l1',part:3,groupId:'unit'},{id:'l2',part:3,groupId:'unit'},{id:'r1',part:6}],attemptedIds:[],doneTodayIds:[],dueIds:[],activeIds:[],activeRemaining:0,dueWords:0,newWords:15,spentMinutes:0,promptIds:['oral1','oral2']});
const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):tree&&typeof tree==='object'?[tree,...nodes(tree.props?.children)]:[];
const text=tree=>Array.isArray(tree)?tree.map(text).join(''):tree&&typeof tree==='object'?text(tree.props?.children):tree==null?'':String(tree);
const props=()=>({plan:plan(),input:input(),ready:true,error:'',onPlan(){},onWords(){},onReview(){},onPractice(){},onSpeaking(){}});
test('actual journey callbacks carry the displayed complete queues and explicit speaking intent',()=>{
 const calls=[],tree=PersonalJourney({...props(),onPractice:(ids,kind)=>calls.push({ids:[...ids],kind}),onSpeaking:id=>calls.push({oral:id}),onWords:()=>calls.push('words'),onReview:()=>calls.push('review')});
 const button=name=>nodes(tree).find(n=>n.type==='button'&&text(n)===name);
 assert.equal(button('开始今日听力').props.disabled,false);button('开始今日听力').props.onClick();button('开始今日阅读').props.onClick();button('开始今日口语').props.onClick();button('打开背词').props.onClick();button('查看到期复习').props.onClick();
 assert.deepEqual(calls,[{ids:['l1','l2'],kind:'listening'},{ids:['r1'],kind:'reading'},{oral:'oral1'},'words','review']);assert.match(text(tree),/90 分钟/);assert.match(text(tree),/不承诺目标分数/);
});
test('loading or corrupt source progress never displays actionable zero-state new tasks',()=>{
 for(const override of [{ready:false},{error:'旧练习不可读'},{input:{...input(),dueWords:NaN}}]){const tree=PersonalJourney({...props(),...override});assert.equal(nodes(tree).filter(n=>n.type==='button'&&/^开始今日/.test(text(n))).length,0);assert.equal(nodes(tree).filter(n=>n.type==='button'&&text(n)==='设置个性化目标').length,1);}
});
test('review overflow and active groups suppress additional practice while preserving the source',()=>{
 const source={...input(),dueWords:90,activeIds:['l1','l2'],activeRemaining:2},snapshot=JSON.stringify(source),tree=PersonalJourney({...props(),input:source});
 assert.equal(JSON.stringify(source),snapshot);assert.match(text(tree),/原未完成练习/);assert.match(text(tree),/未追加超额新任务/);assert(nodes(tree).filter(n=>n.type==='button'&&/^开始今日/.test(text(n))).every(n=>n.props.disabled));
});
