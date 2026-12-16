import catalog from '../content/discovery-reviewed-bilibili.json';

export type BilibiliCategory='toeic'|'listening';
export type BilibiliTopic='all'|'listening'|'reading'|'vocabulary'|'experience'|'speaking'|'talk'|'general';
export type BilibiliItem={id:string;bv:string;page:number;url:string;group:string;category:BilibiliCategory;topic:Exclude<BilibiliTopic,'all'>;title:string;publisher:string;publisherUid:string;origin:string;durationSeconds:number;language:'英文原音'|'中文讲解'|'双语讲解';subtitle:string;checkedAt:string};
export type BilibiliFavorite={id:string;title:string;publisher:string;origin:string};
export type BilibiliState={category:BilibiliCategory;topic:BilibiliTopic;recent:string[];current:Partial<Record<BilibiliCategory,string>>;favorites:BilibiliFavorite[]};
type Storage=Pick<globalThis.Storage,'getItem'|'setItem'>;
type Ready={status:'ready';state:BilibiliState};
type Blocked={status:'blocked';reason:'access'|'storage'|'corrupt'};
const topics=['listening','reading','vocabulary','experience','speaking','talk','general'] as const;
const plain=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!/[\u0000-\u001f]/.test(value);
const date=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const validId=(value:unknown):value is string=>typeof value==='string'&&/^bili-[a-f0-9]{24}-[1-9][0-9]{0,4}$/.test(value);
const groupId=(value:unknown):value is string=>typeof value==='string'&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(value);
const category=(value:unknown):value is BilibiliCategory=>value==='toeic'||value==='listening';
const topic=(value:unknown):value is BilibiliTopic=>value==='all'||topics.includes(value as typeof topics[number]);

