'use client';
import {useEffect,useLayoutEffect,useRef,useState,type MouseEvent} from 'react';
import {availableFavorite,createBilibiliStore,REVIEWED_BILIBILI,suggestBilibili,type BilibiliCategory,type BilibiliItem,type BilibiliTopic} from '@/lib/discovery-bilibili';

type Props={owner:string|null;canAccess:()=>boolean;isCurrent:()=>boolean;active:boolean;savedOnly:boolean;query:string;onBeforeExternal:(item:BilibiliItem)=>boolean;onLink:(id:string,node:HTMLAnchorElement|null)=>void;onSavedCount?:(value:number|null)=>void;items?:readonly BilibiliItem[]};
type Result=ReturnType<ReturnType<typeof createBilibiliStore>['read']>;
const labels:Record<BilibiliTopic,string>={all:'全部',listening:'听力',reading:'阅读',vocabulary:'词汇',experience:'备考经验',speaking:'口语',talk:'演讲',general:'日常听说'};
const options:Record<BilibiliCategory,BilibiliTopic[]>={toeic:['all','listening','reading','vocabulary','experience','speaking'],listening:['all','talk','general']};
const formatted=(seconds:number)=>`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
const normalized=(value:string)=>value.normalize('NFKC').toLocaleLowerCase();

/** Reviewed external links only; viewing this section never records study. */
export default function BilibiliDirectory({owner,canAccess,isCurrent,active,savedOnly,query,onBeforeExternal,onLink,onSavedCount,items=REVIEWED_BILIBILI}:Props){
 const current=useRef({owner,canAccess,isCurrent,active,generation:1,alive:true});
 if(current.current.owner!==owner||current.current.canAccess!==canAccess)current.current={owner,canAccess,isCurrent,active,generation:current.current.generation+1,alive:true};
 else{current.current.isCurrent=isCurrent;current.current.active=active;}
 const generation=current.current.generation,allowed=()=>{try{return current.current.alive&&current.current.generation===generation&&current.current.owner===owner&&current.current.active&&current.current.canAccess()&&current.current.isCurrent();}catch{return false;}};
 const [result,setResult]=useState<{generation:number;value:Result}|null>(null),[notice,setNotice]=useState('');
 const explicitSelection=useRef(0);
 const store=useRef<ReturnType<typeof createBilibiliStore>|null>(null);
 useEffect(()=>{
  current.current.alive=true;let instance:ReturnType<typeof createBilibiliStore>;
  try{instance=createBilibiliStore({owner,storage:window.localStorage,canAccess:()=>current.current.canAccess(),isCurrent:allowed,items});}
  catch{setResult({generation,value:{status:'blocked',reason:'storage'}});return()=>{if(current.current.generation===generation)current.current.alive=false;};}
  store.current=instance;const read=()=>{if(allowed())setResult({generation,value:instance.read()});};read();
  const changed=(event:StorageEvent)=>{if(event.key===null||event.key===instance.key)read();};window.addEventListener('storage',changed);
  return()=>{if(current.current.generation===generation)current.current.alive=false;window.removeEventListener('storage',changed);if(store.current===instance)store.current=null;};
 },[owner,canAccess,items,active]);
 const value=allowed()&&result?.generation===generation?result.value:null,state=value?.status==='ready'?value.state:null;
 const savedCountCallback=useRef(onSavedCount);savedCountCallback.current=onSavedCount;
 useLayoutEffect(()=>{savedCountCallback.current?.(state?.favorites.length??null);},[generation,value?.status,state?.favorites.length,active]);
 const update=(next:Result|undefined,selection=false)=>{if(!allowed())return;if(next?.status==='ready'){if(selection)explicitSelection.current++;setResult({generation,value:next});setNotice('');}else setNotice('设置或收藏未能保存，原记录已保留。');};
 const terms=normalized(query).trim().split(/\s+/u).filter(Boolean);
 const matches=(item:BilibiliItem)=>terms.every(term=>normalized([item.title,item.publisher,item.origin,labels[item.topic],item.language].join(' ')).includes(term));
 const favoriteMatches=state?.favorites.filter(ref=>terms.every(term=>normalized([ref.title,ref.publisher,ref.origin].join(' ')).includes(term)))??[];
 const pool=state?items.filter(item=>item.category===state.category&&(state.topic==='all'||item.topic===state.topic)&&matches(item)):[];
 // The most recently committed card also counts as recent before any storage
 // write. A changed search must not turn another part of it into a new item.
 const lastShown=useRef<{generation:number;category:BilibiliCategory;topic:BilibiliTopic;current:string|undefined;selection:number;id:string;group:string}|null>(null),previous=lastShown.current?.generation===generation?lastShown.current:null;
 const currentId=state?.current[state.category],selectionChanged=!!state&&!!previous&&(previous.category!==state.category||previous.topic!==state.topic||previous.current!==currentId||previous.selection!==explicitSelection.current);
 const recent=state&&previous?[...state.recent.filter(group=>group!==previous.group),previous.group].slice(-5):state?.recent??[];
 // A persisted pointer is authoritative on first restore or an explicit
 // selection. After a search excludes the card just shown, it must not revive
 // another part of that same group ahead of the current-pool history.
 const groups=new Set(pool.map(item=>item.group)),selected=state?(selectionChanged||!previous?pool.find(item=>item.id===currentId):pool.find(item=>item.id===previous.id))??suggestBilibili(pool,recent)??undefined:undefined;
 useLayoutEffect(()=>{if(state&&selected&&!savedOnly&&allowed())lastShown.current={generation,category:state.category,topic:state.topic,current:currentId,selection:explicitSelection.current,id:selected.id,group:selected.group};},[generation,state?.category,state?.topic,currentId,selected?.id,selected?.group,savedOnly,active]);
 const setFilter=(category:BilibiliCategory,topic:BilibiliTopic)=>{if(allowed()&&state&&(state.category!==category||state.topic!==topic))update(store.current?.filter(category,topic,Math.random,new Set(items.filter(matches).map(item=>item.id)),selected?.id),true);};
 const link=(item:BilibiliItem)=>(event:MouseEvent<HTMLAnchorElement>)=>{if(!allowed()||!onBeforeExternal(item))event.preventDefault();};
 const copy=async(item:BilibiliItem)=>{if(!allowed())return;try{if(!navigator.clipboard?.writeText)throw Error('unavailable');await navigator.clipboard.writeText(item.url);if(allowed())setNotice('链接已复制。');}catch{if(allowed())setNotice('暂时无法复制，请在原站复制链接。');}};
 const card=(item:BilibiliItem,saved:boolean,canChange=false)=><article className="discovery-bilibili-card" key={item.id} data-bilibili-id={item.id}>
  <div className="discovery-bilibili-copy"><p>{item.publisher} · B站 · {item.language}</p><h3>{item.title}</h3><p>内容来源：{item.origin} · {formatted(item.durationSeconds)} · 第 {item.page} 段</p><p>字幕：{item.subtitle}</p></div>
  <div className="discovery-bilibili-actions"><a ref={node=>onLink(item.id,node)} href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`在B站打开：${item.title}`} onClick={link(item)}>在B站打开</a>{canChange&&selected&&<button type="button" className="discovery-bilibili-next" onClick={()=>update(store.current?.next(Math.random,new Set(pool.map(row=>row.id)),selected.id),true)}>换一条</button>}<button type="button" onClick={()=>void copy(item)}>复制链接</button><button type="button" aria-label={`${saved?'取消收藏':'收藏'}：${item.title}`} aria-pressed={saved} onClick={()=>update(store.current?.toggle(item.id))}>{saved?'已收藏':'收藏'}</button></div>
 </article>;
 // An empty approved catalog has no recommendation section. Saved references
 // remain visible as tombstones even after the last approved entry is removed.
 if(!savedOnly&&!items.length||savedOnly&&state&&!state.favorites.length)return null;
 return <section className="discovery-bilibili" aria-label="B站精选">
  <div className="discovery-bilibili-heading"><h2>B站精选</h2><p>按视频审核的外部学习内容</p></div>
  {!value?<p role="status">正在读取收藏…</p>:value.status==='blocked'?<p role="alert">B站收藏暂时无法读取，原记录已保留。</p>:savedOnly?<>
   {favoriteMatches.length?favoriteMatches.map(ref=>{const item=availableFavorite(ref,items);return item?card(item,true):<article className="discovery-bilibili-card" key={ref.id}><div className="discovery-bilibili-copy"><h3>{ref.title}</h3><p>{ref.publisher} · 内容来源：{ref.origin}</p><p>该内容当前不可用，原收藏已保留。</p></div><div className="discovery-bilibili-actions"><button type="button" onClick={()=>update(store.current?.removeFavorite(ref.id))}>取消收藏</button></div></article>;}):<p>{state?.favorites.length?'没有找到匹配的B站收藏。':'还没有收藏B站内容。'}</p>}
  </>:state?<>
   <div className="discovery-bilibili-filters" aria-label="B站内容分组"><button type="button" aria-pressed={state.category==='toeic'} onClick={()=>setFilter('toeic','all')}>托业备考</button><button type="button" aria-pressed={state.category==='listening'} onClick={()=>setFilter('listening','all')}>听说拓展</button><label>类型 <select aria-label="B站内容类型" value={state.topic} onChange={event=>setFilter(state.category,event.target.value as BilibiliTopic)}>{options[state.category].map(value=><option key={value} value={value}>{labels[value]}</option>)}</select></label></div>
   {selected?<>{card(selected,state.favorites.some(row=>row.id===selected.id),groups.size>1)}{groups.size===1&&<p>当前暂无其他已审核内容。</p>}</>:<p>当前筛选暂无内容。</p>}
  </>:null}
  {notice&&<p className="discovery-notice" role="status">{notice}</p>}
 </section>;
}
