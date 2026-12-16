import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {LrGoalPlannerV2} from '../../app/learn/lr-goal-v2';
import {createPracticeWorkflow} from '../../lib/practice-workflow';
import type {Question} from '../../lib/study-model';
import fixtures from '../fixtures/lr-goal-v2.json';
import type {LrContextV2,LrGoalV2} from '../../lib/lr-goal-v2';

const native=new URLSearchParams(location.search).get('mode')==='native';
const questions:Question[]=fixtures.cases.near.units.flatMap(u=>u.questionIds.map(id=>({id,part:u.part,groupId:u.id,title:id,prompt:'Synthetic internal exercise.',options:['A','B','C','D'],correctIndex:0,explanation:'A',evidence:'A',skill:'details',difficulty:'basic'})));
const facts=new Map<string,unknown>();
const ready=createPracticeWorkflow({scope:{kind:native?'harmony-owner':'web-owner',ownerId:'synthetic-lr-v2-A'},questions,factory:indexedDB,name:'lr-v2-browser-synthetic',timezone:'Asia/Shanghai',legacy:{addAttempt:a=>{facts.set(a.id,a);return true;},addCheckin:c=>{facts.set(c.id,c);return true;},readAttempt:id=>facts.get(id) as never,readCheckin:id=>facts.get(id) as never},now:()=>new Date('2026-11-26T12:00:00Z')});
const qa={events:[] as unknown[],snapshot:async()=>JSON.parse(JSON.stringify(await (await ready).readProjection())),close:async()=>{(await ready).close();}};
Object.assign(window,{__lrV2:qa});
function Fixture(){
  const [scenario,setScenario]=useState<'near'|'large'|'unknown'>('near');
  const context=fixtures.cases[scenario] as LrContextV2,scopeKey=(native?'native':'web')+':synthetic-lr-v2-A';
  return <><p>仅合成源码验证 · {native?'鸿蒙共享入口参数（不是ArkWeb）':'Web入口参数'} · 无真实成绩、账号或音频；不作为正式界面截图。</p><label>基线场景<select aria-label="基线场景" value={scenario} onChange={e=>setScenario(e.target.value as typeof scenario)}><option value="near">接近目标</option><option value="large">差距较大</option><option value="unknown">未知</option></select></label>
    <LrGoalPlannerV2 key={scenario} initial={fixtures.goal as LrGoalV2} scopeKey={scopeKey} context={context} current={()=>({scopeKey,canAccess:true,context})}
      onPractice={async(ids,requestId)=>{const queue=questions.filter(q=>ids.includes(q.id)),service=await ready;const result=await service.start(queue,{mode:'new',requestId,unitIds:[...new Set(queue.map(q=>`group:${q.part}:${q.groupId}`))]});qa.events.push({ids,requestId,result});return {status:result.status==='started'||result.status==='restored'?'applied':result.status==='pending'?'pending':'blocked'};}}
      onContinue={async id=>{const r=await (await ready).resume(id);return {status:r.status==='restored'?'applied':'blocked'};}}
      onWords={count=>qa.events.push({words:count})} onReview={ids=>qa.events.push({review:ids})}/></>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
