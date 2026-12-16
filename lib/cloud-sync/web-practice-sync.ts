import {NATIVE_PRACTICE_PROTOCOL} from '../native-study-m2a';
import {readBoundedRequestBody} from '../request-body';
import {monotonicNow, readSessionProof, SESSION_PROOF_HEADER, type AccountAccess} from '../session-proof';
import {STUDY_SYNC_MAX_PAGE_BYTES} from '../study-sync';
import {createWebPracticeClient} from './checkin-client';

const endpoint = '/api/study?sync=' + NATIVE_PRACTICE_PROTOCOL;
const coded = (code: string) => Object.assign(Error(code), {code});
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function startWebPracticeSync(access: AccountAccess, onResult: (ok: boolean) => void,
    onIdentityRejected: (lease: AccountAccess) => void, uploadEnabled: boolean, expectedSessionGeneration?:string) {
  const owner = access.owner, lease = access.sessionSignal;
  if (!owner || !lease || access.scope !== 'remote' || !access.canAccess()) return;

  function requireCurrent(requested: string, signal: AbortSignal) {
    if (signal.aborted || requested !== owner || !access.canAccess()) throw Error('账号会话已变化');
  }
  function rejectIdentity(): never {
    onIdentityRejected(access);
    throw Error('账号需要重新核对');
  }
  async function request(url: string, requested: string, signal: AbortSignal, init: RequestInit = {}) {
    requireCurrent(requested, signal);
    const response = await fetch(url, {...init, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([signal, lease!, AbortSignal.timeout(15000)]),
      headers: {Accept: 'application/json', ...init.headers}});
    requireCurrent(requested, signal);
    if (response.status === 401 || response.status === 403) rejectIdentity();
    if (![200,409,422].includes(response.status)) throw Error('练习同步暂时不可用');
    const bytes = await readBoundedRequestBody(response, STUDY_SYNC_MAX_PAGE_BYTES);
    const body: unknown = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    requireCurrent(requested, signal);
    if (response.status === 409 && record(body) && body.error === 'owner mismatch') rejectIdentity();
    return {response, body};
  }

  const client = createWebPracticeClient({
    async pull({owner, checkpoint, continuation, signal}) {
      const next = continuation ? '&cursor=' + encodeURIComponent(continuation) :
        checkpoint ? '&checkpoint=' + encodeURIComponent(checkpoint) : '';
      const {response, body} = await request(endpoint + next, owner, signal, {headers: {'X-Lantern-Owner': owner}});
      if (response.status === 200) return body;
      if (response.status === 409 && record(body) && body.resetRequired === true) throw coded('NATIVE_CONFLICT');
      throw Error('练习记录读取失败');
    },
    ...(uploadEnabled ? {
      // Check the cookie's current owner before draining a re-opened or offline queue.
      // Each POST also checks this owner at the service in case the cookie changes mid-pass.
      async verifyOwner(owner, signal) {
        const started = monotonicNow();
        const {response, body} = await request('/api/auth/session', owner, signal, {headers: {[SESSION_PROOF_HEADER]: '2'}});
        const proof = readSessionProof(body, 'http', monotonicNow() - started);
        if (response.status !== 200 || proof?.user.id !== owner || expectedSessionGeneration!==undefined&&response.headers.get('X-Lantern-Offline-Session-Generation')!==expectedSessionGeneration) rejectIdentity();
      },
      async upload({owner, wire, signal}) {
        const {response, body} = await request(endpoint, owner, signal, {method: 'POST',
          headers: {'Content-Type': 'application/json', 'X-Lantern-Owner': owner}, body: JSON.stringify(wire)});
        if (response.status === 200) return {status: 200, body};
        const conflict = response.headers.get('X-Lantern-Conflict');
        if (response.status === 409 && record(body)) {
          if (body.code === 'attempt-order-unproven' && conflict === 'attempt-order') throw coded('NATIVE_ATTEMPT_WAITING');
          if ((body.code === 'event-payload-conflict' && conflict === 'event-payload') ||
              (body.code === 'attempt-order-unproven' && (conflict === 'attempt-first-conflict' || conflict === 'attempt-anchor-unproven')))
            throw coded('NATIVE_EVENT_CONFLICT');
        }
        if (response.status === 422 && record(body) && body.code === 'unsupported-practice-question') throw coded('NATIVE_EVENT_CONFLICT');
        throw Error('练习记录尚未确认');
      },
    } : {}),
  }, access, onResult);
  let cancelled = false;
  function stop() {
    cancelled = true;
    lease?.removeEventListener('abort', stop);
    void client.cancel();
  }
  lease.addEventListener('abort', stop, {once: true});
  void client.activate(owner).then(() => {
    if (!cancelled && access.canAccess()) return client.start?.(owner);
  }).catch(() => { if (!cancelled && access.canAccess()) onResult(false); });
  return stop;
}
