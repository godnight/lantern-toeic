import {loadPracticeEvidence} from './legacy-practice-evidence';
import {parseNativeStudyPage, prepareNativeUpload, prepareNativePracticeUpload, parseNativePracticeReceipt,
  parseNativePracticePage, type NativePendingOperation} from '../native-study-m2a';
import type {createNativeStudyTransport} from '../native-study-transport';
import {canonicalStudyEvent, compactStudyJournal, JOURNAL_COMPACTION_THRESHOLD} from '../study-journal';
import {createId, isExamRemedyQid, validStudyDate, type Checkin} from '../study-model';
import {orderStudyOperations} from '../study-sync';
import {applyCheckinPage, readCheckinProgress, readPracticeProgress, projectPracticeFacts, readStudySnapshot} from './checkin-projection';
import type {LocalSyncClient} from './native-lifecycle';
import type {AccountAccess} from '../session-proof';

type Transport = Pick<ReturnType<typeof createNativeStudyTransport>, 'upload' | 'pull'>;
type PracticeTransport = Pick<Transport, 'pull'> & Partial<Pick<Transport, 'upload'>> & {
  verifyOwner?: (owner: string, signal: AbortSignal) => Promise<void>;
};
type Session = {owner: string; controller: AbortController; started: boolean};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const retryDelays = [5000, 30000];

function operationFrom(bytes: string, id: string, owner: string, practice: boolean): NativePendingOperation | undefined {
  let op;
  try { op = JSON.parse(bytes); } catch { return; }
  if (!op || op.owner !== owner || op.id !== id || !uuid.test(id)) return;
  if (op.type === 'attempt' && practice && typeof op.data?.qid === 'string' && !isExamRemedyQid(op.data.qid)) {
    const fields = Object.keys(op).sort().join(',');
    if (fields === 'catalogVersion,data,firstAttemptId,id,owner,type' ||
        fields === 'data,id,owner,type' || fields === 'catalogVersion,data,id,owner,type') return op;
  }
  if (op.type !== 'checkin' || Object.keys(op).sort().join(',') !== 'data,id,owner,type' ||
      typeof op.data?.id !== 'string' || !uuid.test(op.data.id) || !validStudyDate(op.data.date) ||
      typeof op.data.createdAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(op.data.createdAt)) return;
  return op;
}

/** Dedicated native check-in sync. Only a remotely verified lifecycle may call start. */
export function createCheckinSyncClient(transport: Transport, storage: Storage = localStorage,
  events: EventTarget = window, locks: Pick<LockManager, 'request'> = navigator.locks): LocalSyncClient {
  return createClient(false, transport, storage, events, locks);
}

export function createPracticeSyncClient(transport: Transport, storage: Storage = localStorage,
  events: EventTarget = window, locks: Pick<LockManager, 'request'> = navigator.locks): LocalSyncClient {
  return createClient(true, transport, storage, events, locks);
}

export function createWebPracticeClient(transport: PracticeTransport, access: AccountAccess,
    onRead: (ok: boolean) => void): LocalSyncClient {
  return createClient(true, transport, localStorage, window, navigator.locks, {access, onRead});
}

