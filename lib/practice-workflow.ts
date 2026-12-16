import {confirmedFirstConflict,practiceGroupHash} from './practice-group-transfer';
import type {VersionedPracticeAttempt} from './native-study-m2a';
import type {GroupChannel,OfferedGroup,PracticeGroupTransfer} from './practice-group-transfer';
type TransferMarker={mode:'offering'|'held';announced?:boolean;superseded?:boolean;sent?:boolean;revision:number;device:string;group:PracticeGroupTransfer};
const transferKey=(id:string)=>'device-handoff:'+id;
import {loadRemedyQuestions,remedyRequestId,validRemedyLink,type RemedyLink} from './exam-remedy';
import {partitionPracticeBatch,practiceBatchPlanId,type PracticeBatchPlan} from './practice-batches';
import {initialPracticeTraining,materialHash,trainingHash,validatePracticeTraining,type PracticeTraining,type TrainingWrite} from './practice-training';
import {canonicalHash,canonicalJson,canonicalValue} from './domain-command';
import {practiceCatalogIdentity} from './practice-catalog-identity';
import {makePracticeTask,validatePracticeTask,type PracticeTask,type PracticeTaskOrigin} from './practice-task';
import {openLearningDomainRepository,workflowScopeKey,type DomainCommitResult,type DomainRecord,type DomainWrite,type LearningDomainRepository,type WorkflowScope} from './learning-domain-repository';
import {createId,dayKey,questionContentHash,type Attempt,type Checkin,type Question} from './study-model';

export type PracticeSettlementDraft={minutes:number;load:Checkin['load'];note:string};
type StoredStep={reviewOf?:string;stepId:string;attemptId:string;commandId:string;initialSeen:boolean;status:'unanswered'|'prepared'|'applied';pendingPayload:Attempt|null};
type StoredSettlement={checkinId:string;commandId:string;status:'draft'|'prepared'|'applied';draft:PracticeSettlementDraft;pendingPayload:Checkin|null};
type StoredSession={kind:'practice-session';schemaVersion:1|2|3;training?:PracticeTraining;task?:PracticeTask;activityAt?:string;restartOf?:string;id:string;scopeKey:string;catalogVersion:string;chainId:string;questionIds:string[];unitIds:string[];cursor:number;steps:StoredStep[];status:'active'|'completed'|'left';startedAt:string;timezone:string;settlement:StoredSettlement};
type ActivePointer={kind:'practice-active';sessionId:string|null};
type BridgeCommand={kind:'practice-command';scopeKey:string;sessionId:string;stepId:string;intent:'practice-answer'|'settlement';status:'prepared'|'applied';legacyPayload:Attempt|Checkin};
export type PracticeStep={stepId:string;attemptId:string;commandId:string;initialSeen:boolean;status:'unanswered'|'pending'|'applied'|'reference-unverified';choice:number|null;confidence?:'certain'|'uncertain';attempt:Attempt|null};
export type PracticeSession={otherFirstQuestions?:number[];offeredToDevice?:boolean;offerPending?:boolean;offerBaseRevision?:number;offlineResumeAllowed?:boolean;training:PracticeTraining;task?:PracticeTask;activityAt?:string;restartOf?:string;id:string;revision:number;catalogVersion:string;chainId:string;unitIds:string[];questionIds:string[];queue:Question[];cursor:number;steps:PracticeStep[];status:'active'|'completed'|'left';startedAt:string;timezone:string;integrityError:string|null;settlement:{checkinId:string;status:'draft'|'pending'|'applied'|'reference-unverified';draft:PracticeSettlementDraft;payload:Checkin|null}};
export type PracticeProjection={activeSessionId:string|null;sessions:PracticeSession[];pendingSettlements:PracticeSession[];batchPlans:PracticeBatchPlan[]};
export type PracticeResult={status:'started'|'restored'|'applied'|'replayed'|'updated'|'closed';sessionId:string;revision?:number}|{status:'pending'|'unknown';sessionId:string;reason:string}|{status:'conflict'|'blocked';reason:string;sessionId?:string};
export type PracticeLegacy={addAttempt:(attempt:Attempt,catalogVersion?:string)=>boolean;addCheckin:(checkin:Checkin)=>boolean;readAttempt:(id:string)=>Attempt|undefined;readCheckin:(id:string)=>Checkin|undefined};
export type PracticeStartOptions={unitIds:readonly string[];chainId?:string;initialSeenQids?:readonly string[];task?:{origin:PracticeTaskOrigin;label:string};mode?:'resume-or-create'|'new';requestId?:string};
export type PracticeRestartOptions={requestId:string;expectedRevision:number};
export type PracticeWorkflowOptions={scope:WorkflowScope;questions:readonly Question[];compatibleQuestionCatalogs?:readonly (readonly Question[])[];legacy:PracticeLegacy;timezone:string;repository?:LearningDomainRepository;factory?:IDBFactory;name?:string;now?:()=>Date;id?:()=>string;isCurrent?:()=>boolean;seenQuestionIds?:()=>readonly string[];firstAttemptsFor?:(qid:string)=>readonly Attempt[];confirmedAttempts?:()=>readonly VersionedPracticeAttempt[]};
const ACTIVE='practice:active';
const same=(a:unknown,b:unknown)=>canonicalJson(a)===canonicalJson(b);
const json=(value:unknown)=>canonicalValue(value);
const validId=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<250&&!/[\u0000-\u001f]/.test(value);
const stamp=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value)&&Number.isFinite(Date.parse(value));
const plain=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const keys=(value:Record<string,unknown>,allowed:readonly string[])=>{if(Object.keys(value).some(key=>!allowed.includes(key)))throw Error('practice-schema-unsupported');};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validDraft(value:unknown):value is PracticeSettlementDraft {
 if(!plain(value))return false;
 return Number.isInteger(value.minutes)&&Number(value.minutes)>=1&&Number(value.minutes)<=240&&['轻','刚好','重'].includes(String(value.load))&&typeof value.note==='string'&&value.note.length<=1000&&Object.keys(value).every(key=>['minutes','load','note'].includes(key));
}
function validAttempt(value:unknown):value is Attempt {
 if(!plain(value))return false;
 return typeof value.id==='string'&&uuid.test(value.id)&&validId(value.qid)&&Number.isInteger(value.choice)&&Number(value.choice)>=0&&Number(value.choice)<=3&&typeof value.correct==='boolean'&&stamp(value.createdAt)&&Number.isInteger(value.seconds)&&Number(value.seconds)>=0&&Number(value.seconds)<=7200&&(value.mode==='first'||value.mode==='review')&&(value.confidence===undefined&&value.contentHash===undefined||((value.confidence==='certain'||value.confidence==='uncertain')&&typeof value.contentHash==='string'&&/^[a-f0-9]{64}$/.test(value.contentHash)))&&Object.keys(value).every(key=>['id','qid','choice','correct','createdAt','seconds','mode','confidence','contentHash'].includes(key));
}
function validCheckin(value:unknown):value is Checkin {
 if(!plain(value))return false;
 const {id,date,createdAt,...draft}=value;
 return typeof id==='string'&&uuid.test(id)&&typeof date==='string'&&/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date+'T12:00:00Z'))&&new Date(date+'T12:00:00Z').toISOString().slice(0,10)===date&&stamp(createdAt)&&validDraft(draft);
}
export function practiceCatalogVersion(questions:readonly Question[]):string {
 return practiceCatalogIdentity(questions);
}
function unitId(question:Question){return question.groupId?`group:${question.part}:${question.groupId}`:`question:${question.id}`;}

function validatePracticeQuestionScope(origin:PracticeTaskOrigin,questionIds:readonly string[],questions:Map<string,Question>){
 if(origin.kind==='listening'&&!origin.part&&questionIds.some(id=>{const question=questions.get(id);return !question||!Number.isInteger(question.part)||question.part<1||question.part>4;}))throw Error('practice-task-reference');
 if(origin.part&&questionIds.some(id=>questions.get(id)?.part!==origin.part))throw Error('practice-task-reference');
}
type RegisteredPracticeCatalog={version:string;questions:readonly Question[];byId:Map<string,Question>};
function orderedUnitIds(rows:readonly Question[]){
 const groups=new Map<string,string[]>();
 for(const q of rows){
  const id=unitId(q),group=groups.get(id);
  if(group)group.push(q.id);else groups.set(id,[q.id]);
 }
 return groups;
}
function registerPracticeCatalogs(questions:readonly Question[],compatible:readonly (readonly Question[])[]=[]){
 const catalogs=new Map<string,RegisteredPracticeCatalog>();
 for(const rows of [questions,...compatible]){
  const byId=new Map(rows.map(question=>[question.id,question]));if(byId.size!==rows.length)throw Error('practice-catalog-duplicate');
  const version=practiceCatalogVersion(rows);catalogs.set(version,{version,questions:rows,byId});
 }
 return catalogs;
}
function parsePracticeBatchPlan(row:DomainRecord<unknown>,scopeKey:string,catalogs:Map<string,RegisteredPracticeCatalog>):PracticeBatchPlan {
 const value=row.value;if(!plain(value)||value.kind!=='practice-batch-plan'||value.schemaVersion!==1||value.id!==row.id||value.scopeKey!==scopeKey||typeof value.catalogVersion!=='string'||!/^practice-v1:[0-9a-f]{64}$/.test(value.catalogVersion)||!Array.isArray(value.groups)||!value.groups.length||value.groups.length>10000)throw Error('practice-batch-corrupt');
 keys(value,['kind','schemaVersion','id','scopeKey','catalogVersion','origin','groups']);
 const plan=value as unknown as PracticeBatchPlan;if(practiceBatchPlanId(plan.origin)!==plan.id)throw Error('practice-batch-origin-invalid');
 const allIds:string[]=[],allUnits:string[]=[];
 for(let i=0;i<plan.groups.length;i++){
  const group=plan.groups[i];if(!plain(group)||group.index!==i+1||!Array.isArray(group.questionIds)||!group.questionIds.length||group.questionIds.length>200||!group.questionIds.every(validId)||!Array.isArray(group.unitIds)||!group.unitIds.length||!group.unitIds.every(validId))throw Error('practice-batch-corrupt');
  keys(group as unknown as Record<string,unknown>,['index','questionIds','unitIds']);allIds.push(...group.questionIds);allUnits.push(...group.unitIds);
 }
 if(new Set(allIds).size!==allIds.length||new Set(allUnits).size!==allUnits.length)throw Error('practice-batch-duplicate');
 const source=catalogs.get(plan.catalogVersion);
 if(source){
  const selected=allIds.map(id=>source.byId.get(id));if(selected.some(q=>!q))throw Error('practice-batch-question-missing');
  const fixed=selected as Question[];validatePracticeQuestionScope(plan.origin,allIds,source.byId);if(!same(partitionPracticeBatch(fixed),plan.groups))throw Error('practice-batch-groups-invalid');
  const chosen=new Set(allIds),canonical=source.questions.filter(q=>chosen.has(q.id));if(!same(canonical.map(q=>q.id),allIds))throw Error('practice-batch-order-invalid');
  for(const unit of allUnits)if(!same(fixed.filter(q=>unitId(q)===unit).map(q=>q.id),source.questions.filter(q=>unitId(q)===unit).map(q=>q.id)))throw Error('practice-group-incomplete');
 }
 return plan;
}
function validateBatchReference(session:StoredSession,plans:Map<string,PracticeBatchPlan>){
 const origin=session.task?.origin;if(!origin?.batchId)return;
 const plan=plans.get(origin.batchId);if(!plan)throw Error('practice-batch-reference');
 const group=plan.groups[origin.batchIndex!-1],base={...origin};delete base.batchId;delete base.batchIndex;
 if(!group||!same(base,plan.origin)||session.catalogVersion!==plan.catalogVersion||!same(session.questionIds,group.questionIds)||!same(session.unitIds,group.unitIds))throw Error('practice-batch-reference');
}

