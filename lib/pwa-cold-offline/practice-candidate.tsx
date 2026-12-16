'use client';
import {useEffect,useRef,useState} from 'react';
import type {AccountAccess} from '../session-proof';
import {LearningAccessContext} from '../learning-access';
import {useStudy} from '../use-study';
import {createPracticeWorkflow,type PracticeProjection,type PracticeSession,type PracticeResult} from '../practice-workflow';
import type {Question} from '../study-model';
import Practice from '../../app/learn/practice';
import PracticeSettlement from '../../app/learn/practice-settlement';
import type {PwaOfflineCandidate} from './client';

/** Independent preparation entry, deliberately not StudyWorkspace. Only the
 * supplied frozen ordinary questions, their workflow, Attempt and Checkin are
 * exposed. No real profile opt-in or production route imports this component. */
export function OfflinePracticeCandidate({client,questions}:{client:PwaOfflineCandidate;questions:Question[]}){
 const [access,setAccess]=useState<AccountAccess|null>(null),[status,setStatus]=useState('离线学习未启用');
 const install=(next:AccountAccess|null)=>{setAccess(next);setStatus(next?'隔离候选已解锁':'离线学习已锁定');};
 useEffect(()=>{void client.restore().then(install);const timer=setInterval(()=>setAccess(old=>old&&!old.canAccess()?null:old),250);return()=>clearInterval(timer);},[client]);
 return <main><h1>离线学习工程候选</h1><p role="status">{status}</p><p>默认关闭，个人设备入口尚未接入产品。</p>
 <button onClick={()=>void client.requestPermit().then(install,()=>install(null))}>申请隔离测试许可</button>
 <button onClick={()=>void client.revoke().then(()=>install(null))}>撤销本机许可</button>
 {access?<LearningAccessContext.Provider value={access}><OrdinaryPractice key={access.owner+':'+access.epoch} access={access} client={client} questions={questions}/></LearningAccessContext.Provider>:<p data-testid="locked">需要在线确认后才能打开本机学习。</p>}</main>;
}
export function OrdinaryPractice({access,client,questions,maxQuestions=1}:{access:AccountAccess;client:PwaOfflineCandidate;questions:Question[];maxQuestions?:number}){
 const study=useStudy(access.owner,false),latest=useRef(study);latest.current=study;
 const [workflow]=useState(()=>createPracticeWorkflow({scope:{kind:'web-owner',ownerId:access.owner!},questions,timezone:'Asia/Shanghai',isCurrent:access.canAccess,seenQuestionIds:()=>latest.current.data.attempts.map(a=>a.qid),firstAttemptsFor:qid=>latest.current.data.attempts.filter(a=>a.qid===qid&&a.mode==='first'),legacy:{addAttempt:(a,v)=>latest.current.addAttempt(a,v),addCheckin:c=>latest.current.addCheckin(c),readAttempt:id=>latest.current.readAttempt(id),readCheckin:id=>latest.current.readCheckin(id)}}));
 const [projection,setProjection]=useState<PracticeProjection|null>(null),[sessionId,setSessionId]=useState<string|null>(null),[settlement,setSettlement]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const owner=access.owner!,online=access.scope==='remote';
 const run=<T,>(kind:'attempt'|'checkin'|'read',task:()=>Promise<T>)=>online?client.onlineLocal(access,kind,task):client.local(owner,kind,task);
 const allowed=(session:PracticeSession)=>session.queue.length>0&&session.queue.every(q=>q.part===5&&!q.groupId&&!q.image);
 const queue=questions.filter(q=>q.part===5&&!q.groupId&&!q.image).slice(0,maxQuestions);
 const refresh=async()=>{const p=await run('read',async()=>(await workflow).readProjection());setProjection(p);return p;};
 useEffect(()=>{if(!study.recordsReadable)return;let alive=true;void refresh().then(p=>{if(!alive)return;const active=p.sessions.find(s=>s.id===p.activeSessionId&&allowed(s)),pending=p.pendingSettlements.find(allowed);setSessionId(active?.id??pending?.id??null);setSettlement(!active&&!!pending);}).catch(()=>{if(alive)setError('本机学习已锁定');});return()=>{alive=false;};},[study.recordsReadable]);
 useEffect(()=>()=>{void workflow.then(w=>w.close());},[workflow]);
 const session:PracticeSession|undefined=projection?.sessions.find(s=>s.id===sessionId&&allowed(s));
 const act=async(kind:'attempt'|'checkin',run:()=>Promise<PracticeResult>):Promise<PracticeResult>=>{setBusy(true);try{const r=await (online?client.onlineLocal(access,kind,run):client.local(owner,kind,run));await refresh();return r;}catch{setError('本机学习已锁定');return {status:'blocked',reason:'offline-locked'};}finally{setBusy(false);}};
 const ok=(r:{status:string})=>['started','restored','applied','replayed','updated'].includes(r.status);
 return <section data-testid="ordinary-study"><p>本机作答 <span data-testid="attempt-count">{study.data.attempts.length}</span> · 记时 <span data-testid="checkin-count">{study.data.checkins.length}</span></p>
 <button className="button secondary" disabled={!study.recordsReadable||busy} onClick={()=>void act('attempt',async()=>(await workflow).start(queue,{unitIds:[...new Set(queue.map(q=>q.groupId?`group:${q.part}:${q.groupId}`:`question:${q.id}`))]})).then(r=>{if('sessionId'in r&&r.sessionId){setSessionId(r.sessionId);setSettlement(false);}})}>{online?'开始阅读练习':'开始缓存练习'}</button>
 <button className="button secondary" onClick={()=>void (online?client.onlineSyncOnce(owner):client.syncOnce(owner)).then(value=>setError(value?'本次补传完成':'本次补传未确认'))}>联网补传</button>
 {error&&<p role="alert">{error}</p>}
 {session&&settlement?<PracticeSettlement session={session} updateDraft={(id,draft)=>act('checkin',async()=>(await workflow).updateSettlementDraft(id,draft))} settle={(id,draft)=>act('checkin',async()=>(await workflow).settle(id,draft))} onClose={()=>{setSettlement(false);setSessionId(null);}}/>:session?<Practice queue={session.queue} attempts={study.data.attempts} onAttempt={()=>false} onClose={()=>setSessionId(null)} onFinish={()=>setSettlement(true)} durable={{revision:session.revision,training:session.training,steps:session.steps,blocked:session.integrityError??undefined,cursor:session.cursor,choice:session.steps[session.cursor]?.choice??null,submitted:session.steps[session.cursor]?.status==='applied',finished:session.status==='completed',correct:session.steps.filter(s=>s.attempt?.correct).length,busy,submit:async(choice,seconds,permit,confidence)=>ok(await act('attempt',async()=>(await workflow).submit(session.id,choice,seconds,session.cursor,permit,confidence))),next:async()=>ok(await act('attempt',async()=>(await workflow).next(session.id,session.cursor))),updateTraining:write=>act('attempt',async()=>(await workflow).updateTraining(session.id,write))}}/>:null}</section>;
}
