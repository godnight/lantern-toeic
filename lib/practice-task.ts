import {canonicalHash,canonicalJson} from './domain-command';
import type {Question} from './study-model';
import {validRemedyLink,type RemedyLink} from './exam-remedy';

export type PracticeTaskOrigin={kind:'listening'|'reading'|'material'|'custom'|'wrong'|'review'|'question'|'combined'|'daily'|'continue'|'exam-remedy';exam?:RemedyLink;collection?:string;part?:number;count?:number;unitId?:string;chainId?:string;day?:string;batchId?:string;batchIndex?:number};
export type PracticeTask={key:string;label:string;origin:PracticeTaskOrigin};
export function validatePracticeTaskOrigin(value:unknown):asserts value is PracticeTaskOrigin{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('practice-task-invalid');
 const v=value as Record<string,unknown>,fields:Record<string,string[]>={listening:['collection','part','batchId','batchIndex'],reading:['part'],material:['collection','unitId'],custom:['part','count'],wrong:['collection','part','count','batchId','batchIndex'],review:['part','count'],question:['unitId'],combined:['collection'],daily:['collection','day'],continue:['chainId','count']};
 if(v.kind==='exam-remedy'){
  if(Object.keys(v).length!==2||!validRemedyLink(v.exam))throw Error('practice-task-invalid');
  return;
 }
 if(typeof v.kind!=='string'||!Object.hasOwn(fields,v.kind)||Object.keys(v).some(key=>key!=='kind'&&!fields[v.kind as string].includes(key)))throw Error('practice-task-invalid');
 if(('batchId'in v)!==('batchIndex'in v)||'batchId'in v&&(typeof v.batchId!=='string'||!/^practice-batch:[0-9a-f]{64}$/.test(v.batchId)||!Number.isSafeInteger(v.batchIndex)||Number(v.batchIndex)<1))throw Error('practice-task-invalid');
 for(const field of ['collection','unitId','chainId','day'])if(field in v&&(typeof v[field]!=='string'||!v[field]||v[field].length>200||/[\u0000-\u001f]/.test(v[field] as string)))throw Error('practice-task-invalid');
 if('part'in v&&(!Number.isInteger(v.part)||Number(v.part)<1||Number(v.part)>7)||'count'in v&&(!Number.isInteger(v.count)||Number(v.count)<1||Number(v.count)>200))throw Error('practice-task-invalid');
 if(v.kind==='listening'&&Number(v.part)>4||v.kind==='reading'&&Number(v.part)<5)throw Error('practice-task-invalid');
 if((v.kind==='listening'&&!v.collection)||(v.kind==='reading'&&!v.part)||(v.kind==='material'&&(!v.collection||!v.unitId))||(['custom','wrong','review','continue'].includes(v.kind)&&!v.count)||(v.kind==='question'&&!v.unitId)||(v.kind==='continue'&&!v.chainId)||(v.kind==='wrong'&&!v.collection)||(v.kind==='daily'&&(!v.day||!v.collection))||(v.kind==='combined'&&!v.collection))throw Error('practice-task-invalid');
}
export function practiceTaskOriginKey(origin:PracticeTaskOrigin){validatePracticeTaskOrigin(origin);return canonicalHash(canonicalJson(origin));}
export function makePracticeTask(origin:PracticeTaskOrigin,label:string,catalogVersion:string,unitIds:readonly string[],questionIds:readonly string[]):PracticeTask{
 validatePracticeTaskOrigin(origin);
 if(typeof label!=='string'||!label.trim()||label.length>160||/[\u0000-\u001f]/.test(label))throw Error('practice-task-invalid');
 return {key:'practice-task-v1:'+canonicalHash(canonicalJson({origin,catalogVersion,unitIds,questionIds})),label,origin:JSON.parse(canonicalJson(origin))};
}
export function validatePracticeTask(value:unknown,catalogVersion:string,unitIds:readonly string[],questionIds:readonly string[]){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='key,label,origin')throw Error('practice-task-invalid');
 const task=value as PracticeTask,expected=makePracticeTask(task.origin,task.label,catalogVersion,unitIds,questionIds);
 if(task.key!==expected.key)throw Error('practice-task-reference');
}
export const practiceSavedCount=(session:{steps:readonly {status:string}[]})=>session.steps.filter(step=>step.status==='applied').length;
/** Original question IDs survive changes to the installed course catalogue. */
export function practiceProgressText(session:{steps:readonly {status:string}[];questionIds?:readonly string[];queue:readonly Question[];integrityError?:string|null}){
 const saved=practiceSavedCount(session);
 const total=session.questionIds?.length||(!session.integrityError?session.queue.length:0);
 return total&&total>=saved?`已答 ${saved}/${total} 题`:`已答 ${saved} 题`;
}
export function practiceRecordIssue(error:string|null){
 if(!error)return null;
 if(error==='remedy-source-unavailable')return '本机缺少原版模考记录、材料或有效复用许可。补练记录已保留。';
 return error==='catalog-mismatch'?'本版不含这组练习的原题或对应题版。原记录已保留。':'这组练习的保存记录需要核对。';
}
export function practiceTaskLabel(session:{task?:PracticeTask;status:string;queue:readonly Question[]}){return session.task?.label??(session.status==='active'?'旧未完成任务':'旧练习记录');}
export function sortPracticeSessions<T extends {id:string;activityAt?:string;startedAt:string}>(sessions:readonly T[]){return [...sessions].sort((a,b)=>(b.activityAt??b.startedAt).localeCompare(a.activityAt??a.startedAt)||a.id.localeCompare(b.id));}
