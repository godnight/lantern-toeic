/**
 * Native study protocol validation. The practice and check-in integrations
 * persist records and owner-scoped cursor progress in their own projections.
 * The generic projection helpers here are pure and do not perform I/O.
 */
import {compareMutableRecords, DATA_SCHEMA_VERSION, validStudyDate, type StudyData, type Profile, type Attempt, type Checkin, type QuestionMark, type ResourceTask} from './study-model';
import {canonicalStudyEvent} from './study-journal';
import {parseStudySyncPage, STUDY_SYNC_MAX_PAGE_BYTES, STUDY_SYNC_PAGE_SIZE, StudySyncError} from './study-sync';

export const NATIVE_STUDY_PROTOCOL = 'native-m2a-v1' as const;
type Kind = 'profile'|'attempt'|'checkin'|'questionMark'|'resourceTask';
type WritableKind = Exclude<Kind,'profile'>;
type Change = {kind:Kind;id:string;data:unknown};
export type NativeStudyPage = {syncProtocol:typeof NATIVE_STUDY_PROTOCOL;schemaVersion:2;owner:string;hasProfile:boolean;profilePolicy:'preserve-local-when-absent';changes:Change[];nextCursor:string|null;checkpoint:string|null};
export type NativeDownload = {checkpoint:string|null;continuation:string|null;pendingProfiles:Profile[]};
export type NativePendingOperation = {id:string;owner:string;type:string;data:unknown;firstAttemptId?:string;catalogVersion?:string};
export type NativeUploadAck = {id:string;fingerprint:string};
export type NativeProjection = {version:1;stateVersion:number;owner:string;data:StudyData;download:NativeDownload;pendingOperations:NativePendingOperation[];uploadAcks:NativeUploadAck[]};
export type NativeStudyLease = {owner:string;signal:AbortSignal;isCurrent:()=>boolean};
/** Captured by the trusted transport before starting the associated request. */
export type NativeDownloadRequest = {owner:string;stateVersion:number;checkpoint:string|null;continuation:string|null};
export type NativePreparedUpload = {id:string;owner:string;type:WritableKind;fingerprint:string;wire:{id:string;owner:string;type:WritableKind;data:Record<string,unknown>}};
const kinds = new Set<Kind>(['profile','attempt','checkin','questionMark','resourceTask']);
const fields: Record<Kind,readonly string[]> = {
 profile:['name','lrGoal','speakingGoal','examDate','dailyMinutes','timezone','theme','weeklyTarget','onboarded'],
 attempt:['id','qid','choice','correct','createdAt','seconds','mode'],
 checkin:['id','date','minutes','load','note','createdAt'],
 questionMark:['qid','flagged','reason','note','revision','mutationId','updatedAt'],
 resourceTask:['id','resourceId','plannedDate','status','minutes','checkinId','revision','mutationId','updatedAt'],
};
const ownerPattern=/^usr_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tokenPattern=/^n1\.[A-Za-z0-9_-]{2086}$/;
const isRecord=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:readonly string[])=>Object.keys(x).sort().join('\u0000')===[...keys].sort().join('\u0000');
const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const invalid=()=>new StudySyncError('同步内容无效，本机记录已保留',422);
function current(lease:NativeStudyLease,owner:string){
 if(!ownerPattern.test(owner)||lease?.owner!==owner||!lease.signal||lease.signal.aborted||typeof lease.isCurrent!=='function'||!lease.isCurrent())throw new StudySyncError('账号已切换，同步已取消',409);
}
function token(value:unknown):value is string|null{return value===null||(typeof value==='string'&&tokenPattern.test(value));}
function validateProjection(snapshot:NativeProjection,lease:NativeStudyLease){
 current(lease,snapshot?.owner);
 if(snapshot.version!==1||!Number.isSafeInteger(snapshot.stateVersion)||snapshot.stateVersion<0||snapshot.stateVersion>=Number.MAX_SAFE_INTEGER||snapshot.data?.schemaVersion!==DATA_SCHEMA_VERSION||!snapshot.download||!token(snapshot.download.checkpoint)||!token(snapshot.download.continuation)||!Array.isArray(snapshot.download.pendingProfiles)||!Array.isArray(snapshot.pendingOperations)||!Array.isArray(snapshot.uploadAcks))throw invalid();
 for(const name of ['attempts','checkins','recordings','questionMarks','resourceTasks'] as const)if(!Array.isArray(snapshot.data[name]))throw invalid();
 if(snapshot.download.pendingProfiles.length>100||snapshot.pendingOperations.some(op=>!op||op.owner!==snapshot.owner))throw invalid();
 for(const [rows,key] of [[snapshot.data.attempts,'id'],[snapshot.data.checkins,'id'],[snapshot.data.questionMarks,'qid'],[snapshot.data.resourceTasks,'id']] as const){
  const seen=new Set<string>();for(const row of rows){const value=(row as unknown as Record<string,unknown>)[key];if(typeof value!=='string'||!value||seen.has(value))throw invalid();seen.add(value);}
 }
}

