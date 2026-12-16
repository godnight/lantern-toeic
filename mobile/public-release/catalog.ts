import {clips,questions,words,compatibleCatalogs,catalogVersions,activeQuestionIds,discovery} from 'lantern-public-inputs';
import {sealPracticeCatalog} from '@/lib/practice-catalog-identity';
import type {Word} from '@/lib/vocabulary-model';
import {MEMBER_WORDBOOKS} from '@/lib/wordbook-membership';
import {practiceUnits} from '@/lib/practice-selection';
import {activePracticeQuestions} from '@/lib/practice-active-catalog';
import {NaturalAudioUnavailableError} from '@/lib/natural-audio-failure';
import type {DiscoveryFeedSnapshot,DiscoveryItem} from '@/lib/discovery-feed-contract';
import {matchesWordEdition} from '@/lib/word-edition-compatibility';

// Seal only these build-selected, versioned arrays. The current edition must
// share its reference with the last compatibility entry across renders.
export const QUESTIONS=questions;
export const PRACTICE_QUESTION_CATALOGS=[...compatibleCatalogs,questions];
if(catalogVersions.length!==PRACTICE_QUESTION_CATALOGS.length)throw Error('question-catalog-version-count');
PRACTICE_QUESTION_CATALOGS.forEach((rows,index)=>sealPracticeCatalog(rows,catalogVersions[index]));
Object.freeze(PRACTICE_QUESTION_CATALOGS);
export const ACTIVE_QUESTIONS=activePracticeQuestions(questions,activeQuestionIds);
export const LISTENING_COLLECTION_QUESTIONS=ACTIVE_QUESTIONS.filter(question=>question.part<=4);
const reading=ACTIVE_QUESTIONS.filter(question=>question.part>=5);
export const QUESTION_CATALOG_STATS={availableQuestions:ACTIVE_QUESTIONS.length,availableUnits:practiceUnits(ACTIVE_QUESTIONS).length,
  readingAddedQuestions:reading.length,readingAddedUnits:practiceUnits(reading).length};
export const LISTENING50_STATS={questions:LISTENING_COLLECTION_QUESTIONS.length,materials:practiceUnits(LISTENING_COLLECTION_QUESTIONS).length};

// These are the original product's scene-word and expression books. No
// membership in external word lists is inferred from a matching spelling.
export const SCENE_WORDS=words,WORKFLOW_WORDS=words,reusableWords=words,learningWords=words,core=words;
export const EXPRESSION_WORDS:Word[]=[],extraWords:Word[]=[],questionWords:Word[]=[];
export const importedCatalogs=new Map(MEMBER_WORDBOOKS.map(book=>[book.id,[] as Word[]]));
export const WORKFLOW_BOOKS=[
  {id:'scene',name:'托业场景词',capacity:words.length,memberCount:words.length,pendingCount:0,imported:false},
  {id:'expressions',name:'题内表达',capacity:0,memberCount:0,pendingCount:0,imported:false},
  ...MEMBER_WORDBOOKS.map(book=>({id:book.id,name:book.title,capacity:0,memberCount:0,pendingCount:0,imported:true})),
];
const byId=new Map(words.map(word=>[word.id,word]));
function matchingWord(snapshot:Word){
  const source=byId.get(snapshot.id);
  return source&&matchesWordEdition(source,snapshot)?source:null;
}
// This flag selects the existing exhaustive admission branch for new
// candidates. Only the approved release rows can supply a new lesson.
export const getPrivateCandidateLearningWord=matchingWord;
export const FULL4109_CURRENT_MODE=true;
export const isPrivateWordAudioBlocked=()=>false;
export const prepareStudyContent=async()=>{};
export const prepareWorkflowContent=prepareStudyContent;
export const loadDictionary=async()=>({schemaVersion:1,source:'',entries:[]});

export const DISCOVERY_SEED:DiscoveryItem[]=discovery.entries;
export const readDiscoveryFeedCache=():DiscoveryFeedSnapshot=>({entries:DISCOVERY_SEED,sources:[],status:'seed',refreshedAt:null,lastSuccessAt:null,refresh:null});
export const refreshDiscoveryFeed=async()=>readDiscoveryFeedCache();
export const restoreSavedDiscoveryItem=()=>null;
export const getSpeakingSampleAudio=()=>null;

export const PRIVATE_AUDIO_LABEL='随包音频';
type Clip=typeof clips[number];
function selector(id:string,role:Clip['role']){
  const item=clips.find(row=>(row.questionId??row.wordId)===id&&row.role===role);
  return item?{materialId:id,segmentId:role,audioKey:item.sha256,text:item.text,label:PRIVATE_AUDIO_LABEL}:null;
}
export const getQuestionPrivateAudio=()=>null;
export function getReviewedListeningAudio(id:string){
  const body=selector(id,'body');
  return body?{body,question:selector(id,'prompt')}:null;
}
export function getWordAudioBindingForSnapshot(word:Word,role:'headword'|'example'){
  if(!matchingWord(word))return null;
  const binding=selector(word.id,role);
  return binding?.text===(role==='headword'?word.word:word.example)?binding:null;
}
function descriptor(text:string,match:{materialId?:string;segmentId?:string;assetKey?:string}={}){
  // Generic fallback selectors contain only id/slot. A shelf snapshot which
  // failed its context check must never recover the selected clip this way.
  const item=clips.find(clip=>(clip.selectionKey??clip.sha256)===match.assetKey&&(clip.questionId??clip.wordId)===match.materialId&&clip.role===match.segmentId&&clip.text===text);
  return item?{url:'/'+item.path,sourceId:item.sourceId??'bundled:'+item.file+':'+item.sha256,label:PRIVATE_AUDIO_LABEL}:null;
}
const ready=Object.freeze({phase:'ready',verified:clips.length,total:clips.length,activePackId:null});
export const naturalAudioCatalogRegistry={
  subscribe:()=>()=>{},getSnapshot:()=>ready,activate:async()=>({status:'ready'}),
  resolve:descriptor,isBlocked:()=>true,hasText:(text:string)=>clips.some(clip=>clip.text===text),
  // Packaged rawfiles cannot be evicted like the downloadable audio cache.
  async pinSelectors(_items:unknown,options:{signal?:AbortSignal}={}){
    options.signal?.throwIfAborted();
    return {release:()=>{}};
  },
  async prepare(text:string,options:{materialId?:string;segmentId?:string;assetKey?:string;signal?:AbortSignal}={}){
    options.signal?.throwIfAborted();
    const item=descriptor(text,options);
    if(!item)throw new NaturalAudioUnavailableError('未收录此音频。');
    return {...item,release:()=>{}};
  }
};