function parseRegisteredPracticeSession(row:DomainRecord<unknown>,scopeKey:string,primary:RegisteredPracticeCatalog,catalogs:Map<string,RegisteredPracticeCatalog>,now:()=>Date=()=>new Date()):StoredSession {
 const version=plain(row.value)&&typeof row.value.catalogVersion==='string'?row.value.catalogVersion:'';
 const registered=catalogs.get(version),source=registered??primary;
 const session=parsePracticeSession(row,scopeKey,source.version,source.byId,now);
 if(registered&&session.questionIds.some(id=>!registered.byId.has(id)))throw Error('practice-queue-invalid');
 return session;
}


function parsePracticeSession(row:DomainRecord<unknown>,scopeKey:string,catalogVersion:string,questions:Map<string,Question>,now:()=>Date=()=>new Date()):StoredSession {
  const value=row.value;
  if(!plain(value)||value.kind!=='practice-session'||(value.schemaVersion!==1&&value.schemaVersion!==2&&value.schemaVersion!==3)||value.id!==row.id||value.scopeKey!==scopeKey||!validId(value.id)||typeof value.catalogVersion!=='string'||!validId(value.chainId)||!stamp(value.startedAt)||typeof value.timezone!=='string'||!Array.isArray(value.questionIds)||!value.questionIds.length||value.questionIds.length>200||!value.questionIds.every(validId)||new Set(value.questionIds).size!==value.questionIds.length||!Array.isArray(value.unitIds)||!value.unitIds.length||!value.unitIds.every(validId)||new Set(value.unitIds).size!==value.unitIds.length||!Array.isArray(value.steps)||value.steps.length!==value.questionIds.length||!Number.isInteger(value.cursor)||Number(value.cursor)<0||Number(value.cursor)>value.questionIds.length||!['active','completed','left'].includes(String(value.status)))throw Error('practice-session-corrupt');
  dayKey(now(),value.timezone);
  keys(value,['kind','schemaVersion','id','scopeKey','catalogVersion','chainId','questionIds','unitIds','cursor','steps','status','startedAt','timezone','settlement',...(value.schemaVersion>=2?['training']:[]),...(value.schemaVersion===3?['task','activityAt','restartOf']:[])]);
  const session=value as unknown as StoredSession;
  if(!session.id.startsWith('practice:')||!/^practice-v1:[0-9a-f]{64}$/.test(session.catalogVersion))throw Error('practice-session-corrupt');
  const ids=new Set<string>();
  for(let i=0;i<session.steps.length;i++){
   const step=session.steps[i];
   if(!plain(step)||!validId(step.stepId)||!uuid.test(step.attemptId)||!validId(step.commandId)||typeof step.initialSeen!=='boolean'||!['unanswered','prepared','applied'].includes(step.status)||ids.has(step.attemptId))throw Error('practice-step-corrupt');
   ids.add(step.attemptId);
   keys(step,['stepId','attemptId','commandId','initialSeen','reviewOf','status','pendingPayload']);
   if(step.reviewOf!==undefined&&(!uuid.test(step.reviewOf)||step.reviewOf===step.attemptId))throw Error('practice-step-corrupt');
   if(step.status==='unanswered'){if(step.pendingPayload!==null)throw Error('practice-step-corrupt');}
   else if(!validAttempt(step.pendingPayload)||step.pendingPayload.id!==step.attemptId||step.pendingPayload.qid!==session.questionIds[i]||step.pendingPayload.mode!==((step.initialSeen||step.reviewOf)?'review':'first'))throw Error('practice-step-corrupt');
   if(step.pendingPayload&&session.catalogVersion===catalogVersion){const question=questions.get(session.questionIds[i]);if(!question||step.pendingPayload.choice>=question.options.length||step.pendingPayload.correct!==(step.pendingPayload.choice===question.correctIndex)||(step.pendingPayload.contentHash!==undefined&&step.pendingPayload.contentHash!==questionContentHash(question)))throw Error('practice-step-corrupt');}
   if(i<session.cursor&&step.status!=='applied')throw Error('practice-cursor-unverified');
   if(i>session.cursor&&step.status!=='unanswered')throw Error('practice-cursor-corrupt');
  }
  if(session.status==='completed'&&session.cursor!==session.questionIds.length)throw Error('practice-cursor-corrupt');
  if(session.status==='active'&&session.cursor>=session.questionIds.length)throw Error('practice-cursor-corrupt');
  const settlement=session.settlement;
  if(!plain(settlement)||!uuid.test(settlement.checkinId)||!validId(settlement.commandId)||!['draft','prepared','applied'].includes(settlement.status)||!validDraft(settlement.draft)||(settlement.status==='draft'?settlement.pendingPayload!==null:!validCheckin(settlement.pendingPayload)||settlement.pendingPayload.id!==settlement.checkinId||!same({minutes:settlement.pendingPayload.minutes,load:settlement.pendingPayload.load,note:settlement.pendingPayload.note},settlement.draft)))throw Error('practice-settlement-corrupt');
  keys(settlement,['checkinId','commandId','status','draft','pendingPayload']);
  if(settlement.pendingPayload&&settlement.pendingPayload.date!==dayKey(settlement.pendingPayload.createdAt,session.timezone))throw Error('practice-settlement-corrupt');
  if(session.schemaVersion===3){validatePracticeTask(session.task,session.catalogVersion,session.unitIds,session.questionIds);const origin=session.task!.origin;
   if(origin.kind==='exam-remedy'&&(!origin.exam||session.steps.some(step=>!step.initialSeen)||session.questionIds.some(qid=>!qid.startsWith('exam-'+origin.exam!.fingerprint.slice(7)+'-q'))))throw Error('practice-task-reference');
   if(session.catalogVersion===catalogVersion)validatePracticeQuestionScope(origin,session.questionIds,questions);
   if(origin.kind==='material'&&(session.unitIds.length!==1||session.unitIds[0]!==origin.unitId)||origin.kind==='question'&&!session.questionIds.includes(origin.unitId!))throw Error('practice-task-reference');if(!stamp(session.activityAt)||session.restartOf!==undefined&&(!validId(session.restartOf)||!session.restartOf.startsWith('practice:')||session.restartOf===session.id))throw Error('practice-task-invalid');}
  if(session.schemaVersion>=2)validatePracticeTraining(session.training,session.unitIds,session.questionIds,session.cursor,session.steps.map(step=>step.status==='applied'),session.catalogVersion===catalogVersion?session.questionIds.map(id=>questions.get(id)!).filter(Boolean):undefined);
  return session;
 }

/** Whole-backup preflight. No storage/legacy reads, writes, receipt promotion or intent execution.
 * Generic repository validation still owns the envelope and other collections; this owns every
 * practice row and its fixed IDs, including historical practice snapshots in technical receipts. */
