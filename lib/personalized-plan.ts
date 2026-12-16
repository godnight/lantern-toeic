import {z} from 'zod';

const validDate=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const date=z.string().refine(validDate,'请选择有效日期');
const deadline=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('date'),date}).strict(),
  z.object({kind:z.literal('cycle'),weeks:z.number().int().min(1).max(104),startDate:date}).strict(),
]);
const goal=(oral:boolean)=>z.object({enabled:z.boolean(),target:z.number().int().nullable(),deadline:deadline.nullable()}).strict().superRefine((g,c)=>{
  if(g.enabled&&(g.target===null||g.target<(oral?0:10)||g.target>(oral?200:990)||g.target%(oral?10:5)!==0||!g.deadline))c.addIssue({code:'custom',message:'请填写目标分数和日期或周期'});
});
export const personalPlanSchema=z.object({schemaVersion:z.literal(1),revision:z.number().int().min(1),createdOn:date,updatedOn:date,
  lr:goal(false),speaking:goal(true),minutes:z.number().int().min(5).max(120),weekdays:z.array(z.number().int().min(1).max(7)).min(1).max(7).refine(a=>new Set(a).size===a.length),
  diagnostic:z.enum(['not-taken','skipped']),
}).strict().refine(p=>p.lr.enabled||p.speaking.enabled,'请至少选择一个学习目标');
export type PersonalPlan=z.infer<typeof personalPlanSchema>;
export type PersonalGoal=PersonalPlan['lr'];
export type PersonalPlanDraft=Omit<PersonalPlan,'schemaVersion'|'revision'|'createdOn'|'updatedOn'>;
export function offsetDate(day:string,n:number){if(!validDate(day))throw Error('无效学习日期');const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function goalDate(g:PersonalGoal){return !g.deadline?'':g.deadline.kind==='date'?g.deadline.date:offsetDate(g.deadline.startDate,g.deadline.weeks*7-1);}
export function preparePersonalPlan(previous:PersonalPlan|null,draft:PersonalPlanDraft,today:string):PersonalPlan{
  if(!validDate(today))throw Error('无效学习日期');
  const update=(g:PersonalGoal,old?:PersonalGoal):PersonalGoal=>{
    if(!g.enabled)return {...g};
    if(g.deadline?.kind==='cycle')return {...g,deadline:{...g.deadline,startDate:old?.deadline?.kind==='cycle'&&old.deadline.weeks===g.deadline.weeks?old.deadline.startDate:today}};
    if(g.deadline?.kind==='date'&&g.deadline.date<today&&!(old?.enabled&&old.deadline?.kind==='date'&&old.deadline.date===g.deadline.date))throw Error('新目标日期不能早于今天');
    return {...g};
  };
  return personalPlanSchema.parse({...draft,lr:update(draft.lr,previous?.lr),speaking:update(draft.speaking,previous?.speaking),schemaVersion:1,revision:(previous?.revision??0)+1,createdOn:previous?.createdOn??today,updatedOn:today});
}
export type PlanQuestion={id:string;part:number;groupId?:string};
export type JourneyInput={today:string;questions:readonly PlanQuestion[];attemptedIds:readonly string[];doneTodayIds:readonly string[];dueIds:readonly string[];activeIds:readonly string[];activeRemaining:number;dueWords:number;newWords:number|null;wordPlan?:{dailyNew:number;weekdays:readonly number[];remaining:number};spentMinutes:number;promptIds:readonly string[]};
export function personalJourneyProgress(checkinMinutes:number,attemptSeconds:number,recordingSeconds:number,newWordsDone:number,reviewWordsDone:number,sessions:readonly {questionIds:readonly string[];steps:readonly {status:string}[]}[],dueIds:readonly string[]=[]){
  const due=new Set(dueIds);return {spentMinutes:Math.max(checkinMinutes,Math.ceil((attemptSeconds+recordingSeconds)/60)+newWordsDone+reviewWordsDone),activeIds:sessions.flatMap(session=>session.questionIds),activeRemaining:sessions.reduce((sum,session)=>sum+session.steps.filter((step,index)=>step.status!=='applied'||due.has(session.questionIds[index])).length,0)};
}
type Unit={ids:string[];part:number;minutes:number};
function units(questions:readonly PlanQuestion[]):Unit[]{const map=new Map<string,Unit>();for(const q of questions){const key=q.groupId?`${q.part}:${q.groupId}`:q.id;let unit=map.get(key);if(!unit){unit={ids:[],part:q.part,minutes:0};map.set(key,unit);}unit.ids.push(q.id);unit.minutes+=2;}return [...map.values()];}
function shares(minutes:number,p:PersonalPlan,today:string){
  const weight=(g:PersonalGoal,multiplier:number)=>{const until=goalDate(g);return !g.enabled||!until||until<today?0:multiplier/Math.max(7,Math.ceil((Date.parse(until+'T12:00:00Z')-Date.parse(today+'T12:00:00Z'))/86400000)+1);};
  const lr=weight(p.lr,2),oral=weight(p.speaking,1);const a=lr+oral?Math.floor(minutes*lr/(lr+oral)):0;return {lr:a,oral:lr+oral?minutes-a:0};
}
/** Conservative time estimates, never a diagnosis, predicted score or automatic write. */
export function personalizedDay(plan:PersonalPlan,input:JourneyInput){
  personalPlanSchema.parse(plan);if(!validDate(input.today))throw Error('无效学习日期');
  if([input.spentMinutes,input.activeRemaining,input.dueWords,input.newWords??0].some(value=>!Number.isFinite(value)||value<0))throw Error('学习进度暂时无法核对');
  const weekday=(new Date(input.today+'T12:00:00Z').getUTCDay()||7),budget=plan.weekdays.includes(weekday)?plan.minutes:0;
  const spent=Math.max(0,Math.ceil(input.spentMinutes)),all=units(input.questions),due=new Set(input.dueIds),active=new Set(input.activeIds),done=new Set(input.doneTodayIds),used=new Set(input.attemptedIds);
  let remaining=Math.max(0,budget-spent);const allocation={review:0,active:0,words:0,listening:0,reading:0,speaking:0};
  const reviewIds:string[]=[];let deferredReview=0;
  const wordReview=Math.max(0,Math.floor(input.dueWords));const reservedWordReview=Math.min(remaining,wordReview);allocation.review+=reservedWordReview;remaining-=reservedWordReview;deferredReview+=wordReview-reservedWordReview;
  for(const unit of all.filter(u=>u.ids.some(id=>due.has(id))&&!u.ids.some(id=>active.has(id)))){
    if(unit.minutes<=remaining){reviewIds.push(...unit.ids);allocation.review+=unit.minutes;remaining-=unit.minutes;}else deferredReview+=unit.ids.length;
  }
  const activeNeed=Math.max(0,Math.floor(input.activeRemaining))*2;allocation.active=Math.min(remaining,activeNeed);remaining-=allocation.active;
  const activeOverrun=activeNeed-allocation.active;
  const split=shares(remaining,plan,input.today);let lr=deferredReview||activeOverrun?0:split.lr,oral=deferredReview||activeOverrun?0:split.oral;
  const wordCount=plan.lr.enabled&&goalDate(plan.lr)>=input.today?(input.newWords===null?Math.min(15,Math.floor(lr/3)):Math.max(0,Math.floor(input.newWords))):0;
  // Existing vocabulary quotas stay intact; if they exceed the envelope no new practice is piled on.
  allocation.words=Math.min(lr,wordCount);lr-=allocation.words;const wordOverrun=wordCount-allocation.words;if(wordOverrun){lr=0;oral=0;}
  const available=all.filter(u=>!u.ids.some(id=>active.has(id)||due.has(id)||done.has(id)||used.has(id)));
  const rotation=Math.floor(Date.parse(input.today+'T12:00:00Z')/86400000);const rotated=available.length?[...available.slice(rotation%available.length),...available.slice(0,rotation%available.length)]:[];
  const listeningIds:string[]=[],readingIds:string[]=[];
  for(const listening of [true,false]){const unit=rotated.find(u=>(u.part<=4)===listening&&u.minutes<=lr);if(unit){(listening?listeningIds:readingIds).push(...unit.ids);allocation[listening?'listening':'reading']+=unit.minutes;lr-=unit.minutes;}}
  const oralCount=Math.min(Math.floor(oral/3),input.promptIds.length,2),speakingIds=input.promptIds.slice(0,oralCount);allocation.speaking=oralCount*3;
  const allocated=Object.values(allocation).reduce((a,b)=>a+b,0);
  return {date:input.today,budget,spent,remainingBudget:Math.max(0,budget-spent),allocation,allocated,freeMinutes:Math.max(0,budget-spent-allocated),wordCount,reviewIds,listeningIds,readingIds,speakingIds,deferredReview,activeOverrun,wordOverrun,
    note:'时间为保守估计；到期复习优先，已保存词组和练习不重排，漏学不翻倍，不承诺目标分数。'};
}
export function personalizedWeek(plan:PersonalPlan,input:JourneyInput){let left=input.wordPlan?Math.max(0,input.wordPlan.remaining-(input.newWords??0)):0;return Array.from({length:7},(_,i)=>{if(!i)return personalizedDay(plan,input);const today=offsetDate(input.today,i),weekday=new Date(today+'T12:00:00Z').getUTCDay()||7;const newWords=input.wordPlan?(input.wordPlan.weekdays.includes(weekday)?Math.min(left,input.wordPlan.dailyNew):0):null;if(newWords!==null)left-=newWords;return personalizedDay(plan,{...input,today,newWords,doneTodayIds:[],spentMinutes:0,dueIds:[],dueWords:0,activeIds:[],activeRemaining:0});});}