/** Strict protocol check. The fabricated revisions are validation-only and
 * are never persisted or exposed; native-m2a returns changes in server order. */
export function parseNativeStudyPage(value:unknown,owner:string):NativeStudyPage {
 if(!ownerPattern.test(owner)||!isRecord(value)||!exact(value,['syncProtocol','schemaVersion','owner','hasProfile','profilePolicy','changes','nextCursor','checkpoint']))throw invalid();
 if(value.owner!==owner)throw new StudySyncError('账号已切换，同步已取消',409);
 if(value.syncProtocol!==NATIVE_STUDY_PROTOCOL||value.schemaVersion!==DATA_SCHEMA_VERSION||value.profilePolicy!=='preserve-local-when-absent'||typeof value.hasProfile!=='boolean'||!Array.isArray(value.changes)||value.changes.length>STUDY_SYNC_PAGE_SIZE||!token(value.nextCursor)||!token(value.checkpoint)||Boolean(value.nextCursor)===Boolean(value.checkpoint))throw invalid();
 let bytes:number;try{bytes=new TextEncoder().encode(JSON.stringify(value)).byteLength;}catch{throw invalid();}
 if(bytes>STUDY_SYNC_MAX_PAGE_BYTES)throw invalid();
 const changes:Change[]=[];
 for(const item of value.changes){
  if(!isRecord(item)||!exact(item,['kind','id','data'])||typeof item.kind!=='string'||!kinds.has(item.kind as Kind)||typeof item.id!=='string'||!isRecord(item.data)||!exact(item.data,fields[item.kind as Kind]))throw invalid();
  if(item.kind==='profile'&&!value.hasProfile)throw invalid();
  if(item.kind==='checkin'&&!validStudyDate(item.data.date))throw invalid();
  changes.push({kind:item.kind as Kind,id:item.id,data:item.data});
 }
 // Reuse the existing application validators while keeping native protocol
 // and private kinds separate. Per-page order is preserved with local indexes.
 parseStudySyncPage({syncProtocol:'pages-v1',schemaVersion:2,owner,hasProfile:value.hasProfile,changes:changes.map((change,index)=>({...change,revision:index+1})),nextCursor:null,checkpoint:{version:1,owner,epoch:'0'.repeat(32),revision:changes.length}},owner);
 return {syncProtocol:NATIVE_STUDY_PROTOCOL,schemaVersion:2,owner,hasProfile:value.hasProfile,profilePolicy:'preserve-local-when-absent',changes:copy(changes),nextCursor:value.nextCursor as string|null,checkpoint:value.checkpoint as string|null};
}

export const NATIVE_PRACTICE_PROTOCOL = 'native-practice-v2' as const;
const practiceVersion = /^practice-v1:[a-f0-9]{64}$/;
const practiceStamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
function canonicalPracticeTime(value:unknown):value is string {
 return typeof value==='string'&&practiceStamp.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
}
const attemptWireFields = ['id','qid','choice','createdAt','seconds','firstAttemptId','catalogVersion'] as const;
function confidenceFields(data:Record<string,unknown>):string[] {
 if(!Object.prototype.hasOwnProperty.call(data,'confidence')&&!Object.prototype.hasOwnProperty.call(data,'contentHash'))return [];
 if((data.confidence!=='certain'&&data.confidence!=='uncertain')||typeof data.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(data.contentHash))throw invalid();
 return ['confidence','contentHash'];
}
export type VersionedPracticeAttempt = Attempt & {firstAttemptId:string;catalogVersion:string};
type PracticeChange = {kind:'attempt';id:string;data:VersionedPracticeAttempt} | {kind:'checkin';id:string;data:Checkin};
export type NativePracticePage = Omit<NativeStudyPage,'changes'|'syncProtocol'|'hasProfile'> & {
 syncProtocol:typeof NATIVE_PRACTICE_PROTOCOL;hasProfile:false;changes:PracticeChange[];
};