export function validatePracticeWorkflowBackup(input:unknown,questions:readonly Question[],expectedScopeKey?:string,compatibleQuestionCatalogs:readonly (readonly Question[])[]=[]):void {
 if(typeof input==='string'){try{input=JSON.parse(input);}catch{throw Error('practice-backup-json');}}
 if(!plain(input)||input.kind!=='lantern-workflow'||input.schemaVersion!==1||!plain(input.records)||!Array.isArray(input.records.sessions)||!Array.isArray(input.records.commands)||!Array.isArray(input.commands))throw Error('practice-backup-schema');
 const scopeKey=workflowScopeKey(input.scope as WorkflowScope);if(expectedScopeKey!==undefined&&scopeKey!==expectedScopeKey)throw Error('scope-mismatch');
 const catalogVersion=practiceCatalogVersion(questions),catalogs=registerPracticeCatalogs(questions,compatibleQuestionCatalogs),primary=catalogs.get(catalogVersion)!;
 const catalog=primary.byId,parse=(row:DomainRecord<unknown>)=>parseRegisteredPracticeSession(row,scopeKey,primary,catalogs);
 const sessions=new Map<string,StoredSession>(),commands=new Map<string,BridgeCommand>(),plans=new Map<string,PracticeBatchPlan>();let pointer:ActivePointer|undefined;
 const attemptIds=new Set<string>(),stepIds=new Set<string>(),commandIds=new Set<string>(),checkinIds=new Set<string>();
 const row=(raw:unknown):DomainRecord<unknown>=>{if(!plain(raw)||!validId(raw.id)||!Number.isSafeInteger(raw.revision)||Number(raw.revision)<1||!('value'in raw))throw Error('practice-backup-row');return raw as DomainRecord<unknown>;};
 const isPractice=(raw:DomainRecord<unknown>)=>raw.id.startsWith('practice:')||raw.id.startsWith('practice-batch:')||raw.id.startsWith('practice-answer:')||raw.id.startsWith('practice-settlement:')||(plain(raw.value)&&typeof raw.value.kind==='string'&&raw.value.kind.startsWith('practice-'));
 function commandValue(raw:DomainRecord<unknown>):BridgeCommand {
  const value=raw.value;
  if(!plain(value)||value.kind!=='practice-command'||value.scopeKey!==scopeKey||!validId(value.sessionId)||!validId(value.stepId)||!['practice-answer','settlement'].includes(String(value.intent))||!['prepared','applied'].includes(String(value.status))||(value.intent==='practice-answer'?!validAttempt(value.legacyPayload):!validCheckin(value.legacyPayload)))throw Error('practice-command-corrupt');
  keys(value,['kind','scopeKey','sessionId','stepId','intent','status','legacyPayload']);
  return value as unknown as BridgeCommand;
 }
 function validateUnits(session:StoredSession){
  const source=catalogs.get(session.catalogVersion);if(!source)return; // Unknown hashes remain preserved and read-only.
  const queue=session.questionIds.map(id=>source.byId.get(id));if(queue.some(question=>!question))throw Error('practice-queue-invalid');
  const fixed=queue as Question[],units=[...new Set(fixed.map(unitId))];if(!same(units,session.unitIds)||!same(fixed.map(question=>question.id),units.flatMap(unit=>fixed.filter(question=>unitId(question)===unit).map(question=>question.id))))throw Error('practice-units-invalid');
  for(const unit of units)if(!same(fixed.filter(question=>unitId(question)===unit).map(question=>question.id),source.questions.filter(question=>unitId(question)===unit).map(question=>question.id)))throw Error('practice-group-incomplete');
 }
 for(const raw of input.records.sessions){const item=row(raw);if(!isPractice(item))continue;
  if(item.id===ACTIVE){if(pointer||!plain(item.value)||item.value.kind!=='practice-active'||(item.value.sessionId!==null&&!validId(item.value.sessionId)))throw Error('practice-pointer-corrupt');keys(item.value,['kind','sessionId']);pointer=item.value as ActivePointer;continue;}
  if(plain(item.value)&&item.value.kind==='practice-batch-plan'){const plan=parsePracticeBatchPlan(item,scopeKey,catalogs);if(plans.has(plan.id))throw Error('practice-batch-duplicate');plans.set(plan.id,plan);continue;}
  const session=parse(item);if(sessions.has(session.id))throw Error('practice-session-duplicate');validateUnits(session);sessions.set(session.id,session);
  for(const step of session.steps){if(attemptIds.has(step.attemptId)||checkinIds.has(step.attemptId)||stepIds.has(step.stepId)||commandIds.has(step.commandId))throw Error('practice-fixed-id-duplicate');attemptIds.add(step.attemptId);stepIds.add(step.stepId);commandIds.add(step.commandId);}
  if(checkinIds.has(session.settlement.checkinId)||commandIds.has(session.settlement.commandId)||attemptIds.has(session.settlement.checkinId))throw Error('practice-fixed-id-duplicate');checkinIds.add(session.settlement.checkinId);commandIds.add(session.settlement.commandId);
 }
 for(const raw of input.records.commands){const item=row(raw);if(!isPractice(item))continue;if(commands.has(item.id))throw Error('practice-command-duplicate');commands.set(item.id,commandValue(item));}
 const used=new Set<string>();
 function checkCommand(id:string,session:StoredSession,stepId:string,intent:BridgeCommand['intent'],status:BridgeCommand['status'],legacyPayload:Attempt|Checkin){
  const actual=commands.get(id),expected:BridgeCommand={kind:'practice-command',scopeKey,sessionId:session.id,stepId,intent,status,legacyPayload};
  if(!actual||!same(actual,expected))throw Error('practice-command-reference');used.add(id);
 }
 for(const session of sessions.values()){
  validateBatchReference(session,plans);
  if(session.restartOf&&!sessions.has(session.restartOf))throw Error('practice-restart-reference');
  for(const step of session.steps)if(step.pendingPayload)checkCommand(step.commandId,session,step.stepId,'practice-answer',step.status==='applied'?'applied':'prepared',step.pendingPayload);
  const settlement=session.settlement;if(settlement.pendingPayload)checkCommand(settlement.commandId,session,settlement.checkinId,'settlement',settlement.status==='applied'?'applied':'prepared',settlement.pendingPayload);
 }
 if(used.size!==commands.size)throw Error('practice-command-orphan');
 const active=[...sessions.values()].filter(session=>session.status==='active');
 if(sessions.size&&!pointer||pointer?.sessionId&&!active.some(session=>session.id===pointer?.sessionId))throw Error('practice-pointer-reference');
 function historical(item:DomainRecord<unknown>){
  if(plain(item.value)&&item.value.kind==='practice-batch-plan'){const value=parsePracticeBatchPlan(item,scopeKey,catalogs),latest=plans.get(value.id);if(!latest||!same(value,latest))throw Error('practice-batch-reference');return;}
  if(item.id===ACTIVE){if(!plain(item.value)||item.value.kind!=='practice-active'||item.value.sessionId!==null&&!sessions.has(String(item.value.sessionId)))throw Error('practice-pointer-reference');keys(item.value,['kind','sessionId']);return;}
  if(plain(item.value)&&item.value.kind==='practice-command'){
   const value=commandValue(item),session=sessions.get(value.sessionId);if(!session)throw Error('practice-command-reference');
   const step=session.steps.find(candidate=>candidate.commandId===item.id),settlement=session.settlement;
   if(value.intent==='practice-answer'?!step||step.stepId!==value.stepId||!same(step.pendingPayload,value.legacyPayload):settlement.commandId!==item.id||settlement.checkinId!==value.stepId||!same(settlement.pendingPayload,value.legacyPayload))throw Error('practice-command-reference');return;
  }
  const value=parse(item),latest=sessions.get(value.id);if(!latest)throw Error('practice-session-reference');validateUnits(value);validateBatchReference(value,plans);
  const identity=(session:StoredSession)=>({...(session.task?{task:session.task}:{}),...(session.restartOf?{restartOf:session.restartOf}:{}),id:session.id,scopeKey:session.scopeKey,catalogVersion:session.catalogVersion,chainId:session.chainId,questionIds:session.questionIds,unitIds:session.unitIds,startedAt:session.startedAt,timezone:session.timezone,steps:session.steps.map(({stepId,attemptId,commandId,initialSeen})=>({stepId,attemptId,commandId,initialSeen})),settlement:{checkinId:session.settlement.checkinId,commandId:session.settlement.commandId}});
  if(value.steps.some((step,i)=>step.reviewOf&&step.reviewOf!==latest.steps[i].reviewOf)||!same(identity(value),identity(latest)))throw Error('practice-session-reference');
  for(let i=0;i<value.steps.length;i++)if(value.steps[i].pendingPayload&&!same(value.steps[i].pendingPayload,latest.steps[i].pendingPayload))throw Error('practice-command-reference');
  if(value.settlement.pendingPayload&&!same(value.settlement.pendingPayload,latest.settlement.pendingPayload))throw Error('practice-command-reference');
 }
 for(const raw of input.commands){if(!plain(raw)||!plain(raw.command)||!Array.isArray(raw.command.writes))throw Error('practice-backup-receipt');for(const write of raw.command.writes){const item=row(write);if(isPractice(item)){if(!plain(write)||!['sessions','commands'].includes(String(write.collection)))throw Error('practice-backup-collection');historical(item);}}}
 for(const [collection,items] of Object.entries(input.records))if(collection!=='sessions'&&collection!=='commands'&&Array.isArray(items))for(const raw of items)if(isPractice(row(raw)))throw Error('practice-backup-collection');
 const versions=new Map<string,Map<number,StoredSession>>();
 const remember=(item:DomainRecord<unknown>)=>{if(!plain(item.value)||item.value.kind!=='practice-session')return;const parsed=parse(item);let history=versions.get(item.id);if(!history){history=new Map();versions.set(item.id,history);}const prior=history.get(item.revision);if(prior&&!same(prior,parsed))throw Error('practice-history-revision-conflict');history.set(item.revision,parsed);};
 for(const raw of input.records.sessions)remember(row(raw));
 for(const raw of input.commands){const stored=raw as {command:{writes:DomainRecord<unknown>[]}};for(const write of stored.command.writes)remember(row(write));}
 const business=(session:StoredSession)=>{const {training,schemaVersion,activityAt,...value}=session;return value;};
 for(const raw of input.commands){const stored=raw as {command:{commandId:string;occurredAt:string;payload:unknown;expected:unknown[];writes:(DomainRecord<unknown>&{collection:string})[]}},command=stored.command;
  if(!command.commandId.startsWith('practice-training:'))continue;
  if(!/^practice-training:[a-zA-Z0-9-]{1,100}$/.test(command.commandId)||!stamp(command.occurredAt)||!plain(command.payload)||command.payload.intent!=='practice-training'||typeof command.payload.sessionId!=='string'||typeof command.payload.expectedHash!=='string'||!/^[a-f0-9]{64}$/.test(command.payload.expectedHash)||!Array.isArray(command.expected)||command.expected.length!==1||command.writes.length!==1)throw Error('practice-training-command-corrupt');
  keys(command.payload,['intent','sessionId','expectedHash','training']);const write=command.writes[0],guard=command.expected[0];
  if(write.collection!=='sessions'||write.id!==command.payload.sessionId||!plain(guard)||guard.collection!=='sessions'||guard.id!==write.id||guard.revision!==write.revision-1)throw Error('practice-training-command-reference');
  const after=parse(row(write)),before=versions.get(write.id)?.get(write.revision-1);
  if(!before||after.schemaVersion<2||!same(after.training,command.payload.training)||!same(business(before),business(after)))throw Error('practice-training-changed-learning-facts');
  if(before.training||catalogs.has(before.catalogVersion)){const source=catalogs.get(before.catalogVersion)??primary,queue=before.questionIds.map(id=>source.byId.get(id)!).filter(Boolean),training=before.training??initialPracticeTraining(queue,before.cursor);if(trainingHash(training)!==command.payload.expectedHash)throw Error('practice-training-command-hash');}
 }

}

