'use client';
import {useLearningAccess,useVerifiedLearningAccount} from '@/lib/learning-access';
import {useDeferredValue,useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,ArrowRight,BookOpen,Check,Download,Search,Star,Upload,X} from 'lucide-react';
import {toast} from 'sonner';
import {registerNativeBack} from '@/lib/native-host';
import {useVocabulary} from '@/lib/use-vocabulary';
import {vocabularyId,CATEGORIES,searchText,searchWords,type Word} from '@/lib/vocabulary-model';
import {learningWords,core,extraWords,questionWords} from '@/lib/learning-word-views';
import {ACTIVE_QUESTIONS as questions} from '@/lib/question-catalog';
import dictionaryMetadata from '@/content/dictionary-metadata.json';
import {emptyVocabularyState,findDictionary,indexDictionary,mergeWordCatalog,vocabularyStates,type DictionaryEntry} from '@/lib/dictionary-model';
import {loadDictionary} from '@/lib/load-dictionary';
import {getWordMemberships,MEMBERSHIP_LABELS,MEMBER_WORDBOOKS,belongsToWordbook,isMemberWordbookId,WORDLIST_SOURCES,type MemberWordbookId} from '@/lib/wordbook-membership';
import {bundledLessonAudio} from '@/lib/lesson-audio';
import {SpeechPlayer} from './practice';
import {getWordAiDisclosure} from '@/lib/ai-content-provenance';
import {AiContentLabel} from './ai-origin-label';
import {getWordAudioBindingForSnapshot,isPrivateWordAudioBlocked,PRIVATE_AUDIO_LABEL} from '@/lib/word-audio-bindings-v040';
import {InteractiveExample,type ExampleLookup} from './interactive-example';
import {DictionaryPronunciation} from './dictionary-pronunciation';
import './v041-vocabulary.css';

const posLabel=(value:string)=>({noun:'名词',verb:'动词',adj:'形容词',adjective:'形容词',adv:'副词',adverb:'副词',pron:'代词',pronoun:'代词',prep:'介词',preposition:'介词',conj:'连词',conjunction:'连词',interj:'感叹词',interjection:'感叹词',unknown:'词性未标注',name:'专名',proper:'专名',phrase:'短语',num:'数词',number:'数词',determiner:'限定词',article:'冠词',abbrev:'缩略词',symbol:'符号',suffix:'后缀',prefix:'前缀'} as Record<string,string>)[value]||value;
type Mode='learn'|'dictionary';
type Filter='all'|'starred'|'due';
type Snapshot={memberBook?:'all'|MemberWordbookId;query:string;searchQuery:string;mode:Mode;category:string;filter:Filter;limit:number;scroll:number;selectedId:string|null;focusId:string|null};
type VocabularyView={token:string;snapshot:Snapshot}&({view:'detail';selectedId:string}|{view:'session';words:string[];sessionId:string;index:number;revealed:boolean;answered:string[];gradeError:'again'|'remembered'|null});
type Props={owner:string|null;online?:boolean;onQuestion:(id:string)=>void;initialMode?:Mode;initialFilter?:Filter;initialQuery?:string;autoStartDue?:boolean;lookupOnly?:boolean;navigationBoundary?:'library'|'lookup';backLabel?:string;onBack?:()=>void;onFocusChange?:(focused:boolean)=>void;overlayBlocked?:boolean;onExampleLookup?:ExampleLookup;renderPlanAction?:(word:Word)=>ReactNode};

function WordbookTags({word}:{word:string}){
 const memberships=getWordMemberships(word);
 return memberships.length?<span className="wordbook-tags" style={{display:'flex',flexWrap:'wrap',gap:6,marginBlock:8}} aria-label="词表成员标签">{memberships.map(member=><span key={member.listId} className="pill">{MEMBERSHIP_LABELS[member.listId]}</span>)}</span>:null;
}

function DictionarySources({word}:{word:string}){
 const variants=(dictionaryMetadata.headwordCaseVariants as Record<string,string[]>)[searchText(word)]||[word];
 return <p className="word-footnote">中文维基词典贡献者 · Kaikki 提取 · {variants.map(value=><span key={value}><a href={'https://zh.wiktionary.org/wiki/'+encodeURIComponent(value)} target="_blank" rel="noreferrer">{value} 原词条</a>（<a href={'https://zh.wiktionary.org/w/index.php?title='+encodeURIComponent(value)+'&action=history'} target="_blank" rel="noreferrer">编辑历史</a>） </span>)} · <a href={dictionaryMetadata.licenseUrl} target="_blank" rel="noreferrer">{dictionaryMetadata.license}</a>。词典释义为一般用法，不代表托业考纲；词源参考不等于记忆联想。</p>;
}
export function VocabularyEntry({onOpen}:{onOpen:()=>void}){return <button className="vocabulary-entry panel" onClick={onOpen}><span className="vocabulary-entry-icon"><BookOpen size={25}/></span><span><b>词库与生词本</b><small>查词 · 收藏 · 词卡复习</small></span><ArrowRight size={20}/></button>;}
export function VocabularyReviewSummary({owner,onOpen,online=false}:{owner:string|null;onOpen:(hasDue:boolean)=>void;online?:boolean}){
 const store=useVocabulary(owner,online),[now,setNow]=useState(Date.now());
 const states=useMemo(()=>vocabularyStates(store.events),[store.events]);
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(timer);},[]);
 const starred=[...states.values()].filter(s=>s.starred).length,due=[...states.values()].filter(s=>s.due>0&&s.due<=now).length;
 return <section className="vocab-review-summary panel" aria-label="生词与到期词卡"><div><span className="vocab-source-label">词卡复习</span><h2>{!store.ready?'正在读取词卡记录':store.error?'词卡记录暂未读入':due?`${due} 个到期词卡`:'今天没有到期词卡'}</h2><p aria-hidden={!store.ready||!!store.error}>{!store.error&&store.ready?<>{starred} 个生词 · <span>{store.sync}</span></>:'\u00a0'}</p></div>{store.error?<div className="vocab-alert" role="alert"><p>{store.error}</p><button className="text-button" onClick={store.retry}>重新读取词卡记录</button></div>:<button className="button secondary" disabled={!store.ready} onClick={()=>onOpen(due>0)}>{due?'开始复习':'查看词卡范围'}<ArrowRight size={16}/></button>}</section>;
}

