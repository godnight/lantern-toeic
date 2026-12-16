import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {ChevronRight,ListMusic,Pause,Play} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {ThemeScene} from '@/app/learn/ui-theme';
import type {Theme} from '@/lib/study-model';
import {earStore,earPlaylists,playEar,pauseEar,refreshEar} from './ear-player';
import {EarTranscript} from './EarTranscript';
import {earTranscriptPosition} from './ear-transcript';
import './ear-listening.css';
import {getEarAiDisclosure} from '@/lib/ai-content-provenance';
import {registerNativeBack} from '@/lib/native-host';
import {AiContentLabel} from '@/app/learn/ai-origin-label';
const clock=(time:number)=>Math.floor(time/60)+':'+String(Math.floor(time)%60).padStart(2,'0');
export function EarListeningCard({theme}:{theme:Theme}){
 const state=useSyncExternalStore(earStore.subscribe,earStore.getSnapshot,earStore.getSnapshot);
 const [sheet,setSheet]=useState<'lessons'|'lines'|null>(null),trigger=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLDivElement>(null);
 useEffect(()=>{refreshEar();},[]);
 const lesson=earPlaylists[state.playlist];
 useEffect(()=>{
  if(!sheet||!lesson)return;
  return registerNativeBack(()=>{setSheet(null);return true;},32);
 },[sheet,lesson]);
 const aiDisclosure=useMemo(()=>getEarAiDisclosure(lesson?.items[state.item]),[lesson,state.item]);
 if(!lesson)return null;
 const current=earTranscriptPosition(lesson,state.item,state.position);
 const duration=lesson.seconds>=90?'约'+Math.round(lesson.seconds/60)+'分钟':clock(lesson.seconds);
 const numbered=lesson.items.some(item=>item.lines.some(line=>'usAt' in line));
 const progress='第 '+((current?.index??0)+1)+' / '+lesson.distinctLines+' 句'+(lesson.repetitions>1?' · 第 '+(current?.round??1)+' 轮':'');
 return <section className="today-ear-card" aria-labelledby="today-ear-heading">
  <div className="today-ear-controls">
   <header><h2 id="today-ear-heading">磨耳朵</h2><button type="button" onClick={event=>{trigger.current=event.currentTarget;setSheet('lessons');}}>选集 <ListMusic size={16}/></button></header>
   <div className="today-ear-track">
    <button className="ear-transport" type="button" aria-label={(state.playing||state.loading?'暂停':'播放')+'「'+lesson.title+'」'} onClick={()=>state.playing||state.loading?pauseEar():playEar()}>{state.playing||state.loading?<Pause size={22}/>:<Play size={22}/>}</button>
    <div><strong>{lesson.title} · {duration}</strong><button type="button" aria-label="查看本组短句" onClick={event=>{trigger.current=event.currentTarget;setSheet('lines');}}>{state.elapsed>0?progress:lesson.distinctLines+' 句 · '+(lesson.repetitions>1?'听两轮':numbered?'逐句报号 · 美音 → 英音':'美音 → 英音')} <ChevronRight size={15}/></button></div>
   </div>
   <progress aria-label="播放进度" max={lesson.seconds} value={Math.min(lesson.seconds,state.elapsed)}/>
   <div className="ear-time"><span>{state.loading?'正在准备…':clock(state.elapsed)}</span><AiContentLabel disclosure={aiDisclosure}/><span>{clock(lesson.seconds)}</span></div>
   {state.error&&<p role="status">音频未能播放，请再点一次播放。</p>}
  </div>
  <ThemeScene theme={theme} scene="todayRest" className="ear-scene"/>
  <Dialog open={sheet!==null} onOpenChange={open=>{if(!open)setSheet(null);}}><DialogContent ref={dialog} className={'settings-dialog ear-dialog'+(sheet==='lines'?' ear-lines-dialog':'')} aria-describedby={undefined} onOpenAutoFocus={event=>{if(sheet==='lines'){event.preventDefault();dialog.current?.querySelector<HTMLButtonElement>('[aria-current=true]')?.focus({preventScroll:true});}}} onCloseAutoFocus={event=>{event.preventDefault();trigger.current?.focus({preventScroll:true});}}>
   <DialogHeader><DialogTitle>{sheet==='lessons'?'选集':lesson.title}</DialogTitle></DialogHeader>
   {sheet==='lessons'?earPlaylists.map((entry,index)=><button type="button" className="ear-list-item" key={entry.id} onClick={()=>{setSheet(null);if(index===state.playlist)playEar();else playEar(index);}}><span><strong>{entry.title}</strong><small>{entry.distinctLines} 句 · {entry.repetitions>1?'两轮 · ':''}{clock(entry.seconds)}</small></span>{index===state.playlist?<small>当前</small>:<Play size={16}/>}</button>):<EarTranscript disclosure={aiDisclosure} key={lesson.id} playlist={lesson} item={state.item} position={state.position} playing={state.playing} loading={state.loading} onPlay={(item,position)=>{setSheet(null);playEar(state.playlist,item,position);}}/>}
  </DialogContent></Dialog>
 </section>;
}