/** Workflow state coordinates existing Study facts; it never replaces their journal authority. */
export class PracticeWorkflow {
 readonly scopeKey:string;readonly catalogVersion:string;
 private readonly questions:Map<string,Question>;private readonly catalogs:Map<string,RegisteredPracticeCatalog>;private readonly primaryCatalog:RegisteredPracticeCatalog;private readonly now:()=>Date;private readonly id:()=>string;
 private readonly remedyVersions=new Map<string,string>();
 private closed=false;
 constructor(readonly repository:LearningDomainRepository,private readonly options:PracticeWorkflowOptions){
  this.scopeKey=workflowScopeKey(options.scope);this.catalogVersion=practiceCatalogVersion(options.questions);
  if(repository.scopeKey!==this.scopeKey)throw Error('scope-mismatch');
  this.catalogs=registerPracticeCatalogs(options.questions,options.compatibleQuestionCatalogs);
  this.primaryCatalog=this.catalogs.get(this.catalogVersion)!;this.questions=this.primaryCatalog.byId;
  // A registered legacy version is an immutable complete subset, not an alias for changed answers.
  const primaryUnits=this.catalogs.size>1?orderedUnitIds(options.questions):null;
  for(const source of this.catalogs.values())if(source.version!==this.catalogVersion){
   for(const question of source.questions)if(!this.questions.has(question.id)||!same(JSON.parse(JSON.stringify(question)),JSON.parse(JSON.stringify(this.questions.get(question.id)))))throw Error('practice-compatible-catalog-changed');
   for(const [unit,ids] of orderedUnitIds(source.questions))if(!same(ids,primaryUnits?.get(unit)??[]))throw Error('practice-compatible-group-changed');
  }
  this.now=options.now??(()=>new Date());this.id=options.id??createId;
  dayKey(this.now(),options.timezone);
 }
 close(){this.closed=true;this.repository.close();}
 private current(){if(this.closed||this.options.isCurrent?.()===false)throw Error('scope-changed');}
 private parse(row:DomainRecord<unknown>):StoredSession {return parseRegisteredPracticeSession(row,this.scopeKey,this.primaryCatalog,this.catalogs,this.now);}
 private async remedyCatalog(link:RemedyLink):Promise<string|null>{
  const key=canonicalJson(link),cached=this.remedyVersions.get(key);if(cached)return cached;
  const scope=this.options.scope;if(scope.kind!=='web-owner'&&scope.kind!=='harmony-owner')return null;
  const owner=scope.kind==='harmony-owner'?'harmony-'+scope.ownerId:scope.ownerId;
  const questions=await loadRemedyQuestions(owner,link);this.current();if(!questions)return null;
  const version=practiceCatalogVersion(questions);
  this.catalogs.set(version,{version,questions,byId:new Map(questions.map(q=>[q.id,q]))});this.remedyVersions.set(key,version);
  return version;
 }
 private async readRemedySource(row:DomainRecord<unknown>){
  const origin=(row.value as StoredSession|null)?.task?.origin;
  if(origin?.kind!=='exam-remedy')return true;
  if(!validRemedyLink(origin.exam))throw Error('practice-task-invalid');
  const version=await this.remedyCatalog(origin.exam);if(!version)return false;
  const value=row.value as StoredSession,questions=this.catalogs.get(version)!.questions;
  if(version!==value.catalogVersion||!same(questions.map(q=>q.id),value.questionIds)||!same([...new Set(questions.map(unitId))],value.unitIds)||value.steps.some(step=>!step.initialSeen))throw Error('practice-task-reference');
  return true;
 }
 private async sessionRow(id:string){const row=await this.repository.read<unknown>('sessions',id);this.current();if(!row)throw Error('practice-session-missing');
  const marker=await this.repository.read<TransferMarker>('outbox',transferKey(id));this.current();
  if(marker?.provenance==='restored-unverified'||marker?.value.mode==='offering'&&marker.value.group.cursor<marker.value.group.questionIds.length)throw Error('这组练习已移交。请在练习记录中领取后继续。');
  if(!await this.readRemedySource(row))throw Error('原卷或完整题组的复用许可不可用。');const value=this.parse(row);if(value.task?.origin.batchId){const planRow=await this.repository.read<unknown>('sessions',value.task.origin.batchId);this.current();if(!planRow)throw Error('practice-batch-reference');const plan=parsePracticeBatchPlan(planRow,this.scopeKey,this.catalogs);if(!this.catalogs.has(plan.catalogVersion))throw Error('catalog-mismatch');validateBatchReference(value,new Map([[plan.id,plan]]));}return {...row,value};}
 private async pointer(){const row=await this.repository.read<ActivePointer>('sessions',ACTIVE);this.current();if(row&&(!plain(row.value)||row.value.kind!=='practice-active'||(row.value.sessionId!==null&&!validId(row.value.sessionId))))throw Error('practice-pointer-corrupt');return row;}
 private async bridgeRow(session:StoredSession,id:string,stepId:string,intent:BridgeCommand['intent'],status:BridgeCommand['status'],payload:Attempt|Checkin){
  const row=await this.repository.read<BridgeCommand>('commands',id);this.current();
  if(!row||!plain(row.value)||row.value.kind!=='practice-command'||row.value.scopeKey!==this.scopeKey||row.value.sessionId!==session.id||row.value.stepId!==stepId||row.value.intent!==intent||row.value.status!==status||!same(row.value.legacyPayload,payload))throw Error('practice-command-corrupt');
  return row;
 }
 /** Explicit action reconciliation validates the domain snapshot and every applied legacy fact.
  * Prepared payloads remain intents; this only permits the user's requested original-ID retry. */
 private async reconcile(row:DomainRecord<StoredSession>){
  if(row.provenance!=='restored-unverified')return;
  const session=this.parse(row),records:DomainWrite[]=[{collection:'sessions',id:row.id,revision:row.revision,value:json(session)}];
  for(const step of session.steps){
   if(!step.pendingPayload)continue;
   const command=await this.bridgeRow(session,step.commandId,step.stepId,'practice-answer',step.status==='applied'?'applied':'prepared',step.pendingPayload);
   if(step.status==='applied'){const actual=this.options.legacy.readAttempt(step.attemptId);this.current();if(!actual||!same(actual,step.pendingPayload))throw Error('reference-unverified');}
   records.push({collection:'commands',id:command.id,revision:command.revision,value:json(command.value)});
  }
  const settlement=session.settlement;
  if(settlement.pendingPayload){
   const command=await this.bridgeRow(session,settlement.commandId,settlement.checkinId,'settlement',settlement.status==='applied'?'applied':'prepared',settlement.pendingPayload);
   if(settlement.status==='applied'){const actual=this.options.legacy.readCheckin(settlement.checkinId);this.current();if(!actual||!same(actual,settlement.pendingPayload))throw Error('reference-unverified');}
   records.push({collection:'commands',id:command.id,revision:command.revision,value:json(command.value)});
  }
  const pointer=await this.pointer();
  if(pointer?.value.sessionId===session.id)records.push({collection:'sessions',id:pointer.id,revision:pointer.revision,value:json(pointer.value)});
  this.current();const result=await this.repository.confirmRestored({records,commands:[]});this.current();
  if(result.status==='blocked'||result.status==='conflict')throw Error(result.reason);
 }
 private async project(row:DomainRecord<StoredSession>):Promise<PracticeSession>{
  const value=row.value;let integrityError:string|null=null;
  const source=this.catalogs.get(value.catalogVersion);
  const resolved=source?value.questionIds.map(id=>source.byId.get(id)):[];
  const queue=resolved.length===value.questionIds.length&&resolved.every((q):q is Question=>!!q)?resolved:[];
  if(!queue.length)integrityError='catalog-mismatch';
  const steps:PracticeStep[]=value.steps.map(step=>{
   let status:PracticeStep['status']=step.status==='prepared'?'pending':step.status;
   if(step.status==='applied'){
    try{const actual=this.options.legacy.readAttempt(step.attemptId);this.current();if(!actual||!same(actual,step.pendingPayload)){status='reference-unverified';integrityError='reference-unverified';}}
    catch{status='reference-unverified';integrityError='reference-unverified';}
   }
   return {stepId:step.stepId,attemptId:step.attemptId,commandId:step.commandId,initialSeen:step.initialSeen||!!step.reviewOf,status,choice:step.pendingPayload?.choice??null,...(step.pendingPayload?.confidence?{confidence:step.pendingPayload.confidence}:{}),attempt:status==='applied'?step.pendingPayload:null};
  });
  let settlementStatus:PracticeSession['settlement']['status']=value.settlement.status==='prepared'?'pending':value.settlement.status;
  if(value.settlement.status==='applied'){
   try{const actual=this.options.legacy.readCheckin(value.settlement.checkinId);this.current();if(!actual||!same(actual,value.settlement.pendingPayload)){settlementStatus='reference-unverified';integrityError='reference-unverified';}}
   catch{settlementStatus='reference-unverified';integrityError='reference-unverified';}
  }
  this.current();
  return {...(value.task?{task:value.task,activityAt:value.activityAt}:{}),...(value.restartOf?{restartOf:value.restartOf}:{}),training:value.training??initialPracticeTraining(queue,value.cursor),id:value.id,revision:row.revision,catalogVersion:value.catalogVersion,chainId:value.chainId,unitIds:[...value.unitIds],questionIds:[...value.questionIds],queue,cursor:value.cursor,steps,status:value.status,startedAt:value.startedAt,timezone:value.timezone,integrityError,settlement:{checkinId:value.settlement.checkinId,status:settlementStatus,draft:{...value.settlement.draft},payload:settlementStatus==='applied'?value.settlement.pendingPayload:null}};
 }
 async readProjection(retry=0):Promise<PracticeProjection>{
  this.current();const pointer=await this.pointer(),rows=await this.repository.list<unknown>('sessions'),after=await this.pointer();this.current();
  // Start/finish changes pointer and session atomically. Separate read transactions may straddle
  // that commit; retry that ordinary race instead of mistaking it for corrupt storage.
  if(pointer?.revision!==after?.revision||pointer?.value.sessionId!==after?.value.sessionId){if(retry<3)return this.readProjection(retry+1);throw Error('practice-snapshot-changed');}
  const sessions:PracticeSession[]=[],plans=new Map<string,PracticeBatchPlan>();
  for(const row of rows){if(row.id.startsWith('practice-batch:')&&(!plain(row.value)||row.value.kind!=='practice-batch-plan'))throw Error('practice-batch-corrupt');if(plain(row.value)&&row.value.kind==='practice-batch-plan'){const plan=parsePracticeBatchPlan(row,this.scopeKey,this.catalogs);if(plans.has(plan.id))throw Error('practice-batch-duplicate');plans.set(plan.id,plan);}}
  for(const row of rows){if(row.id===ACTIVE)continue;if(row.id.startsWith('practice:')&&(!plain(row.value)||row.value.kind!=='practice-session'))throw Error('practice-session-corrupt');if(plain(row.value)&&row.value.kind==='practice-session'){const available=await this.readRemedySource(row),session=this.parse(row);validateBatchReference(session,plans);const projection=await this.project({...row,value:session});if(!available){projection.queue=[];projection.integrityError=projection.integrityError==='reference-unverified'?projection.integrityError:'remedy-source-unavailable';}const handoff=session.task?.origin.kind==='reading'?await this.repository.read<TransferMarker>('outbox',transferKey(session.id)):undefined;if(handoff?.value.mode==='offering'){projection.offeredToDevice=session.status==='active';projection.offerBaseRevision=handoff.value.revision;projection.offerPending=!handoff.value.announced&&!handoff.value.superseded;projection.offlineResumeAllowed=!handoff.value.sent;}const conflicts=session.steps.flatMap((step,i)=>step.reviewOf&&!step.initialSeen?[i+1]:[]);if(conflicts.length)projection.otherFirstQuestions=conflicts;sessions.push(projection);}}

  sessions.sort((a,b)=>a.startedAt.localeCompare(b.startedAt)||a.id.localeCompare(b.id));
  const activeSessionId=pointer?.value.sessionId??null;
  if(activeSessionId&&!sessions.some(session=>session.id===activeSessionId&&session.status==='active'))throw Error('practice-pointer-corrupt');
  this.current();return {activeSessionId,sessions,batchPlans:[...plans.values()].map(plan=>this.catalogs.has(plan.catalogVersion)?plan:{...plan,integrityError:'catalog-mismatch'}),pendingSettlements:sessions.filter(session=>session.status!=='active'&&session.steps.some(step=>step.status!=='unanswered')&&session.settlement.status!=='applied')};
 }
 private outcome(result:DomainCommitResult,sessionId:string,success:'started'|'applied'|'updated'|'closed'='updated'):PracticeResult{
  if(result.status==='committed')return {status:success,sessionId};
  if(result.status==='replayed')return {status:'replayed',sessionId};
  if(result.status==='unknown')return {status:'unknown',sessionId,reason:'durability-unknown'};
  if(result.status==='blocked'||result.status==='conflict')return {status:result.status,reason:result.reason,sessionId};
  return {status:'blocked',reason:'practice-transaction-unconfirmed',sessionId};
 }
 private blocked(error:unknown,sessionId?:string):PracticeResult {return {status:'blocked',reason:error instanceof Error?error.message:'practice-unavailable',...(sessionId?{sessionId}:{})};}
 private async verifyHistoryForNewPractice(sessions:readonly PracticeSession[]){
  for(const session of sessions){
   if(!session.integrityError)continue;
   const missingEdition=session.integrityError==='catalog-mismatch'&&!this.catalogs.has(session.catalogVersion);
   const missingRemedy=session.integrityError==='remedy-source-unavailable'&&session.task?.origin.kind==='exam-remedy';
   if(!(missingEdition||missingRemedy)||
     session.steps.some(step=>step.status==='pending')||session.settlement.status==='pending')throw Error('reference-unverified');
   // A missing edition makes this session read-only. Verify its saved command
   // references before moving the active pointer to a separate, current task.
   const row=await this.repository.read<StoredSession>('sessions',session.id);this.current();
   if(!row||row.revision!==session.revision)throw Error('reference-unverified');
   for(const step of row.value.steps){
    if(step.status!=='applied'||!step.pendingPayload)continue;
    await this.bridgeRow(row.value,step.commandId,step.stepId,'practice-answer','applied',step.pendingPayload);
    if(row.provenance==='restored-unverified'){
     const fact=this.options.legacy.readAttempt(step.attemptId);this.current();
     if(!fact||!same(fact,step.pendingPayload))throw Error('reference-unverified');
    }
   }
   const settlement=row.value.settlement;
   if(settlement.status==='applied'&&settlement.pendingPayload){
    await this.bridgeRow(row.value,settlement.commandId,settlement.checkinId,'settlement','applied',settlement.pendingPayload);
    if(row.provenance==='restored-unverified'){
     const fact=this.options.legacy.readCheckin(settlement.checkinId);this.current();
     if(!fact||!same(fact,settlement.pendingPayload))throw Error('reference-unverified');
    }
   }
  }
 }
 private async transact(commandId:string,occurredAt:string,payload:unknown,rows:{collection:'sessions'|'commands'|'outbox';row:DomainRecord<unknown>|undefined;id:string;value:unknown}[],permit?:()=>void){
  const guard=()=>{this.current();permit?.();};guard();const result=await this.repository.commit({commandId,occurredAt,payload:json(payload),expected:rows.map(({collection,row,id})=>({collection,id,revision:row?.revision??null})),writes:rows.map(({collection,row,id,value})=>({collection,id,revision:(row?.revision??0)+1,value:json(value)}))},guard);this.current();return result;
 }

