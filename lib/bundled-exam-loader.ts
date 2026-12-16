import {EXAM_LIMITS} from './exam-model';
import {libraryDownloadSource} from './exam-library';
import type {ExamRepository} from './exam-storage';
import {BUNDLED_EXAMS,type BundledExamInput} from './bundled-exam-input';

/** Display metadata only; original definitions and saved attempt identities stay intact. */
export function bundledExamTitle(item:{id:string;version:number;title:string;fingerprint:string}|null|undefined,entries:readonly BundledExamInput[]=BUNDLED_EXAMS):string{
  if(!item)return '';
  return entries.find(row=>row.examId===item.id&&row.version===item.version&&row.fingerprint===item.fingerprint)?.displayTitle??item.title;
}
export function bundledExamSource(item:{id:string;version:number;fingerprint:string},entries:readonly BundledExamInput[]=BUNDLED_EXAMS){
  return entries.find(row=>row.examId===item.id&&row.version===item.version&&row.fingerprint===item.fingerprint)?.displaySource;
}

export function validateBundledDirectory(items:readonly BundledExamInput[]){
  const seen=new Set<string>();
  for(const item of items){
    if(!/^[a-f0-9]{64}$/.test(item.sha256)||item.path!=='/exams/'+item.sha256+'.json'||
      !/^sha256:[a-f0-9]{64}$/.test(item.fingerprint)||seen.has(item.examId)||!Number.isSafeInteger(item.decodedBytes)||item.decodedBytes<1||
      item.decodedBytes>EXAM_LIMITS.decodedBytes)throw new Error('内置题包目录无效');
    seen.add(item.examId);
  }
}

/** Load selected original packs into the current owner's existing atomic importer.
 * No attempt is started, and an older edition or a user's private pack is never replaced. */
export async function loadBundledExams(repository:ExamRepository,items:readonly BundledExamInput[],options:{
  ownerId:string;signal:AbortSignal;accountIsCurrent:()=>boolean;fetcher?:typeof fetch;
}){
  const current=()=>!options.signal.aborted&&repository.ownerId===options.ownerId&&options.accountIsCurrent();
  const requireCurrent=()=>{
    if(current())return;
    // A cancel can land between the last IDB operation and this guard. Keep
    // its explicit reason only while the same account and page still own it.
    const {aborted,reason}=options.signal;
    if(aborted&&reason instanceof Error&&reason.name!=='AbortError'&&repository.ownerId===options.ownerId&&options.accountIsCurrent())throw reason;
    throw new Error('模考页面或账号范围已关闭');
  };
  requireCurrent();
  const existing=await repository.listPackages();requireCurrent();
  const byKey=new Map(existing.map(row=>[row.id+'@'+row.version,row]));
  validateBundledDirectory(items);
  for(const item of items){
    requireCurrent();
    const old=byKey.get(item.examId+'@'+item.version);
    if(old){if(old.fingerprint!==item.fingerprint)throw new Error('同 ID、同版本题包内容冲突，原题包未覆盖');continue;}
    const response=await (options.fetcher??fetch)(item.path,{signal:options.signal,credentials:'omit',cache:'no-store'});
    requireCurrent();
    const source=libraryDownloadSource(response,{examId:item.examId,version:item.version,title:item.title,bytes:item.bytes,sha256:item.sha256,
      id:item.examId,createdAt:'',state:'ready'},options.signal);
    await repository.importPackageFile(source.file,Date.now(),{signal:options.signal,expected:source.expected,accountIsCurrent:current});
    requireCurrent();
  }
}
