import internalGrants from '../content/exam-remedy/internal-reading-grants.json';
import {canonicalHash,canonicalJson} from './domain-command';
import type {ExamAttempt,ExamDefinition} from './exam-model';
import type {Question} from './study-model';

type Grant={examId:string;version:number;fingerprint:string;groups:Record<string,string>};
declare const __LANTERN_INTERNAL_EXAM_REMEDY__:boolean;
const grants:readonly Grant[]=typeof __LANTERN_INTERNAL_EXAM_REMEDY__!=='undefined'&&__LANTERN_INTERNAL_EXAM_REMEDY__?internalGrants:[];
export type RemedyLink={examId:string;version:number;fingerprint:string;attemptId:string;wrong:number[];missed:number[]};
export type RemedyPreview={link:RemedyLink;queue:Question[];groupCount:number;unavailable:{id:string;numbers:number[]}[]};
type ReadingExam=Pick<ExamDefinition,'id'|'version'|'groups'|'questions'>;
export function validRemedyLink(value:unknown):value is RemedyLink{
 if(!value||typeof value!=='object')return false;
 const link=value as RemedyLink, id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
 const numbers=(list:unknown):list is number[]=>Array.isArray(list)&&list.length<=200&&list.every((n,i)=>Number.isInteger(n)&&n>=1&&n<=200&&(!i||n>list[i-1]));
 return Object.keys(link).sort().join(',')==='attemptId,examId,fingerprint,missed,version,wrong'&&typeof link.examId==='string'&&id.test(link.examId)&&typeof link.attemptId==='string'&&id.test(link.attemptId)&&
  Number.isSafeInteger(link.version)&&link.version>=1&&typeof link.fingerprint==='string'&&/^sha256:[a-f0-9]{64}$/.test(link.fingerprint)&&numbers(link.wrong)&&numbers(link.missed)&&
  link.wrong.length+link.missed.length>0&&!link.missed.some(n=>link.wrong.includes(n));
}

/** The registry contains only internal content pins. All text comes from the owner's submitted edition. */
export function previewExamRemedy(exam:ReadingExam,attempt:ExamAttempt,kind:'all'|'wrong'|'unanswered'):RemedyPreview{
 const link:RemedyLink={examId:exam.id,version:exam.version,fingerprint:attempt.fingerprint,attemptId:attempt.id,wrong:[],missed:[]};
 const result:RemedyPreview={link,queue:[],groupCount:0,unavailable:[]};
 if(attempt.status!=='submitted'||exam.id!==attempt.examId||exam.version!==attempt.examVersion)return result;
 const grant=grants.find(g=>g.examId===exam.id&&g.version===exam.version&&g.fingerprint===attempt.fingerprint);
 for(const group of exam.groups.filter(g=>g.part===7)){
  const questions=exam.questions.filter(q=>q.groupId===group.id);
  const wrong=questions.filter(q=>kind!=='unanswered'&&attempt.answers[q.number]&&attempt.answers[q.number].choice!==q.answer).map(q=>q.number);
  const missed=questions.filter(q=>kind!=='wrong'&&!attempt.answers[q.number]).map(q=>q.number);
  if(!wrong.length&&!missed.length)continue;
  if(!grant||!group.passages.length||group.imageIds.length||questions.some(q=>!q.explanation?.trim())||
    canonicalJson(group.questionNumbers)!==canonicalJson(questions.map(q=>q.number))||
    grant.groups[group.id]!==canonicalHash(canonicalJson({group,questions}))){
   result.unavailable.push({id:group.id,numbers:[...wrong,...missed].sort((a,b)=>a-b)});continue;
  }
  const prefix='exam-'+attempt.fingerprint.slice(7);
  result.groupCount++;
  link.wrong.push(...wrong);link.missed.push(...missed);
  for(const q of questions)result.queue.push({
   id:prefix+'-q'+q.number,groupId:prefix+'-'+group.id,part:q.part,title:'原卷第 '+q.number+' 题',
   prompt:q.prompt,options:[...q.choices],correctIndex:q.answer,explanation:q.explanation!,passage:group.passages.join('\n\n'),
   evidence:'',skill:'Part 7 · 原卷第 '+q.number+' 题',difficulty:'阅读补练',
  });
 }
 return result;
}

export function remedyRequestId(link:RemedyLink){
 const hash=canonicalHash(canonicalJson(link));
 return [hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),'8'+hash.slice(17,20),hash.slice(20,32)].join('-');
}

/** Re-read the submitted attempt as well as the material on a new owner/workflow lifetime. */
export async function loadRemedyQuestions(owner:string,link:RemedyLink):Promise<Question[]|null>{
 if(!validRemedyLink(link)||!grants.some(g=>g.examId===link.examId&&g.version===link.version&&g.fingerprint===link.fingerprint))return null;
 const {openExamRepository}=await import('./exam-storage');
 const repo=await openExamRepository(owner);
 try{
  const original=await repo.readSubmittedSource(link.attemptId);
  if(!original||original.attempt.ownerId!==owner||original.attempt.fingerprint!==link.fingerprint||original.exam.id!==link.examId||original.exam.version!==link.version)return null;
  const kind=link.wrong.length&&link.missed.length?'all':link.wrong.length?'wrong':'unanswered';
  const plan=previewExamRemedy(original.exam,original.attempt,kind);
  return canonicalJson(plan.link)===canonicalJson(link)?plan.queue:null;
 }finally{repo.close();}
}