/** Keep the exact BV case and reviewed part, discard tracking and reject other origins. */
export function safeBilibiliUrl(value:unknown):{url:string;bv:string;page:number}|null{
 if(typeof value!=='string'||value.length>2048)return null;
 try{
  if(value.match(/^https:\/\/([^/?#]+)/i)?.[1].toLowerCase()!=='www.bilibili.com')return null;
  const url=new URL(value);if(url.protocol!=='https:'||url.hostname!=='www.bilibili.com'||url.username||url.password||url.port)return null;
  const match=url.pathname.match(/^\/video\/(BV[A-Za-z0-9]{10})\/?$/);if(!match)return null;
  const parts=url.searchParams.getAll('p');if(parts.length>1||parts.length===1&&!/^[1-9][0-9]{0,4}$/.test(parts[0]))return null;
  const page=parts.length?Number(parts[0]):1;
  return {url:`https://www.bilibili.com/video/${match[1]}/?p=${page}`,bv:match[1],page};
 }catch{return null;}
}
export function bilibiliId(bv:string,page:number):string{
 return `bili-${Array.from(bv,char=>char.charCodeAt(0).toString(16).padStart(2,'0')).join('')}-${page}`;
}
/** Only the separately reviewed catalog is authority; a saved reference never grants admission. */
export function admittedBilibili(input:unknown):BilibiliItem[]{
 if(!plain(input)||input.schemaVersion!==1||!Array.isArray(input.items)||input.items.length>1000)return [];
 const parsed:BilibiliItem[]=[],ids=new Set<string>(),groups=new Map<string,string>();
 for(const raw of input.items){
  if(!plain(raw)||raw.recommendationEnabled!==true||raw.availability!=='available'||!plain(raw.review)||raw.review.conclusion!=='approved'||raw.review.source!=='verified'||raw.review.language!=='verified'||raw.review.subtitle!=='verified'||raw.review.playback!=='verified'||!date(raw.review.reviewedAt)||!text(raw.review.reviewer,100)||!text(raw.review.reason,500))continue;
  const link=safeBilibiliUrl(raw.url);
  if(!link||raw.bv!==link.bv||raw.page!==link.page||!groupId(raw.group)||!category(raw.category)||!topic(raw.topic)||raw.topic==='all'||!text(raw.title,200)||!text(raw.publisher,100)||typeof raw.publisherUid!=='string'||!/^[1-9][0-9]{0,19}$/.test(raw.publisherUid)||!text(raw.origin,240)||!Number.isSafeInteger(raw.durationSeconds)||Number(raw.durationSeconds)<1||Number(raw.durationSeconds)>86400||!['英文原音','中文讲解','双语讲解'].includes(String(raw.language))||!text(raw.subtitle,120)||!date(raw.checkedAt))continue;
  if(raw.category==='toeic'&&!['listening','reading','vocabulary','experience','speaking'].includes(raw.topic)||raw.category==='listening'&&!['talk','general'].includes(raw.topic))continue;
  const id=bilibiliId(link.bv,link.page),existingGroup=groups.get(link.bv);if(ids.has(id)||existingGroup&&existingGroup!==raw.group)continue;
  ids.add(id);groups.set(link.bv,raw.group);
  parsed.push({id,bv:link.bv,page:link.page,url:link.url,group:raw.group,category:raw.category,topic:raw.topic,title:raw.title,publisher:raw.publisher,publisherUid:raw.publisherUid,origin:raw.origin,durationSeconds:Number(raw.durationSeconds),language:raw.language as BilibiliItem['language'],subtitle:raw.subtitle,checkedAt:raw.checkedAt});
 }
 return parsed;
}
export const REVIEWED_BILIBILI=admittedBilibili(catalog);
export const bilibiliStorageKey=(owner:string|null)=>'lantern-discovery-bilibili-v1:'+JSON.stringify(owner);
const initial=():BilibiliState=>({category:'toeic',topic:'all',recent:[],current:{},favorites:[]});
const fav=(value:unknown):value is BilibiliFavorite=>plain(value)&&Object.keys(value).sort().join(',')==='id,origin,publisher,title'&&validId(value.id)&&text(value.title,200)&&text(value.publisher,100)&&text(value.origin,240);
function parseState(raw:string,owner:string|null):BilibiliState|null{
 try{
  if(raw.length>256000)return null;const v=JSON.parse(raw);if(!plain(v))return null;const current=v.current;
  if(Object.keys(v).sort().join(',')!=='category,current,favorites,kind,owner,recent,schemaVersion,topic'||v.kind!=='lantern-bilibili-discovery'||v.schemaVersion!==1||v.owner!==owner||!category(v.category)||!topic(v.topic)||!Array.isArray(v.recent)||v.recent.length>5||!v.recent.every(groupId)||new Set(v.recent).size!==v.recent.length||!plain(current)||Object.keys(current).some(key=>!category(key)||!validId(current[key]))||!Array.isArray(v.favorites)||v.favorites.length>300||!v.favorites.every(fav)||new Set(v.favorites.map((item:BilibiliFavorite)=>item.id)).size!==v.favorites.length)return null;
  return {category:v.category,topic:v.topic,recent:[...v.recent],current:{...current} as BilibiliState['current'],favorites:v.favorites.map((item:BilibiliFavorite)=>({...item}))};
 }catch{return null;}
}
function chooseBilibili(pool:readonly BilibiliItem[],recent:readonly string[],random:()=>number){
 const grouped=new Map<string,BilibiliItem[]>();for(const item of pool)grouped.set(item.group,[...(grouped.get(item.group)??[]),item]);
 const available=[...grouped.keys()];if(!available.length)return null;
 const validRecent=recent.filter(id=>grouped.has(id)),limit=Math.min(5,available.length-1),excluded=new Set(limit?validRecent.slice(-limit):[]),candidates=available.filter(id=>!excluded.has(id)),value=random(),index=Number.isFinite(value)?Math.max(0,Math.min(candidates.length-1,Math.floor(value*candidates.length))):0;
 return grouped.get(candidates[index])![0];
}
/** The fallback after search changes honours the same current-pool history. */
export function suggestBilibili(pool:readonly BilibiliItem[],recent:readonly string[]):BilibiliItem|null{return chooseBilibili(pool,recent,()=>0);}
export function createBilibiliStore({owner,storage,canAccess,isCurrent=()=>true,items=REVIEWED_BILIBILI}:{owner:string|null;storage:Storage;canAccess:()=>boolean;isCurrent?:()=>boolean;items?:readonly BilibiliItem[]}){
 const key=bilibiliStorageKey(owner),allowed=()=>{try{return isCurrent()&&canAccess();}catch{return false;}};
 const read=():Ready|Blocked=>{if(!allowed())return {status:'blocked',reason:'access'};try{const raw=storage.getItem(key);if(!allowed())return {status:'blocked',reason:'access'};if(raw===null)return {status:'ready',state:initial()};const state=parseState(raw,owner);return state?{status:'ready',state}:{status:'blocked',reason:'corrupt'};}catch{return {status:'blocked',reason:'storage'};}};
 const save=(state:BilibiliState):Ready|Blocked=>{if(!allowed())return {status:'blocked',reason:'access'};try{const raw=JSON.stringify({kind:'lantern-bilibili-discovery',schemaVersion:1,owner,...state});if(!parseState(raw,owner))return {status:'blocked',reason:'corrupt'};storage.setItem(key,raw);if(!allowed())return {status:'blocked',reason:'access'};return {status:'ready',state};}catch{return {status:'blocked',reason:'storage'};}};
 const poolFor=(category:BilibiliCategory,topic:BilibiliTopic,eligible?:ReadonlySet<string>)=>items.filter(item=>item.category===category&&(topic==='all'||item.topic===topic)&&(!eligible||eligible.has(item.id)));
 const includeShown=(state:BilibiliState,eligible?:ReadonlySet<string>,shownId?:string)=>{const pool=poolFor(state.category,state.topic,eligible),shown=pool.find(item=>item.id===shownId)??pool.find(item=>item.id===state.current[state.category])??suggestBilibili(pool,state.recent);return shown?[...state.recent.filter(id=>id!==shown.group),shown.group].slice(-5):state.recent;};
 const withSelected=(state:BilibiliState,item:BilibiliItem,recent:readonly string[]):BilibiliState=>({...state,recent:[...recent.filter(id=>id!==item.group),item.group].slice(-5),current:{...state.current,[state.category]:item.id}});
 return {key,read,filter(category:BilibiliCategory,topic:BilibiliTopic,random:()=>number=Math.random,eligibleIds?:ReadonlySet<string>,shownId?:string):Ready|Blocked{if(!category||!['toeic','listening'].includes(category)||!['all',...topics].includes(topic))return {status:'blocked',reason:'corrupt'};const previous=read();if(previous.status!=='ready')return previous;const old=previous.state;if(old.category===category&&old.topic===topic)return previous;const recent=includeShown(old,eligibleIds,shownId),next={...old,category,topic,recent},selected=chooseBilibili(poolFor(category,topic,eligibleIds),recent,random);return save(selected?withSelected(next,selected,recent):next);},
  next(random:()=>number=Math.random,eligibleIds?:ReadonlySet<string>,shownId?:string):Ready|Blocked{const previous=read();if(previous.status!=='ready')return previous;const state=previous.state,recent=includeShown(state,eligibleIds,shownId),selected=chooseBilibili(poolFor(state.category,state.topic,eligibleIds),recent,random);return selected?save(withSelected(state,selected,recent)):previous;},
  toggle(id:string):Ready|Blocked{const previous=read();if(previous.status!=='ready')return previous;const state=previous.state,index=state.favorites.findIndex(row=>row.id===id),item=items.find(row=>row.id===id);if(index<0&&!item)return {status:'blocked',reason:'corrupt'};const favorites=index>=0?state.favorites.filter(row=>row.id!==id):[...state.favorites,{id:item!.id,title:item!.title,publisher:item!.publisher,origin:item!.origin}];if(favorites.length>300)return {status:'blocked',reason:'storage'};return save({...state,favorites});},
  removeFavorite(id:string):Ready|Blocked{const previous=read();if(previous.status!=='ready')return previous;return save({...previous.state,favorites:previous.state.favorites.filter(row=>row.id!==id)});}
 };
}
export function availableFavorite(ref:BilibiliFavorite,items:readonly BilibiliItem[]):BilibiliItem|null{
 return items.find(item=>item.id===ref.id&&item.title===ref.title&&item.publisher===ref.publisher&&item.origin===ref.origin)??null;
}
