import {canonicalStudyEvent} from '../study-journal';
import {parseVersionedPracticeAttempt, type VersionedPracticeAttempt} from '../native-study-m2a';
import {validStudyDate, type Attempt, type Checkin, type StudyData} from '../study-model';
import {readBaseStudySnapshot, readLocalStudyOperations, type StudyStorage} from '../study-local-snapshot';

export type CheckinProgress = Readonly<{checkpoint: string | null; continuation: string | null}>;
type Projection = CheckinProgress & {version: 1; owner: string; checkins: Checkin[]};
const progressSuffix = ':native-checkin-progress-v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const cursor = /^n1\.[A-Za-z0-9_-]{2086}$/;

function accountKey(owner: string): string {
  if (!owner.startsWith('usr_') || !uuid.test(owner.slice(4))) throw Error('打卡同步需要已核实的账号');
  return 'lantern-v1-' + owner;
}

function validProgress(value: CheckinProgress): boolean {
  return (value.checkpoint === null && typeof value.continuation === 'string' && cursor.test(value.continuation)) ||
    (value.continuation === null && typeof value.checkpoint === 'string' && cursor.test(value.checkpoint));
}

function checkinBytes(row: Checkin): string {
  if (!row || Object.keys(row).sort().join(',') !== 'createdAt,date,id,load,minutes,note' ||
      !uuid.test(row.id) || !validStudyDate(row.date)) throw Error('收到的打卡记录格式无效');
  return canonicalStudyEvent('checkin', row);
}

function readProjection(bytes: string | null, owner: string): Projection {
  if (bytes === null) return {version: 1, owner, checkpoint: null, continuation: null, checkins: []};
  const value = JSON.parse(bytes) as Projection;
  if (!value || value.version !== 1 || value.owner !== owner || !validProgress(value) || !Array.isArray(value.checkins)) {
    throw Error('打卡同步记录无法读取，已保留原数据');
  }
  const ids = new Set<string>();
  for (const row of value.checkins) {
    checkinBytes(row);
    if (ids.has(row.id)) throw Error('已保存的打卡记录标识重复');
    ids.add(row.id);
  }
  return value;
}

function mergeRows(base: readonly Checkin[], incoming: readonly Checkin[]): Checkin[] {
  const rows = new Map(base.map(row => [row.id, row]));
  for (const row of incoming) {
    const bytes = checkinBytes(row);
    const existing = rows.get(row.id);
    if (!existing) rows.set(row.id, row);
    else if (canonicalStudyEvent('checkin', existing) !== bytes) throw Error('同一打卡标识的内容不同，已保留原记录');
  }
  return [...rows.values()];
}

/** Both the learning UI and the uploader see the same local facts. Imported
 * checkins have no outbound operation and therefore never echo to the server. */
export function readStudySnapshot(storage: StudyStorage, key: string, owner: string | null, primaryBytes?: string | null): StudyData {
  const data = readBaseStudySnapshot(storage, key, owner, primaryBytes);
  if (!owner) return data;
  const bytes = storage.getItem(key + progressSuffix);
  if (bytes !== null) data.checkins = mergeRows(data.checkins, readProjection(bytes, owner).checkins);
  for (const suffix of [legacyPracticeSuffix, practiceSuffix]) {
    const practice = storage.getItem(key + suffix);
    if (practice === null) continue;
    const projection = readPracticeProjection(practice, owner);
    data.attempts = mergeAttemptFacts(data.attempts, projection.attempts);
    data.checkins = mergeRows(data.checkins, projection.checkins);
  }
  return data;
}

export function readLocalCheckin(storage: StudyStorage, owner: string, factId: string): Checkin | undefined {
  return readStudySnapshot(storage, accountKey(owner), owner).checkins.find(row => row.id === factId);
}

export function readCheckinProgress(storage: StudyStorage, owner: string): CheckinProgress {
  const {checkpoint, continuation} = readProjection(storage.getItem(accountKey(owner) + progressSuffix), owner);
  return {checkpoint, continuation};
}

/** The caller holds this owner's Web Lock. One storage write commits the page
 * and its checkin-only cursor together, including when the page has no checkins. */
export function applyCheckinPage(storage: StudyStorage, owner: string, changes: readonly Checkin[],
    previous: CheckinProgress, next: CheckinProgress): boolean {
  const key = accountKey(owner);
  const projection = readProjection(storage.getItem(key + progressSuffix), owner);
  if (projection.checkpoint !== previous.checkpoint || projection.continuation !== previous.continuation) {
    throw Error('打卡同步进度已变更，请重新读取');
  }
  if (!validProgress(next)) throw Error('收到的打卡同步游标无效');
  const local = readBaseStudySnapshot(storage, key, owner);
  const current = mergeRows(local.checkins, projection.checkins);
  const merged = mergeRows(current, changes);
  const received = mergeRows(projection.checkins, changes);
  storage.setItem(key + progressSuffix, JSON.stringify({version: 1, owner, ...next, checkins: received}));
  return current.length !== merged.length;
}

type PracticeProjection = CheckinProgress & {version: 1; owner: string; checkins: Checkin[]; attempts: VersionedPracticeAttempt[]};
const legacyPracticeSuffix = ':native-practice-progress-v1';
const practiceSuffix = ':native-practice-progress-v2';

