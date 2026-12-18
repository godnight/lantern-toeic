'use client';
import {useEffect,useRef,useState,type ReactNode,type Ref} from 'react';
import {Headphones,Mic,BookOpen,Clock} from 'lucide-react';
import {Tabs,TabsContent,TabsList,TabsTrigger} from '@/components/ui/tabs';
import {PARTS,createId,type Question} from '@/lib/study-model';
import {LISTENING_COURSE,READING_COURSE} from '@/lib/capacity-reading-edition';
import {CapacityReadingPanel} from './capacity-reading-panel';
import {PUBLIC_COURSE_EDITION} from '@/lib/public-course-edition';
import {claimPracticeHistory,type PracticeHistoryTarget} from '@/lib/practice-history-browser';
import {practiceUnits} from '@/lib/practice-selection';
import {practiceProgressText,type PracticeTaskOrigin} from '@/lib/practice-task';
import type {PracticeSession} from '@/lib/practice-workflow';
import {taskSessions as matchingTasks} from './practice-records';
import './practice-pages.css';
type Task={origin:PracticeTaskOrigin;label:string};
type Props={questions:Question[];listening:Question[];busy:boolean;speakingMode?:'practice'|'history'|'none';tab:string;onTab:(value:string)=>void;
 onStart:(items:Question[],task?:Task)=>unknown;onPart:(part:number,task?:Task)=>unknown;onCustom:(part:number|undefined,count:number,task?:Task)=>unknown;
 onWrong:(part:number|undefined,count:number,task?:Task)=>unknown;onListeningWrong:(task?:Task)=>unknown;onMock:()=>void;mockEntryRef?:Ref<HTMLButtonElement>;children:ReactNode;
 listeningFocused?:boolean;onListeningFocusChange?:(active:boolean)=>void;practiceSessions?:PracticeSession[];renderBatchAction?:(collection:string,items:Question[])=>ReactNode;renderTaskAction?:(origin:PracticeTaskOrigin,label:string,start:()=>void,startLabel?:string)=>ReactNode;onRecords?:()=>void;recordsContent?:ReactNode};