export default function VocabularyLibrary({owner,online=true,onQuestion,initialMode='learn',initialFilter='all',initialQuery='',autoStartDue=false,lookupOnly=false,navigationBoundary='library',backLabel='返回来源页',onBack,onFocusChange,overlayBlocked=false,onExampleLookup,renderPlanAction}:Props){
 // An embedded Lookup is one parent-owned history lease, including its detail.
 // Only the explicit "返回结果" action navigates inside that boundary.
 const parentOwnsLookup=navigationBoundary==='lookup'&&!!onBack;
 const store=useVocabulary(owner,online);
 const instanceId=useId(),rootElement=useRef<HTMLElement>(null);
 const domId=(name:string)=>'vocab-'+instanceId+'-'+name;
 const dialogScrollHost=()=>rootElement.current?.closest<HTMLElement>('[role="dialog"]')||null;
 const readScroll=()=>dialogScrollHost()?.scrollTop??window.scrollY??0;
 const writeScroll=(scroll:number)=>{const host=dialogScrollHost();if(host)host.scrollTop=scroll;else window.scrollTo(0,scroll);};
 const focusWithin=(id:string)=>{const target=rootElement.current?.querySelector<HTMLElement>('[id="'+id+'"]');if(!target||(target as HTMLButtonElement).disabled||target.matches?.(':disabled')||target.getAttribute?.('aria-disabled')==='true')return false;target.focus({preventScroll:true});return true;};
 const [query,setQuery]=useState(initialQuery),[searchQuery,setSearchQuery]=useState(initialQuery),[category,setCategory]=useState('all'),[filter,setFilter]=useState<Filter>(initialFilter),[limit,setLimit]=useState(24),[mode,setMode]=useState<Mode>(lookupOnly?'dictionary':initialMode);
 const [memberBook,setMemberBook]=useState<'all'|MemberWordbookId>('all'),[memberLimit,setMemberLimit]=useState(24);
 const selectedMemberBook=MEMBER_WORDBOOKS.find(book=>book.id===memberBook);
 const [dictionary,setDictionary]=useState<DictionaryEntry[]>([]),[dictionaryReady,setDictionaryReady]=useState(false),[dictionaryLoading,setDictionaryLoading]=useState(false),[dictionaryError,setDictionaryError]=useState(''),[dictionaryRetry,setDictionaryRetry]=useState(0);
 const [detailId,setDetailId]=useState<string|null>(null),[session,setSession]=useState<string[]|null>(null),[index,setIndex]=useState(0),[revealed,setRevealed]=useState(false),[now,setNow]=useState(Date.now()),[singleColumn,setSingleColumn]=useState(false);
 const [markError,setMarkError]=useState<{word:Word;starred:boolean}|null>(null),[gradeError,setGradeError]=useState<'again'|'remembered'|null>(null);
 const searchInput=useRef<HTMLInputElement>(null),composing=useRef(false),answered=useRef(new Set<string>()),sessionId=useRef(''),ownerRef=useRef(owner);
 ownerRef.current=owner;
 const focusCallback=useRef(onFocusChange);focusCallback.current=onFocusChange;
 const snapshot=useRef<Snapshot|null>(null),restorePending=useRef<Snapshot|null>(null),innerHistory=useRef(false),consumeOwnedPop=useRef(false),historyToken=useRef(''),backHandler=useRef<()=>boolean>(()=>false);
 const activeView=useRef({detailId,session,singleColumn,overlayBlocked});activeView.current={detailId,session,singleColumn,overlayBlocked};
 const compactHistoryPending=useRef(false),focusedDetail=useRef<string|null>(null),ensureCompactRef=useRef(()=>{});
 const pendingReturn=useRef<{callback:()=>void;owner:string|null}|null>(null),mounted=useRef(true);
 const deferredQuery=useDeferredValue(searchQuery);
 const words=useMemo(()=>mergeWordCatalog(learningWords,dictionary),[dictionary]);
 const wordById=useMemo(()=>new Map(words.map(word=>[word.id,word])),[words]);
 const queryKey=searchText(deferredQuery);
 const needsIndex=mode==='dictionary'&&filter==='all'&&!!queryKey;
 const dictionaryIndex=useMemo(()=>needsIndex?indexDictionary(words):[],[words,needsIndex]);
 const stateEvents=useMemo(()=>vocabularyStates(store.events),[store.events]);
 const wordState=(id:string)=>stateEvents.get(id)||emptyVocabularyState;
 const starred=[...stateEvents.values()].filter(s=>s.starred).length,due=[...stateEvents.values()].filter(s=>s.due>0&&s.due<=now).length;
 const unresolvedDue=[...stateEvents].filter(([id,s])=>s.due>0&&s.due<=now&&!wordById.has(id)).length;
 const unresolved=[...stateEvents.keys()].filter(id=>!wordById.has(id)).length;
 // Browsing authored scenes does not read the 84,979-entry file. A query or unresolved
 // saved dictionary ID is the first demand; loadDictionary retains its hash validation.
 const privateReady=store.ready&&!store.error;
 const dictionaryWanted=(mode==='dictionary'&&(!!searchText(searchQuery)||memberBook!=='all'))||(privateReady&&filter!=='all'&&unresolved>0);
 useEffect(()=>{
  if(!dictionaryWanted||dictionaryReady){setDictionaryLoading(false);if(!dictionaryWanted)setDictionaryError('');return;}
  let alive=true;setDictionaryLoading(true);setDictionaryError('');
  loadDictionary().then(value=>{if(alive){setDictionary(value.entries);setDictionaryReady(true);setDictionaryLoading(false);}}).catch(error=>{if(alive){setDictionaryError(error instanceof Error?error.message:'词典读取失败，请重试。');setDictionaryLoading(false);}});
  return()=>{alive=false;};
 },[dictionaryWanted,dictionaryReady,dictionaryRetry]);
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(timer);},[]);
 useEffect(()=>{
  const media=window.matchMedia?.('(max-width: 1199px)');if(!media)return;
  const update=()=>setSingleColumn(media.matches);update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update);
 },[]);
 useEffect(()=>{setSession(null);setDetailId(null);setFilter(initialFilter);setCategory('all');setMemberBook('all');setMemberLimit(24);setQuery(initialQuery);setSearchQuery(initialQuery);setLimit(24);setMarkError(null);setGradeError(null);snapshot.current=null;restorePending.current=null;innerHistory.current=false;consumeOwnedPop.current=false;historyToken.current='';compactHistoryPending.current=false;focusedDetail.current=null;composing.current=false;answered.current.clear();sessionId.current='';pendingReturn.current=null;},[owner]);
 useEffect(()=>{setMode(lookupOnly?'dictionary':initialMode);},[initialMode,lookupOnly]);
 useEffect(()=>{setFilter(initialFilter);},[initialFilter]);
 useEffect(()=>{focusCallback.current?.(!!session||!!detailId&&singleColumn);},[session,detailId,singleColumn]);
 useEffect(()=>()=>focusCallback.current?.(false),[]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;pendingReturn.current=null;};},[]);

 const unscoped=useMemo(()=>{
  if(filter==='all')return mode==='dictionary'?(!searchText(deferredQuery)&&memberBook!=='all'?words:findDictionary(dictionaryIndex,deferredQuery)):searchWords(learningWords,deferredQuery,category).map(w=>wordById.get(w.id)!);
  if(!privateReady)return [];
  const candidates=[...stateEvents].filter(([,s])=>filter==='starred'?s.starred:s.due>0&&s.due<=now).map(([id])=>wordById.get(id)).filter((w):w is Word=>!!w);
  if(mode==='dictionary')return searchText(deferredQuery)?findDictionary(indexDictionary(candidates),deferredQuery):candidates;
  return searchWords(candidates,deferredQuery,category);
 },[filter,mode,dictionaryIndex,deferredQuery,category,wordById,stateEvents,now,privateReady,memberBook,words]);
 const filtered=useMemo(()=>memberBook==='all'?unscoped:unscoped.filter(word=>belongsToWordbook(word.word,memberBook)),[unscoped,memberBook]);
 const {ranked,exactCount}=useMemo(()=>{
  if(!queryKey)return {ranked:filtered,exactCount:0};
  const exact:Word[]=[],related:Word[]=[];
  for(const word of filtered){
   if(searchText(word.word)===queryKey)exact.push(word);
   else related.push(word);
  }
  return {ranked:exact.concat(related),exactCount:exact.length};
 },[filtered,queryKey]);

 const visible=ranked.slice(0,limit),detail=detailId?wordById.get(detailId):undefined;
 const card=session?wordById.get(session[index]):undefined,finished=!!session&&index>=session.length;
 const updating=query!==deferredQuery;
 const frame=(callback:()=>void)=>{if(typeof requestAnimationFrame==='function')requestAnimationFrame(callback);else setTimeout(callback,0);};
 const practiceOwnsHistory=()=>!!window.history?.state?.lanternPracticeView&&!window.history?.state?.lanternPracticeLookup;
 const saveContext=(selectedId:string|null,focusId=selectedId?domId('word-result-'+selectedId):null)=>{snapshot.current={memberBook,query,searchQuery,mode,category,filter,limit,scroll:readScroll(),selectedId,focusId};};
 const pushInnerHistory=(view:VocabularyView['view'],selectedId=detailId,words=session)=>{
  if(parentOwnsLookup||!window.history?.pushState||!snapshot.current||activeView.current.overlayBlocked||practiceOwnsHistory())return;
  if(!historyToken.current)historyToken.current=vocabularyId();
  const common={token:historyToken.current,snapshot:snapshot.current};
  const marker:VocabularyView|undefined=view==='detail'&&selectedId?{...common,view,selectedId}:view==='session'&&words?{...common,view,words,sessionId:sessionId.current,index,revealed,answered:[...answered.current],gradeError}:undefined;
  if(!marker)return;
  const state={...window.history?.state,lanternVocabularyView:marker};
  if(window.history?.state?.lanternVocabularyView?.token===historyToken.current)window.history.replaceState(state,'');else window.history.pushState(state,'');
  innerHistory.current=true;
 };
 const ensureCompactDetail=()=>{
  if(!detailId||!singleColumn||activeView.current.overlayBlocked||practiceOwnsHistory())return;
  if(!parentOwnsLookup)pushInnerHistory('detail',detailId);compactHistoryPending.current=false;
  if(focusedDetail.current!==detailId){writeScroll(0);focusWithin(domId('word-detail'));focusedDetail.current=detailId;}
 };
 ensureCompactRef.current=ensureCompactDetail;
 const restoreContext=(saved:Snapshot)=>{setMemberBook(saved.memberBook||'all');setQuery(saved.query);setSearchQuery(saved.searchQuery);setMode(saved.mode);setCategory(saved.category);setFilter(saved.filter);setLimit(saved.limit);snapshot.current=saved;};
 const restoreList=(pop=!parentOwnsLookup)=>{
  const saved=snapshot.current;
  if(saved){restoreContext(saved);restorePending.current=saved;}
  setDetailId(null);setSession(null);setGradeError(null);
  const ownsEntry=window.history?.state?.lanternVocabularyView?.token===historyToken.current;
  innerHistory.current=false;
  if(pop&&ownsEntry){consumeOwnedPop.current=true;window.history.back();}
 };
 // The parent owns the search/lookup entry. Consume this component's child
 // entry first, then call the parent only after that Back has been acknowledged.
 const returnToOrigin=()=>{
  if(!onBack||overlayBlocked)return;
  if(parentOwnsLookup){restorePending.current=null;onBack();return;}
  if(consumeOwnedPop.current||window.history?.state?.lanternVocabularyView?.token===historyToken.current){pendingReturn.current={callback:onBack,owner};if(!consumeOwnedPop.current)restoreList();restorePending.current=null;}
  else onBack();
 };
 backHandler.current=()=>{if(overlayBlocked)return false;if(parentOwnsLookup){returnToOrigin();return true;}if(session&&autoStartDue&&onBack){returnToOrigin();return true;}if(session||detailId){restoreList();return true;}if(onBack){returnToOrigin();return true;}return false;};
 useEffect(()=>registerNativeBack(()=>backHandler.current(),30),[owner]);
 useEffect(()=>{
  if(!window.addEventListener)return;
  const pop=(event:PopStateEvent)=>{
   if(parentOwnsLookup||activeView.current.overlayBlocked)return;
   if(consumeOwnedPop.current){consumeOwnedPop.current=false;event.stopImmediatePropagation?.();const request=pendingReturn.current;pendingReturn.current=null;if(request)frame(()=>{if(mounted.current&&ownerRef.current===request.owner)request.callback();});return;}
   const marker=event.state?.lanternVocabularyView as VocabularyView|undefined;
   if(marker?.token===historyToken.current&&marker.snapshot){
    // A child Practice lease returning to the already-visible detail must not
    // reset that detail's scroll, selection, focus, or pending mark feedback.
    if(marker.view==='detail'&&activeView.current.detailId===marker.selectedId&&!activeView.current.session){event.stopImmediatePropagation?.();innerHistory.current=true;compactHistoryPending.current=false;return;}
    event.stopImmediatePropagation?.();restoreContext(marker.snapshot);restorePending.current=null;innerHistory.current=true;setMarkError(null);
    if(marker.view==='detail'){setSession(null);setGradeError(null);setDetailId(marker.selectedId);}else if(marker.view==='session'){setDetailId(null);setSession(marker.words);sessionId.current=marker.sessionId;answered.current=new Set(marker.answered);setIndex(marker.index);setRevealed(marker.revealed);setGradeError(marker.gradeError);writeScroll(0);}
    return;
   }
   if(compactHistoryPending.current&&activeView.current.detailId&&activeView.current.singleColumn&&(!event.state?.lanternPracticeView||event.state?.lanternPracticeLookup)){event.stopImmediatePropagation?.();ensureCompactRef.current();return;}
   if(innerHistory.current){event.stopImmediatePropagation?.();restoreList(false);}
  };
  window.addEventListener('popstate',pop,true);return()=>window.removeEventListener('popstate',pop,true);
 },[owner,overlayBlocked,parentOwnsLookup]);
 useEffect(()=>{
  let cancelled=false;
  if(!detailId||!singleColumn){focusedDetail.current=null;compactHistoryPending.current=false;}
  if(detailId&&singleColumn){
   if(!parentOwnsLookup&&!innerHistory.current)compactHistoryPending.current=true;
   if(!overlayBlocked)frame(()=>{if(!cancelled)ensureCompactRef.current();});
  }
  if(!detailId&&!session&&restorePending.current&&!overlayBlocked){const saved=restorePending.current;restorePending.current=null;frame(()=>{if(!cancelled&&!activeView.current.overlayBlocked){writeScroll(saved.scroll);if(!saved.focusId||!focusWithin(saved.focusId))focusWithin(domId('heading'));}});}
  return()=>{cancelled=true;};
 },[detailId,singleColumn,session,limit,overlayBlocked,parentOwnsLookup]);
 useEffect(()=>{if(session&&!overlayBlocked&&window.history?.state?.lanternVocabularyView?.token===historyToken.current)pushInnerHistory('session');},[session,index,revealed,gradeError,overlayBlocked]);
 useEffect(()=>{
  if(!window.addEventListener)return;
  const key=(event:KeyboardEvent)=>{if(!overlayBlocked&&event.key==='Escape'&&!event.isComposing&&!composing.current&&(session||detailId||onBack)){event.preventDefault();event.stopImmediatePropagation();backHandler.current();}};
  window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);
 },[session,detailId,singleColumn,overlayBlocked,onBack]);

 const openDetail=(w:Word)=>{saveContext(w.id);setDetailId(w.id);setMarkError(null);if(singleColumn||innerHistory.current)pushInnerHistory('detail',w.id);};
 const start=()=>{if(lookupOnly||!filtered.length||!privateReady)return;saveContext(detailId,detailId?domId('word-result-'+detailId):domId('self-test'));sessionId.current=vocabularyId();answered.current.clear();const words=ranked.slice(0,20).map(w=>w.id);setSession(words);setIndex(0);setRevealed(false);setGradeError(null);pushInnerHistory('session',null,words);writeScroll(0);};
 const directDueStarted=useRef<{owner:string|null;started:boolean}>({owner,started:false});
 if(directDueStarted.current.owner!==owner)directDueStarted.current={owner,started:false};
 useEffect(()=>{
  if(!autoStartDue||lookupOnly||!privateReady||filter!=='due'||overlayBlocked||directDueStarted.current.started)return;
  if(unresolvedDue>0)return;
  directDueStarted.current.started=true;if(filtered.length)start();
 },[autoStartDue,lookupOnly,privateReady,filter,overlayBlocked,owner,unresolvedDue,dictionaryReady,filtered]);
 const grade=(value:'again'|'remembered')=>{if(lookupOnly||!card||!revealed)return;const id=sessionId.current+'-'+index;if(answered.current.has(id))return;if(!store.review(card.id,value,id)){setGradeError(value);return;}answered.current.add(id);setIndex(i=>i+1);setRevealed(false);setGradeError(null);setNow(Date.now());};
 const mark=(w:Word,wanted=!wordState(w.id).starred)=>{if(wordState(w.id).starred===wanted){setMarkError(null);return;}if(!store.mark(w.id,wanted)){setMarkError({word:w,starred:wanted});return;}setMarkError(null);};
 const reset=()=>{setLimit(24);setDetailId(null);setMarkError(null);};
 const updateQuery=(value:string)=>{setQuery(value);if(!composing.current){setSearchQuery(value);reset();}};
 const changeMode=(value:Mode)=>{if(lookupOnly&&value!=='dictionary')return;setMode(value);setCategory('all');setFilter('all');reset();};
 const showStarred=()=>{restoreList();setFilter('starred');setLimit(24);};
 const meaning=(w:Word)=><div className="word-definition"><p><span className="word-pos">{posLabel(w.pos)}</span>{w.meaning}</p>{w.collocation&&<p className="word-collocation" lang="en">{w.collocation}</p>}{w.example&&<><blockquote lang="en"><InteractiveExample text={w.example} onLookup={lookupOnly?undefined:onExampleLookup} disabled={overlayBlocked}/></blockquote>{!isPrivateWordAudioBlocked(w)&&<SpeechPlayer mode="example" key={w.id+'-example'} text={w.example} {...(getWordAudioBindingForSnapshot(w,'example')||{materialId:w.id,segmentId:'example'})} label="听例句发音" sourceLabel={getWordAudioBindingForSnapshot(w,'example')?PRIVATE_AUDIO_LABEL:'词汇例句'}/>}</>}{w.translation&&<p className="muted">{w.translation}</p>}{!!w.forms?.length&&<p><span className="word-pos">词形参考</span><span lang="en">{w.forms.join(' · ')}</span></p>}{!!w.senses?.length&&<section className="word-dictionary-detail"><h3>词典释义</h3><ol>{w.senses.map((s,i)=><li key={i}><span className="word-pos">{posLabel(s.pos)}</span>{s.meaning}</li>)}</ol>{w.etymology&&<><h3>词源参考</h3><p>{w.etymology}</p></>}<details className="v041-source-details"><summary>词典来源</summary><DictionarySources word={w.word}/></details></section>}</div>;
 const audio=(w:Word)=>{if(mode==='dictionary'||lookupOnly)return <DictionaryPronunciation key={w.id} word={w} disabled={overlayBlocked}/>;const binding=getWordAudioBindingForSnapshot(w,'headword'),selector=binding||{materialId:w.id,segmentId:'headword'};if(isPrivateWordAudioBlocked(w))return <p className="word-footnote">此词发音待核对，原学习记录保留。</p>;return typeof window!=='undefined'&&window.__LANTERN_HARMONY__&&!bundledLessonAudio(w.word,{assetKey:binding?.audioKey,...selector})?<p className="word-footnote">此词暂无离线发音；已有场景词可离线播放。</p>:<SpeechPlayer mode="word" key={w.id} text={w.word} {...selector} label="听单词发音" sourceLabel={binding?PRIVATE_AUDIO_LABEL:w.source==='wiktionary'?'词典词条':'场景词汇'}/>;};
 const markButton=(w:Word)=><div className="vocab-mark-actions"><button className={'button '+(wordState(w.id).starred?'secondary':'primary')} aria-pressed={wordState(w.id).starred} disabled={!store.ready||!!store.error||overlayBlocked} onClick={()=>mark(w,true)}>{wordState(w.id).starred?<Check size={17}/>:<Star size={17}/>} {wordState(w.id).starred?'已加入生词本':'加入生词本'}</button>{wordState(w.id).starred&&<><button className="text-button" disabled={!store.ready||!!store.error||overlayBlocked} onClick={()=>mark(w,false)}>移出生词本</button><button className="text-button" disabled={overlayBlocked} onClick={showStarred}>查看我的生词<ArrowRight size={16}/></button></>}{renderPlanAction?.(w)}</div>;
 const renderDetail=(w:Word)=><article id={domId('word-detail')} data-vocabulary-detail="true" className="vocab-detail" tabIndex={-1} aria-label={'词条详情：'+w.word}><AiContentLabel disclosure={getWordAiDisclosure(w)} textName="例句" className="ai-word-library"/><button className="vocab-detail-back text-button" onClick={()=>restoreList()}><ArrowLeft size={17}/>返回结果</button><div className="v041-word-heading"><h2 className="vocab-word-title" lang="en">{w.word}</h2>{audio(w)}</div>{!!w.phonetics?.length&&<p className="word-phonetic" lang="en">{w.phonetics.join(' · ')}</p>}{meaning(w)}<details className="v041-source-details"><summary>词条信息</summary><p>{w.source==='wiktionary'?'通用词典 · 非托业专用词表':CATEGORIES[w.category]||'托业场景词'}</p><WordbookTags word={w.word}/></details>{markButton(w)}{markError?.word.id===w.id&&<div className="vocab-alert" role="alert"><b>生词标记未保存</b><p>原标记保持。重试后再确认是否已加入。</p><button className="text-button" disabled={!store.ready||!!store.error} onClick={()=>mark(w,markError.starred)}>重试保存标记</button></div>}{!lookupOnly&&questions.some(q=>q.vocabulary?.some(v=>searchText(v.word)===searchText(w.word)))&&<section className="word-question-links"><h3>在练习里认识它</h3>{questions.filter(q=>q.vocabulary?.some(v=>searchText(v.word)===searchText(w.word))).map(q=><button key={q.id} className="text-button" onClick={()=>onQuestion(q.id)}>Part {q.part} · {q.title}<ArrowRight size={16}/></button>)}</section>}</article>;
 const initial=mode==='dictionary'&&filter==='all'&&memberBook==='all'&&!searchText(deferredQuery);
 const partial=mode==='dictionary'&&(!!searchText(deferredQuery)||memberBook!=='all')&&!dictionaryReady;
 const blockingEmpty=partial||filter!=='all'&&(!privateReady||unresolved>0&&!dictionaryReady);

 return <section ref={rootElement} data-vocabulary-instance={instanceId} className={'vocabulary-library vocab-redesign v041-vocabulary '+(detail&&singleColumn?'vocab-detail-open ':'')+(session?'vocab-session-open':'')} aria-label="查词与场景词库" data-dictionary-ready={dictionaryReady} data-dictionary-loading={dictionaryLoading}>
  {!session&&!(detail&&singleColumn)&&<>
   <header className="vocab-page-heading"><h1 id={domId('heading')} tabIndex={-1}>{mode==='dictionary'?'查词':'词库'}</h1>{onBack&&<button className="text-button" onClick={returnToOrigin}><ArrowLeft size={17}/>{backLabel}</button>}</header>
   {!lookupOnly&&<div className="word-mode word-filters" aria-label="词汇范围"><button aria-pressed={mode==='learn'} onClick={()=>changeMode('learn')}>托业场景词</button><button aria-pressed={mode==='dictionary'} onClick={()=>changeMode('dictionary')}>英汉查词</button></div>}
   <div className="word-controls"><label className="word-search"><Search size={19} aria-hidden="true"/><input ref={searchInput} type="search" aria-label="搜索单词或中文释义" placeholder="输入单词或中文释义" value={query} autoCapitalize="off" autoComplete="off" spellCheck={false} enterKeyHint="search" onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={e=>{composing.current=false;setQuery(e.currentTarget.value);setSearchQuery(e.currentTarget.value);reset();}} onChange={e=>updateQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&!composing.current){setSearchQuery(query);reset();}}}/>{query&&<button type="button" aria-label="清空查询" onClick={()=>{composing.current=false;setQuery('');setSearchQuery('');reset();searchInput.current?.focus();}}><X size={18}/></button>}</label>{mode==='learn'&&<label className="vocab-category">场景<select aria-label="词汇场景" value={category} onChange={e=>{setCategory(e.target.value);reset();}}><option value="all">全部场景</option>{Object.entries(CATEGORIES).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>}</div>
   {!lookupOnly&&<label className="vocab-category">词表范围<select aria-label="词表范围" value={memberBook} onChange={event=>{const value=event.target.value;if(value==='all'||isMemberWordbookId(value)){setMemberBook(value);setMemberLimit(24);reset();}}}><option value="all">全部词条</option>{MEMBER_WORDBOOKS.map(book=><option key={book.id} value={book.id}>{book.title} · {book.count} 成员</option>)}</select></label>}
   {selectedMemberBook&&<details className="word-notes"><summary>词表成员 · {selectedMemberBook.count}</summary><p className="word-footnote">{selectedMemberBook.count} 个词表成员；结果区只列已有释义的匹配词条，未匹配成员不编造释义。词表成员不等于完整教学词卡，也不代表ETS官方必考范围。</p><ul>{selectedMemberBook.lemmas.slice(0,memberLimit).map(lemma=><li key={lemma}><span lang="en">{lemma}</span> <button type="button" className="text-button" style={{minWidth:44,minHeight:44}} aria-label={'查词：'+lemma} onClick={()=>{setQuery(lemma);setSearchQuery(lemma);reset();}}>查词</button></li>)}</ul>{memberLimit<selectedMemberBook.count&&<button type="button" className="button secondary" onClick={()=>setMemberLimit(value=>value+24)}>再显示24个成员</button>}</details>}
   <div className="vocab-filter-line"><div className="word-filters" aria-label="词库筛选">{([['all','全部'],['starred','我的生词'],['due','到期复习']] as const).map(([id,label])=><button key={id} aria-pressed={filter===id} onClick={()=>{setFilter(id);reset();}}>{label}</button>)}</div></div>
  </>}
  {autoStartDue&&dictionaryReady&&unresolvedDue>0&&<div className="vocab-alert" role="alert">{unresolvedDue} 个到期词条暂未能定位，原记录已保留；请先核对词典内容。</div>}{store.error&&<div className="vocab-alert" role="alert"><b>词库记录暂时无法读取</b><p>{store.error}</p><button className="text-button" onClick={store.retry}>重新读取</button></div>}
  {!store.ready&&<p className="vocab-status" role="status">正在读取词库记录…</p>}
  {unresolved>0&&<div className="vocab-status" role="status">{dictionaryLoading?'正在读取历史生词对应的词典内容…':`${unresolved} 个历史词条暂未能显示，原收藏和复习记录已保留。`}{!dictionaryLoading&&!dictionaryReady&&<button className="text-button" onClick={()=>{if(!autoStartDue)setFilter('starred');setDictionaryRetry(n=>n+1);}}>重新读取词典</button>}</div>}
  {session?<>
   <div className="word-session-heading"><button className="text-button" onClick={()=>autoStartDue&&onBack?returnToOrigin():restoreList()}><ArrowLeft size={17}/>{autoStartDue&&onBack?'返回复习':'返回词库'}</button><span>词卡自测 · {Math.min(index+1,session.length)} / {session.length}</span></div>
   {finished?<div className="word-flashcard panel"><BookOpen size={36}/><h2>这一组，复习完成</h2><p>已记录 {session.length} 张词卡。忘记的词约 10 分钟后再见；按时记住的词会逐步延长复习间隔。</p><button className="button primary" onClick={()=>autoStartDue&&onBack?returnToOrigin():restoreList()}>{autoStartDue&&onBack?'返回复习':'回到词库'}</button></div>:card&&<article className="word-flashcard panel"><AiContentLabel disclosure={getWordAiDisclosure(card)} textName="例句" className="ai-word-library"/><p className="vocab-source-label">{CATEGORIES[card.category]||'通用词典'} · 先回想，再翻卡</p><h2 className="vocab-word-title" lang="en">{card.word}</h2>{audio(card)}{revealed?<>{meaning(card)}<div className="button-row"><button className="button secondary" disabled={!!store.error} onClick={()=>grade('again')}>还没记住</button><button className="button primary" disabled={!!store.error} onClick={()=>grade('remembered')}>记住了<ArrowRight size={16}/></button></div></>:<button className="button primary" onClick={()=>setRevealed(true)}>查看释义与例句</button>}{gradeError&&<div className="vocab-alert" role="alert"><b>反馈未保存 · 待保存：{gradeError==='again'?'还没记住':'记住了'}</b><p>保留当前词卡与反馈；保存成功才进入下一张。</p><button className="text-button" disabled={!!store.error} onClick={()=>grade(gradeError)}>重试保存反馈</button></div>}{markButton(card)}<p className="word-footnote">提前自测不会增加复习间隔。词卡自评不计入听读正确率。</p></article>}
  </>:<>
   {dictionaryError&&<div className="vocab-alert" role="alert"><b>词典暂时未能读取</b><p>{dictionaryError} 查询与筛选已保留，场景词仍可使用。</p><div className="button-row"><button className="text-button" onClick={()=>setDictionaryRetry(n=>n+1)}>重试加载词典</button>{!lookupOnly&&<button className="text-button" onClick={()=>changeMode('learn')}>改查场景词</button>}</div></div>}
   {partial&&<div className="vocab-status" role="status">{dictionaryLoading?'正在加载英汉词典… 输入已保留。':'通用词典尚未读入。'}{filtered.length>0&&' 当前仅显示场景词匹配，通用结果尚不完整。'}</div>}
   {(!initial||updating)&&!(detail&&singleColumn)&&<p className="word-result-count" role="status" aria-live="polite">{updating?(composing.current?'正在输入… ':'正在更新结果… ')+(searchText(deferredQuery)?`当前结果对应“${deferredQuery.trim()}”。`:'尚未执行这次输入。'):blockingEmpty&&!filtered.length?'结果尚未完整读入':`${filtered.length} 个结果${exactCount?' · 精确词头优先':''}`}</p>}
   <div className="vocab-results-layout">
    <div className="vocab-results" aria-label="词汇结果">
     {initial?<div className="vocab-empty"><Search size={28}/><h2>从一个词开始</h2><p>输入英文词头或中文释义。相关匹配不包含拼写纠错。</p></div>:visible.length?<>
      <div className="word-grid">{visible.map((w,i)=><article className={'word-row'+(detailId===w.id?' vocab-selected':'')} key={w.id}>{i===exactCount&&exactCount>0&&<span className="vocab-group-label">相关匹配</span>}<button id={domId('word-result-'+w.id)} className="word-open" onClick={()=>openDetail(w)} aria-current={detailId===w.id?true:undefined}><span className="vocab-result-head"><h2 lang="en">{w.word}</h2><span className="vocab-match">{searchText(deferredQuery)?searchText(w.word)===searchText(deferredQuery)?'精确':'相关':filter==='starred'?'生词':filter==='due'?'到期':'场景'}</span></span><p>{w.meaning}</p><small>{posLabel(w.pos)} · {CATEGORIES[w.category]||'通用词典'}</small></button><button className="word-star" aria-label={(wordState(w.id).starred?'移出生词本：':'加入生词本：')+w.word} aria-pressed={wordState(w.id).starred} disabled={!store.ready||!!store.error} onClick={()=>mark(w)}><Star size={18} fill={wordState(w.id).starred?'currentColor':'none'}/></button></article>)}</div>
      {filtered.length>limit&&<button className="button secondary word-more" onClick={()=>setLimit(n=>n+24)}>再显示 24 个</button>}
      {!!searchText(deferredQuery)&&<p className="word-footnote vocab-match-note">相关匹配：前缀、词内或释义；不包含拼写纠错。</p>}
     </>:blockingEmpty?<div className="vocab-empty" role="status"><BookOpen size={28}/><h2>{filter!=='all'&&!store.ready?'正在读取词库记录':dictionaryLoading?'正在准备词典':'内容尚未完整读入'}</h2><p>请先等待或重试读取，或查看已有场景词；不将读取失败当作零结果。</p>{dictionaryLoading&&<div className="vocab-skeleton" aria-hidden="true"><i/><i/><i/></div>}</div>:<div className="vocab-empty"><BookOpen size={28}/><h2>{filter==='starred'?'没有匹配的生词':filter==='due'?'这个范围没有到期词':`未找到“${deferredQuery.trim()}”`}</h2><p>{filter==='all'?'试试完整词头或中文释义。当前不提供自动拼写纠错。':'可以清除筛选或换个词。提前复练不提高间隔。'}</p><button className="button secondary" onClick={()=>{setFilter('all');setCategory('all');if(filter==='all'){setQuery('');setSearchQuery('');}reset();}}>{filter==='all'?'清空查询':'清除筛选'}</button></div>}
    </div>
    {detail?renderDetail(detail):<div className="vocab-detail vocab-detail-placeholder"><BookOpen size={30}/><h2>选择词条查看完整释义</h2><p>加入生词本后，再按自己的节奏复习。</p></div>}
   </div>
   {markError&&!(detail&&singleColumn)&&detail?.id!==markError.word.id&&<div className="vocab-alert" role="alert"><b>{markError.word.word} 的生词标记未保存</b><button className="text-button" disabled={!store.ready||!!store.error} onClick={()=>mark(markError.word,markError.starred)}>重试保存标记</button></div>}
   {!(detail&&singleColumn)&&<div className="vocab-study-actions"><span>{!store.ready?'正在读取生词与到期记录':store.error?'生词与到期记录暂不可读':<>生词 {starred} · 到期 {due}</>}</span>{!lookupOnly&&<button id={domId('self-test')} className="button secondary" disabled={!filtered.length||!privateReady||initial} onClick={start}>词卡自测{privateReady&&` · ${Math.min(20,filtered.length)} 词`}<ArrowRight size={16}/></button>}</div>}
  </>}
  {!(detail&&singleColumn)&&!session&&<details className="word-notes"><summary>来源与许可</summary><p>{core.length+extraWords.length} 个场景词和 {questionWords.length} 个题内表达。场景释义为项目原创整理（含 AI 辅助），按 CC BY 4.0 分享；新增词没有现有例句时不生成。通用查词数据来自中文维基词典与 Kaikki，按 CC BY-SA 4.0 使用；已简体转换、归并和节选，未复制第三方音频或例句。两部分不是 ETS 官方词表。</p><p>NGSL 1.2：Charles Browne、Brent Culligan、Joseph Phillips；TSL 1.2：Charles Browne、Brent Culligan。成员表与聚合视图按 <a href={WORDLIST_SOURCES.licenseUrl} target="_blank" rel="noreferrer">CC BY-SA 4.0</a> 保留，已做词头规范化与成员归并；释义来源独立标注。<a href="https://www.newgeneralservicelist.com/new-general-service-list" target="_blank" rel="noreferrer">NGSL来源</a> · <a href="https://www.newgeneralservicelist.com/toeic-service-list" target="_blank" rel="noreferrer">TSL来源</a>。</p></details>}
 </section>;
}