 /** Freeze before publishing. The session revision participates in the same IndexedDB
  * commit, so a second tab cannot prepare an answer against the pre-transfer row. */
 async offerGroup(id:string,device:string,channel?:GroupChannel):Promise<PracticeResult>{
  try{
   this.current();
   const row=await this.repository.read<unknown>('sessions',id),key=transferKey(id);
   if(!row)throw Error('未找到本机练习');
   const prior=await this.repository.read<TransferMarker>('outbox',key);this.current();
   let marker=prior?.value;
   if(marker?.mode!=='offering'){
    // A queued background send can wake after this device withdrew its unsent offer.
    if(channel)return {status:'updated',sessionId:id};
    const s=this.parse(row),p=await this.project({...row,value:s}),origin=s.task?.origin;
    if(s.status!=='active'||s.steps.every(step=>step.status==='applied')||origin?.kind!=='reading'||s.restartOf||p.integrityError||s.steps.some(step=>step.status==='prepared')||
       (s.training?.answerDraft?.choice!=null&&s.steps[s.cursor].status!=='applied')||
       s.training?.materials.some(m=>m.dictationDraft||m.checkedDraft!==null||m.dictationSkipped||m.listeningStatus!=='pending'||m.audio!==null)||
       s.settlement.status!=='draft'||!same(s.settlement.draft,{minutes:1,load:'刚好',note:''}))
      throw Error('请在普通阅读题已保存、下一题尚未作答时移交。');
    if(prior?.value.device!==undefined&&prior.value.device!==device)throw Error('请核对原设备。');
    const group:PracticeGroupTransfer={id,chainId:s.chainId,catalogVersion:s.catalogVersion,questionIds:s.questionIds,unitIds:s.unitIds,
      steps:s.steps.map(({stepId,attemptId,commandId,initialSeen,reviewOf})=>({stepId,attemptId,commandId,initialSeen:initialSeen||!!reviewOf})),cursor:s.cursor,
      answered:s.steps.filter(step=>step.status==='applied').length,startedAt:s.startedAt,timezone:s.timezone,
      checkinId:s.settlement.checkinId,settlementCommandId:s.settlement.commandId,label:s.task!.label};
    marker={mode:'offering',revision:prior?.value.revision??0,device,group};
    const result=await this.transact('handoff-freeze:'+this.id(),this.now().toISOString(),{id,revision:marker.revision},
      [{collection:'outbox',id:key,row:prior,value:marker},{collection:'sessions',id,row,value:s}]);
    if(result.status!=='committed')throw Error('本机练习状态已变化，请重新读取。');
   }
   if(marker.device!==device)throw Error('请在原设备重新读取。');
   if(channel&&marker.superseded)return {status:'conflict',sessionId:id,reason:'其他设备已继续这组，请刷新练习记录。'};
   if(channel&&!marker.announced){
    let frozen=await this.repository.read<TransferMarker>('outbox',key);this.current();
    if(!frozen||frozen.value.mode!=='offering'||!same(frozen.value,marker))throw Error('本机进度已变化。');
    if(!marker.sent){
     // A missing route or expired proof on this read has not dispatched a write.
     // Keep the original offline session resumable until a write can actually begin.
     await channel.preflight?.();this.current();
     const sending={...marker,sent:true};
     const result=await this.transact('handoff-send:'+this.id(),this.now().toISOString(),{id,revision:marker.revision},[{collection:'outbox',id:key,row:frozen,value:sending}]);
     if(result.status!=='committed')throw Error('同步状态已变化。');
     frozen={...frozen,revision:frozen.revision+1,value:sending};marker=sending;
    }
    let superseded=false;
    try{await channel.write({action:'offer',device,baseRevision:marker.revision,group:marker.group});}
    catch(error){
     const rejection=error as {code?:string;proof?:unknown},scope=this.options.scope;
     if(rejection?.code==='group-offer-first-conflict'&&(scope.kind==='web-owner'||scope.kind==='harmony-owner')){
      const proof=confirmedFirstConflict(rejection.proof,scope.ownerId,{action:'offer',device,baseRevision:marker.revision,group:marker.group});
      if(!proof||frozen.provenance!=='local'||row.provenance!=='local')throw error;
      const changed=structuredClone(this.parse(row));
      for(const conflict of proof.conflicts){
       const index=changed.questionIds.indexOf(conflict.qid),step=changed.steps[index];
       if(!step||step.status!=='unanswered'||step.initialSeen||step.reviewOf||step.attemptId!==marker.group.steps[index].attemptId)throw error;
       step.reviewOf=conflict.firstAttemptId;
      }
      const restored=await this.transact('handoff-first-conflict:'+this.id(),this.now().toISOString(),proof,[
       {collection:'outbox',id:key,row:frozen,value:{mode:'held',revision:marker.revision,device,group:marker.group}},
       {collection:'sessions',id,row,value:changed}]);
      if(restored.status!=='committed')throw Error('进度已变更，请重新读取。');
      return {status:'conflict',sessionId:id,reason:'另一组已保存该题的首答。本组原进度保留，可在本机继续。'};
     }
     if(rejection?.code!=='group-conflict')throw error;
     // Another device may have already claimed or advanced this exact offer while
     // its acknowledgement was lost. Only an authenticated descendant proves it.
     const frozenGroup=marker.group,observed=(await channel.list()).find(entry=>entry.group.id===id);this.current();
     if(!observed||observed.revision<marker.revision+2)throw error;
     superseded=this.checkTransferProgress(frozenGroup,observed.group);
    }
    this.current();
    const ack=await this.transact('handoff-announced:'+id+':'+marker.revision,this.now().toISOString(),{id,revision:marker.revision},[{collection:'outbox',row:frozen,id:key,value:{...marker,...(superseded?{superseded:true}:{announced:true})}}]);
    if(ack.status!=='committed'&&ack.status!=='replayed')throw Error('设备接续已提交，请重新读取。');
    if(superseded)return {status:'conflict',sessionId:id,reason:'其他设备已继续这组，请刷新练习记录。'};
   }
   return {status:'updated',sessionId:id};
  }catch(error){return this.blocked(error,id);}
 }
 private firstForReview(group:PracticeGroupTransfer,i:number,confirmed:ReadonlyMap<string,VersionedPracticeAttempt>):string {
  const qid=group.questionIds[i],q=this.catalogs.get(group.catalogVersion)?.byId.get(qid);
  const firsts=this.options.firstAttemptsFor?.(qid)??[];
  const first=firsts.length===1?this.options.legacy.readAttempt(firsts[0].id):undefined;
  const certified=first&&confirmed.get(first.id);
  this.current();
  if(!q||!first||!validAttempt(first)||first.mode!=='first'||first.qid!==qid||first.id===group.steps[i].attemptId||
     first.choice>=q.options.length||first.correct!==(first.choice===q.correctIndex)||
     first.contentHash!==undefined&&first.contentHash!==questionContentHash(q))throw Error('正在等待原首答同步，请稍后重新读取。');
  if(!certified||certified.firstAttemptId!==first.id)throw Error('正在等待服务确认原首答，请稍后重新读取。');
  const {firstAttemptId:anchor,catalogVersion,...accepted}=certified;
  if(!same(accepted,first))throw Error('本机首答与服务已确认的记录不同。');
  const source=this.catalogs.get(catalogVersion)?.byId.get(qid);
  if(catalogVersion!==group.catalogVersion&&(source?questionContentHash(source):certified.contentHash)!==questionContentHash(q))throw Error('原首答题版内容尚未核对。');
  if(i<group.answered){
   const id=group.steps[i].attemptId,local=this.options.legacy.readAttempt(id),certifiedReview=confirmed.get(id);this.current();
   if(!local||!certifiedReview||certifiedReview.firstAttemptId!==anchor||certifiedReview.catalogVersion!==group.catalogVersion||certifiedReview.mode!=='review'||certifiedReview.qid!==qid)
    throw Error('正在等待服务确认这条复练与原首答。');
   const {firstAttemptId:_anchor,catalogVersion:_version,...review}=certifiedReview;
   if(!same(local,review))throw Error('本机复练与服务已确认的记录不同。');
  }
  return anchor;
 }
 private confirmedGroupFacts(){
  this.current();return new Map((this.options.confirmedAttempts?.()??[]).map(row=>[row.id,row]));
 }
 /** The server can promote only previously unanswered steps to reviews. Verify
  * the same immutable first locally before adopting such a later revision. */
 private checkTransferProgress(before:PracticeGroupTransfer,after:PracticeGroupTransfer,confirmed?:ReadonlyMap<string,VersionedPracticeAttempt>):boolean {
  if(after.cursor<before.cursor||after.answered<before.answered||after.steps.length!==before.steps.length)
   throw Error('设备间的原有记录不一致。');
  let promoted=false;
  const steps=before.steps.map((step,i)=>{
   if(step.initialSeen===after.steps[i].initialSeen)return step;
   if(i<before.answered||step.initialSeen)throw Error('设备间的首答记录不一致。');
   confirmed??=this.confirmedGroupFacts();this.firstForReview(after,i,confirmed);
   promoted=true;return {...step,initialSeen:true};
  });
  if(!same({...before,cursor:after.cursor,answered:after.answered,steps},after))throw Error('设备间的原有记录不一致。');
  return promoted;
 }
 async receiveGroup(entry:OfferedGroup,device:string,channel:GroupChannel):Promise<PracticeResult>{
  const original=entry.group,id=original.id,key=transferKey(id);
  const firsts=new Map(entry.claimFirsts?.map(f=>[f.qid,f.firstAttemptId]));
  const g=firsts.size?{...original,steps:original.steps.map((step,i)=>firsts.has(original.questionIds[i])?{...step,initialSeen:true}:step)}:original;
  try{
   this.current();if(g.cursor>=g.questionIds.length)throw Error('这组已经完成。');if(entry.claimedBy!==null&&entry.claimedBy!==device)throw Error('这组已由另一台设备领取。');
   const marker=await this.repository.read<TransferMarker>('outbox',key),old=await this.repository.read<unknown>('sessions',id);this.current();
   if(entry.claimedBy===device&&marker?.value.mode==='held'&&marker.value.revision===entry.revision&&old)return this.resume(id);
   if(old&&(!marker||marker.value.mode!=='offering'||marker.value.revision>=entry.revision))throw Error('本机另有未移交的进度，请保留原记录。');
   const catalog=this.catalogs.get(g.catalogVersion),queue=g.questionIds.map(q=>catalog?.byId.get(q));
   if(!catalog||!queue.length||queue.some(q=>!q||q.part<5||q.part!==queue[0]!.part))throw Error('本机尚无相同题版与完整题组。');
   const qs=queue as Question[],units=[...new Set(qs.map(unitId))];
   if(!same(units,g.unitIds)||units.some(unit=>!same(qs.filter(q=>unitId(q)===unit).map(q=>q.id),catalog.questions.filter(q=>unitId(q)===unit).map(q=>q.id))))throw Error('本机题组内容不一致。');
   const seen=new Set(this.options.seenQuestionIds?.()??[]);
   if(g.steps.some((step,i)=>i>=g.answered&&!step.initialSeen&&seen.has(g.questionIds[i])))throw Error('这组未答的题已有其他作答记录，原记录已保留。');
   const previous=old?this.parse(old):undefined;
   const confirmed=g.steps.some(step=>step.initialSeen)?this.confirmedGroupFacts():new Map<string,VersionedPracticeAttempt>();
   if(previous&&marker)this.checkTransferProgress(marker.value.group,g,confirmed);
   const s:StoredSession={kind:'practice-session',schemaVersion:3,id,scopeKey:this.scopeKey,catalogVersion:g.catalogVersion,chainId:g.chainId,
    questionIds:g.questionIds,unitIds:g.unitIds,cursor:g.cursor,startedAt:g.startedAt,timezone:g.timezone,status:'active',
    steps:g.steps.map((step,i)=>{const answer=i<g.answered?this.options.legacy.readAttempt(step.attemptId):null;
      if(i<g.answered&&(!answer||answer.qid!==g.questionIds[i]))throw Error('正在等待原答题记录同步，请稍后领取。');
      const prior=previous?.steps[i],reviewOf=step.initialSeen?this.firstForReview(g,i,confirmed):undefined;
      if(firsts.has(g.questionIds[i])&&firsts.get(g.questionIds[i])!==reviewOf)throw Error('原首答与服务确认的记录不同，请刷新后继续。');
      if(prior?.reviewOf&&prior.reviewOf!==reviewOf)throw Error('设备间的原首答不一致。');
      return {...step,initialSeen:prior?.initialSeen??step.initialSeen,...(reviewOf?{reviewOf}:{}),status:i<g.answered?'applied':'unanswered',pendingPayload:answer??null};}),
    settlement:{checkinId:g.checkinId,commandId:g.settlementCommandId,status:'draft',pendingPayload:null,draft:{minutes:1,load:'刚好',note:''}},
    training:initialPracticeTraining(qs,g.cursor),activityAt:g.startedAt,
    task:makePracticeTask({kind:'reading',part:qs[0].part},g.label,g.catalogVersion,g.unitIds,g.questionIds)};
   this.parse({id,revision:1,value:s});
   if(previous){
    if(!marker||previous.cursor>s.cursor||
       previous.steps.some((step,i)=>step.pendingPayload&&!same(step.pendingPayload,s.steps[i].pendingPayload)))throw Error('设备间的原有记录不一致。');}
   const pointer=await this.pointer();
   const revision=entry.claimedBy===device?entry.revision:entry.revision+1;
   const rows:{collection:'outbox'|'sessions'|'commands';id:string;row:DomainRecord<unknown>|undefined;value:unknown}[]=[
    {collection:'outbox',id:key,row:marker,value:{mode:'held',revision,device,group:g}},
    {collection:'sessions',id,row:old,value:s}];
   if(!pointer)rows.push({collection:'sessions',id:ACTIVE,row:undefined,value:{kind:'practice-active',sessionId:id}});
   for(const step of s.steps.slice(0,g.answered)){
    const value:BridgeCommand={kind:'practice-command',scopeKey:this.scopeKey,sessionId:id,stepId:step.stepId,intent:'practice-answer',status:'applied',legacyPayload:step.pendingPayload!};
    const prior=await this.repository.read<BridgeCommand>('commands',step.commandId);
    if(prior&&!same(prior.value,value))throw Error('本机已存在不同的答题记录。');
    if(!prior)rows.push({collection:'commands',id:step.commandId,row:undefined,value});
   }
   this.current();if(entry.claimedBy===null)await channel.write({action:'claim',device,baseRevision:entry.revision,groupId:id,groupHash:practiceGroupHash(g)});this.current();
   // A lost response or local commit failure leaves a claim recoverable by this same device.
   const result=await this.transact('handoff-receive:'+id+':'+revision,this.now().toISOString(),{id,revision,device},rows);
   if(result.status!=='committed'&&result.status!=='replayed')throw Error('本机尚未保存接续进度，请重新领取。');
   return {status:'restored',sessionId:id};
  }catch(error){return this.blocked(error,id);}
 }
 private freshSession(queue:readonly Question[],start:PracticeStartOptions,id:string,chainId:string,at:string,version=this.catalogVersion):StoredSession{
  const source=this.catalogs.get(version);if(!source)throw Error('catalog-mismatch');
  if(!queue.length||queue.length>200||new Set(queue.map(question=>question.id)).size!==queue.length)throw Error('practice-queue-invalid');
  const chosen=new Set(queue.map(question=>question.id));
  for(const question of queue){const authored=source.byId.get(question.id);if(!authored||!same(JSON.parse(JSON.stringify(question)),JSON.parse(JSON.stringify(authored))))throw Error('practice-catalog-mismatch');if(question.groupId&&source.questions.some(other=>other.part===question.part&&other.groupId===question.groupId&&!chosen.has(other.id)))throw Error('practice-group-incomplete');}
  const unitIds=[...new Set(queue.map(unitId))];if(!same(unitIds,start.unitIds))throw Error('practice-units-invalid');
  for(const unit of unitIds)if(!same(queue.filter(question=>unitId(question)===unit).map(question=>question.id),source.questions.filter(question=>unitId(question)===unit).map(question=>question.id)))throw Error('practice-group-order-invalid');
  if(!validId(chainId))throw Error('practice-chain-invalid');
  const seen=new Set(start.initialSeenQids??this.options.seenQuestionIds?.()??[]),questionIds=queue.map(q=>q.id);
  const task=start.task?makePracticeTask(start.task.origin,start.task.label,version,unitIds,questionIds):undefined;
  const value:StoredSession={kind:'practice-session',schemaVersion:task?3:1,...(task?{task,activityAt:at,training:initialPracticeTraining([...queue],0)}:{}),id,scopeKey:this.scopeKey,catalogVersion:version,chainId,questionIds,unitIds,cursor:0,steps:queue.map(question=>({stepId:this.id(),attemptId:this.id(),commandId:'practice-answer:'+this.id(),initialSeen:seen.has(question.id),status:'unanswered',pendingPayload:null})),status:'active',startedAt:at,timezone:this.options.timezone,settlement:{checkinId:this.id(),commandId:'practice-settlement:'+this.id(),status:'draft',draft:{minutes:1,load:'刚好',note:''},pendingPayload:null}};
  this.parse({id,revision:1,value});return value;
 }
 async openBatch(origin:PracticeTaskOrigin,label:string,sourceQuestions:readonly Question[],index:number,requestId?:string):Promise<PracticeResult>{
  let id='';try{
   this.current();if(!Number.isSafeInteger(index)||index<1||requestId!==undefined&&!uuid.test(requestId))throw Error('practice-batch-request-invalid');
   const planId=practiceBatchPlanId(origin),at=this.now().toISOString(),request=requestId??this.id();id='practice:'+request;
   for(let retry=0;retry<5;retry++){
    const pointer=await this.pointer(),planRow=await this.repository.read<unknown>('sessions',planId),existing=await this.readProjection();this.current();
    await this.verifyHistoryForNewPractice(existing.sessions);
    let plan:PracticeBatchPlan;
    if(planRow){plan=parsePracticeBatchPlan(planRow,this.scopeKey,this.catalogs);if(!this.catalogs.has(plan.catalogVersion))throw Error('catalog-mismatch');}
    else {
     if(!sourceQuestions.length)throw Error('practice-batch-plan-missing');
     plan={kind:'practice-batch-plan',schemaVersion:1,id:planId,scopeKey:this.scopeKey,catalogVersion:this.catalogVersion,origin:JSON.parse(canonicalJson(origin)),groups:partitionPracticeBatch(sourceQuestions)};
     parsePracticeBatchPlan({id:planId,revision:1,value:plan},this.scopeKey,this.catalogs);
    }
    const group=plan.groups[index-1];if(!group)throw Error('practice-batch-group-missing');
    const matching=existing.sessions.filter(session=>session.task?.origin.batchId===planId&&session.task.origin.batchIndex===index);
    const prior=existing.sessions.find(session=>session.id===id);
    if(prior){if(prior.task?.origin.batchId!==planId||prior.task.origin.batchIndex!==index)throw Error('practice-request-conflict');return {status:'restored',sessionId:id};}
    const active=matching.filter(session=>session.status==='active');if(active.length>1)return {status:'conflict',reason:'practice-select-session'};
    if(active.length===1)return await this.resume(active[0].id);
    if(matching.some(session=>session.status==='completed'))return {status:'blocked',reason:'practice-batch-already-completed'};
    const source=this.catalogs.get(plan.catalogVersion)!;
    const queue=group.questionIds.map(qid=>source.byId.get(qid));if(queue.some(q=>!q))throw Error('catalog-mismatch');
    const task={origin:{...origin,batchId:planId,batchIndex:index},label};
    const value=this.freshSession(queue as Question[],{unitIds:group.unitIds,task},id,this.id(),at,plan.catalogVersion);
    validateBatchReference(value,new Map([[planId,plan]]));
    if(pointer?.provenance==='restored-unverified'){const confirmed=await this.repository.confirmRestored({records:[{collection:'sessions',id:ACTIVE,revision:pointer.revision,value:json(pointer.value)}],commands:[]});this.current();if(confirmed.status==='blocked'||confirmed.status==='conflict')throw Error(confirmed.reason);}
    if(planRow?.provenance==='restored-unverified'){const confirmed=await this.repository.confirmRestored({records:[{collection:'sessions',id:planId,revision:planRow.revision,value:json(plan)}],commands:[]});this.current();if(confirmed.status==='blocked'||confirmed.status==='conflict')throw Error(confirmed.reason);}
    const rows:{collection:'sessions';row:DomainRecord<unknown>|undefined;id:string;value:unknown}[]=[{collection:'sessions',row:undefined,id,value},{collection:'sessions',row:pointer,id:ACTIVE,value:{kind:'practice-active',sessionId:id}}];
    if(!planRow)rows.push({collection:'sessions',row:undefined,id:planId,value:plan});
    const result=await this.transact('practice-batch-start:'+request,at,{intent:'practice-batch-start',sessionId:id,planId,index},rows);
    if(result.status==='conflict')continue;return this.outcome(result,id,'started');
   }
   return {status:'conflict',reason:'practice-batch-start-changed',sessionId:id};
  }catch(error){return this.blocked(error,id||undefined);}
 }
 async start(queue:readonly Question[],start:PracticeStartOptions):Promise<PracticeResult>{
  let id='';try{
   this.current();if(start.task?.origin.batchId!==undefined||start.task?.origin.batchIndex!==undefined)throw Error('practice-batch-use-plan');if(start.requestId!==undefined&&!uuid.test(start.requestId))throw Error('practice-request-invalid');
   const origin=start.task?.origin,remedy=origin?.kind==='exam-remedy';let version=this.catalogVersion;
   if(remedy){
    if(!validRemedyLink(origin.exam)||start.requestId!==remedyRequestId(origin.exam))throw Error('practice-request-invalid');
    const verified=await this.remedyCatalog(origin.exam);if(!verified)throw Error('原卷或完整题组的复用许可不可用。');
    version=verified;if(!same(this.catalogs.get(version)!.questions.map(q=>q.id),queue.map(q=>q.id)))throw Error('practice-group-incomplete');
    start={...start,initialSeenQids:queue.map(q=>q.id)};
   }
   id='practice:'+(start.requestId??this.id());const at=this.now().toISOString(),value=this.freshSession(queue,start,id,start.chainId??this.id(),at,version);
   for(let retry=0;retry<5;retry++){
    const pointer=await this.pointer(),existing=await this.readProjection();this.current();
    await this.verifyHistoryForNewPractice(existing.sessions);
    const prior=existing.sessions.find(session=>session.id===id);
    if(prior){if(prior.integrityError||prior.catalogVersion!==value.catalogVersion||!same(prior.questionIds,value.questionIds)||prior.task?.key!==value.task?.key||start.chainId!==undefined&&prior.chainId!==start.chainId)throw Error('practice-request-conflict');return {status:'restored',sessionId:id};}
    if(start.mode!=='new'){
     const matches=existing.sessions.filter(session=>session.status==='active'&&(value.task?session.task?.key===value.task.key:!session.task&&session.catalogVersion===value.catalogVersion&&same(session.questionIds,value.questionIds)));
     if(matches.length>1)return {status:'conflict',reason:'practice-select-session'};
     if(matches.length===1)return {status:'restored',sessionId:matches[0].id};
    }
    if(start.chainId&&existing.sessions.some(session=>session.chainId===start.chainId&&session.unitIds.some(unit=>value.unitIds.includes(unit))))return {status:'conflict',reason:'practice-chain-unit-repeated'};
    if(!remedy&&pointer?.provenance==='restored-unverified'){const confirmed=await this.repository.confirmRestored({records:[{collection:'sessions',id:ACTIVE,revision:pointer.revision,value:json(pointer.value)}],commands:[]});this.current();if(confirmed.status==='blocked'||confirmed.status==='conflict')throw Error(confirmed.reason);}
    const rows:{collection:'sessions';row:DomainRecord<unknown>|undefined;id:string;value:unknown}[]=[{collection:'sessions',row:undefined,id,value}];
    if(!remedy||!pointer)rows.push({collection:'sessions',row:pointer,id:ACTIVE,value:{kind:'practice-active',sessionId:remedy?null:id}});
    const result=await this.transact('practice-start:'+(start.requestId??this.id()),at,{intent:'practice-start',sessionId:id},rows);
    if(result.status==='conflict')continue;
    return this.outcome(result,id,'started');
   }
   return {status:'conflict',reason:'practice-start-changed',sessionId:id};
  }catch(error){return this.blocked(error,id||undefined);}
 }
 async restart(id:string,options:PracticeRestartOptions):Promise<PracticeResult>{
  const freshId='practice:'+options.requestId;
  try{
   this.current();if(!uuid.test(options.requestId)||!Number.isSafeInteger(options.expectedRevision)||options.expectedRevision<1)throw Error('practice-request-invalid');
   const row=await this.sessionRow(id),existing=await this.repository.read<unknown>('sessions',freshId);this.current();
   if(existing){const prior=this.parse(existing);if(prior.restartOf!==id)throw Error('practice-request-conflict');const projection=await this.project({...existing,value:prior});if(projection.integrityError)throw Error(projection.integrityError);return {status:'restored',sessionId:freshId};}
   if(row.revision!==options.expectedRevision)return {status:'conflict',reason:'practice-restart-changed',sessionId:id};
   const projection=await this.project(row);if(projection.integrityError||projection.steps.some(step=>step.status==='pending'))throw Error('practice-pending-answer');
   await this.reconcile(row);const pointer=await this.pointer(),at=this.now().toISOString();
   const task=row.value.task??{origin:{kind:'combined' as const,collection:'legacy:'+id},label:'旧练习重练'};
   const seen=[...new Set([...(this.options.seenQuestionIds?.()??[]),...projection.steps.filter(step=>step.status==='applied').map(step=>step.attempt!.qid)])];
   const value=this.freshSession(projection.queue,{unitIds:row.value.unitIds,task,initialSeenQids:task.origin.kind==='exam-remedy'?row.value.questionIds:seen},freshId,this.id(),at,row.value.catalogVersion);value.restartOf=id;this.parse({id:freshId,revision:1,value});
   const rows:{collection:'sessions';row:DomainRecord<unknown>|undefined;id:string;value:unknown}[]=[{collection:'sessions',row,id,value:{...row.value,status:row.value.status==='active'?'left':row.value.status}},{collection:'sessions',row:undefined,id:freshId,value}];
   if(pointer?.value.sessionId===id)rows.push({collection:'sessions',row:pointer,id:ACTIVE,value:{kind:'practice-active',sessionId:freshId}});
   const result=await this.transact('practice-restart:'+options.requestId,at,{intent:'practice-restart',sessionId:id,newSessionId:freshId,expectedRevision:options.expectedRevision},rows);
   if(result.status==='conflict'){const latest=await this.repository.read<unknown>('sessions',freshId);this.current();if(latest&&this.parse(latest).restartOf===id)return {status:'restored',sessionId:freshId};}
   return this.outcome(result,freshId,'started');
  }catch(error){return this.blocked(error,freshId);}
 }
 async resume(id:string,channel?:GroupChannel,installation?:()=>Promise<string>):Promise<PracticeResult>{try{
   if(installation&&(this.options.scope.kind==='web-owner'||this.options.scope.kind==='harmony-owner')){
    const key=transferKey(id),marker=await this.repository.read<TransferMarker>('outbox',key);
    if(marker?.value.mode==='offering'&&marker.value.group.cursor<marker.value.group.questionIds.length){
     const device=await installation();this.current();
     if(!marker.value.sent&&marker.value.device===device&&marker.provenance==='local'){
      const old=await this.repository.read<unknown>('sessions',id);if(old?.provenance!=='local')throw Error('请重新核对这条练习记录。');
      // No request has started. The same IndexedDB CAS used by the sender allows
      // exactly one of resuming locally or beginning a transfer, even when offline.
      const release=await this.transact('handoff-unsent:'+this.id(),this.now().toISOString(),{id},[
       {collection:'outbox',id:key,row:marker,value:{...marker.value,mode:'held'}},
       {collection:'sessions',id,row:old,value:old.value}]);
      if(release.status!=='committed')throw Error('正在同步本组进度，请重新读取。');
     }else{
      if(!channel)throw Error('正在核对上次保存的进度，请联网后继续。');
      const entry=(await channel.list()).find(e=>e.group.id===id);this.current();
      if(!entry)throw Error('正在核对上次保存的进度，请联网后继续。');
      return this.receiveGroup(entry,device,channel);
     }
    }
   }
   const row=await this.sessionRow(id),projection=await this.project(row);if(projection.integrityError)throw Error(projection.integrityError);return {status:'restored',sessionId:id};}catch(error){return this.blocked(error,id);}}
 async submit(id:string,choice:number,seconds:number,expectedCursor:number,permit?:()=>boolean,confidence?:'certain'|'uncertain'):Promise<PracticeResult>{
  try{
   this.current();let row=await this.sessionRow(id),session=row.value;
   await this.reconcile(row);
   const currentProjection=await this.project(row);if(currentProjection.integrityError)throw Error(currentProjection.integrityError);
   if(session.status!=='active'||session.cursor!==expectedCursor)return {status:'conflict',reason:'practice-cursor-changed',sessionId:id};
   const source=this.catalogs.get(session.catalogVersion);if(!source)throw Error('catalog-mismatch');
   const question=source.byId.get(session.questionIds[expectedCursor]);if(!question)throw Error('catalog-mismatch');
   if(!Number.isInteger(choice)||choice<0||choice>=question.options.length||choice>3||!Number.isInteger(seconds)||seconds<0||seconds>7200)throw Error('practice-answer-invalid');
   let step=session.steps[expectedCursor];
   if(step.status==='unanswered'){
    let permitDenied=false;
    const checkPermit=()=>{if(permit&&!permit()){permitDenied=true;throw Error('practice-media-unavailable');}};
    checkPermit();
    if(confidence!==undefined&&confidence!=='certain'&&confidence!=='uncertain')throw Error('practice-confidence-invalid');
    let reviewOf=step.reviewOf;
    if(reviewOf||!step.initialSeen&&session.steps.some(item=>item.reviewOf)){
     const firsts=this.options.firstAttemptsFor?.(question.id)??[];
     if(firsts.length>1||reviewOf&&(firsts.length!==1||firsts[0].id!==reviewOf))throw Error('请联网读取这道题的原首答后，再提交复练。');
     if(firsts.length===1){
      const original=this.options.legacy.readAttempt(firsts[0].id);this.current();
      if(!original||original.qid!==question.id||original.mode!=='first'||original.id===step.attemptId)throw Error('正在核对原首答。');
      reviewOf=original.id;
     }
    }
    const payload:Attempt={id:step.attemptId,qid:question.id,choice,correct:choice===question.correctIndex,createdAt:this.now().toISOString(),seconds,mode:(step.initialSeen||reviewOf)?'review':'first',...(confidence?{confidence,contentHash:questionContentHash(question)}:{})};
    const next=structuredClone(session);next.steps[expectedCursor]={...step,...(reviewOf?{reviewOf}:{}),status:'prepared',pendingPayload:payload};
    const command:BridgeCommand={kind:'practice-command',scopeKey:this.scopeKey,sessionId:id,stepId:step.stepId,intent:'practice-answer',status:'prepared',legacyPayload:payload};
    const result=await this.transact(step.commandId+':prepare',payload.createdAt,{intent:'practice-answer',legacyPayload:payload},[{collection:'sessions',row,id,value:next},{collection:'commands',row:undefined,id:step.commandId,value:command}],checkPermit);
    if(permitDenied&&result.status==='blocked')return {status:'blocked',reason:'practice-media-unavailable',sessionId:id};
    if(result.status!=='committed'&&result.status!=='replayed'&&result.status!=='conflict')return this.outcome(result,id);
    row=await this.sessionRow(id);session=row.value;
    if(session.cursor!==expectedCursor)return {status:'conflict',reason:'practice-cursor-changed',sessionId:id};
    step=session.steps[expectedCursor];
   }
   if(!step.pendingPayload||step.pendingPayload.choice!==choice)return {status:'conflict',reason:'practice-answer-frozen',sessionId:id};
   const commandRow=await this.bridgeRow(session,step.commandId,step.stepId,'practice-answer',step.status==='applied'?'applied':'prepared',step.pendingPayload);
   let actual:Attempt|undefined;
   try{actual=this.options.legacy.readAttempt(step.attemptId);this.current();if(actual&&!same(actual,step.pendingPayload))return {status:'conflict',reason:'legacy-attempt-conflict',sessionId:id};if(!actual&&step.status==='applied')return {status:'blocked',reason:'reference-unverified',sessionId:id};if(!actual){this.options.legacy.addAttempt(step.pendingPayload,session.task?.origin.kind==='exam-remedy'?undefined:session.catalogVersion);this.current();actual=this.options.legacy.readAttempt(step.attemptId);this.current();}}
   catch(error){return {status:'pending',reason:error instanceof Error?error.message:'legacy-attempt-unavailable',sessionId:id};}
   if(!actual)return {status:'pending',reason:'legacy-attempt-unconfirmed',sessionId:id};
   if(!same(actual,step.pendingPayload))return {status:'conflict',reason:'legacy-attempt-conflict',sessionId:id};
   if(step.status==='applied')return {status:'replayed',sessionId:id};
   const next=structuredClone(session);next.steps[expectedCursor].status='applied';if(next.task)next.activityAt=this.now().toISOString();
   const result=await this.transact(step.commandId+':apply',step.pendingPayload.createdAt,{intent:'practice-answer-applied',legacyPayload:step.pendingPayload},[{collection:'sessions',row,id,value:next},{collection:'commands',row:commandRow,id:step.commandId,value:{...commandRow.value,status:'applied'}}]);
   if(result.status==='conflict'){const latest=await this.sessionRow(id);if(latest.value.steps[expectedCursor].status==='applied'&&same(latest.value.steps[expectedCursor].pendingPayload,step.pendingPayload))return {status:'replayed',sessionId:id};}
   return this.outcome(result,id,'applied');
  }catch(error){return this.blocked(error,id);}
 }
 async next(id:string,expectedCursor:number):Promise<PracticeResult>{
  try{
   const row=await this.sessionRow(id),session=row.value;
   await this.reconcile(row);
   const projection=await this.project(row);if(projection.integrityError)return {status:'blocked',reason:projection.integrityError,sessionId:id};
   if(session.cursor!==expectedCursor)return session.cursor===expectedCursor+1?{status:'replayed',sessionId:id}:{status:'conflict',reason:'practice-cursor-changed',sessionId:id};
   if(session.status!=='active')return {status:'conflict',reason:'practice-not-active',sessionId:id};
   if(projection.steps[expectedCursor]?.status!=='applied')return {status:'blocked',reason:'practice-answer-unconfirmed',sessionId:id};
   const next=structuredClone(session);if(next.task)next.activityAt=this.now().toISOString();next.cursor++;if(next.training){if(next.training.answerDraft?.qid===session.questionIds[expectedCursor])delete next.training.answerDraft;next.training.viewIndex=next.cursor;const q=this.catalogs.get(next.catalogVersion)?.byId.get(next.questionIds[next.cursor]);const item=q&&next.training.materials.find(item=>item.unitId===unitId(q)&&item.materialHash===materialHash(q));if(item&&next.steps[next.cursor]?.status!=='applied')item.step='answer';}if(next.cursor===next.questionIds.length)next.status='completed';
   const pointer=await this.pointer();
   const rows:{collection:'sessions'|'outbox';row:DomainRecord<unknown>|undefined;id:string;value:unknown}[]=[{collection:'sessions',row,id,value:next}];
   if(next.status==='completed'&&session.task?.origin.kind==='reading'){
    const key=transferKey(id),marker=await this.repository.read<TransferMarker>('outbox',key);
    if(marker?.value.mode==='held'&&marker.value.revision>0)rows.push({collection:'outbox',row:marker,id:key,value:{
     mode:'offering',revision:marker.value.revision,device:marker.value.device,
     group:{...marker.value.group,steps:marker.value.group.steps.map((step,i)=>({...step,initialSeen:step.initialSeen||!!next.steps[i].reviewOf})),cursor:next.cursor,answered:next.steps.length}}});
   }
   if(next.status==='completed'&&pointer?.value.sessionId===id)rows.push({collection:'sessions',row:pointer,id:ACTIVE,value:{kind:'practice-active',sessionId:null}});
   const result=await this.transact(`practice-next:${session.steps[expectedCursor].stepId}`,this.now().toISOString(),{intent:'practice-next',sessionId:id,cursor:expectedCursor},rows);
   if(result.status==='conflict'){const latest=await this.sessionRow(id);if(latest.value.cursor===expectedCursor+1)return {status:'replayed',sessionId:id};}
   return this.outcome(result,id,'applied');
  }catch(error){return this.blocked(error,id);}
 }
 async updateTraining(id:string,write:TrainingWrite):Promise<PracticeResult>{
  try{
   if(!/^[a-zA-Z0-9-]{1,100}$/.test(write.operationId)||!stamp(write.occurredAt)||!/^([a-f0-9]{64})$/.test(write.expectedHash))throw Error('practice-training-command-invalid');
   const row=await this.sessionRow(id);await this.reconcile(row);const projection=await this.project(row);if(projection.integrityError)throw Error(projection.integrityError);
   const commandId='practice-training:'+write.operationId,payload={intent:'practice-training',sessionId:id,expectedHash:write.expectedHash,training:write.training};
   const known=await this.repository.readCommand(commandId);this.current();
   if(known){if(!same(known.command.payload,payload)||known.command.occurredAt!==write.occurredAt)return {status:'conflict',reason:'practice-training-operation-conflict',sessionId:id};if(known.provenance!=='local')return {status:'blocked',reason:'reference-unverified',sessionId:id};return {status:'replayed',sessionId:id,revision:known.command.writes.find(item=>item.collection==='sessions'&&item.id===id)?.revision};}
   if(same(projection.training,write.training))return {status:'replayed',sessionId:id,revision:row.revision};
   if(trainingHash(projection.training)!==write.expectedHash)return {status:'conflict',reason:'practice-training-changed',sessionId:id};
   const next={...row.value,schemaVersion:(row.value.schemaVersion===3?3:2) as 2|3,...(row.value.task?{activityAt:write.occurredAt}:{}),training:structuredClone(write.training)};this.parse({...row,value:next});
   const result=this.outcome(await this.transact(commandId,write.occurredAt,payload,[{collection:'sessions',row,id,value:next}]),id);return result.status==='updated'||result.status==='replayed'?{...result,revision:row.revision+1}:result;
  }catch(error){return this.blocked(error,id);}
 }
 async leave(id:string):Promise<PracticeResult>{
  try{const row=await this.sessionRow(id);if(row.value.status!=='active')return {status:'replayed',sessionId:id};await this.reconcile(row);const pointer=await this.pointer();
   const rows:{collection:'sessions';row:DomainRecord<unknown>|undefined;id:string;value:unknown}[]=[{collection:'sessions',row,id,value:{...row.value,status:'left'}}];
   if(pointer?.value.sessionId===id)rows.push({collection:'sessions',row:pointer,id:ACTIVE,value:{kind:'practice-active',sessionId:null}});
   return this.outcome(await this.transact('practice-leave:'+this.id(),this.now().toISOString(),{intent:'practice-leave',sessionId:id},rows),id,'closed');
  }catch(error){return this.blocked(error,id);}
 }
 async updateSettlementDraft(id:string,draft:PracticeSettlementDraft):Promise<PracticeResult>{
  try{if(!validDraft(draft))throw Error('practice-settlement-invalid');const row=await this.sessionRow(id);if(row.value.settlement.status!=='draft')return {status:'conflict',reason:'practice-settlement-frozen',sessionId:id};await this.reconcile(row);return this.outcome(await this.transact('practice-draft:'+this.id(),this.now().toISOString(),{intent:'practice-settlement-draft',sessionId:id,draft},[{collection:'sessions',row,id,value:{...row.value,settlement:{...row.value.settlement,draft}}}]),id);}catch(error){return this.blocked(error,id);}
 }
 async settle(id:string,draft?:PracticeSettlementDraft):Promise<PracticeResult>{
  try{
   let row=await this.sessionRow(id),session=row.value;
   await this.reconcile(row);
   if(session.status==='active')return {status:'blocked',reason:'practice-not-finished',sessionId:id};
   const projection=await this.project(row);if(projection.integrityError)return {status:'blocked',reason:projection.integrityError,sessionId:id};
   let settlement=session.settlement;
   if(settlement.status==='draft'){
    const frozen=draft??settlement.draft;if(!validDraft(frozen))throw Error('practice-settlement-invalid');
    const createdAt=this.now().toISOString(),payload:Checkin={id:settlement.checkinId,date:dayKey(createdAt,session.timezone),minutes:frozen.minutes,load:frozen.load,note:frozen.note,createdAt};
    const command:BridgeCommand={kind:'practice-command',scopeKey:this.scopeKey,sessionId:id,stepId:settlement.checkinId,intent:'settlement',status:'prepared',legacyPayload:payload};
    const result=await this.transact(settlement.commandId+':prepare',createdAt,{intent:'settlement',legacyPayload:payload},[{collection:'sessions',row,id,value:{...session,settlement:{...settlement,status:'prepared',draft:frozen,pendingPayload:payload}}},{collection:'commands',row:undefined,id:settlement.commandId,value:command}]);
    if(result.status!=='committed'&&result.status!=='replayed'&&result.status!=='conflict')return this.outcome(result,id);
    row=await this.sessionRow(id);session=row.value;settlement=session.settlement;
   }
   if(!settlement.pendingPayload)throw Error('practice-command-corrupt');
   if(draft&&!same(draft,settlement.draft))return {status:'conflict',reason:'practice-settlement-frozen',sessionId:id};
   const commandRow=await this.bridgeRow(session,settlement.commandId,settlement.checkinId,'settlement',settlement.status==='applied'?'applied':'prepared',settlement.pendingPayload);
   let actual:Checkin|undefined;
   try{actual=this.options.legacy.readCheckin(settlement.checkinId);this.current();if(actual&&!same(actual,settlement.pendingPayload))return {status:'conflict',reason:'legacy-checkin-conflict',sessionId:id};if(!actual&&settlement.status==='applied')return {status:'blocked',reason:'reference-unverified',sessionId:id};if(!actual){this.options.legacy.addCheckin(settlement.pendingPayload);this.current();actual=this.options.legacy.readCheckin(settlement.checkinId);this.current();}}
   catch(error){return {status:'pending',reason:error instanceof Error?error.message:'legacy-checkin-unavailable',sessionId:id};}
   if(!actual)return {status:'pending',reason:'legacy-checkin-unconfirmed',sessionId:id};
   if(!same(actual,settlement.pendingPayload))return {status:'conflict',reason:'legacy-checkin-conflict',sessionId:id};
   if(settlement.status==='applied')return {status:'replayed',sessionId:id};
   const result=await this.transact(settlement.commandId+':apply',settlement.pendingPayload.createdAt,{intent:'settlement-applied',legacyPayload:settlement.pendingPayload},[{collection:'sessions',row,id,value:{...session,settlement:{...settlement,status:'applied'}}},{collection:'commands',row:commandRow,id:settlement.commandId,value:{...commandRow.value,status:'applied'}}]);
   if(result.status==='conflict'){const latest=await this.sessionRow(id);if(latest.value.settlement.status==='applied'&&same(latest.value.settlement.pendingPayload,settlement.pendingPayload))return {status:'replayed',sessionId:id};}
   return this.outcome(result,id,'applied');
  }catch(error){return this.blocked(error,id);}
 }
}
export async function createPracticeWorkflow(options:PracticeWorkflowOptions):Promise<PracticeWorkflow>{
 const repository=options.repository??await openLearningDomainRepository(options.scope,{factory:options.factory,name:options.name});
 return new PracticeWorkflow(repository,options);
}