export function PracticeHome({questions,listening,busy,tab:requestedTab,speakingMode='practice',onTab,onStart,onPart,onCustom,onWrong,onListeningWrong,onMock,mockEntryRef,children,renderBatchAction,renderTaskAction,onRecords,recordsContent,practiceSessions=[],listeningFocused,onListeningFocusChange}:Props){
 const tab=speakingMode==='none'?'lr':requestedTab;
 const [localListening,setLocalListening]=useState(false),listeningEntry=useRef<HTMLButtonElement>(null);
 const listeningOpen=listeningFocused??localListening;
 const listeningRoot=useRef<HTMLElement>(null),recordFocus=useRef<string|null>(null),hadRecords=useRef(!!recordsContent);
 useEffect(()=>{const returning=hadRecords.current&&!recordsContent;hadRecords.current=!!recordsContent;if(returning&&listeningOpen&&recordFocus.current){const label=recordFocus.current;requestAnimationFrame(()=>{const item=[...listeningRoot.current?.querySelectorAll<HTMLButtonElement>('button[data-task-primary]')||[]].find(button=>button.getAttribute('aria-label')===label);item?.focus({preventScroll:true});});}},[recordsContent,listeningOpen]);
 const originY=useRef(0),previousListening=useRef(listeningOpen);
 const setListeningOpen=(active:boolean)=>{
  if(active&&typeof window!=='undefined')originY.current=window.scrollY;
  setLocalListening(active);
  onListeningFocusChange?.(active);
 };
 // The hardware Back handler changes the controlled prop directly. Restore
 // the parent location on the transition, regardless of who closed the page.
 useEffect(()=>{
  if(previousListening.current===listeningOpen)return;
  previousListening.current=listeningOpen;
  window.scrollTo({top:listeningOpen?0:originY.current,behavior:'instant'});
  if(!listeningOpen)listeningEntry.current?.focus({preventScroll:true});
 },[listeningOpen]);
 const exitListening=useRef(()=>{});exitListening.current=()=>setListeningOpen(false);
 const listeningLease=useRef({token:'',active:false,release:null as ReturnType<typeof setTimeout>|null,target:undefined as PracticeHistoryTarget|undefined});
 useEffect(()=>{
  if(!listeningOpen||!window.history?.pushState)return;
  const lease=listeningLease.current;if(lease.release!==null){clearTimeout(lease.release);lease.release=null;}if(!lease.token)lease.token=createId();lease.active=true;const token=lease.token;
  const pop=(event:PopStateEvent)=>{if(!lease.active||event.state?.lanternPracticeSubview===token)return;event.stopImmediatePropagation?.();exitListening.current();};
  const route=claimPracticeHistory(token,'lanternPracticeSubview',pop,lease.target);lease.target=route.target;
  if(window.history.state?.lanternPracticeSubview!==token){if(route.reuse)window.history.replaceState({...route.base,lanternPracticeSubview:token},'');else window.history.pushState({...window.history.state,lanternPracticeSubview:token},'');}route.own();
  return()=>{lease.active=false;route.release();if(lease.release!==null)clearTimeout(lease.release);lease.release=setTimeout(()=>{lease.release=null;if(!lease.active&&window.history.state?.lanternPracticeSubview===token&&window.location.href===route.target.href){route.consume();window.history.back();}},0);};
 },[listeningOpen]);
 const [collection,setCollection]=useState('listening50'),[part,setPart]=useState('all'),[target,setTarget]=useState('5'),[material,setMaterial]=useState('');
 const pool=collection==='listening50'?listening:questions.filter(q=>q.part<=4),units=practiceUnits(pool),selectedUnit=units.find(u=>u.id===(material||units[0]?.id));
 const action=(task:Task,start:()=>void,label='开始')=>renderTaskAction?.(task.origin,task.label,start,label)??<button type="button" className="button secondary" disabled={busy} onClick={start}>{label}</button>;
 const summary=(task:Task,total:number)=>{const matches=matchingTasks(practiceSessions,task.origin);return matches.length===1?practiceProgressText(matches[0]):matches.length>1?`${matches.length}组未完成`:`${total}题`;};
 const custom:Task={origin:{kind:'custom',...(part==='all'?{}:{part:Number(part)}),count:Number(target)},label:part==='all'?'自选综合练习':`自选 · Part ${part}`};
 const wrong:Task={origin:{kind:'wrong',collection:'catalog',...(part==='all'?{}:{part:Number(part)}),count:Number(target)},label:part==='all'?'综合错题':`错题 · Part ${part}`};
 const listeningPage=<section className="v041-section listening-selection"><div className="section-heading"><h2>练习范围</h2></div><div className="listening-collections" role="group" aria-label="听力练习集合"><button type="button" aria-pressed={collection==='listening50'} onClick={()=>{setCollection('listening50');setMaterial('');}}>听力 {listening.length} 题</button><button type="button" aria-pressed={collection==='all'} onClick={()=>{setCollection('all');setMaterial('');}}>全部听力</button></div>
 {PUBLIC_COURSE_EDITION&&!pool.length?<p className="muted">本版暂无所选范围的听力题。</p>:<>
 <div className="listening-whole">{pool.length>200&&renderBatchAction?renderBatchAction(collection,pool):action({origin:{kind:'listening',collection},label:'听力练习'},()=>onStart(pool,{origin:{kind:'listening',collection},label:'听力练习'}),'开始本组')}</div><h3>按题型</h3><div className="v041-task-rows">{[1,2,3,4].map(p=>{const task:Task={origin:{kind:'listening',collection,part:p},label:`听力 · Part ${p}`};return <div className="v041-task-row practice-task-row" key={p}><Headphones size={21}/><span><b>Part {p} · {PARTS[p-1]}</b><small aria-live="polite">{summary(task,pool.filter(q=>q.part===p).length)}</small></span>{action(task,()=>onStart(pool.filter(q=>q.part===p),task))}</div>;})}</div>
 <details className="v041-secondary-tools"><summary>按材料选择</summary><div className="field"><label htmlFor="practice-material">材料</label><select id="practice-material" value={material||units[0]?.id||''} onChange={e=>setMaterial(e.target.value)}>{units.map((unit,i)=><option key={unit.id} value={unit.id}>{i+1}. Part {unit.part} · {unit.questions[0].title}</option>)}</select></div>{selectedUnit&&action({origin:{kind:'material',collection,unitId:selectedUnit.id},label:`材料 · ${selectedUnit.questions[0].title||'Part '+selectedUnit.part}`},()=>onStart(selectedUnit.questions,{origin:{kind:'material',collection,unitId:selectedUnit.id},label:`材料 · ${selectedUnit.questions[0].title||'Part '+selectedUnit.part}`}),'开始这段材料')}</details>{collection==='listening50'&&<div className="listening-wrong">{action({origin:{kind:'wrong',collection,count:listening.length},label:'听力题集错题'},()=>onListeningWrong({origin:{kind:'wrong',collection,count:listening.length},label:'听力题集错题'}),'练听力错题')}</div>}
 </>}</section>;
 if(listeningOpen&&!recordsContent)return <section ref={listeningRoot} className="listening-page" aria-label="听力练习" onClickCapture={event=>{const target=event.target instanceof Element?event.target.closest<HTMLButtonElement>('button[data-task-primary]'):null;if(target)recordFocus.current=target.getAttribute('aria-label');}}><header><button type="button" className="text-button" onClick={()=>setListeningOpen(false)}>返回练习</button><h1>听力练习</h1></header>{LISTENING_COURSE&&<CapacityReadingPanel subject="听力" course={LISTENING_COURSE} sessions={practiceSessions} renderAction={(task,label)=>action(task,()=>onStart(task.questions,task),label)}/>}{listeningPage}</section>;
 return <div className="v041-practice-home">{recordsContent||<Tabs value={tab} onValueChange={onTab}><div className="practice-tab-row"><TabsList className="main-tabs"><TabsTrigger value="lr"><Headphones size={17}/>听力与阅读</TabsTrigger>{speakingMode!=='none'&&<TabsTrigger value="speaking"><Mic size={17}/>{speakingMode==='practice'?'口语':'录音历史'}</TabsTrigger>}</TabsList>{tab==='lr'&&onRecords&&<button type="button" className="text-button" onClick={onRecords}>练习记录</button>}</div>
 <TabsContent value="lr"><section className="v041-section"><button type="button" className="v041-task-row practice-task-row listening-entry" ref={listeningEntry} onClick={()=>setListeningOpen(true)}><Headphones size={21}/><span><b>听力</b><small>Part 1–4</small></span></button></section><section className="v041-section"><h2>阅读</h2><div className="v041-task-rows">{[5,6,7].map(p=>{const task:Task={origin:{kind:'reading',part:p},label:`阅读 · Part ${p}`};return <div className="v041-task-row practice-task-row" key={p}><BookOpen size={21}/><span><b>Part {p} · {PARTS[p-1]}</b><small aria-live="polite">{summary(task,questions.filter(q=>q.part===p).length)}</small></span>{PUBLIC_COURSE_EDITION&&!questions.some(q=>q.part===p)&&!matchingTasks(practiceSessions,task.origin).length?<button type="button" className="button secondary" disabled>暂无题目</button>:action(task,()=>onPart(p,task))}</div>;})}</div></section>
 {READING_COURSE&&<CapacityReadingPanel course={READING_COURSE} sessions={practiceSessions} renderAction={(task,label)=>action(task,()=>onStart(task.questions,task),label)}/>}
 <section className="v041-section"><button className="v041-task-row" type="button" ref={mockEntryRef} onClick={onMock}><Clock size={21}/><span><b>完整听读模考</b><small>题包与考试记录</small></span></button></section>
 <details className="v041-secondary-tools"><summary>自选题数与错题</summary><div className="practice-config"><label className="field">专项<select value={part} onChange={e=>setPart(e.target.value)}><option value="all">所有 Part</option>{PARTS.map((label,i)=><option key={label} value={i+1}>Part {i+1} · {label}</option>)}</select></label><label className="field">目标题数<input type="number" required min="1" max="200" value={target} onChange={e=>setTarget(e.target.value)}/></label></div>{action(custom,()=>onCustom(part==='all'?undefined:Number(part),Number(target),custom),'开始练习')}{action(wrong,()=>onWrong(part==='all'?undefined:Number(part),Number(target),wrong),'练错题')}{action({origin:{kind:'combined',collection:'catalog'},label:'综合练习'},()=>questions.length>200?onCustom(undefined,200,{origin:{kind:'combined',collection:'catalog'},label:'综合练习'}):onStart(questions,{origin:{kind:'combined',collection:'catalog'},label:'综合练习'}),'综合练习')}</details>
 </TabsContent>{speakingMode!=='none'&&<TabsContent value="speaking">{children}</TabsContent>}</Tabs>}</div>;
}