/** Management-only reuse of the original validated vocabulary event backup. */
export function VocabularyRecordData({owner,online=true,wordRatingTransfer=false}:{owner:string|null;online?:boolean;wordRatingTransfer?:boolean}){
 const accountAccess=useLearningAccess(owner),account=useVerifiedLearningAccount(owner),accountRef=useRef(account);accountRef.current=account;
 const [pendingImport,setPendingImport]=useState<{payload:unknown;owner:string;epoch:number;generation:number;username:string;fileName:string}|null>(null);
 const store=useVocabulary(owner,online),latest=useRef(store),ownerRef=useRef(owner),mounted=useRef(true),generation=useRef(0),input=useRef<HTMLInputElement>(null),pending=useRef(false);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 latest.current=store;ownerRef.current=owner;
 useEffect(()=>{generation.current++;pending.current=false;setBusy(false);setMessage('');setPendingImport(null);},[owner,account?.epoch]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++;};},[]);
 const blocked=busy||pendingImport!==null||!store.ready||!!store.error||!account;
 const saveBackup=()=>{if(!accountAccess()||blocked)return;try{const url=URL.createObjectURL(new Blob([JSON.stringify(store.backup(),null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='lantern-vocabulary-records.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);setMessage('词卡备份已生成，请确认文件已保存。');}catch{setMessage('备份无法读取，请保留浏览器数据后重试。');}};
 const restore=async(file:File|undefined)=>{
  if(!file||blocked||pending.current||!account||!owner)return;
  const importingOwner=owner,importingEpoch=account.epoch,token=generation.current;pending.current=true;setBusy(true);setMessage('');
  const current=()=>accountAccess()&&mounted.current&&generation.current===token&&ownerRef.current===importingOwner&&accountRef.current?.epoch===importingEpoch&&accountRef.current.user.id===importingOwner;
  try{if(file.size>20000000)throw Error('备份文件超过 20 MB。');const payload:unknown=JSON.parse(await file.text());if(!current())return;if(!latest.current.ready||latest.current.error)throw Error('词库记录暂未读入，未导入这份备份。');setPendingImport({payload,owner:importingOwner,epoch:importingEpoch,generation:token,username:account.user.username,fileName:file.name});}
  catch(error){if(current())setMessage(error instanceof Error?error.message:'导入失败，原记录已保留。');}
  finally{if(current()){pending.current=false;setBusy(false);}}
 };
 const confirmImport=()=>{const selected=pendingImport;if(!selected)return;setPendingImport(null);if(!accountAccess()||!mounted.current||selected.owner!==ownerRef.current||selected.generation!==generation.current||selected.epoch!==accountRef.current?.epoch||selected.owner!==accountRef.current?.user.id||selected.username!==accountRef.current?.user.username){setMessage('账号已变化，请重新选择备份。');return;}try{if(latest.current.restore(selected.payload))setMessage('词卡记录已导入当前账号，原记录已保留。');}catch{setMessage('备份格式无效，原记录保留。');}};
 return <section className="v041-vocabulary-data" aria-label="词卡记录备份与恢复"><h2>词卡记录</h2><p>{owner&&wordRatingTransfer?'收藏保存在本机。普通词卡的评级和改判会在联网核对同一账号后补传。':owner&&online?'收藏与词卡反馈会在联网后同步到当前账号。':owner?'收藏与词卡反馈保存在本机当前账号下。':'收藏与词卡反馈保存在本机。'}</p>{store.error&&<p role="alert">{store.error}</p>}<div className="button-row"><button type="button" className="button secondary" disabled={blocked} onClick={saveBackup}><Download size={16}/>备份词卡记录</button><button type="button" className="button secondary" disabled={blocked} onClick={()=>input.current?.click()}><Upload size={16}/>恢复词卡记录</button><button type="button" className="text-button" disabled={busy} onClick={store.retry}>重新读取</button></div>{pendingImport&&<section role="alertdialog" aria-label="确认本人词库备份" style={{display:'grid',gap:10,paddingTop:16,fontSize:'1rem',lineHeight:1.6,overflowWrap:'anywhere'}}><h3 style={{fontSize:'1.2rem'}}>导入词卡记录</h3><p style={{fontSize:'1rem'}}>当前账号：<strong>{pendingImport.username}</strong></p><p style={{overflowWrap:'anywhere',fontSize:'1rem'}}>文件：<strong>{pendingImport.fileName}</strong></p><p style={{fontSize:'1rem'}}>这份备份未绑定账号。请确认它属于你，并导入到账号 {pendingImport.username}。</p><div className="button-row"><button type="button" style={{fontSize:'1rem'}} className="button primary" onClick={confirmImport}>确认导入</button><button type="button" style={{fontSize:'1rem'}} className="button secondary" onClick={()=>setPendingImport(null)}>取消</button></div></section>}<input ref={input} type="file" accept="application/json,.json" hidden disabled={blocked} aria-label="选择词库记录备份" onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';void restore(file);}}/>{message&&<p role="status">{message}</p>}</section>;
}