export function parseVersionedPracticeAttempt(value:unknown):VersionedPracticeAttempt {
 if(!isRecord(value)||!exact(value,[...attemptWireFields,'correct','mode',...confidenceFields(value)])||
    typeof value.id!=='string'||!uuidPattern.test(value.id)||typeof value.firstAttemptId!=='string'||!uuidPattern.test(value.firstAttemptId)||
    (value.mode==='first')!==(value.firstAttemptId===value.id)||typeof value.catalogVersion!=='string'||!practiceVersion.test(value.catalogVersion)||
    typeof value.qid!=='string'||value.qid.length>100||!canonicalPracticeTime(value.createdAt))throw invalid();
 canonicalStudyEvent('attempt',value);
 return copy(value) as VersionedPracticeAttempt;
}

/** An attempt acknowledgement includes the server grade for the exact submitted fact. */
export function parseNativePracticeReceipt(value:unknown,wire:NativePreparedUpload['wire'],owner:string):VersionedPracticeAttempt|undefined {
 if(!ownerPattern.test(owner)||wire.owner!==owner||!isRecord(value)||value.ok!==true)throw invalid();
 if(wire.type==='checkin'&&exact(value,['ok']))return;
 if(wire.type!=='attempt'||!exact(value,['id','owner','ok','attempt'])||value.id!==wire.id||value.owner!==owner||
    !exact(wire.data,[...attemptWireFields,...confidenceFields(wire.data)]))throw invalid();
 const attempt=parseVersionedPracticeAttempt(value.attempt);
 if(attemptWireFields.some(key=>wire.data[key]!==attempt[key])||wire.data.confidence!==attempt.confidence||wire.data.contentHash!==attempt.contentHash)throw invalid();
 return attempt;
}

export function parseNativePracticePage(value:unknown,owner:string):NativePracticePage {
 if(!isRecord(value)||value.syncProtocol!==NATIVE_PRACTICE_PROTOCOL||value.hasProfile!==false||
    !Array.isArray(value.changes)||value.changes.length>STUDY_SYNC_PAGE_SIZE||
    new TextEncoder().encode(JSON.stringify(value)).byteLength>STUDY_SYNC_MAX_PAGE_BYTES)throw invalid();
 const changes:PracticeChange[]=[];
 const baseChanges=value.changes.map(item=>{
  if(!isRecord(item)||!exact(item,['kind','id','data'])||typeof item.id!=='string'||!uuidPattern.test(item.id))throw invalid();
  if(item.kind==='attempt'){
   const data=parseVersionedPracticeAttempt(item.data);
   const {firstAttemptId,catalogVersion,confidence,contentHash,...base}=data;
   changes.push({kind:'attempt',id:item.id,data});
   return {...item,data:base};
  }
  if(item.kind!=='checkin'||!isRecord(item.data)||typeof item.data.createdAt!=='string'||!/^\d{4}-\d\d-\d\dT/.test(item.data.createdAt))throw invalid();
  changes.push({kind:'checkin',id:item.id,data:copy(item.data) as Checkin});
  return item;
 });
 // Apply the same envelope, cursor and study-model constraints as the native study page.
 const page=parseNativeStudyPage({...value,syncProtocol:NATIVE_STUDY_PROTOCOL,changes:baseChanges},owner);
 return {...page,syncProtocol:NATIVE_PRACTICE_PROTOCOL,hasProfile:false,changes};
}

function immutableWire(kind:'attempt'|'checkin',value:Attempt|Checkin):string {
 const v=JSON.parse(canonicalStudyEvent(kind,value)) as Record<string,unknown>;
 return JSON.stringify(kind==='attempt'?{id:v.id,qid:v.qid,choice:v.choice,createdAt:v.createdAt,seconds:v.seconds}:v);
}
function mergeMutable<T extends QuestionMark|ResourceTask>(local:T[],incoming:T,key:(row:T)=>string):T[] {
 const result=[...local],index=result.findIndex(row=>key(row)===key(incoming));
 if(index<0)result.push(incoming);
 else if(compareMutableRecords(incoming,result[index])>0)result[index]=incoming;
 return result;
}

/** Compute a projection. The trusted transport MUST carry the exact request
 * identity captured at dispatch alongside its response; it must not recreate
 * that identity from current state on arrival. Persistence remains external. */
