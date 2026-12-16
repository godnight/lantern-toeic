import {createId} from './study-model';
import {canonicalHash,canonicalJson} from './domain-command';
export {createId as vocabularyId} from './study-model';
export type Word = {id:string;word:string;pos:string;meaning:string;category:string;example:string;translation:string;collocation:string;phonetics?:string[];senses?:{pos:string;meaning:string}[];etymology?:string;forms?:string[];source?:'wiktionary'|'lantern-expansion'};
export const CATEGORIES:Record<string,string>={office:'办公事务',people:'招聘与人事',meetings:'会议与培训',finance:'财务与账单',sales:'销售与客户',logistics:'采购与物流',travel:'出差与交通',hospitality:'酒店与餐饮',technology:'技术与通信',facilities:'场地与维护',health:'健康与福利',services:'社区与生活服务',questions:'题内词汇'};
export type VocabularyCorrectionEvent={id:string;wordId:string;createdAt:string;type:'review-correction';reviewId:string;reviewHash:string;grade:'again'};
export type VocabularyEvent = ({id:string;wordId:string;createdAt:string} & ({type:'mark';starred:boolean;revision:number}|{type:'review';grade:'again'|'remembered'}))|VocabularyCorrectionEvent;
export type WordRatingFact = {
 commandId:string; rawRating:'known'|'fuzzy'|'forgotten'; intent:'new'|'due-review'|'manual-review'|'reinforcement';
 event:Exclude<VocabularyEvent,{type:'mark'}>;
};
type WordRatingAnnotation = Omit<WordRatingFact,'event'> & {eventId:string};
export type VocabularyBackup={kind:'lantern-vocabulary';schemaVersion:1|2;events:VocabularyEvent[];wordRatings?:WordRatingAnnotation[]};
export const searchText=(value:string)=>value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
export function searchWords(words:Word[],query:string,category='all') {
 const terms=searchText(query).split(' ').filter(Boolean);
 return words.filter(w=>(category==='all'||w.category===category)&&terms.every(term=>searchText([w.word,w.meaning,w.collocation,w.example,w.translation,...(w.senses||[]).map(s=>s.meaning),...(w.forms||[])].join(' ')).includes(term)));
}
const ID=/^[a-zA-Z0-9-]{1,100}$/;
export function validVocabularyEvent(value:unknown):value is VocabularyEvent {
 if(!value||typeof value!=='object')return false;
 const e=value as VocabularyEvent;
 return typeof e.id==='string'&&ID.test(e.id)&&typeof e.wordId==='string'&&ID.test(e.wordId)&&typeof e.createdAt==='string'&&/^\d{4}-\d\d-\d\dT/.test(e.createdAt)&&Number.isFinite(Date.parse(e.createdAt))&&Date.parse(e.createdAt)<=Date.now()+300000&&
 (e.type==='mark'?typeof e.starred==='boolean'&&Number.isSafeInteger(e.revision)&&e.revision>=1:e.type==='review'?(e.grade==='again'||e.grade==='remembered'):e.type==='review-correction'&&typeof e.reviewId==='string'&&typeof e.reviewHash==='string'&&ID.test(e.reviewId)&&/^[a-f0-9]{64}$/.test(e.reviewHash)&&e.grade==='again'&&e.reviewId!==e.id);
}
export function parseVocabularyBackup(input:unknown):VocabularyBackup {
 const b=input as VocabularyBackup;
 if(!b||b.kind!=='lantern-vocabulary'||(b.schemaVersion!==1&&b.schemaVersion!==2)||!Array.isArray(b.events)||b.events.length>100000||!b.events.every(validVocabularyEvent)||b.schemaVersion===1&&b.events.some(e=>e.type==='review-correction'))throw Error('词库备份格式或版本不支持，原记录未改动。');
 const events=mergeVocabularyEvents([],b.events);
 const annotations=b.wordRatings;
 if(annotations!==undefined&&(!Array.isArray(annotations)||annotations.length>100000||!annotations.every(validAnnotation)))throw Error('词卡评级信息无法读取。');
 return vocabularyBackup(events,annotations);
}
export function vocabularyBackup(events:VocabularyEvent[],wordRatings?:WordRatingAnnotation[]):VocabularyBackup{return {kind:'lantern-vocabulary',schemaVersion:events.some(e=>e.type==='review-correction')?2:1,events,...(wordRatings?.length?{wordRatings}:{})};}
function validAnnotation(a:WordRatingAnnotation):boolean {
 return !!a && Object.keys(a).sort().join(',')==='commandId,eventId,intent,rawRating' &&
  typeof a.eventId==='string' && ID.test(a.eventId) && typeof a.commandId==='string' && /^vocab:command:[A-Za-z0-9-]{1,100}$/.test(a.commandId) &&
  ['known','fuzzy','forgotten'].includes(a.rawRating) && ['new','due-review','manual-review','reinforcement'].includes(a.intent);
}
export function parseWordRatingFact(input:unknown):WordRatingFact {
 const f=input as WordRatingFact;
 if(!f||Object.keys(f).sort().join(',')!=='commandId,event,intent,rawRating'||!validVocabularyEvent(f.event)||
    !['review','review-correction'].includes(f.event.type)||canonicalJson(f.event)!==canonicalJson(normalizedEvent(f.event))||
    !validAnnotation({eventId:f.event.id,commandId:f.commandId,rawRating:f.rawRating,intent:f.intent})||
    (f.event.type==='review'?f.event.grade!==(f.rawRating==='known'?'remembered':'again'):f.rawRating!=='known'))throw Error('词卡评级与原始事件不一致。');
 return f;
}
function normalizedEvent(raw:VocabularyEvent):VocabularyEvent{
 const base={id:raw.id,wordId:raw.wordId,createdAt:new Date(raw.createdAt).toISOString()};
 if(raw.type==='mark')return {...base,type:raw.type,starred:raw.starred,revision:raw.revision};
 if(raw.type==='review')return {...base,type:raw.type,grade:raw.grade};
 return {...base,type:'review-correction',reviewId:raw.reviewId,reviewHash:raw.reviewHash,grade:'again'};
}
export function mergeVocabularyEvents(a:VocabularyEvent[],b:VocabularyEvent[]) {
 const map=new Map<string,VocabularyEvent>();
 for(const raw of [...a,...b]){const e=normalizedEvent(raw),old=map.get(e.id);if(old&&JSON.stringify(old)!==JSON.stringify(e))throw Error('词库记录标识冲突，请保留原备份。');map.set(e.id,e);}
 return [...map.values()].sort((x,y)=>Date.parse(x.createdAt)-Date.parse(y.createdAt)||(x.id<y.id?-1:x.id>y.id?1:0));
}
export function vocabularyReviewHash(event:VocabularyEvent&{type:'review'}):string{return canonicalHash(canonicalJson(normalizedEvent(event)));}
/** Corrections replace the effective grade at the original review time, never its fact or count. */
export function effectiveVocabularyEvents(events:readonly VocabularyEvent[]):VocabularyEvent[]{
 const reviews=new Map(events.filter((e):e is VocabularyEvent&{type:'review'}=>e.type==='review').map(e=>[e.id,e]));
 const corrected=new Set<string>();
 for(const e of events)if(e.type==='review-correction'&&validVocabularyEvent(e)){const original=reviews.get(e.reviewId);if(original?.grade==='remembered'&&original.wordId===e.wordId&&Date.parse(e.createdAt)>=Date.parse(original.createdAt)&&vocabularyReviewHash(original)===e.reviewHash)corrected.add(e.reviewId);}
 return events.filter(e=>e.type!=='review-correction').map(e=>e.type==='review'&&corrected.has(e.id)?{...e,grade:'again'}:e);
}
export function vocabularyState(events:VocabularyEvent[],wordId:string) {
 const rows=effectiveVocabularyEvents(events.filter(e=>e.wordId===wordId)).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||(a.id<b.id?-1:a.id>b.id?1:0));
 const marks=rows.filter((e):e is VocabularyEvent & {type:'mark'}=>e.type==='mark').sort((a,b)=>b.revision-a.revision||Number(a.starred)-Number(b.starred)||(a.id<b.id?1:a.id>b.id?-1:0));
 let level=0,due=0,reviews=0;
 for(const e of rows){if(e.type!=='review')continue;reviews++;const time=Date.parse(e.createdAt);if(e.grade==='again'){level=0;due=time+600000;}else if(!due||time>=due){level=Math.min(5,level+1);due=time+[1,3,7,14,30][level-1]*86400000;}}
 return {starred:marks[0]?.starred??false,revision:marks[0]?.revision??0,level,due,reviews};
}
export function vocabularyKey(owner:string|null){return owner===null?'lantern-vocab-v1:device:':'lantern-vocab-v1:owner:'+encodeURIComponent(owner)+':';}
type StorageLike=Pick<Storage,'length'|'key'|'getItem'|'setItem'>;
function mergeAnnotations(items:WordRatingAnnotation[]) {
 const byId=new Map<string,WordRatingAnnotation>();
 for(const item of items){
  const old=byId.get(item.eventId);
  if(old&&canonicalJson(old)!==canonicalJson(item))throw Error('同一词卡事件的原评级不一致。');
  byId.set(item.eventId,item);
 }
 return byId;
}
function ratingFacts(backup:VocabularyBackup):WordRatingFact[] {
 const events=new Map(backup.events.map(e=>[e.id,e]));
 const originals=new Map<string,WordRatingFact>(),corrected=new Set<string>();
 const facts=(backup.wordRatings??[]).map(({eventId,...metadata})=>parseWordRatingFact({...metadata,event:events.get(eventId)}));
 for(const fact of facts)if(fact.event.type==='review'){
  if(originals.has(fact.commandId))throw Error('一笔词卡命令对应多个原评级。');
  originals.set(fact.commandId,fact);
 }
 for(const fact of facts)if(fact.event.type==='review-correction'){
  const review=originals.get(fact.commandId),event=fact.event;
  if(corrected.has(fact.commandId)||!review||review.rawRating!=='known'||review.intent!==fact.intent||
     review.event.type!=='review'||review.event.id!==event.reviewId||review.event.wordId!==event.wordId||
     vocabularyReviewHash(review.event)!==event.reviewHash||Date.parse(event.createdAt)<Date.parse(review.event.createdAt))throw Error('词卡改判缺少匹配的原评级。');
  corrected.add(fact.commandId);
 }
 return facts;
}
export function readVocabularyBackup(storage:StorageLike,key:string):VocabularyBackup {
 const events:VocabularyEvent[]=[],annotations:WordRatingAnnotation[]=[];
 for(let i=0;i<storage.length;i++){const name=storage.key(i);if(!name?.startsWith(key))continue;
  const raw=storage.getItem(name);if(raw===null)continue;
  const part=parseVocabularyBackup(JSON.parse(raw));
  for(const e of part.events)events.push(e);
  for(const a of part.wordRatings??[])annotations.push(a);
 }
 return vocabularyBackup(mergeVocabularyEvents([],events),[...mergeAnnotations(annotations).values()]);
}
export function readVocabulary(storage:StorageLike,key:string){return readVocabularyBackup(storage,key).events;}
export function readVocabularyWordRatings(storage:StorageLike,key:string){return ratingFacts(readVocabularyBackup(storage,key));}
function appendVocabulary(storage:StorageLike,key:string,incoming:VocabularyBackup) {
 const old=readVocabularyBackup(storage,key),merged=mergeVocabularyEvents(old.events,incoming.events);
 const known=new Set(old.events.map(e=>e.id)),added=merged.filter(e=>!known.has(e.id));
 const oldAnnotations=old.wordRatings??[],knownRatings=new Set(oldAnnotations.map(a=>a.eventId));
 const annotations=[...mergeAnnotations([...oldAnnotations,...incoming.wordRatings??[]]).values()];
 const addedRatings=annotations.filter(a=>!knownRatings.has(a.eventId));
 if(incoming.wordRatings?.length)ratingFacts(vocabularyBackup(merged,annotations));
 const changed=!!(added.length||addedRatings.length);
 if(changed)storage.setItem(key+createId(),JSON.stringify(vocabularyBackup(added,addedRatings)));
 return {events:merged,changed};
}
export function writeVocabulary(storage:StorageLike,key:string,incoming:VocabularyEvent[],annotations?:WordRatingAnnotation[]) {
 return appendVocabulary(storage,key,parseVocabularyBackup(vocabularyBackup(incoming,annotations))).events;
}
export function projectWordRatings(storage:StorageLike,key:string,rows:WordRatingFact[]):boolean {
 const facts=rows.map(parseWordRatingFact);
 return appendVocabulary(storage,key,vocabularyBackup(facts.map(f=>f.event),facts.map(({event,...rating})=>({...rating,eventId:event.id})))).changed;
}
