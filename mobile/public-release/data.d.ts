declare module 'lantern-public-inputs' {
  export const discovery:{entries:import('@/lib/discovery-feed-contract').DiscoveryItem[]};
  export const compatibleCatalogs:import('@/lib/study-model').Question[][];
  export const catalogVersions:readonly string[];
  export const questions:import('@/lib/study-model').Question[];
  export const activeQuestionIds:string[]|undefined;
  export const words:import('@/lib/vocabulary-model').Word[];
  export const clips:{
    questionId?:string; wordId?:string; role:'body'|'prompt'|'headword'|'example'; path:string; text:string; file:string; sha256:string; sourceId?:string; selectionKey?:string;
  }[];
}

declare module 'lantern-packed-tables' {
  const packets:[number,string,number,string][];
  export default packets;
}
