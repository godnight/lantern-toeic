// Build-scoped study operations share one trusted owner, request slot and drain.
import { webview } from '@kit.ArkWeb';
import http from '@ohos.net.http';
import deviceInfo from '@ohos.deviceInfo';
import { AUTH_API_ORIGIN } from '../auth/AuthConfiguration';
import { COOKIE_NAME, configuredOrigin, trustedFrame, utf8Length } from '../auth/AuthPolicy';
import { TrustedOwnerLease, TrustedOwnerProvider } from '../media/VerifiedOwnerLease';
import { SyncAuthGate } from './NativeSyncHost';

interface StudyData { id: string; qid?: string; choice?: number; correct?: boolean; mode?: string; firstAttemptId?: string; catalogVersion?: string; confidence?: string; contentHash?: string;
  createdAt: string; seconds?: number; date?: string; minutes?: number; load?: string; note?: string; }
interface StudyWire { id: string; owner: string; type: string; data: StudyData; }
interface RatingEvent { type: string; id: string; wordId: string; grade: string; createdAt: string; reviewId?: string; reviewHash?: string; }
interface RatingFact { commandId: string; rawRating: string; intent: string; event: RatingEvent; }
interface HandoffStep { stepId:string; attemptId:string; commandId:string; initialSeen:boolean; }
interface HandoffGroup {
  id:string; chainId:string; catalogVersion:string; questionIds:string[]; unitIds:string[]; steps:HandoffStep[];
  cursor:number; answered:number; startedAt:string; timezone:string; checkinId:string; settlementCommandId:string; label:string;
}
interface HandoffBody { owner:string; action:string; device:string; baseRevision:number; group?:HandoffGroup; groupId?:string; groupHash?:string; }
interface HandoffEntry { revision:number; claimedBy:string|null; group:HandoffGroup; claimFirsts?:HandoffAnchor[]; }
interface StudyRequest { id: string; action: string; owner: string; wire?: StudyWire; checkpoint?: string | null; continuation?: string | null;
  after?:string|null; transfer?:HandoffBody; fact?: RatingFact; cursor?: string | null; }
interface StudyChange { kind: string; id: string; data: StudyData; }
interface StudyResult { groups?:HandoffEntry[]; next?:string|null; groupId?:string; revision?:number; claimedBy?:string|null;
  id?: string; attempt?: StudyData; ok?: boolean; syncProtocol?: string; schemaVersion?: number; owner?: string; hasProfile?: boolean;
  profilePolicy?: string; changes?: StudyChange[]; nextCursor?: string | null; checkpoint?: string | null; fact?: RatingFact; facts?: RatingFact[]; }
interface Failure { code: string; }
interface HandoffAnchor { qid:string; firstAttemptId:string; }
interface HandoffFirstConflict extends Failure {
  owner:string; groupId:string; device:string; baseRevision:number; groupHash:string; conflicts:HandoffAnchor[];
}
interface Reply { id: string; status: number; body: StudyResult | Failure; }
interface Operation { input: StudyRequest; lease: TrustedOwnerLease; generation: number; cancelled: boolean; wordRating: boolean; }

enum StudyChannel { Practice, WordRating, Group }

const LIMIT: number = 262144;
const PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":""}],' +
  '"methodList":[{"methodName":"request","urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":""}]},' +
  '{"methodName":"cancel","urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":""}]},' +
  '{"methodName":"drain","urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":""}]}]}}';
