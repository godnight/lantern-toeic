import {effectiveVocabularyEvents,mergeVocabularyEvents,type VocabularyEvent} from '@/lib/vocabulary-model';

// The selected vocabulary keeps its original word IDs. No private historical
// aliases enter the build, and existing fact IDs/revisions remain unchanged.
export const canonicalVocabularyWordId=(id:string)=>id;
export const projectDictionaryVocabularyEvents=(events:readonly VocabularyEvent[])=>effectiveVocabularyEvents(mergeVocabularyEvents([],[...events]));
export function nextVocabularyMarkRevision(events:readonly VocabularyEvent[],wordId:string){
  let revision=0;
  for(const event of events)if(event.type==='mark'&&event.wordId===wordId)revision=Math.max(revision,event.revision);
  if(!Number.isSafeInteger(revision+1))throw Error('词库标记版本超出支持范围，原记录未改动。');
  return revision+1;
}