function gradeIdentity(row: VersionedPracticeAttempt): string {
  parseVersionedPracticeAttempt(row);
  return JSON.stringify([row.catalogVersion, row.firstAttemptId, canonicalStudyEvent('attempt', row)]);
}

function readPracticeProjection(bytes: string | null, owner: string): PracticeProjection {
  if (bytes === null) return {version: 1, owner, checkpoint: null, continuation: null, checkins: [], attempts: []};
  const value = JSON.parse(bytes) as PracticeProjection;
  if (!value || value.version !== 1 || value.owner !== owner || !Array.isArray(value.attempts) || !Array.isArray(value.checkins) ||
      !(validProgress(value) || (value.checkpoint === null && value.continuation === null))) throw Error('练习同步记录无法读取，已保留原数据');
  for (const row of value.attempts) parseVersionedPracticeAttempt(row);
  for (const row of value.checkins) checkinBytes(row);
  if (new Set(value.attempts.map(a => a.id)).size !== value.attempts.length ||
      new Set(value.checkins.map(c => c.id)).size !== value.checkins.length) throw Error('练习同步事件标识重复');
  return value;
}

function mergeAttemptFacts(base: readonly Attempt[], incoming: readonly VersionedPracticeAttempt[]): Attempt[] {
  const rows = new Map(base.map(row => [row.id, row]));
  const firstByQuestion = new Map(base.filter(row => row.mode === 'first').map(row => [row.qid, row.id]));
  for (const row of incoming) {
    const {firstAttemptId, catalogVersion: _version, ...fact} = row;
    const existing = rows.get(row.id);
    if (existing && canonicalStudyEvent('attempt', existing) !== canonicalStudyEvent('attempt', fact))
      throw Error('答题判分与原作答不同，已保留原记录');
    const anchor = firstByQuestion.get(row.qid);
    if (anchor !== undefined && anchor !== firstAttemptId) throw Error('首答标识与原记录不同');
    if (row.mode === 'first') firstByQuestion.set(row.qid, row.id);
    if (!existing) rows.set(row.id, fact);
  }
  for (const row of incoming) {
    if (firstByQuestion.get(row.qid) !== row.firstAttemptId) throw Error('缺少已核实的首答记录');
  }
  // At equal timestamps all clients must feed the same sequence into SRS.
  return [...rows.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) ||
    Number(b.mode === 'first') - Number(a.mode === 'first') || a.id.localeCompare(b.id));
}

/** Current account facts acknowledged by the practice service, including the original first ID. */
export function readConfirmedPracticeAttempts(storage: StudyStorage, owner: string): readonly VersionedPracticeAttempt[] {
  return readPracticeProjection(storage.getItem(accountKey(owner) + practiceSuffix), owner).attempts;
}

export function readPracticeProgress(storage: StudyStorage, owner: string): CheckinProgress {
  const {checkpoint, continuation} = readPracticeProjection(storage.getItem(accountKey(owner) + practiceSuffix), owner);
  return {checkpoint, continuation};
}

/** A receipt can precede the first download. Persist its original catalog and
 * anchor before writing the local ACK, so journal compaction cannot lose them.
 * When importing a page, its facts and cursor share the same storage write. */
export function projectPracticeFacts(storage: StudyStorage, owner: string,
    attempts: readonly VersionedPracticeAttempt[], checkins: readonly Checkin[],
    page?: {previous: CheckinProgress; next: CheckinProgress}): boolean {
  const key = accountKey(owner);
  const stored = readPracticeProjection(storage.getItem(key + practiceSuffix), owner);
  if (page && (stored.checkpoint !== page.previous.checkpoint || stored.continuation !== page.previous.continuation ||
      !validProgress(page.next))) throw Error('练习同步进度已变化或无效');
  const known = new Map(stored.attempts.map(row => [row.id, row]));
  const legacy = readPracticeProjection(storage.getItem(key + legacyPracticeSuffix), owner);
  const priorVersions = new Map(legacy.attempts.map(row => [row.id, row]));
  const incoming = new Map(attempts.map(row => [row.id, row]));
  for (const op of readLocalStudyOperations(storage, key)) {
    if (op.owner !== owner || op.type !== 'attempt') continue;
    const row = incoming.get((op.data as Attempt).id);
    if (row && op.catalogVersion !== undefined &&
        (op.catalogVersion !== row.catalogVersion || op.firstAttemptId !== row.firstAttemptId))
      throw Error('收到的题版或首答标识与本机作答不一致');
  }
  for (const row of attempts) {
    const identity = gradeIdentity(row), existing = known.get(row.id);
    const priorVersion = priorVersions.get(row.id);
    if ((existing && gradeIdentity(existing) !== identity) ||
        (priorVersion && gradeIdentity(priorVersion) !== identity)) throw Error('已核实的答题记录发生冲突');
    known.set(row.id, row);
  }
  const data = readStudySnapshot(storage, key, owner);
  const merged = mergeAttemptFacts(data.attempts, attempts);
  const mergedCheckins = mergeRows(data.checkins, checkins);
  storage.setItem(key + practiceSuffix, JSON.stringify({...stored, ...page?.next,
    attempts: [...known.values()], checkins: mergeRows(stored.checkins, checkins)}));
  return merged.length !== data.attempts.length || mergedCheckins.length !== data.checkins.length;
}