export function projectNativeStudyPage(snapshot:NativeProjection,value:unknown,request:NativeDownloadRequest,lease:NativeStudyLease):NativeProjection {
 validateProjection(snapshot,lease);
 if(!isRecord(request)||!exact(request,['owner','stateVersion','checkpoint','continuation'])||request.owner!==snapshot.owner||request.stateVersion!==snapshot.stateVersion||request.checkpoint!==snapshot.download.checkpoint||request.continuation!==snapshot.download.continuation)throw new StudySyncError('同步请求已过期，本机记录已保留',409);
 const page=parseNativeStudyPage(value,snapshot.owner);
 if(page.nextCursor && page.nextCursor===snapshot.download.continuation)throw new StudySyncError('同步游标未推进，本机记录已保留',422);
 // A projection must not alias mutable recordings, journal or ack arrays from
 // the caller. Snapshots are JSON-only, as required by the future store.
 const cloned=copy(snapshot),data:StudyData=cloned.data;
 const pendingProfiles=cloned.download.pendingProfiles;
 for(const change of page.changes){
  if(change.kind==='profile'){
   // Any remote settings/theme would be a visible product change. Preserve
   // local profile and retain distinct candidates for explicit future review.
   const profile=change.data as Profile;
   if(JSON.stringify(profile)!==JSON.stringify(data.profile)&&!pendingProfiles.some(old=>JSON.stringify(old)===JSON.stringify(profile))){if(pendingProfiles.length>=100)throw new StudySyncError('待确认的个人设置过多，本机记录已保留',507);pendingProfiles.push(copy(profile));}
  }else if(change.kind==='attempt'){
   const row=change.data as Attempt,index=data.attempts.findIndex(old=>old.id===row.id);
   if(index<0)data.attempts.push(row);else {if(immutableWire('attempt',data.attempts[index])!==immutableWire('attempt',row))throw new StudySyncError('同一答题标识内容不同，本机记录已保留',422);data.attempts[index]=row;}
  }else if(change.kind==='checkin'){
   const row=change.data as Checkin,index=data.checkins.findIndex(old=>old.id===row.id);
   if(index<0)data.checkins.push(row);else if(immutableWire('checkin',data.checkins[index])!==immutableWire('checkin',row))throw new StudySyncError('同一学习记录标识内容不同，本机记录已保留',422);
  }else if(change.kind==='questionMark')data.questionMarks=mergeMutable(data.questionMarks,change.data as QuestionMark,row=>row.qid);
  else data.resourceTasks=mergeMutable(data.resourceTasks,change.data as ResourceTask,row=>row.id);
 }
 current(lease,snapshot.owner);
 return {...cloned,stateVersion:cloned.stateVersion+1,data,download:{checkpoint:page.checkpoint??snapshot.download.checkpoint,continuation:page.nextCursor,pendingProfiles}};
}

/** Construct only the four permitted operations. No transport is performed. */
export function prepareNativeUpload(operation:NativePendingOperation,lease:NativeStudyLease):Promise<NativePreparedUpload> {
 return prepareUpload(operation,lease,false);
}

export function prepareNativePracticeUpload(operation:NativePendingOperation,lease:NativeStudyLease):Promise<NativePreparedUpload> {
 return prepareUpload(operation,lease,true);
}

async function prepareUpload(operation:NativePendingOperation,lease:NativeStudyLease,practice:boolean):Promise<NativePreparedUpload> {
 current(lease,operation?.owner);
 const before=JSON.stringify(operation),frozen=copy(operation);
 if(!uuidPattern.test(frozen.id)||!['attempt','checkin','questionMark','resourceTask'].includes(frozen.type)||!isRecord(frozen.data))throw invalid();
 const kind=frozen.type as WritableKind, data=frozen.data;
 if(practice){
  const keys=['id','owner','type','data'];
  if(kind==='attempt')keys.push('catalogVersion','firstAttemptId');
  if((kind!=='attempt'&&kind!=='checkin')||!exact(frozen,keys)||typeof data.id!=='string'||!uuidPattern.test(data.id)||
     !canonicalPracticeTime(data.createdAt)||
     (kind==='attempt'&&(typeof frozen.catalogVersion!=='string'||!practiceVersion.test(frozen.catalogVersion)||
       typeof data.qid!=='string'||data.qid.length>100))||(kind==='checkin'&&!validStudyDate(data.date)))throw invalid();
 }
 if(frozen.firstAttemptId!==undefined&&(kind!=='attempt'||typeof frozen.firstAttemptId!=='string'||!uuidPattern.test(frozen.firstAttemptId)))throw invalid();
 // Existing validators verify authored event fields, including their shape.
 // Server owns the attempt's correct/mode; they are omitted from wire data.
 let wireData:Record<string,unknown>;
 if(kind==='attempt'){
  if(!exact(data,practice?[...fields.attempt,...confidenceFields(data)]:fields.attempt))throw invalid();immutableWire('attempt',data as Attempt);
  const {id,qid,choice,createdAt,seconds}=data;
  if(frozen.firstAttemptId!==undefined&&((data.mode==='first')!==(frozen.firstAttemptId===id)))throw invalid();
  wireData={id,qid,choice,createdAt,seconds,...(frozen.firstAttemptId?{firstAttemptId:frozen.firstAttemptId}:{}),...(practice?{catalogVersion:frozen.catalogVersion}:{}),...(practice&&data.confidence!==undefined?{confidence:data.confidence,contentHash:data.contentHash}:{})};
 }else if(kind==='checkin'){
  if(!exact(data,fields.checkin))throw invalid();immutableWire('checkin',data as Checkin);wireData=data;
 }else{
  if(!exact(data,fields[kind]))throw invalid();
  const id=kind==='questionMark'?data.qid:data.id;
  parseStudySyncPage({syncProtocol:'pages-v1',schemaVersion:2,owner:frozen.owner,hasProfile:true,changes:[{revision:1,kind,id,data}],nextCursor:null,checkpoint:{version:1,owner:frozen.owner,epoch:'0'.repeat(32),revision:1}},frozen.owner);
  wireData=data;
 }
 const wire={id:frozen.id,owner:frozen.owner,type:kind,data:wireData};
 const bytes=new TextEncoder().encode(JSON.stringify(wire));if(bytes.byteLength>8192)throw invalid();
 const hash=await crypto.subtle.digest('SHA-256',bytes);
 current(lease,frozen.owner);
 if(JSON.stringify(operation)!==before)throw new StudySyncError('待上传记录已变化，本机记录已保留',409);
 const fingerprint=Array.from(new Uint8Array(hash),value=>value.toString(16).padStart(2,'0')).join('');
 return {...wire,fingerprint,wire};
}