function createClient(practice: boolean, transport: PracticeTransport,
    storage: Storage, events: EventTarget, locks: Pick<LockManager, 'request'>,
    reader?: {access: AccountAccess; onRead: (ok: boolean) => void}): LocalSyncClient {
  if (!locks?.request) throw Error('Check-in sync requires Web Locks');
  let active: Session | undefined;
  let drain = Promise.resolve();
  let detach: (() => void) | undefined;
  // Within this Web lease, leave an immutable conflict pending without resending
  // it on every unrelated save. An explicit retry starts a fresh pass.
  const conflicts = new Map<string, string>();

  function current(session: Session) {
    return session === active && session.started && !session.controller.signal.aborted &&
      (!reader || (reader.access.owner === session.owner && reader.access.scope === 'remote' && reader.access.canAccess()));
  }

  async function upload(session: Session, key: string) {
    const send = transport.upload;
    if (!send) return true;
    const {owner, controller: {signal}} = session;
    const prefix = key + ':op:';
    const ackPrefix = key + ':ack:';
    let acknowledgements = 0;
    async function compactIfDue() {
      if (acknowledgements < JOURNAL_COMPACTION_THRESHOLD || !current(session)) return;
      acknowledgements = 0;
      try {
        await compactStudyJournal({storage, key, owner, createId,
          readSnapshot: () => readStudySnapshot(storage, key, owner),
          withLock: async (name, work) => await locks.request(name, {signal}, () => {
            if (!current(session)) throw Error('账号已切换');
            return work();
          })});
      } catch {
        // Checkpoint failure leaves the durable queue and its confirmations for a later pass.
      }
    }
    type Pending = NativePendingOperation & {raw: string};
    const pending: Pending[] = [];
    const needsEvidence: Pending[] = [];
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (name?.startsWith(ackPrefix) && storage.getItem(name) === '1') acknowledgements++;
      if (!name?.startsWith(prefix)) continue;
      const id = name.slice(prefix.length);
      const ackKey = key + ':ack:' + id;
      const raw = storage.getItem(name);
      if (raw === null || storage.getItem(ackKey) !== null) continue;
      const op = operationFrom(raw, id, owner, practice);
      if (!op) continue;
      if (op.type === 'attempt' && !Object.hasOwn(op, 'firstAttemptId')) needsEvidence.push({...op, raw});
      else pending.push({...op, raw});
    }
    // Also finish a prior batch interrupted after its confirmations reached storage.
    await compactIfDue();
    let unproven = false;
    if (needsEvidence.length) {
      // Preserve the original op bytes. An old writer may have stored the
      // edition only in the applied workflow, separately from the study journal.
      const evidence = await loadPracticeEvidence(owner, reader ? 'web-owner' : 'harmony-owner', {storage}).catch(() => undefined);
      if (!current(session)) return false;
      for (const op of needsEvidence) {
        const proof = evidence?.resolve(op.data);
        if (proof && (!Object.hasOwn(op, 'catalogVersion') || op.catalogVersion === proof.catalogVersion)) {
          pending.push({...op, ...proof});
        } else {
          unproven = true;
        }
      }
    }
    if (conflicts.size) {
      const activeConflicts = new Set(pending.filter(op => conflicts.get(op.id) === op.raw).map(op => op.id));
      for (const id of conflicts.keys()) if (!activeConflicts.has(id)) conflicts.delete(id);
    }
    let waiting = false, verified = false;
    for (const {raw, ...op} of orderStudyOperations(pending)) {
      if (!current(session)) return false;
      if (reader && conflicts.get(op.id) === raw) continue;
      const name = prefix + op.id, ackKey = key + ':ack:' + op.id;
      let sent;
      try {
        const prepare = practice ? prepareNativePracticeUpload : prepareNativeUpload;
        sent = await prepare(op, {owner, signal, isCurrent: () => current(session)});
      } catch {
        // An unsupported or malformed local record must stay unacknowledged.
        continue;
      }
      const kind = op.type === 'attempt' ? 'attempt' : 'checkin';
      const expected = canonicalStudyEvent(kind, op.data);
      const sourceCurrent = () => {
        if (!current(session) || storage.getItem(name) !== raw || storage.getItem(ackKey) !== null) return false;
        const data = readStudySnapshot(storage, key, owner);
        const facts = kind === 'attempt' ? data.attempts : data.checkins;
        const fact = facts.find(row => row.id === sent.wire.data.id);
        return fact !== undefined && canonicalStudyEvent(kind, fact) === expected;
      };
      if (!sourceCurrent()) continue;
      let receipt;
      try {
        if (!verified && transport.verifyOwner) {
          await transport.verifyOwner(owner, signal);
          verified = true;
          if (!sourceCurrent()) continue;
        }
        receipt = await send({owner, wire: sent.wire, signal});
      } catch (error) {
        // This fact conflicts with its remote copy. Other independent facts may still sync.
        if ((error as {code?: string})?.code === 'NATIVE_EVENT_CONFLICT') {
          if (reader && sourceCurrent()) conflicts.set(op.id, raw);
          continue;
        }
        if ((error as {code?: string})?.code === 'NATIVE_ATTEMPT_WAITING') { waiting = true; continue; }
        throw error;
      }
      const body = receipt.body;
      if (!sourceCurrent()) continue;
      if (practice && receipt.status === 200) {
        const graded = parseNativePracticeReceipt(body, sent.wire, owner);
        if (graded) {
          if (canonicalStudyEvent('attempt', graded) !== expected) {
            if (reader) conflicts.set(op.id, raw);
            continue;
          }
          projectPracticeFacts(storage, owner, [graded], []);
        }
      } else if (receipt.status !== 200 || !body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).join(',') !== 'ok' || (body as {ok?: unknown}).ok !== true) throw Error('Missing check-in acknowledgement');
      if (sourceCurrent()) {
        storage.setItem(ackKey, '1');
        acknowledgements++;
        if (acknowledgements >= JOURNAL_COMPACTION_THRESHOLD) await compactIfDue();
      }
    }
    return !waiting && !unproven;
  }

  async function download(session: Session, key: string, seen: Set<string>): Promise<boolean | 'more'> {
    const {owner, controller: {signal}} = session;
    for (let count = 0; count < 20 && current(session); count++) {
      const progress = practice ? readPracticeProgress(storage, owner) : readCheckinProgress(storage, owner);
      let result;
      try {
        result = await transport.pull({owner, ...progress, signal});
      } catch (error) {
        // A server index rebuild can invalidate an old token. Only replace it
        // after a validated baseline page, without erasing any learned facts.
        if (!current(session) || (!progress.checkpoint && !progress.continuation) ||
            (error as {code?: string})?.code !== 'NATIVE_CONFLICT' || count !== 0) throw error;
        result = await transport.pull({owner, checkpoint: null, continuation: null, signal});
      }
      if (!current(session)) return false;
      const page = practice ? parseNativePracticePage(result, owner) : parseNativeStudyPage(result, owner);
      if (page.nextCursor && (page.nextCursor === progress.continuation || seen.has(page.nextCursor))) throw Error('Repeated check-in cursor');
      const checkins = page.changes.filter(change => change.kind === 'checkin').map(change => change.data as Checkin);
      const next = {checkpoint: page.checkpoint, continuation: page.nextCursor};
      const changed = page.syncProtocol === 'native-practice-v2'
        ? projectPracticeFacts(storage, owner, page.changes.filter(change => change.kind === 'attempt').map(change => change.data),
            checkins, {previous: progress, next})
        : applyCheckinPage(storage, owner, checkins, progress, next);
      if (changed) {
        events.dispatchEvent(new CustomEvent('lantern-checkins-projected', {detail: key}));
      }
      if (!current(session)) return false;
      if (!page.nextCursor) return true;
      seen.add(page.nextCursor);
    }
    return current(session) ? 'more' : false;
  }

  function cancel() {
    const previous = active;
    active = undefined;
    previous?.controller.abort();
    detach?.();
    detach = undefined;
    return drain;
  }

  return {
    async activate(owner) {
      void cancel();
      if (!owner.startsWith('usr_') || !uuid.test(owner.slice(4))) throw Error('Invalid sync owner');
      active = {owner, controller: new AbortController(), started: false};
    },
    cancel,
    start(owner) {
      if (!active || active.owner !== owner) throw Error('No matching check-in sync lease');
      const session: Session = active;
      if (session.started) return;
      session.started = true;
      const key = 'lantern-v1-' + owner;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let queued = false, dirty = false, retry = 0;

      function enqueue() {
        if (!current(session)) return;
        dirty = true;
        if (queued) return;
        queued = true;
        drain = drain.then(async () => {
          const seen = new Set<string>();
          try {
            while (dirty && current(session)) {
              dirty = false;
              let complete = false;
              try {
                complete = await locks.request('lantern-checkin-sync:' + owner, {signal: session.controller.signal}, async () => {
                  if (!current(session)) return false;
                  const uploaded = await upload(session, key);
                  const result = await download(session, key, seen);
                  if (reader && result === 'more') {
                    // Yield the partition lock between batches of a large initial read.
                    dirty = true;
                    return true;
                  }
                  seen.clear();
                  return result === true && uploaded;
                });
              } catch {
                // The operation and last durably projected page remain available after reconnect.
              }
              if (reader && current(session)) reader.onRead(complete && conflicts.size === 0);
              if (!complete && !dirty && current(session) && retry < retryDelays.length) {
                timer = setTimeout(enqueue, retryDelays[retry++]);
              }
            }
          } finally {
            queued = false;
          }
        });
      }
      function wake(event?: Event) {
        if (event?.type === 'lantern-study-changed' && (event as CustomEvent).detail !== key) return;
        if (event?.type === 'storage') {
          const change = event as StorageEvent;
          if (!change.key?.startsWith(key + ':op:') || change.newValue === null) return;
        }
        clearTimeout(timer);
        retry = 0;
        enqueue();
      }
      const triggers = !transport.upload ? ['online'] : ['online', 'storage', 'lantern-study-changed'];
      if (!reader) triggers.push('focus');
      for (const trigger of triggers) events.addEventListener(trigger, wake);
      detach = () => {
        clearTimeout(timer);
        for (const trigger of triggers) events.removeEventListener(trigger, wake);
      };
      wake();
    },
  };
}
