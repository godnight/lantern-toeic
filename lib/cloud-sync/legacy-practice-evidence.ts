import {canonicalJson} from '../domain-command';
import {openLearningDomainRepository, workflowScopeKey, type DomainCommit, type WorkflowBackup} from '../learning-domain-repository';
import {validatePracticeWorkflowBackup} from '../practice-workflow';
import type {StudyStorage} from '../study-local-snapshot';
import type {Attempt} from '../study-model';
import {readStudySnapshot} from './checkin-projection';

export type PracticeOwnerKind = 'web-owner' | 'harmony-owner';
export type PracticeUploadIdentity = Readonly<{catalogVersion: string; firstAttemptId: string}>;
export type PracticeEvidence = {resolve(attempt: unknown): PracticeUploadIdentity | undefined};
type Step = {stepId: string; commandId: string; status: string; pendingPayload: Attempt | null};
type Session = {kind: string; id: string; catalogVersion: string; steps: Step[]; task?: {origin: {kind: string}}};
type Checked = {bytes: string; catalogVersion: string};
type Options = {factory?: IDBFactory; name?: string; storage?: StudyStorage};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Repository reads check receipt/command hashes. Require both historical transactions
// to have written this exact session step and bridge in their expected phase.
function hasTransition(command: DomainCommit | undefined, session: Session, step: Step, index: number,
    phase: 'prepared' | 'applied', fact: Attempt, scopeKey: string): boolean {
  if (!command || command.occurredAt !== fact.createdAt || command.writes.length !== 2) return false;
  const intent = phase === 'prepared' ? 'practice-answer' : 'practice-answer-applied';
  if (canonicalJson(command.payload) !== canonicalJson({intent, legacyPayload: fact})) return false;
  const sessionWrite = command.writes.find(write => write.collection === 'sessions' && write.id === session.id);
  const bridgeWrite = command.writes.find(write => write.collection === 'commands' && write.id === step.commandId);
  if (!sessionWrite || !bridgeWrite) return false;
  const bridge = {kind: 'practice-command', scopeKey, sessionId: session.id, stepId: step.stepId,
    intent: 'practice-answer', status: phase, legacyPayload: fact};
  // validatePracticeWorkflowBackup already compared this revision's immutable session
  // identity and full pendingPayload against the latest session.
  const written = sessionWrite.value as unknown as Session;
  return written.catalogVersion === session.catalogVersion && written.steps[index]?.status === phase &&
    canonicalJson(bridgeWrite.value) === canonicalJson(bridge);
}

/** Index a single scope-bound snapshot for the current drain pass. No private question catalog is needed. */
function indexEvidence(backup: WorkflowBackup, scopeKey: string, localAttempts: readonly Attempt[],
    conflictingIds: ReadonlySet<string>): PracticeEvidence {
  validatePracticeWorkflowBackup(backup, [], scopeKey);
  const byId = new Map<string, Checked>();
  const local = new Map<string, string>();
  const first = new Map<string, string | null>();
  const receipts = new Map(backup.commands.map(entry => [entry.command.commandId, entry.command]));
  function rememberFirst(fact: Attempt) {
    if (fact.mode !== 'first') return;
    const prior = first.get(fact.qid);
    if (prior === undefined) first.set(fact.qid, fact.id);
    else if (prior !== fact.id) first.set(fact.qid, null);
  }
  for (const fact of localAttempts) {
    const bytes = canonicalJson(fact);
    if (local.has(fact.id) && local.get(fact.id) !== bytes) throw Error('practice-evidence-fact-conflict');
    local.set(fact.id, bytes);
    rememberFirst(fact);
  }
  for (const row of backup.records.sessions) {
    if (!object(row.value) || row.value.kind !== 'practice-session') continue;
    const session = row.value as unknown as Session;
    for (const [i, step] of session.steps.entries()) {
      const fact = step.pendingPayload;
      if (!fact) continue;
      // A second incompatible first is ambiguous even if its bridge has not finished yet.
      rememberFirst(fact);
      if (step.status !== 'applied' || session.task?.origin.kind === 'exam-remedy' || conflictingIds.has(fact.id)) continue;
      const bytes = canonicalJson(fact);
      if (local.get(fact.id) !== bytes) continue;
      if (hasTransition(receipts.get(step.commandId + ':prepare'), session, step, i, 'prepared', fact, scopeKey) &&
          hasTransition(receipts.get(step.commandId + ':apply'), session, step, i, 'applied', fact, scopeKey)) {
        byId.set(fact.id, {bytes, catalogVersion: session.catalogVersion});
      }
    }
  }
  return {
    resolve(attempt) {
      if (!object(attempt) || typeof attempt.id !== 'string' || typeof attempt.qid !== 'string') return;
      const exact = byId.get(attempt.id);
      const anchor = first.get(attempt.qid);
      if (!exact || !anchor || !byId.has(anchor) || (attempt.mode === 'first') !== (attempt.id === anchor)) return;
      try {
        if (canonicalJson(attempt) !== exact.bytes) return;
      } catch {
        return;
      }
      return {catalogVersion: exact.catalogVersion, firstAttemptId: anchor};
    },
  };
}

// Study replay can project a server-normalized mode/correct over an older op.
// Two surviving operation IDs for one fact cannot identify the original upload.
function conflictingOperations(storage: StudyStorage, owner: string, key: string, facts: readonly Attempt[]): Set<string> {
  const prefix = key + ':op:';
  const snapshot = new Map(facts.map(fact => [fact.id, canonicalJson(fact)]));
  const seen = new Set<string>();
  const conflicting = new Set<string>();
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (!name?.startsWith(prefix)) continue;
    let op: unknown;
    try { op = JSON.parse(storage.getItem(name) ?? 'null'); } catch { continue; }
    if (!object(op) || op.owner !== owner || op.type !== 'attempt' || !object(op.data) || typeof op.data.id !== 'string') continue;
    const id = op.data.id;
    if (seen.has(id) || op.id !== name.slice(prefix.length) || snapshot.get(id) !== canonicalJson(op.data)) conflicting.add(id);
    seen.add(id);
  }
  return conflicting;
}

/** The caller owns the active remote lease and must recheck it and the original
 * operation bytes after every await. Discard this index at the end of the pass. */
export async function loadPracticeEvidence(owner: string, kind: PracticeOwnerKind, options: Options = {}): Promise<PracticeEvidence> {
  if (!owner || (kind !== 'harmony-owner' && kind !== 'web-owner')) throw Error('practice-evidence-owner');
  const scope = {kind, ownerId: owner};
  const repo = await openLearningDomainRepository(scope, {factory: options.factory, name: options.name});
  let backup: WorkflowBackup;
  try {
    backup = await repo.exportBackup();
  } finally {
    repo.close();
  }
  const storage = options.storage ?? localStorage;
  const key = 'lantern-v1-' + owner;
  const facts = readStudySnapshot(storage, key, owner).attempts;
  return indexEvidence(backup, workflowScopeKey(scope), facts, conflictingOperations(storage, owner, key, facts));
}