/** Record a validated acknowledgement separately from the download cursor.
 * Never remove a pending journal entry here; future compaction must prove the
 * local durable snapshot covers it. The caller authenticates the response. */
export async function acknowledgeNativeUpload(snapshot:NativeProjection,sent:NativePreparedUpload,response:{status:number;body:unknown},lease:NativeStudyLease):Promise<NativeProjection> {
 validateProjection(snapshot,lease);current(lease,sent?.owner);
 // Capture all mutable inputs before yielding to WebCrypto. A local comparison
 // protects this call only; the real store still needs a transactional version
 // fence to cover external tabs/processes and the interval before commit.
 const beforeSnapshot=JSON.stringify(snapshot),beforeSent=JSON.stringify(sent),beforeResponse=JSON.stringify(response);
 const frozenSnapshot=copy(snapshot),frozenSent=copy(sent),frozenResponse=copy(response);
 if(frozenSent.owner!==frozenSnapshot.owner||!Number.isInteger(frozenResponse?.status)||frozenResponse.status<200||frozenResponse.status>=300||!isRecord(frozenResponse.body)||!exact(frozenResponse.body,['ok'])||frozenResponse.body.ok!==true)throw invalid();
 const operations=frozenSnapshot.pendingOperations.filter(row=>row.id===frozenSent.id&&row.owner===frozenSnapshot.owner);
 if(operations.length!==1||frozenSent.id!==frozenSent.wire?.id||frozenSent.owner!==frozenSent.wire?.owner||frozenSent.type!==frozenSent.wire?.type)throw new StudySyncError('待上传记录已变化，本机记录已保留',409);
 const expected=await prepareNativeUpload(operations[0],lease);
 const sentBytes=new TextEncoder().encode(JSON.stringify(frozenSent.wire));if(sentBytes.byteLength>8192)throw invalid();
 const sentHash=await crypto.subtle.digest('SHA-256',sentBytes);
 const fingerprint=Array.from(new Uint8Array(sentHash),value=>value.toString(16).padStart(2,'0')).join('');
 if(expected.fingerprint!==frozenSent.fingerprint||fingerprint!==frozenSent.fingerprint)throw new StudySyncError('待上传记录已变化，本机记录已保留',409);
 const priorRows=frozenSnapshot.uploadAcks.filter(row=>row.id===frozenSent.id);if(priorRows.length>1)throw invalid();const prior=priorRows[0];
 if(prior&&prior.fingerprint!==frozenSent.fingerprint)throw new StudySyncError('上传确认与本机记录冲突',409);
 current(lease,frozenSnapshot.owner);
 if(JSON.stringify(snapshot)!==beforeSnapshot||JSON.stringify(sent)!==beforeSent||JSON.stringify(response)!==beforeResponse)throw new StudySyncError('待上传记录已变化，本机记录已保留',409);
 return prior?frozenSnapshot:{...frozenSnapshot,stateVersion:frozenSnapshot.stateVersion+1,uploadAcks:[...frozenSnapshot.uploadAcks,{id:frozenSent.id,fingerprint:frozenSent.fingerprint}]};
}
