import type {AiDisclosure} from '@/lib/ai-content-provenance';
import {AiContentLabel} from '@/app/learn/ai-origin-label';
import {useEffect,useRef,useState} from 'react';
import {earTranscriptPosition,earTranscriptRows,type EarTranscriptPlaylist} from './ear-transcript';

export function EarTranscript({disclosure,playlist,item,position,playing,loading,onPlay}:{
 disclosure?:AiDisclosure;playlist:EarTranscriptPlaylist;item:number;position:number;playing:boolean;loading:boolean;
 onPlay:(item:number,position:number)=>void;
}) {
 const rows=earTranscriptRows(playlist),current=earTranscriptPosition(playlist,item,position);
 const active=current?.index??0;
 const [following,setFollowing]=useState(true);
 const viewport=useRef<HTMLDivElement>(null),rowRefs=useRef<(HTMLButtonElement|null)[]>([]);
 const follow=()=>{
  const box=viewport.current,row=rowRefs.current[active];
  if(!box||!row)return;
  const outer=box.getBoundingClientRect(),inner=row.getBoundingClientRect();
  // Scroll only this transcript, never the dialog/page behind it. Immediate movement
  // avoids racing playback ticks and respects reduced-motion preferences.
  box.scrollTop+=inner.top-outer.top-(box.clientHeight-row.offsetHeight)/2;
 };
 useEffect(()=>{
  if(!following)return;
  let frame=0;
  const positionCurrent=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(follow);};
  const observer=new ResizeObserver(positionCurrent);
  if(viewport.current)observer.observe(viewport.current);
  positionCurrent();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();};
 },[active,following]);
 const browse=()=>setFollowing(false);
 return <div className="ear-transcript-panel">
  <div className="ear-transcript-tools">
   <span>第 {active+1} / {rows.length} 句{playlist.repetitions>1?' · 第 '+(current?.round??1)+' 轮':''}</span>
   <AiContentLabel disclosure={disclosure}/>{!following&&<button type="button" onClick={()=>{setFollowing(true);follow();}}>回到当前句</button>}
  </div>
  <div className="ear-transcript" ref={viewport} tabIndex={0} aria-label="本组短句"
   onWheel={browse} onTouchMove={browse}
   onPointerDown={event=>{if(event.target===event.currentTarget)browse();}}
   onKeyDown={event=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))browse();}}>
   {rows.map((line,index)=><button type="button" key={line.item+':'+line.line}
    ref={node=>{rowRefs.current[index]=node;}}
    className={'ear-list-item ear-line-item'+(index===active?' ear-line-current':'')}
    aria-current={index===active?'true':undefined}
    onClick={()=>onPlay(line.item,line.at)}>
    <span><strong lang="en">{line.en}</strong><small>{line.zh}</small></span>
    <span className="ear-line-number"><small>{index+1}</small>{index===active&&<small className="ear-line-status">{loading?'准备中':playing?'正在播放':'当前位置'}</small>}</span>
   </button>)}
  </div>
 </div>;
}
