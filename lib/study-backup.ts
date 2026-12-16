import {z} from 'zod';
import {THEME_IDS,migrateStudyData,mergeData,serializeMutableRecord,validQuestionMark,validResourceTask,validStudyDate,type StudyData,type QuestionMark,type ResourceTask} from './study-model';
import {canonicalStudyEvent} from './study-journal';

const id=z.string().uuid();
const stamp=z.string().datetime();
const profile=z.object({name:z.string().min(1).max(40),lrGoal:z.number().int().min(10).max(990),speakingGoal:z.number().int().min(0).max(200),examDate:z.string().refine(v=>v===''||validStudyDate(v)),dailyMinutes:z.number().int().min(5).max(120),timezone:z.string().refine(v=>{try{new Intl.DateTimeFormat('en',{timeZone:v});return true;}catch{return false;}}),theme:z.enum(THEME_IDS),weeklyTarget:z.number().int().min(1).max(7),onboarded:z.boolean()});
const backup=z.object({
 version:z.enum(['1.0.0','2.0.0']).optional(),exportedAt:stamp.optional(),audioIncluded:z.literal(false).optional(),
 schemaVersion:z.union([z.literal(1),z.literal(2)]).optional(),
 profile,
 attempts:z.array(z.object({id,qid:z.string().min(1).max(100),choice:z.number().int().min(0).max(3),correct:z.boolean(),createdAt:stamp,seconds:z.number().int().min(0).max(7200),mode:z.enum(['first','review']),confidence:z.enum(['certain','uncertain']).optional(),contentHash:z.string().regex(/^[a-f0-9]{64}$/).optional()}).refine(v=>(v.confidence===undefined)===(v.contentHash===undefined))),
 checkins:z.array(z.object({id,date:z.string().refine(validStudyDate),minutes:z.number().int().min(1).max(240),load:z.enum(['轻','刚好','重']),note:z.string().max(1000),createdAt:stamp})),
 recordings:z.array(z.object({id,promptId:z.string().min(1).max(100),title:z.string().max(200),createdAt:stamp,duration:z.number().min(0).max(7200),mime:z.string().min(1).max(100),uploaded:z.boolean().optional(),note:z.string().max(1000).optional(),captureImplementation:z.enum(['arkweb-pcm-wav','harmony-avrecorder-aac','browser-mediarecorder']).optional()})),
 questionMarks:z.array(z.custom<QuestionMark>(validQuestionMark)).default([]),
 resourceTasks:z.array(z.custom<ResourceTask>(validResourceTask)).default([])
}).strict();

export class StudyBackupConflictError extends Error {
 constructor(){super('备份中有相同标识但内容不同的学习记录，本次未导入。');}
}

function checkIds<T>(rows:readonly T[],existing:readonly T[],key:(row:T)=>string,payload:(row:T)=>string){
 const imported=new Map<string,string>();
 for(const row of rows){
  const id=key(row),bytes=payload(row);
  if(imported.has(id)&&imported.get(id)!==bytes)throw new StudyBackupConflictError();
  imported.set(id,bytes);
 }
 for(const row of existing){
  const known=imported.get(key(row));
  if(known!==undefined&&known!==payload(row))throw new StudyBackupConflictError();
 }
}

function checkBackupRecords(incoming:StudyData,current?:StudyData){
 checkIds(incoming.attempts,current?.attempts??[],r=>r.id,r=>canonicalStudyEvent('attempt',r));
 checkIds(incoming.checkins,current?.checkins??[],r=>r.id,r=>canonicalStudyEvent('checkin',r));
 // Upload acknowledgements belong to the destination. Compare only the original recording metadata.
 checkIds(incoming.recordings,current?.recordings??[],r=>r.id,r=>JSON.stringify([
  r.promptId,r.title,r.createdAt,r.duration,r.mime,r.note,r.captureImplementation,
 ]));
 checkIds(incoming.questionMarks,current?.questionMarks??[],r=>r.mutationId,serializeMutableRecord);
 checkIds(incoming.resourceTasks,current?.resourceTasks??[],r=>r.mutationId,serializeMutableRecord);
}

export class StudyBackupDateError extends Error {
 constructor(field:string){super(`学习记录含无效日期（${field}），备份未生成；原记录未修改。`);this.name='StudyBackupDateError';}
}

export function createStudyBackup(data:StudyData,exportedAt=new Date().toISOString()){
 const saved=migrateStudyData(data);
 if(saved.profile.examDate!==''&&!validStudyDate(saved.profile.examDate))throw new StudyBackupDateError('考试日期');
 const invalidCheckin=saved.checkins.findIndex(record=>!validStudyDate(record.date));
 if(invalidCheckin>=0)throw new StudyBackupDateError(`第${invalidCheckin+1}条学习手记`);
 return {version:'2.0.0',exportedAt,audioIncluded:false,...saved};
}

export function parseStudyBackup(value:unknown):StudyData {
 const decoded=typeof value==='string'?JSON.parse(value):value;
 migrateStudyData(decoded);
 const parsed=backup.parse(decoded);
 checkBackupRecords({...parsed,schemaVersion:2});
 return migrateStudyData(parsed);
}

export function restoreStudyBackup(current:StudyData,value:unknown,restoreProfile=false):StudyData {
 const imported=parseStudyBackup(value);
 checkBackupRecords(imported,current);
 imported.recordings=imported.recordings.map(record=>({...record,uploaded:false}));
 // Existing immutable events and confirmed recordings win over an imported copy.
 const result=mergeData(imported,current);
 if(restoreProfile)result.profile=imported.profile;
 return result;
}
