'use client';
import {useMemo,useState,type ReactNode} from 'react';
import type {CapacityReadingTask,ReadingCourse} from '@/lib/capacity-reading-edition';
import {sortPracticeSessions} from '@/lib/practice-task';
import type {PracticeSession} from '@/lib/practice-workflow';

type Selection={scenario:string;week:number;day:string};
type Props={
  course:ReadingCourse;
  subject?:'阅读'|'听力';
  sessions:readonly PracticeSession[];
  renderAction:(task:CapacityReadingTask,label:string)=>ReactNode;
};

function openingSelection(course:ReadingCourse,sessions:readonly PracticeSession[]):Selection{
  for(const session of sortPracticeSessions(sessions.filter(s=>s.status==='active'&&s.task))){
    const previous=session.task!.origin;
    for(const plan of course.plans){
      for(const week of plan.weeks){
        const slot=week.slots.find(({task})=>task&&task.origin.collection===previous.collection&&task.origin.day===previous.day);
        if(slot)return {scenario:plan.id,week:week.week,day:slot.day};
      }
    }
  }
  const first=course.plans[0];
  const week=first.weeks.find(w=>w.slots.some(s=>s.task))!;
  return {scenario:first.id,week:week.week,day:week.slots.find(s=>s.task)!.day};
}

export function CapacityReadingPanel({course,subject='阅读',sessions,renderAction}:Props){
  const initial=useMemo(()=>openingSelection(course,sessions),[course,sessions]);
  const [choice,setChoice]=useState<Selection|null>(null);
  const [groupId,setGroupId]=useState(course.groups[0].id);
  const selection=choice??initial;
  const plan=course.plans.find(p=>p.id===selection.scenario)!;
  const week=plan.weeks.find(w=>w.week===selection.week)!;
  const slot=week.slots.find(s=>s.day===selection.day)??week.slots[0];
  const group=course.groups.find(g=>g.id===groupId)!;

  return <section className="v041-section capacity-reading" aria-label={'按日'+subject}>
    <h2>按日{subject}</h2>
    <div className="practice-config">
      <label className="field">方案<select className="form-select" value={plan.id} onChange={e=>setChoice({...selection,scenario:e.target.value})}>
        {course.plans.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
      </select></label>
      <label className="field">周次<select className="form-select" value={week.week} onChange={e=>setChoice({...selection,week:Number(e.target.value)})}>
        {plan.weeks.map(w=><option value={w.week} key={w.week}>第 {w.week} 周</option>)}
      </select></label>
      {slot&&<label className="field">{subject}时段<select className="form-select" value={slot.day} onChange={e=>setChoice({...selection,day:e.target.value})}>
        {week.slots.map(s=><option value={s.day} key={s.day}>{s.name}</option>)}
      </select></label>}
    </div>
    {slot?.task?<div>
      <p>{slot.groups.length} 组 · {slot.task.questions.length} 题</p>
      <ol className="capacity-reading-groups">{slot.groups.map(g=><li key={g.id}>{g.label} <small>Part {g.part} · {g.questions.length} 题</small>{subject==='听力'&&renderAction(g,'开始这组')}</li>)}</ol>
      {renderAction(slot.task,'开始本日'+subject)}
    </div>:<p className="muted">{slot?.missing?.length?'本时段的听力材料还在补齐音轨。':slot?'本时段没有安排新'+subject+'题。':'本周为模考周，没有安排日常'+subject+'。'}</p>}
    {!!slot?.missing?.length&&<ul className="capacity-reading-groups">{slot.missing.map(g=><li key={g.id}>{g.label} <small>Part {g.part} · {g.questionCount} 题 · 待补澳音</small></li>)}</ul>}
    <details className="v041-secondary-tools"><summary>{subject==='听力'?'可试听材料':'全部阅读材料'} · {course.groups.length} 组</summary>
      <label className="field">{subject}材料<select className="form-select" value={groupId} onChange={e=>setGroupId(e.target.value)}>
        {course.groups.map(g=><option key={g.id} value={g.id}>Part {g.part} · {g.label} · {g.questions.length} 题</option>)}
      </select></label>
      {renderAction(group,'开始这组')}
      <small>{course.attribution}</small>
    </details>
  </section>;
}
