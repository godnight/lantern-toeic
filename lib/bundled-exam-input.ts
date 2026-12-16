export type BundledExamInput={examId:string;version:number;title:string;displayTitle:string;bytes:number;sha256:string;
  path:string;fingerprint:string;decodedBytes:number;displaySource:{title:string;publisher:string;reference:string;rightsStatement:string}};
/** Only the explicit public build substitutes this directory. Private builds stay unchanged. */
export const BUNDLED_EXAMS:readonly BundledExamInput[]=[];