function exact(value: Object, names: string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && Object.keys(value).every((key: string) => names.includes(key));
}
function uuid(value: string | undefined): boolean {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function owner(value: string | undefined): boolean {
  return typeof value === 'string' && /^usr_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function token(value: string | null | undefined): boolean {
  return value === null || typeof value === 'string' && /^n1\.[A-Za-z0-9_-]{2086}$/.test(value);
}
function stamp(value: string): boolean {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
}
function dataValid(kind: string, data: StudyData, outgoing: boolean, practice: boolean): boolean {
  if (!data || !uuid(data.id)) return false;
  // Hosted check-ins may carry a valid ISO timestamp with an offset or without
  // milliseconds. Keep the original timestamp returned by the shared feed.
  const priorCheckin: boolean = practice && !outgoing && kind === 'checkin';
  if (priorCheckin) {
    if (typeof data.createdAt !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(data.createdAt) ||
        !Number.isFinite(Date.parse(data.createdAt))) return false;
  } else if (!stamp(data.createdAt)) return false;
  if (kind === 'attempt') {
    const fields: string[] = ['id','qid','choice','createdAt','seconds'];
    if (!outgoing) fields.push('correct','mode');
    if (practice) {
      if (new Date(data.createdAt).toISOString() !== data.createdAt ||
          !uuid(data.firstAttemptId) || typeof data.catalogVersion !== 'string' ||
          !/^practice-v1:[a-f0-9]{64}$/.test(data.catalogVersion) ||
          (!outgoing && (data.mode === 'first') !== (data.firstAttemptId === data.id))) return false;
      fields.push('firstAttemptId','catalogVersion');
      if (data.confidence !== undefined || data.contentHash !== undefined) {
        if ((data.confidence !== 'certain' && data.confidence !== 'uncertain') ||
            typeof data.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(data.contentHash)) return false;
        fields.push('confidence','contentHash');
      }
    } else if (outgoing && data.firstAttemptId !== undefined) fields.push('firstAttemptId');
    return exact(data,fields) && typeof data.qid === 'string' && data.qid.length > 0 && data.qid.length <= 100 &&
      (!outgoing || data.firstAttemptId === undefined || uuid(data.firstAttemptId)) &&
      Number.isInteger(data.choice) && (data.choice as number) >= 0 && (data.choice as number) <= 3 &&
      Number.isInteger(data.seconds) && (data.seconds as number) >= 0 && (data.seconds as number) <= 7200 &&
      (outgoing || typeof data.correct === 'boolean' && ['first','review'].includes(data.mode as string));
  }
  if (kind === 'checkin') return exact(data,['id','date','minutes','load','note','createdAt']) &&
    typeof data.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(data.date) &&
    Number.isInteger(data.minutes) && (data.minutes as number) >= 1 && (data.minutes as number) <= 240 &&
    ['轻','刚好','重'].includes(data.load as string) && typeof data.note === 'string' && data.note.length <= 1000;
  return false;
}
function identifier(value:string|undefined):boolean {
  return typeof value==='string' && value.length>0 && value.length<=250 && !/[\u0000-\u001f]/.test(value);
}
function groupIdentifier(value:string|undefined):boolean {
  return typeof value==='string' && value.startsWith('practice:') && identifier(value);
}
function handoffGroup(g:HandoffGroup):boolean {
  if (!g || !exact(g,['id','chainId','catalogVersion','questionIds','unitIds','steps','cursor','answered','startedAt','timezone','checkinId','settlementCommandId','label']) ||
      !groupIdentifier(g.id) || !identifier(g.chainId) || typeof g.catalogVersion!=='string' || !/^practice-v1:[a-f0-9]{64}$/.test(g.catalogVersion) ||
      !uuid(g.checkinId) || !identifier(g.settlementCommandId) || !g.settlementCommandId.startsWith('practice-settlement:') ||
      !identifier(g.label) || !identifier(g.timezone) || !stamp(g.startedAt) ||
      !Array.isArray(g.questionIds) || g.questionIds.length===0 || g.questionIds.length>200 || !g.questionIds.every((q:string)=>identifier(q)) ||
      new Set<string>(g.questionIds).size!==g.questionIds.length ||
      !Array.isArray(g.unitIds) || g.unitIds.length===0 || g.unitIds.length>g.questionIds.length || !g.unitIds.every((u:string)=>identifier(u)) ||
      new Set<string>(g.unitIds).size!==g.unitIds.length ||
      !Number.isInteger(g.cursor) || g.cursor<0 || g.cursor>g.questionIds.length ||
      !Number.isInteger(g.answered) || (g.answered!==g.cursor && g.answered!==g.cursor+1) || (g.answered>=g.questionIds.length && !(g.cursor===g.questionIds.length && g.answered===g.cursor)) ||
      !Array.isArray(g.steps) || g.steps.length!==g.questionIds.length) return false;
  return g.steps.every((s:HandoffStep)=>s && exact(s,['stepId','attemptId','commandId','initialSeen']) &&
    identifier(s.stepId) && uuid(s.attemptId) && identifier(s.commandId) && s.commandId.startsWith('practice-answer:') && typeof s.initialSeen==='boolean');
}
function parseHandoff(raw:string):StudyRequest|undefined {
  if (typeof raw!=='string' || utf8Length(raw)>132096) return undefined;
  let input:StudyRequest;
  try { input=JSON.parse(raw) as StudyRequest; } catch { return undefined; }
  if (!input || !uuid(input.id) || !owner(input.owner)) return undefined;
  if (input.action==='group-list' && exact(input,['id','owner','action','after']) && (input.after===null || groupIdentifier(input.after))) return input;
  const body:HandoffBody|undefined=input.transfer;
  if (input.action!=='group-write' || !exact(input,['id','owner','action','transfer']) || !body || body.owner!==input.owner || !uuid(body.device) ||
      !Number.isSafeInteger(body.baseRevision) || body.baseRevision<0 || utf8Length(JSON.stringify(body))>131072) return undefined;
  if (body.action==='offer' && exact(body,['owner','action','device','baseRevision','group']) && body.group && handoffGroup(body.group)) return input;
  if (body.action==='claim' && groupIdentifier(body.groupId) && (exact(body,['owner','action','device','baseRevision','groupId']) ||
      exact(body,['owner','action','device','baseRevision','groupId','groupHash']) && typeof body.groupHash==='string' && /^[0-9a-f]{64}$/.test(body.groupHash))) return input;
  return undefined;
}
function handoffResult(input:StudyRequest,result:StudyResult):boolean {
  if (!result || result.owner!==input.owner) return false;
  if (input.action==='group-list') {
    const entries:HandoffEntry[]|undefined=result.groups;
    if (!exact(result,['owner','groups','next']) || !entries || !Array.isArray(entries) || entries.length>16 ||
        !entries.every((row:HandoffEntry)=>row && Number.isSafeInteger(row.revision) && row.revision>0 && (row.claimedBy===null || uuid(row.claimedBy)) && handoffGroup(row.group) &&
          (exact(row,['revision','claimedBy','group']) || row.claimedBy===null && exact(row,['revision','claimedBy','group','claimFirsts']) && validHandoffAnchors(row.group,row.claimFirsts)))) return false;
    return result.next===null || entries.length>0 && result.next===entries[entries.length-1].group.id;
  }
  const body:HandoffBody|undefined=input.transfer;
  if (!body || !exact(result,['ok','owner','revision','groupId','claimedBy']) || result.ok!==true || result.revision!==body.baseRevision+1) return false;
  return body.action==='offer' ? result.groupId===body.group?.id && result.claimedBy===null : result.groupId===body.groupId && result.claimedBy===body.device;
}
function handoffFirstConflict(input:StudyRequest,proof:HandoffFirstConflict):boolean {
  const body:HandoffBody|undefined=input.transfer, group:HandoffGroup|undefined=body?.group;
  if(input.action!=='group-write' || !body || body.action!=='offer' || !group || !proof ||
      !exact(proof,['code','owner','groupId','device','baseRevision','groupHash','conflicts']) ||
      proof.code!=='group-offer-first-conflict' || proof.owner!==input.owner || proof.groupId!==group.id ||
      proof.device!==body.device || proof.baseRevision!==body.baseRevision || typeof proof.groupHash!=='string' ||
      !/^[0-9a-f]{64}$/.test(proof.groupHash))return false;
  return validHandoffAnchors(group,proof.conflicts);
}
function validHandoffAnchors(group:HandoffGroup,anchors:HandoffAnchor[]|undefined):boolean {
  if(!Array.isArray(anchors)||!anchors.length||anchors.length>group.steps.length-group.answered)return false;
  const ids:Set<string>=new Set<string>(group.steps.map((s:HandoffStep)=>s.attemptId));
  let previous:number=group.answered-1;
  for(const anchor of anchors){
    if(!anchor || !exact(anchor,['qid','firstAttemptId']) || !uuid(anchor.firstAttemptId) || ids.has(anchor.firstAttemptId))return false;
    const index:number=group.questionIds.indexOf(anchor.qid);
    if(index<=previous || group.steps[index].initialSeen)return false;
    previous=index;ids.add(anchor.firstAttemptId);
  }
  return true;
}
function isHandoff(input:StudyRequest):boolean { return input.action==='group-write' || input.action==='group-list'; }

function readReplyText(response: http.HttpResponse, limit: number = LIMIT): string {
  if (typeof response.result!=='string' || utf8Length(response.result)>limit) throw new Error('unavailable');
  const replyHeaders: Record<string,string | string[]>=response.header as Record<string,string | string[]>;
  if (!replyHeaders || Object.keys(replyHeaders).length>64) throw new Error('unavailable');
  let contentType: boolean=false;
  for (const name of Object.keys(replyHeaders)) {
    if (name.toLowerCase()==='set-cookie') throw new Error('unavailable');
    if (name.toLowerCase()==='content-type') {
      const value: string | string[]=replyHeaders[name];
      if (typeof value!=='string' || value.split(';')[0].trim().toLowerCase()!=='application/json') throw new Error('unavailable');
      contentType=true;
    }
  }
  if (!contentType) throw new Error('unavailable');
  return response.result;
}
function ratingUuid(value: string | undefined): boolean {
  return uuid(value) && (value as string)[14] === '4' && value === (value as string).toLowerCase();
}
function ratingCursor(value: string | null | undefined): boolean {
  return value === null || typeof value === 'string' && /^[1-9]\d{0,15}\.[1-9]\d{0,15}\.[A-Za-z0-9_-]{43}$/.test(value);
}
function ratingFactValid(fact: RatingFact | undefined): boolean {
  if (!fact || !exact(fact,['commandId','rawRating','intent','event']) ||
      typeof fact.commandId !== 'string' || !fact.commandId.startsWith('vocab:command:') ||
      !ratingUuid(fact.commandId.slice('vocab:command:'.length)) ||
      !['new','due-review','manual-review','reinforcement'].includes(fact.intent) ||
      !['known','fuzzy','forgotten'].includes(fact.rawRating)) return false;
  const e: RatingEvent = fact.event;
  if (!e || !ratingUuid(e.id) || typeof e.wordId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(e.wordId) ||
      !stamp(e.createdAt) || new Date(e.createdAt).toISOString() !== e.createdAt) return false;
  const fields: string[] = ['id','type','wordId','createdAt','grade'];
  if (e.type === 'review') return exact(e,fields) && e.grade === (fact.rawRating === 'known' ? 'remembered' : 'again');
  return e.type === 'review-correction' && exact(e,fields.concat(['reviewId','reviewHash'])) &&
    e.grade === 'again' && fact.rawRating === 'known' && ratingUuid(e.reviewId) && e.reviewId !== e.id &&
    typeof e.reviewHash === 'string' && /^[0-9a-f]{64}$/.test(e.reviewHash);
}
function ratingReplyValid(input: StudyRequest, result: StudyResult): boolean {
  if (!result || result.owner !== input.owner) return false;
  if (input.action === 'pull') return exact(result,['owner','facts','nextCursor']) && Array.isArray(result.facts) &&
    result.facts.length <= 64 && ratingCursor(result.nextCursor) && (!result.nextCursor || result.facts.length===64) &&
    result.facts.every((f: RatingFact) => ratingFactValid(f));
  const actual: RatingFact | undefined=result.fact, sent: RatingFact | undefined=input.fact;
  if (!exact(result,['ok','owner','fact']) || result.ok!==true || !actual || !sent || !ratingFactValid(actual)) return false;
  return actual.commandId===sent.commandId && actual.rawRating===sent.rawRating && actual.intent===sent.intent &&
    actual.event.id===sent.event.id && actual.event.type===sent.event.type && actual.event.wordId===sent.event.wordId &&
    actual.event.grade===sent.event.grade && actual.event.createdAt===sent.event.createdAt &&
    actual.event.reviewId===sent.event.reviewId && actual.event.reviewHash===sent.event.reviewHash;
}
function parse(raw: string, practice: boolean, wordRating: boolean): StudyRequest | undefined {
  if (typeof raw !== 'string' || utf8Length(raw) > 12288) return undefined;
  let input: StudyRequest;
  try { input = JSON.parse(raw) as StudyRequest; } catch { return undefined; }
  if (!input || !uuid(input.id) || !owner(input.owner)) return undefined;
  if (wordRating) {
    if (input.action==='upload' && exact(input,['id','action','owner','fact']) && ratingFactValid(input.fact)) return input;
    if (input.action==='pull' && exact(input,['id','action','owner','cursor']) && ratingCursor(input.cursor)) return input;
    return undefined;
  }
  if (input.action === 'upload' && exact(input,['id','action','owner','wire'])) {
    const wire: StudyWire | undefined = input.wire;
    if (!wire || !exact(wire,['id','owner','type','data']) || !uuid(wire.id) || wire.owner !== input.owner ||
      !dataValid(wire.type,wire.data,true,practice) || utf8Length(JSON.stringify(wire)) > 8192) return undefined;
    return input;
  }
  if (input.action === 'pull' && exact(input,['id','action','owner','checkpoint','continuation']) &&
    token(input.checkpoint) && token(input.continuation) && !(input.checkpoint && input.continuation)) return input;
  return undefined;
}
function responseValid(input: StudyRequest, result: StudyResult, practice: boolean): boolean {
  if (!result) return false;
  if (input.action === 'upload') {
    const wire: StudyWire | undefined = input.wire;
    if (!practice || wire?.type !== 'attempt') return exact(result,['ok']) && result.ok === true;
    const attempt: StudyData | undefined = result.attempt;
    if (!exact(result,['ok','id','owner','attempt']) || result.ok !== true || result.id !== wire.id ||
        result.owner !== input.owner || !attempt || !dataValid('attempt',attempt,false,true)) return false;
    const sent: StudyData = wire.data;
    return attempt.id === sent.id && attempt.qid === sent.qid && attempt.choice === sent.choice &&
      attempt.createdAt === sent.createdAt && attempt.seconds === sent.seconds &&
      attempt.firstAttemptId === sent.firstAttemptId && attempt.catalogVersion === sent.catalogVersion &&
      attempt.confidence === sent.confidence && attempt.contentHash === sent.contentHash;
  }
  if (!exact(result,['syncProtocol','schemaVersion','owner','hasProfile','profilePolicy','changes','nextCursor','checkpoint']) ||
    result.syncProtocol !== (practice ? 'native-practice-v2' : 'native-m2a-v1') || result.schemaVersion !== 2 || result.owner !== input.owner ||
    result.hasProfile !== false || result.profilePolicy !== 'preserve-local-when-absent' ||
    !Array.isArray(result.changes) || result.changes.length > 100 || !token(result.nextCursor) || !token(result.checkpoint) ||
    Boolean(result.nextCursor) === Boolean(result.checkpoint)) return false;
  for (const change of result.changes) {
    if (!exact(change,['kind','id','data']) || !dataValid(change.kind,change.data,false,practice) || change.id !== change.data.id) return false;
  }
  return true;
}

export class NativeStudySyncHost {
  private controller: webview.WebviewController;
  private active: () => boolean;
  private provider: TrustedOwnerProvider;
  private gate: SyncAuthGate;
  private enabled: boolean;
  private checkinOnly: boolean;
  private practiceOnly: boolean;
  private wordRating: boolean;
  private groupEnabled: boolean;
  private attached: boolean = false;
  private disposed: boolean = false;
  private generation: number = 0;
  private operation: Operation | undefined = undefined;
  private network: http.HttpRequest | undefined = undefined;
  private unsubscribe: () => void;
  private seen: Set<string> = new Set<string>();
  private drainWaiters: string[] = [];
  private draining: boolean = true;
  constructor(controller: webview.WebviewController, active: () => boolean, provider: TrustedOwnerProvider,
    gate: SyncAuthGate, enabled: boolean = false, checkinOnly: boolean = false, practiceOnly: boolean = false, wordRating: boolean = false, groupEnabled: boolean = false) {
    this.wordRating = wordRating;
    this.checkinOnly = checkinOnly;
    this.practiceOnly = practiceOnly;
    this.groupEnabled = groupEnabled && practiceOnly;
    this.controller=controller; this.active=active; this.provider=provider; this.gate=gate; this.enabled=enabled;
    this.unsubscribe=provider.subscribe(() => this.invalidate());
  }
  attach(): boolean {
    if (this.disposed || !this.enabled || (this.checkinOnly && this.practiceOnly) || (this.wordRating && !this.practiceOnly) || !configuredOrigin(AUTH_API_ORIGIN) || deviceInfo.sdkApiVersion < 23 ||
      !canIUse('SystemCapability.Communication.NetStack')) return false;
    try {
      const method: string = this.practiceOnly ? 'requestPractice' : this.checkinOnly ? 'requestCheckin' : 'request';
      let permission: string = PERMISSION.replace('"methodName":"request"', '"methodName":"'+method+'"');
      const methods: string[] = [method,'cancel','drain'];
      if (this.wordRating) {
        const extra: string = '{"methodName":"requestWordRating","urlPermissionList":[{"scheme":"https","host":"lantern.local","port":"","path":""}]},';
        permission = permission.replace('"methodList":[','"methodList":['+extra);
        methods.push('requestWordRating');
      }
      if (this.groupEnabled) {
        methods.push('requestGroup');
        permission=permission.replace(',"methodList":[', ',"methodList":[{"methodName":"requestGroup","urlPermissionList":[{"scheme":"https","host":"lantern.local","port":"","path":""}]},');
      }
      this.controller.registerJavaScriptProxy(this,'LanternStudySyncHost',methods,[],permission);
      this.attached=true;
      return true;
    }
    catch { return false; }
  }
  private live(generation: number): boolean {
    if (this.disposed || !this.attached || !this.active() || generation !== this.generation) return false;
    try { return trustedFrame(this.controller.getUrl()); } catch { return false; }
  }
  private caller(): boolean {
    try { return trustedFrame(this.controller.getLastJavascriptProxyCallingFrameUrl()) && this.live(this.generation); } catch { return false; }
  }
  private current(op: Operation): boolean {
    if (op.cancelled || this.operation !== op || !this.live(op.generation)) return false;
    const lease: TrustedOwnerLease | undefined=this.provider.snapshot();
    return lease !== undefined && lease.uid===op.lease.uid && lease.authEpoch===op.lease.authEpoch &&
      lease.expiresAtUptimeMs===op.lease.expiresAtUptimeMs;
  }
  requestCheckin(raw: string): void {
    if (this.checkinOnly) this.acceptRequest(raw);
  }
  requestWordRating(raw: string): void {
    if (this.wordRating && this.practiceOnly) this.acceptRequest(raw, StudyChannel.WordRating);
  }
  requestPractice(raw: string): void {
    if (this.practiceOnly) this.acceptRequest(raw);
  }
  request(raw: string): void {
    if (!this.checkinOnly && !this.practiceOnly) this.acceptRequest(raw);
  }
  requestGroup(raw: string): void {
    if (this.groupEnabled) this.acceptRequest(raw, StudyChannel.Group);
  }
  private acceptRequest(raw: string, channel: StudyChannel = StudyChannel.Practice): void {
    if (!this.caller()) return;
    const wordRating: boolean=channel===StudyChannel.WordRating;
    const input: StudyRequest | undefined=channel===StudyChannel.Group ? parseHandoff(raw) : parse(raw,this.practiceOnly,wordRating);
    const lease: TrustedOwnerLease | undefined=this.provider.snapshot();
    if (!input || !lease || input.owner!==lease.uid || this.seen.has(input.id)) return;
    if (this.checkinOnly && input.action==='upload' && input.wire?.type!=='checkin') {
      this.send(input,403,{code:'unavailable'},this.generation);
      return;
    }
    if (this.seen.size>=4096) { this.send(input,503,{code:'request_limit'},this.generation); return; }
    this.seen.add(input.id);
    if (this.draining || this.operation !== undefined) { this.send(input,503,{code:'busy'},this.generation);return; }
    const op: Operation={input:input,lease:lease,generation:this.generation,cancelled:false,wordRating:wordRating};
    this.operation=op;this.perform(op).catch(() => {});
  }
  cancel(raw: string): void {
    if (!this.caller() || !uuid(raw)) return;
    if (this.operation?.input.id===raw) { this.operation.cancelled=true;try { this.network?.destroy(); } catch {} }
  }
  drain(raw: string): void {
    if (!this.caller() || !uuid(raw) || this.drainWaiters.length>=16 || this.drainWaiters.includes(raw)) return;
    this.draining=true;
    if (this.operation===undefined) { this.replyDrain(raw);return; }
    this.drainWaiters.push(raw);
  }
  // Native-only; the lifecycle observer resumes both bridges together.
  canResume(ownerId: string): boolean {
    const lease: TrustedOwnerLease | undefined=this.provider.snapshot();
    return this.live(this.generation) && this.operation===undefined && lease!==undefined && lease.uid===ownerId;
  }
  resumeForOwner(ownerId: string): boolean {
    if (!this.canResume(ownerId)) return false;
    this.draining=false;
    return true;
  }
  freeze(): void { this.draining=true; }
  private replyDrain(id: string): void {
    if (!this.live(this.generation)) return;
    const message: string=JSON.stringify({id:id,source:'study'}).replace(/</g,'\\u003c');
    try { this.controller.runJavaScript('(function(){if(typeof window.__lanternSyncDrainReceive==="function")window.__lanternSyncDrainReceive('+message+');})()').catch(() => {}); } catch {}
  }
  private flushDrains(): void {
    const waiting: string[]=this.drainWaiters;this.drainWaiters=[];
    waiting.forEach((id: string)=>this.replyDrain(id));
  }
  invalidate(): void {
    this.drainWaiters=[];
    this.draining=true;
    this.generation++;if (this.operation) this.operation.cancelled=true;
    try { this.network?.destroy(); } catch {} this.seen.clear();
  }
  dispose(): void {
    this.invalidate();this.disposed=true;this.unsubscribe();this.attached=false;
    try { this.controller.deleteJavaScriptRegister('LanternStudySyncHost'); } catch {}
  }
  private send(input: StudyRequest,status: number,body: StudyResult | Failure,generation: number): void {
    if (!this.live(generation)) return;
    const reply: Reply={id:input.id,status:status,body:body};
    const safe: string=JSON.stringify(reply).replace(/</g,'\\u003c');
    const callback:string=isHandoff(input) ?
      '__lanternPracticeGroupReceive' : '__lanternStudySyncReceive';
    try { this.controller.runJavaScript('(function(){if(typeof window.'+callback+'==="function")window.'+callback+'('+safe+');})()').catch(() => {}); } catch {}
  }
  private async perform(op: Operation): Promise<void> {
    let networkStarted: boolean=false, responseReceived: boolean=false;
    try {
      await this.gate.withSession(op.lease,async (secret: string, requireOnlineProof: () => Promise<void>): Promise<void> => {
        if (!this.current(op) || !/^[a-f0-9]{64}$/.test(secret)) throw new Error('unavailable');
        const input: StudyRequest=op.input, group: boolean=isHandoff(input), upload: boolean=input.action==='upload' || input.action==='group-write';
        const limit:number=group?1048576:LIMIT;
        let path: string='/api/study';
        if (op.wordRating) path='/api/vocabulary?sync=word-card-v1';
        else if (group) path+='?sync=practice-group-v1';
        else if (this.practiceOnly) path+='?sync=native-practice-v2';
        else if (!upload) path+='?sync=native-m2a-v1';
        if (!upload) {
          if (op.wordRating && input.cursor) path+='&cursor='+input.cursor;
          else if (group && input.after) path+='&after='+encodeURIComponent(input.after);
          else if (input.continuation) path+='&cursor='+input.continuation;
          else if (input.checkpoint) path+='&checkpoint='+input.checkpoint;
        }
        const headers: Record<string,string>={'Accept':'application/json','Origin':AUTH_API_ORIGIN,
          'Cookie':COOKIE_NAME+'='+secret,'X-Lantern-Owner':op.lease.uid};
        if (upload) headers['Content-Type']='application/json';
        const request: http.HttpRequest=http.createHttp();this.network=request;
        const options: http.HttpRequestOptions={method:upload?http.RequestMethod.POST:http.RequestMethod.GET,
          header:headers,usingCache:false,expectDataType:http.HttpDataType.STRING,connectTimeout:10000,
          readTimeout:10000,maxLimit:limit,maxRedirects:0};
        if (upload) {
          if (op.wordRating) options.extraData=JSON.stringify({owner:input.owner,fact:input.fact});
          else options.extraData=JSON.stringify(group?input.transfer:input.wire);
        }
        try {
          networkStarted=true;
          const response: http.HttpResponse=await request.request(AUTH_API_ORIGIN+path,options);
          responseReceived=true;
          if (!this.current(op)) throw new Error('unavailable');
          if (response.responseCode===401 || response.responseCode===403) {
            if (op.wordRating) await requireOnlineProof();
            if (this.current(op)) this.send(input,401,{code:'unauthenticated'},op.generation);
            return;
          }
          if (op.wordRating && (response.responseCode===409 || response.responseCode===422)) {
            const failure: Failure=JSON.parse(readReplyText(response)) as Failure;
            if (!failure || !exact(failure,['code'])) throw new Error('unavailable');
            const allowed: boolean=response.responseCode===422 ? upload && failure.code==='invalid-word-fact' :
              failure.code==='owner-mismatch' || upload && ['review-required','event-payload-conflict'].includes(failure.code);
            if (!allowed) throw new Error('unavailable');
            if (failure.code==='owner-mismatch') await requireOnlineProof();
            if (this.current(op)) this.send(input,response.responseCode,{code:failure.code},op.generation);
            return;
          }
          const practiceQuestionError: boolean=this.practiceOnly && input.wire?.type==='attempt' && response.responseCode===422;
          if (response.responseCode===409 || practiceQuestionError) {
            let code: string='conflict';
            const conflictHeaders: Record<string,string | string[]>=response.header as Record<string,string | string[]>;
            if (upload && conflictHeaders && Object.keys(conflictHeaders).length<=64 && typeof response.result==='string' && utf8Length(response.result)<=LIMIT) {
              let json: boolean=false, cookie: boolean=false, waiting: boolean=false;
              for (const name of Object.keys(conflictHeaders)) {
                if (name.toLowerCase()==='set-cookie') cookie=true;
                if (name.toLowerCase()==='x-lantern-conflict' && conflictHeaders[name]==='attempt-order') waiting=true;
                if (name.toLowerCase()==='content-type') { const v: string | string[]=conflictHeaders[name];json=typeof v==='string'&&v.split(';')[0].trim().toLowerCase()==='application/json'; }
              }
              if (json && !cookie) try { const body: Failure=JSON.parse(response.result) as Failure;
                if (group && response.responseCode===409 && handoffFirstConflict(input,body as HandoffFirstConflict)) {
                  this.send(input,409,body,op.generation); return;
                }
                if (body && exact(body,['code'])) {
                  if (practiceQuestionError && body.code==='unsupported-practice-question') code='event_conflict';
                  if (!practiceQuestionError && body.code==='event-payload-conflict') code='event_conflict';
                  if (!practiceQuestionError && body.code==='attempt-order-unproven') {
                    code=this.practiceOnly && waiting?'attempt_waiting':'event_conflict';
                  }
                }
              } catch {}
            }
            if (practiceQuestionError && code!=='event_conflict') throw new Error('unavailable');
            this.send(input,409,{code:code},op.generation); return;
          }
          if ([408,429,500,502,503,504].includes(response.responseCode)) { this.send(input,503,{code:'unavailable'},op.generation); return; }
          if (response.responseCode!==200) throw new Error('unavailable');
          const result: StudyResult=JSON.parse(readReplyText(response,limit)) as StudyResult;
          let valid: boolean;
          if (group) valid=handoffResult(input,result);
          else if (op.wordRating) valid=ratingReplyValid(input,result);
          else valid=responseValid(input,result,this.practiceOnly);
          if (!valid || !this.current(op)) throw new Error('unavailable');
          // Preserve the authenticated page cursor even when the page contains
          // only older attempts. The narrow client owns its own checkpoint.
          if (this.checkinOnly && !upload && result.changes) {
            result.changes=result.changes.filter((change: StudyChange)=>change.kind==='checkin');
          }
          this.send(input,200,result,op.generation);
        } finally { try { request.destroy(); } catch {} if (this.network===request) this.network=undefined; }
      });
    } catch { if (this.current(op)) this.send(op.input,503,{code:networkStarted&&!responseReceived?'unavailable':'rejected'},op.generation); }
    finally { if (this.operation===op) { this.operation=undefined;this.flushDrains(); } }
  }
}
