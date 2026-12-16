import { webview } from '@kit.ArkWeb';
import http from '@ohos.net.http';
import deviceInfo from '@ohos.deviceInfo';
import { systemDateTime } from '@kit.BasicServicesKit';
import { common } from '@kit.AbilityKit';
import { HuaweiAccountProvider, HuaweiAuthorization } from './HuaweiAccountProvider';
import { AuthSessionStore, OfflineSessionCredential } from './AuthSessionStore';
import { OfflineOwnerFence, LocalOfflineGrant, OFFLINE_OWNER_ENABLED } from './OfflineOwnerFence';
import { TrustedOwnerLease, VerifiedOwnerLease, TrustedOwnerProvider } from '../media/VerifiedOwnerLease';
import { SyncAuthGate } from '../sync/NativeSyncHost';
import { NativeTransitionEvidence } from '../sync/NativeTransitionEvidence';
import { AUTH_API_ORIGIN } from './AuthConfiguration';
import { AuthRequest, AuthCredentials, AuthBody, AuthReply, AuthUser, AuthCookie, AuthRoute, COOKIE_NAME,
  AUTH_TIMEOUT_MS, MAX_RESPONSE_BYTES, trustedFrame, configuredOrigin, parseAuthRequest,
  utf8Length, capabilities, unavailableBody, unknownBody, unauthenticatedBody,
  parseResponseBody, publicUser, publicFailure, sessionCookie, productCookieLines, authRoute, phoneAction,
  operationUnknownBody, phoneStatus, phoneChallenge, phoneFailure, phoneSuccessCapabilities, sessionProofBudget,
  huaweiProviders, huaweiFailure } from './AuthPolicy';

interface Operation {
  version?: number;
  id: string;
  action: string;
  epoch: number;
  ownerLeaseEpoch: number;
  timedOut: boolean;
  replied: boolean;
  sessionMayHaveChanged: boolean;
  transitionStart: number;
  transitionProof: number;
  huawei?: boolean;
  huaweiSdkStarted?: boolean;
}
interface LocalLease {
  startedAt: number;
  expiresAt: number;
  lastUptime: number;
  endUptime: number;
  uid: string;
  generation: number;
}
interface LocalLeaseCheck {
  uid: string;
  generation: number;
}

// ArkWeb compares the serialized URL port: default HTTPS is empty, not "443".
// An empty permission port skips that engine check; request() still captures the
// caller synchronously and trustedFrame/live enforce the exact local HTTPS authority.
interface IdentityReservation {
  owner: NativeAuthHost;
  epoch: number;
  id: string;
  action: string;
  until: number;
}
const PROXY_PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":""}],' +
  '"methodList":[' + (OFFLINE_OWNER_ENABLED ? ['request', 'reserveIdentity', 'isLocalActive'] : ['request', 'reserveIdentity']).map((name: string) =>
  '{"methodName":"' + name + '","urlPermissionList":[{"scheme":"https","host":"lantern.local","port":"","path":""}]}').join(',') + ']}}';

/** Auth-only bridge. No private API, arbitrary URL, header, filesystem or cookie API. */
export class NativeAuthHost implements SyncAuthGate, NativeTransitionEvidence {
  private controller: webview.WebviewController;
  private active: () => boolean;
  private store: AuthSessionStore = new AuthSessionStore();
  private offlineOwnerFence: OfflineOwnerFence = new OfflineOwnerFence();
  private ownerLease: VerifiedOwnerLease = new VerifiedOwnerLease();
  private epoch: number = 0;
  private attached: boolean = false;
  private disposed: boolean = false;
  // The Web component can recreate a host while an old native request is still
  // settling. Its lock/quarantine belongs to the process, not to that page.
  private static activeAction: string | undefined = undefined;
  private static reservation: IdentityReservation | undefined = undefined;
  private static quarantined: boolean = false;
  private static offlineOwnerPoisoned: boolean = false;
  private static localGeneration: number = 0;
  private localLease: LocalLease | undefined = undefined;
  private rejectedSyncEpoch: number = -1;
  private static retryAt: number = 0;
  private seen: string[] = [];
  private network: http.HttpRequest | undefined = undefined;
  private context: (() => common.UIAbilityContext) | undefined;
  private huaweiOperation: Operation | undefined = undefined;
  private foregroundWaiter: (() => void) | undefined = undefined;
  // Native-only evidence for an account-change barrier; never registered on ArkWeb.
  private syncTransitionStarted: number = 0;
  private syncTransitionPending: number = 0;
  private syncTransitionConfirmed: number = 0;
  private syncTransitionAction: string = '';
  private syncTransitionExpectedOwner: string | null = null;
  private syncTransitionOwner: string | null = null;
  private syncTransitionLeaseEpoch: number = -1;
  private mediaIdentity: (uid?: string) => void;

  constructor(controller: webview.WebviewController, active: () => boolean, context?: () => common.UIAbilityContext,
    mediaIdentity: (uid?: string) => void = () => {}) {
    this.controller = controller;
    this.active = active;
    this.context = context;
    this.mediaIdentity = mediaIdentity;
  }

  attach(): boolean {
    if (this.disposed) return false;
    try {
      // request is synchronous only long enough to capture the calling frame.
      // Its eventual result is delivered with requestId, not a proxy Promise.
      this.controller.registerJavaScriptProxy(this, 'LanternAuthHost', OFFLINE_OWNER_ENABLED ? ['request', 'reserveIdentity', 'isLocalActive'] : ['request', 'reserveIdentity'], [], PROXY_PERMISSION);
      this.attached = true;
      return true;
    } catch {
      this.attached = false;
      return false;
    }
  }

  invalidate(preservePlayback: boolean = false): void {
    if (!preservePlayback) this.mediaIdentity();
    if (NativeAuthHost.reservation?.owner === this) NativeAuthHost.reservation = undefined;
    this.ownerLease.revoke();
    if (OFFLINE_OWNER_ENABLED) this.revokeLocal();
    this.epoch++;
    this.seen = [];
    this.wakeForeground();
    // Do not abort merely because the page changed: that is not server rollback.
    // Busy stays held until the real HTTP and any Asset call/cleanup settle.
  }

  // Called only by Index, never exposed on the JavaScript proxy. A real document
  // navigation/dispose still uses invalidate(), including during an SDK dialog.
  onForegroundChanged(foreground: boolean): void {
    this.ownerLease.revoke();
    if (OFFLINE_OWNER_ENABLED) this.revokeLocal();
    if (this.huaweiOperation !== undefined && (!OFFLINE_OWNER_ENABLED || this.huaweiOperation.huaweiSdkStarted === true) && this.current(this.huaweiOperation)) {
      if (foreground) this.wakeForeground();
      return;
    }
    this.invalidate(true);
  }

  private wakeForeground(): void {
    const wake: (() => void) | undefined = this.foregroundWaiter;
    this.foregroundWaiter = undefined;
    if (wake !== undefined) wake();
  }

  private async awaitForeground(operation: Operation): Promise<void> {
    while (this.current(operation) && !this.active()) {
      await new Promise<void>((resolve: () => void) => { this.foregroundWaiter = resolve; });
    }
    if (!this.current(operation) || !this.active()) throw new Error('Unconfirmed');
  }

  // Native consumers only; this method is never registered on the JS proxy.
  trustedOwnerProvider(): TrustedOwnerProvider { return this.ownerLease; }

  private revokeLocal(): void {
    this.localLease = undefined;
    if (NativeAuthHost.localGeneration < Number.MAX_SAFE_INTEGER) NativeAuthHost.localGeneration++;
  }

  // Synchronous, native-validated local data lease. It never grants a token,
  // remote owner lease, account mutation or cloud synchronization authority.
  isLocalActive(raw: string): boolean {
    if (!OFFLINE_OWNER_ENABLED || typeof raw !== 'string' || raw.length > 256 || NativeAuthHost.offlineOwnerPoisoned || NativeAuthHost.quarantined) return false;
    let frame: string;
    try { frame = this.controller.getLastJavascriptProxyCallingFrameUrl(); } catch { return false; }
    if (!trustedFrame(frame) || !this.live(this.epoch)) return false;
    let check: LocalLeaseCheck;
    try { check = JSON.parse(raw) as LocalLeaseCheck; } catch { return false; }
    const lease: LocalLease | undefined = this.localLease;
    if (lease === undefined) return false;
    const now: number = Date.now();
    const uptime: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
    if (!Number.isSafeInteger(now) || now < lease.startedAt || now >= lease.expiresAt ||
      !Number.isFinite(uptime) || uptime < lease.lastUptime || uptime >= lease.endUptime) { this.revokeLocal(); return false; }
    lease.lastUptime = uptime;
    return check !== null && typeof check === 'object' && !Array.isArray(check) && Object.keys(check).sort().join(',') === 'generation,uid' &&
      lease !== undefined && check.uid === lease.uid && check.generation === lease.generation && lease.generation === NativeAuthHost.localGeneration;
  }

  private async issueLocal(input: AuthRequest, epoch: number): Promise<void> {
    if (!OFFLINE_OWNER_ENABLED || NativeAuthHost.activeAction !== undefined || NativeAuthHost.quarantined || NativeAuthHost.offlineOwnerPoisoned ||
      deviceInfo.sdkApiVersion < 23 || !canIUse('SystemCapability.Security.Asset')) {
      this.send(input.id, 503, { code: 'local-unavailable' }, epoch);
      return;
    }
    const generation: number = NativeAuthHost.localGeneration;
    NativeAuthHost.activeAction = 'sync';
    try {
      const credential: OfflineSessionCredential | undefined = await this.store.readForOffline(AUTH_API_ORIGIN);
      const owner: LocalOfflineGrant | undefined = credential === undefined ? undefined :
        await this.offlineOwnerFence.readLocal(AUTH_API_ORIGIN, credential.token, credential.expiresAt);
      if (!this.live(epoch) || generation !== NativeAuthHost.localGeneration) return;
      if (owner === undefined) { this.revokeLocal(); this.send(input.id, 401, { code: 'local-unavailable' }, epoch); return; }
      if (NativeAuthHost.localGeneration >= Number.MAX_SAFE_INTEGER) throw new Error('Unconfirmed');
      const next: number = ++NativeAuthHost.localGeneration;
      const now: number = Date.now();
      const uptime: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
      const validForMs: number = owner.expiresAt - now;
      if (!Number.isFinite(uptime) || uptime < 0 || now < owner.verifiedAt || !Number.isSafeInteger(validForMs) || validForMs < 1 || validForMs > 43200000) throw new Error('Unconfirmed');
      this.localLease = { uid: owner.uid, generation: next, startedAt: now, expiresAt: owner.expiresAt, lastUptime: uptime, endUptime: uptime + validForMs };
      this.send(input.id, 200, { user: { id: owner.uid, username: owner.username }, local: { scope: 'local-study-only', generation: next, validForMs: validForMs } }, epoch);
    } catch { this.revokeLocal(); this.send(input.id, 503, { code: 'local-unavailable' }, epoch); }
    finally { NativeAuthHost.activeAction = undefined; }
  }

  syncTransitionVersion(): number { return this.syncTransitionStarted; }
  syncTransitionConfirmedAfter(start: number): boolean {
    if (this.syncTransitionConfirmed <= start || this.syncTransitionConfirmed !== this.syncTransitionStarted ||
      NativeAuthHost.activeAction !== undefined || NativeAuthHost.quarantined || !this.live(this.epoch)) return false;
    const lease: TrustedOwnerLease | undefined = this.ownerLease.snapshot();
    return this.syncTransitionOwner === null ? lease === undefined && this.ownerLease.version() === this.syncTransitionLeaseEpoch : lease !== undefined && lease.uid === this.syncTransitionOwner &&
      lease.authEpoch === this.syncTransitionLeaseEpoch;
  }

  // Native-only: not registered as a JavaScript proxy method. Shares the auth
  // operation lock and validates the verified lease before and after work.
  async withSession(lease: TrustedOwnerLease, work: (token: string, requireOnlineProof: () => Promise<void>) => Promise<void>): Promise<void> {
    const epoch: number = this.epoch;
    const same: () => boolean = () => {
      if (!this.live(epoch) || !this.available() || NativeAuthHost.quarantined) return false;
      const current: TrustedOwnerLease | undefined = this.ownerLease.snapshot();
      return current !== undefined && current.uid === lease.uid && current.authEpoch === lease.authEpoch &&
        current.expiresAtUptimeMs === lease.expiresAtUptimeMs;
    };
    if (!same() || lease.authEpoch === this.rejectedSyncEpoch || NativeAuthHost.activeAction !== undefined || this.reservationNow() !== undefined) throw new Error('Unconfirmed');
    NativeAuthHost.activeAction = 'sync';
    let open: boolean = true;
    try {
      if (!same()) throw new Error('Unconfirmed');
      const token: string | undefined = await this.store.load(AUTH_API_ORIGIN);
      if (!same() || token === undefined || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Unconfirmed');
      const requireOnlineProof = async (): Promise<void> => {
        if (!open || !same() || NativeAuthHost.activeAction !== 'sync' || !OFFLINE_OWNER_ENABLED) throw new Error('Unconfirmed');
        this.rejectedSyncEpoch = lease.authEpoch;
        this.revokeLocal();
        try {
          await this.offlineOwnerFence.requireOnlineProof(AUTH_API_ORIGIN,lease.uid,token);
        } catch {
          // The account slot remains reserved through these writes. A fresh
          // credential for B cannot be installed while settling A's rejection.
          try { await this.offlineOwnerFence.markPending(AUTH_API_ORIGIN); }
          catch {
            try { await this.store.clear(); }
            catch { NativeAuthHost.offlineOwnerPoisoned = true; NativeAuthHost.quarantined = true; }
          }
        }
      };
      await work(token,requireOnlineProof);
      if (!same()) throw new Error('Unconfirmed');
    } finally {
      open = false;
      NativeAuthHost.activeAction = undefined;
    }
  }

  dispose(): void {
    this.invalidate();
    this.disposed = true;
    this.attached = false;
    try { this.controller.deleteJavaScriptRegister('LanternAuthHost'); } catch { /* Already detached. */ }
  }

  private reservationNow(): IdentityReservation | undefined {
    const current: IdentityReservation | undefined = NativeAuthHost.reservation;
    if (current === undefined) return undefined;
    const now: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
    if (!Number.isFinite(now) || now < current.until - 2000 || now >= current.until) NativeAuthHost.reservation = undefined;
    return NativeAuthHost.reservation;
  }

  // A slot for the immediately following request, never a credential or a queued mutation.
  reserveIdentity(id: string, action: string): string {
    let frame: string;
    try { frame = this.controller.getLastJavascriptProxyCallingFrameUrl(); } catch { return 'unconfirmed'; }
    if (!trustedFrame(frame) || !this.live(this.epoch) || !this.available() || NativeAuthHost.quarantined ||
      !/^reserved_[a-f0-9-]{36}$/.test(id) || this.seen.includes(id) ||
      !['register','login','logout','huawei-bind','huawei-login','phone-bind','phone-login'].includes(action)) return 'unconfirmed';
    const active: string | undefined = NativeAuthHost.activeAction;
    if (active !== undefined) return ['providers','phone-status','phone-challenge','closure-confirm','sync'].includes(active) ? 'waiting' : 'unconfirmed';
    if (this.reservationNow() !== undefined) return 'waiting';
    const now: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
    if (!Number.isFinite(now) || now < 0) return 'unconfirmed';
    NativeAuthHost.reservation = { owner: this, epoch: this.epoch, id: id, action: action, until: now + 2000 };
    return 'reserved';
  }

  request(raw: string): void {
    // This getter MUST precede any await, timer, Promise or asynchronous dispatch.
    let frame: string;
    const epoch: number = this.epoch;
    try { frame = this.controller.getLastJavascriptProxyCallingFrameUrl(); } catch { return; }
    if (!trustedFrame(frame) || !this.live(epoch)) return;
    const input: AuthRequest | undefined = parseAuthRequest(raw, OFFLINE_OWNER_ENABLED);
    if (input === undefined) { this.ownerLease.revoke(); this.mediaIdentity(); return; }
    // Never let a duplicate id displace an admitted operation's eventual reply.
    if (this.seen.includes(input.id)) return;
    const reservation: IdentityReservation | undefined = this.reservationNow();
    const admitted: boolean = reservation !== undefined && reservation.owner === this && reservation.epoch === epoch &&
      reservation.id === input.id && reservation.action === input.action;
    if (admitted) NativeAuthHost.reservation = undefined;
    else if (reservation !== undefined || input.id.startsWith('reserved_')) {
      this.send(input.id, 409, { code: 'auth-not-started', error: '本次账号请求未开始。' }, epoch, input.version);
      return;
    }
    // Discovery has no identity effect. In particular, reading it immediately
    // after a verified cold-start session must not disable native media access.
    if (!['providers','phone-status','phone-challenge','closure-confirm','local-session'].includes(input.action)) this.ownerLease.revoke();
    if (OFFLINE_OWNER_ENABLED && ['register', 'login', 'logout', 'phone-login', 'phone-bind', 'huawei-login', 'huawei-bind'].includes(input.action)) this.revokeLocal();
    if (['register', 'login', 'logout', 'phone-login', 'phone-bind', 'huawei-login', 'huawei-bind'].includes(input.action)) this.mediaIdentity();
    if (this.seen.length >= 256) {
      this.send(input.id, 429, { code: 'too-many-attempts', error: '请稍后重新打开账号页。' }, epoch, input.version);
      return;
    }
    this.seen.push(input.id);
    if (input.action === 'local-session') {
      this.issueLocal(input, epoch).catch(() => {});
      return;
    }
    if (!this.available()) {
      this.send(input.id, 503, unavailableBody(input.action), epoch, input.version);
      return;
    }
    if (input.action !== 'session' && input.action !== 'phone-status' && input.action !== 'providers') {
      const now: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
      if (Number.isFinite(now) && now < NativeAuthHost.retryAt) {
        this.send(input.id, 429, { code: 'too-many-attempts', error: '请稍后重试。' }, epoch, input.version);
        return;
      }
    }
    if (NativeAuthHost.activeAction !== undefined) {
      this.send(input.id, 503, operationUnknownBody(input.action), epoch, input.version);
      return;
    }
    NativeAuthHost.activeAction = input.action;
    let transitionStart: number = 0;
    let transitionProof: number = 0;
    if (['register', 'login', 'logout', 'phone-login', 'phone-bind', 'huawei-login', 'huawei-bind'].includes(input.action)) {
      if (this.syncTransitionStarted >= Number.MAX_SAFE_INTEGER) { NativeAuthHost.activeAction = undefined; return; }
      transitionStart = ++this.syncTransitionStarted;
      this.syncTransitionPending = 0;
    }
    if (input.action === 'session' && this.syncTransitionPending > 0) {
      if (input.version === 2) transitionProof = this.syncTransitionPending;
      // Only the first independent proof attempt after mutation can complete it.
      // Timeout, failure or a later ordinary recheck must leave the hold latched.
      this.syncTransitionPending = 0;
    }
    const operation: Operation = { id: input.id, action: input.action, version: input.version, epoch: epoch, ownerLeaseEpoch: this.ownerLease.version(), timedOut: false, replied: false, sessionMayHaveChanged: false, transitionStart: transitionStart, transitionProof: transitionProof };
    if (input.action === 'huawei-login' || input.action === 'huawei-bind') {
      operation.huawei = true;
      this.huaweiOperation = operation;
      this.runHuawei(input, operation).catch(() => {});
      return;
    }
    this.run(input, operation).catch(() => { /* run publishes only sanitized failures. */ });
  }

  private available(): boolean {
    return deviceInfo.sdkApiVersion >= 23 && configuredOrigin(AUTH_API_ORIGIN) &&
      canIUse('SystemCapability.Communication.NetStack') && canIUse('SystemCapability.Security.Asset');
  }

  private live(epoch: number): boolean {
    if (this.disposed || !this.attached || epoch !== this.epoch || !this.active()) return false;
    try { return trustedFrame(this.controller.getUrl()); } catch { return false; }
  }

  private current(operation: Operation): boolean {
    if (operation.timedOut) return false;
    if (operation.huawei === true && (!OFFLINE_OWNER_ENABLED || operation.huaweiSdkStarted === true) && this.huaweiOperation === operation) {
      if (this.disposed || !this.attached || operation.epoch !== this.epoch) return false;
      try { return trustedFrame(this.controller.getUrl()); } catch { return false; }
    }
    return this.live(operation.epoch);
  }

  private send(id: string, status: number, body: AuthBody, epoch: number, version?: number): void {
    if (!this.live(epoch)) return;
    const reply: AuthReply = { id: id, status: status, body: body };
    if (version === 2) reply.version = 2;
    const safe: string = JSON.stringify(reply).replace(/</g, '\\u003c');
    try {
      this.controller.runJavaScript('(function(){if(typeof window.__lanternAuthReceive==="function")' +
        'window.__lanternAuthReceive(' + safe + ');})()').catch(() => {});
    } catch { /* No secret, response body or script is logged. */ }
  }

  private finish(operation: Operation, status: number, body: AuthBody): void {
    if (operation.replied || !this.current(operation)) return;
    operation.replied = true;
    if (operation.transitionStart > 0 && operation.transitionStart === this.syncTransitionStarted && status === 200) {
      this.syncTransitionPending = operation.transitionStart;
      this.syncTransitionAction = operation.action;
      this.syncTransitionExpectedOwner = body.user?.id ?? null;
    } else if (operation.action === 'session' && operation.version === 2 &&
      operation.transitionProof === this.syncTransitionStarted && operation.transitionProof > 0) {
      const lease: TrustedOwnerLease | undefined = this.ownerLease.snapshot();
      if ((status === 200 && lease !== undefined && this.syncTransitionAction !== 'logout') ||
        (status === 401 && body.code === 'unauthenticated' && lease === undefined && this.syncTransitionAction === 'logout')) {
        this.syncTransitionOwner = lease?.uid ?? null;
        this.syncTransitionLeaseEpoch = lease?.authEpoch ?? this.ownerLease.version();
        this.syncTransitionConfirmed = operation.transitionProof;
      }
    }
    this.send(operation.id, status, body, operation.epoch, operation.version);
  }

  private cookieHeaders(response: http.HttpResponse): string[] {
    const headers: Record<string, string | string[]> = response.header as Record<string, string | string[]>;
    const keys: string[] = Object.keys(headers);
    if (keys.length > 64) throw new Error('Unconfirmed');
    const lines: string[] = [];
    let contentType: boolean = false;
    for (const key of keys) {
      const value: string | string[] = headers[key];
      if (key.toLowerCase() === 'content-type') {
        if (typeof value !== 'string' || value.length > 256 ||
          value.split(';')[0].trim().toLowerCase() !== 'application/json') throw new Error('Unconfirmed');
        contentType = true;
      }
      if (key.toLowerCase() === 'set-cookie') {
        if (typeof value === 'string') lines.push(value);
        else if (Array.isArray(value) && value.length <= 16) {
          for (const line of value) {
            if (typeof line !== 'string') throw new Error('Unconfirmed');
            lines.push(line);
          }
        } else throw new Error('Unconfirmed');
      }
    }
    if (!contentType) throw new Error('Unconfirmed');
    const selected: string[] | undefined = productCookieLines(lines);
    if (selected === undefined) throw new Error('Unconfirmed');
    return selected;
  }

  private async fetch(action: string, body: string, token: string | undefined,
    operation: Operation, proof: boolean = false): Promise<http.HttpResponse> {
    if (operation.huawei === true) await this.awaitForeground(operation);
    if (!this.current(operation) || !this.available()) throw new Error('Unconfirmed');
    // There is no caller supplied URL or method, only the fixed policy routes.
    const route: AuthRoute | undefined = authRoute(action);
    if (route === undefined) throw new Error('Unconfirmed');
    const headers: Record<string, string> = { 'Accept': 'application/json', 'Origin': AUTH_API_ORIGIN };
    if (action === 'session' && (operation.version === 2 || proof)) headers['X-Lantern-Session-Proof'] = '2';
    if (action === 'session' && operation.version === 2) headers['X-Lantern-Session-Policy'] = 'active-v1';
    if (route.method === 'POST') headers['Content-Type'] = 'application/json';
    if (token !== undefined) {
      if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Unconfirmed');
      headers['Cookie'] = COOKIE_NAME + '=' + token;
    }
    const request: http.HttpRequest = http.createHttp();
    this.network = request;
    const options: http.HttpRequestOptions = {
      method: route.method === 'GET' ? http.RequestMethod.GET : http.RequestMethod.POST,
      header: headers, usingCache: false, expectDataType: http.HttpDataType.STRING,
      connectTimeout: 10000, readTimeout: 10000, maxLimit: MAX_RESPONSE_BYTES,
      // Executed only under the runtime API23 guard. Compile SDK must include API23+.
      maxRedirects: 0
    };
    if (route.method === 'POST') options.extraData = body;
    try {
      const response: http.HttpResponse = await request.request(AUTH_API_ORIGIN + route.path, options);
      if (operation.huawei === true) await this.awaitForeground(operation);
      if (!this.current(operation) || response.responseCode >= 300 && response.responseCode < 400 ||
        typeof response.result !== 'string' || utf8Length(response.result) > MAX_RESPONSE_BYTES) throw new Error('Unconfirmed');
      return response;
    } finally {
      try { request.destroy(); } catch { /* This request belongs to this operation. */ }
      if (this.network === request) this.network = undefined;
    }
  }

  private huaweiAvailable(): boolean {
    return this.context !== undefined && HuaweiAccountProvider.available();
  }

  private async huaweiSession(token: string | undefined, operation: Operation): Promise<AuthUser> {
    if (token === undefined) throw new Error('Unconfirmed');
    const started: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
    const response: http.HttpResponse = await this.fetch('session', '', token, operation, true);
    if (this.cookieHeaders(response).length !== 0 || response.responseCode !== 200) throw new Error('Unconfirmed');
    const payload: AuthBody = parseResponseBody(response.result as string);
    const user: AuthUser | undefined = publicUser(payload);
    const remaining: number = sessionProofBudget(payload);
    const ended: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
    if (!user || !Number.isFinite(started) || started < 0 || !Number.isFinite(ended) || ended < started || remaining <= ended - started) throw new Error('Unconfirmed');
    return user;
  }

  private async runHuawei(input: AuthRequest, operation: Operation): Promise<void> {
    let timer: number = -1;
    const arm: (milliseconds: number, sdk: boolean) => void = (milliseconds: number, sdk: boolean) => {
      if (timer !== -1) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!this.current(operation)) return;
        operation.timedOut = true;
        operation.replied = true;
        this.wakeForeground();
        this.send(operation.id, sdk ? 408 : 503, sdk ? { code: 'huawei-timeout', error: '华为账号授权已超时，请重试。' } : unknownBody(), operation.epoch);
      }, milliseconds);
    };
    arm(AUTH_TIMEOUT_MS, false);
    try {
      // A future offline identity must be invalidated before any operation
      // that can alter it. This gate is not enabled or used for offline entry.
      if (OFFLINE_OWNER_ENABLED && operation.transitionStart > 0) {
        try { await this.offlineOwnerFence.markPending(AUTH_API_ORIGIN); }
        catch { NativeAuthHost.offlineOwnerPoisoned = true; throw new Error('Unconfirmed'); }
        if (!this.current(operation)) return;
      }
      if (!this.huaweiAvailable() || this.context === undefined) {
        this.finish(operation, 503, { code: 'huawei-unavailable', error: '此设备暂不支持华为账号登录。' });
        return;
      }
      let token: string | undefined = undefined;
      if (NativeAuthHost.quarantined) await this.store.clear();
      else token = await this.store.load(AUTH_API_ORIGIN);
      if (!this.current(operation)) return;
      const providerReply: http.HttpResponse = await this.fetch('providers', '', token, operation);
      if (this.cookieHeaders(providerReply).length !== 0 || providerReply.responseCode !== 200) throw new Error('Unconfirmed');
      const providers: AuthBody = huaweiProviders(parseResponseBody(providerReply.result as string), true);
      if (input.action === 'huawei-bind' ? providers.huaweiBinding !== true : providers.huaweiLogin !== true) {
        this.finish(operation, 503, { code: 'huawei-unavailable', error: '华为账号登录暂不可用。' });
        return;
      }
      const bindingUser: AuthUser | undefined = input.action === 'huawei-bind' ? await this.huaweiSession(token, operation) : undefined;
      if (!this.current(operation)) return;
      arm(180000, true);
      operation.huaweiSdkStarted = true;
      const authorization: HuaweiAuthorization = await new HuaweiAccountProvider().authorize(this.context());
      if (!this.current(operation)) return;
      await this.awaitForeground(operation);
      if (authorization.code === undefined) {
        this.finish(operation, 400, { code: authorization.failure === 'huawei-cancelled' ? 'huawei-cancelled' : 'huawei-authorization-failed', error: authorization.failure === 'huawei-cancelled' ? '已取消华为账号授权。' : '华为账号授权未完成，请重试。' });
        return;
      }
      // SDK time is separate from the network/Asset budget. Never resend this code.
      arm(AUTH_TIMEOUT_MS, false);
      operation.sessionMayHaveChanged = true;
      const response: http.HttpResponse = await this.fetch(input.action, JSON.stringify({ code: authorization.code }), token, operation);
      authorization.code = undefined;
      const lines: string[] = this.cookieHeaders(response);
      const payload: AuthBody = parseResponseBody(response.result as string);
      if (response.responseCode !== 200) {
        if (lines.length !== 0) throw new Error('Unconfirmed');
        const failure: AuthReply = huaweiFailure(response.responseCode, payload);
        if (failure.body.code !== 'auth-state-unknown') operation.sessionMayHaveChanged = false;
        this.finish(operation, failure.status, failure.body);
        return;
      }
      const user: AuthUser | undefined = publicUser(payload);
      if (!user) throw new Error('Unconfirmed');
      if (input.action === 'huawei-bind') {
        if (lines.length !== 0 || payload.ok !== true || !bindingUser || user.id !== bindingUser.id) throw new Error('Unconfirmed');
        const confirmed: AuthUser = await this.huaweiSession(token, operation);
        if (confirmed.id !== bindingUser.id) throw new Error('Unconfirmed');
        operation.sessionMayHaveChanged = false;
        NativeAuthHost.quarantined = false;
        this.finish(operation, 200, { ok: true, user: confirmed });
      } else {
        const cookie: AuthCookie | undefined = sessionCookie(lines);
        if (!cookie || cookie.token === '' || cookie.maxAge < 1 || payload.capabilities?.passwordLogin !== true || !this.current(operation)) throw new Error('Unconfirmed');
        await this.store.save(AUTH_API_ORIGIN, cookie.token, cookie.maxAge);
        const confirmed: AuthUser = await this.huaweiSession(cookie.token, operation);
        if (confirmed.id !== user.id) throw new Error('Unconfirmed');
        operation.sessionMayHaveChanged = false;
        NativeAuthHost.quarantined = false;
        this.finish(operation, 200, { user: confirmed, capabilities: capabilities(true) });
      }
    } catch {
      if (operation.sessionMayHaveChanged) NativeAuthHost.quarantined = true;
      this.finish(operation, 503, unknownBody());
    } finally {
      if (timer !== -1) clearTimeout(timer);
      if (operation.sessionMayHaveChanged) {
        NativeAuthHost.quarantined = true;
        try { await this.store.clear(); } catch {}
      }
      if (this.huaweiOperation === operation) this.huaweiOperation = undefined;
      this.wakeForeground();
      NativeAuthHost.activeAction = undefined;
    }
  }

  private async run(input: AuthRequest, operation: Operation): Promise<void> {
    const timer: number = setTimeout(() => {
      if (!this.current(operation)) return;
      operation.timedOut = true;
      operation.replied = true;
      // A UI deadline is not HTTP completion. Keep the operation slot until the
      // real native request/Asset operation settles, even after publishing 503.
      this.send(operation.id, 503, operationUnknownBody(input.action), operation.epoch, operation.version);
    }, AUTH_TIMEOUT_MS);
    try {
      if (OFFLINE_OWNER_ENABLED && operation.transitionStart > 0) {
        try { await this.offlineOwnerFence.markPending(AUTH_API_ORIGIN); }
        catch { NativeAuthHost.offlineOwnerPoisoned = true; throw new Error('Unconfirmed'); }
        if (!this.current(operation)) return;
      }
      let token: string | undefined = undefined;
      if (NativeAuthHost.quarantined) await this.store.clear();
      else token = await this.store.load(AUTH_API_ORIGIN);
      if (!this.current(operation)) return;
      let bindingUser: AuthUser | undefined = undefined;
      if (input.action === 'phone-bind') {
        // The old owner comes only from a fresh server proof using this host's
        // private cookie. No JS body/userId can pick a binding owner.
        const before: http.HttpResponse = await this.fetch('session', '', token, operation);
        if (this.cookieHeaders(before).length !== 0) {
          NativeAuthHost.quarantined = true;
          await this.store.clear();
          throw new Error('Unconfirmed');
        }
        const existing: AuthBody = parseResponseBody(before.result as string);
        if (before.responseCode !== 200) {
          if (before.responseCode === 401) {
            await this.store.clear();
            NativeAuthHost.quarantined = false;
          }
          const rejected: AuthReply = publicFailure(before.responseCode, existing);
          this.finish(operation, rejected.status, rejected.body);
          return;
        }
        bindingUser = publicUser(existing);
        if (!bindingUser || token === undefined || existing.capabilities?.passwordLogin !== true) throw new Error('Unconfirmed');
      }
      // Even an empty store probes the real service. Local absence must not hide
      // backend auth-disabled, transport failures, or manufacture server evidence.
      let body: string = input.body === undefined ? '{}' : JSON.stringify(input.body);
      if (input.action === 'closure-confirm') {
        const lease: TrustedOwnerLease | undefined = this.ownerLease.snapshot();
        if (!token || !lease || lease.authEpoch !== operation.ownerLeaseEpoch) {
          this.finish(operation, 401, unauthenticatedBody());
          return;
        }
        if (!input.body || lease.uid !== input.body.expectedOwnerId) {
          this.finish(operation, 403, {code:'confirmation-refused'});
          return;
        }
        // The expected UID is a constraint. Only the native proof chooses the owner.
        const confirmation: AuthCredentials = {caseId:input.body.caseId, challenge:input.body.challenge, expectedOwnerId:lease.uid};
        body = JSON.stringify(confirmation);
      }
      const identityMutation: boolean = ['register', 'login', 'logout', 'phone-bind', 'phone-login'].includes(input.action);
      if (identityMutation) operation.sessionMayHaveChanged = true;
      const started: number = input.version === 2 ? systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false) : 0;
      if (input.version === 2 && (!Number.isFinite(started) || started < 0)) throw new Error('Unconfirmed');
      const response: http.HttpResponse = await this.fetch(input.action, body, token, operation);
      const lines: string[] = this.cookieHeaders(response);
      const absentClosure: boolean = input.action === 'closure-confirm' && response.responseCode === 404;
      const payload: AuthBody = absentClosure ? {} : parseResponseBody(response.result as string);
      if (response.responseCode === 429) {
        const headers: Record<string, string | string[]> = response.header as Record<string, string | string[]>;
        const names: string[] = Object.keys(headers).filter((key: string) => key.toLowerCase() === 'retry-after');
        const value: string | string[] | undefined = names.length === 1 ? headers[names[0]] : undefined;
        if (typeof value === 'string' && /^[0-9]{1,5}$/.test(value)) {
          const seconds: number = Number(value);
          const now: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
          if (Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400 && Number.isFinite(now) && now >= 0) NativeAuthHost.retryAt = now + seconds * 1000;
        }
      }
      // The fixed backend never rotates cookies on session/rejection. Treat an
      // unexpected rotation as unknown instead of proving an obsolete token.
      const cookieAllowed: boolean = response.responseCode === 200 && ['register', 'login', 'logout', 'phone-login'].includes(input.action);
      if (!cookieAllowed && lines.length !== 0) {
        this.ownerLease.revoke();
        NativeAuthHost.quarantined = true;
        await this.store.clear();
        throw new Error('Unconfirmed');
      }
      if (input.action === 'closure-confirm') {
        const lease: TrustedOwnerLease | undefined = this.ownerLease.snapshot();
        if (!lease || lease.authEpoch !== operation.ownerLeaseEpoch || lease.uid !== input.body?.expectedOwnerId) throw new Error('Unconfirmed');
        if (absentClosure) this.finish(operation, 404, {code:'not-found'});
        else if (response.responseCode === 401 && payload.code === 'unauthenticated') {
          this.ownerLease.revoke();
          this.finish(operation, 401, unauthenticatedBody());
        } else if (response.responseCode === 403 && payload.code === 'confirmation-refused') this.finish(operation, 403, {code:'confirmation-refused'});
        else if (response.responseCode === 200 && Object.keys(payload).sort().join(',') === 'caseId,status' &&
          payload.status === 'identity-confirmed' && payload.caseId === input.body?.caseId) {
          this.finish(operation, 200, {status:'identity-confirmed', caseId:payload.caseId});
        } else throw new Error('Unconfirmed');
        return;
      }
      if (input.action === 'phone-challenge' && response.responseCode === 202) {
        if (input.body === undefined) throw new Error('Unconfirmed');
        this.finish(operation, 202, phoneChallenge(payload, input.body));
        return;
      }
      if (response.responseCode !== 200) {
        // Explicit credential rejection does not revoke an otherwise valid old session.
        if (input.action === 'session' && response.responseCode === 401) {
          this.mediaIdentity();
          if (OFFLINE_OWNER_ENABLED) {
            this.revokeLocal();
            if (token !== undefined) {
              try { await this.offlineOwnerFence.markPending(AUTH_API_ORIGIN); }
              catch { NativeAuthHost.offlineOwnerPoisoned = true; }
            }
          }
          await this.store.clear();
        }
        if (input.action === 'session' && response.responseCode === 401) NativeAuthHost.quarantined = false;
        const failure: AuthReply = phoneAction(input.action) ? phoneFailure(response.responseCode, payload) : publicFailure(response.responseCode, payload);
        // Only recognized phone rejections/closed-provider responses prove that
        // this request did not mutate. An unexpected protocol keeps quarantine.
        const rejected: boolean = phoneAction(input.action) ? failure.status === response.responseCode &&
          (failure.body.code === 'phone-unavailable' || [400, 401, 409, 410, 429].includes(failure.status)) :
          [400, 401, 403, 409, 413, 429].includes(response.responseCode);
        if (rejected) operation.sessionMayHaveChanged = false;
        if (operation.sessionMayHaveChanged) NativeAuthHost.quarantined = true;
        this.finish(operation, failure.status, failure.body);
        return;
      }
      if (input.action === 'phone-status') {
        this.finish(operation, 200, phoneStatus(payload));
        return;
      }
      if (input.action === 'providers') {
        this.finish(operation, 200, huaweiProviders(payload, this.huaweiAvailable()));
        return;
      }
      // A challenge has only one success shape/status; 200 cannot mean sent.
      if (input.action === 'phone-challenge') throw new Error('Unconfirmed');
      if (input.action === 'logout') {
        const cookie: AuthCookie | undefined = sessionCookie(lines);
        if (!cookie || cookie.token !== '' || cookie.maxAge !== 0 || payload.ok !== true) throw new Error('Unconfirmed');
        await this.store.clear();
        if (!this.current(operation)) return;
        operation.sessionMayHaveChanged = false;
        NativeAuthHost.quarantined = false;
        this.finish(operation, 200, { ok: true, capabilities: capabilities(true) });
        return;
      }
      let user: AuthUser | undefined = publicUser(payload);
      if (!user || payload.capabilities?.passwordLogin !== true) throw new Error('Unconfirmed');
      if (input.action === 'session' && token === undefined) throw new Error('Unconfirmed');
      if (input.version === 2) {
        const remaining: number = sessionProofBudget(payload);
        let ended: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
        let validForMs: number = Math.floor(remaining - (ended - started));
        if (!Number.isFinite(ended) || ended < started || !Number.isSafeInteger(validForMs) || validForMs <= 0 || validForMs > 43200000) throw new Error('Unconfirmed');
        const sessionHeaders: Record<string, string | string[]> = response.header as Record<string, string | string[]>;
        const retentionKeys: string[] = Object.keys(sessionHeaders).filter((key: string) => key.toLowerCase() === 'x-lantern-session-retain-seconds');
        if (retentionKeys.length > 0) {
          const lifetime: string | string[] = sessionHeaders[retentionKeys[0]];
          if (retentionKeys.length !== 1 || typeof lifetime !== 'string' || !/^[1-9][0-9]{0,6}$/.test(lifetime) ||
            Number(lifetime) > 2592000 || token === undefined) throw new Error('Unconfirmed');
          await this.store.retainCurrent(AUTH_API_ORIGIN, token, Date.now() + Number(lifetime) * 1000 - Math.ceil(ended - started));
          if (!this.current(operation)) return;
          const updated: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
          if (!Number.isFinite(updated) || updated < ended) throw new Error('Unconfirmed');
          ended = updated;
          validForMs = Math.floor(remaining - (ended - started));
          if (validForMs <= 0) throw new Error('Unconfirmed');
        }
        operation.sessionMayHaveChanged = false;
        NativeAuthHost.quarantined = false;
        // This branch is the existing strict v2 session proof. Preserve its wire
        // reply and project only the remaining monotonic lifetime to native media.
        const published: boolean = this.current(operation) && this.ownerLease.publishVerifiedV2(user.id, ended, validForMs, operation.ownerLeaseEpoch);
        if (!published) throw new Error('Unconfirmed');
        if (OFFLINE_OWNER_ENABLED && published && !NativeAuthHost.offlineOwnerPoisoned) {
          const proof: TrustedOwnerLease | undefined = this.ownerLease.snapshot();
          if (proof !== undefined && proof.uid === user.id) {
            if (this.localLease !== undefined && this.localLease.uid !== proof.uid) this.revokeLocal();
            const confirmedLogin: boolean = operation.transitionProof > 0 && operation.transitionProof === this.syncTransitionStarted &&
              ['register', 'login', 'phone-login', 'huawei-login'].includes(this.syncTransitionAction) &&
              this.syncTransitionExpectedOwner === proof.uid;
            let saved: boolean = false;
            try {
              if (token === undefined) throw new Error('Unconfirmed');
              saved = await this.offlineOwnerFence.saveVerified(AUTH_API_ORIGIN, { uid: proof.uid, username: user.username }, confirmedLogin, token, validForMs);
              const after: TrustedOwnerLease | undefined = this.ownerLease.snapshot();
              if (!this.current(operation) || after === undefined || after.uid !== proof.uid || after.authEpoch !== proof.authEpoch) {
                await this.offlineOwnerFence.markPending(AUTH_API_ORIGIN);
                return;
              }
            } catch {
              NativeAuthHost.offlineOwnerPoisoned = true;
              this.ownerLease.revoke();
              this.revokeLocal();
              try { await this.offlineOwnerFence.markPending(AUTH_API_ORIGIN); } catch {}
              throw new Error('Unconfirmed');
            }
            if (!saved) { this.ownerLease.revoke(); this.revokeLocal(); throw new Error('Unconfirmed'); }
          }
        }
        this.mediaIdentity(user.id);
        this.finish(operation, 200, { user: user, capabilities: capabilities(true), session: { validForMs: validForMs } });
        return;
      }
      if (input.action === 'phone-bind') {
        if (!bindingUser || user.id !== bindingUser.id || payload.ok !== true || payload.phone !== input.body?.phone) throw new Error('Unconfirmed');
        const proof: http.HttpResponse = await this.fetch('session', '', token, operation);
        if (this.cookieHeaders(proof).length !== 0) throw new Error('Unconfirmed');
        const confirmed: AuthBody = parseResponseBody(proof.result as string);
        const same: AuthUser | undefined = publicUser(confirmed);
        if (proof.responseCode !== 200 || !same || same.id !== bindingUser.id || confirmed.capabilities?.passwordLogin !== true) throw new Error('Unconfirmed');
        operation.sessionMayHaveChanged = false;
        NativeAuthHost.quarantined = false;
        this.finish(operation, 200, { ok: true, user: same, phone: payload.phone, capabilities: phoneSuccessCapabilities(payload) });
        return;
      }
      if (input.action !== 'session') {
        const cookie: AuthCookie | undefined = sessionCookie(lines);
        if (!cookie || cookie.token === '' || cookie.maxAge < 1) throw new Error('Unconfirmed');
        if (!this.current(operation)) return;
        await this.store.save(AUTH_API_ORIGIN, cookie.token, cookie.maxAge);
        if (!this.current(operation)) return;
        // The mutation JSON never selects an identity by itself.
        const proof: http.HttpResponse = await this.fetch('session', '', cookie.token, operation);
        if (this.cookieHeaders(proof).length !== 0) throw new Error('Unconfirmed');
        const confirmed: AuthBody = parseResponseBody(proof.result as string);
        const same: AuthUser | undefined = publicUser(confirmed);
        if (proof.responseCode !== 200 || !same || same.id !== user.id ||
          confirmed.capabilities?.passwordLogin !== true) throw new Error('Unconfirmed');
        user = same;
      }
      operation.sessionMayHaveChanged = false;
      NativeAuthHost.quarantined = false;
      this.finish(operation, 200, { user: user, capabilities: input.action === 'phone-login' ? phoneSuccessCapabilities(payload) : capabilities(true) });
    } catch {
      if (operation.sessionMayHaveChanged) NativeAuthHost.quarantined = true;
      this.finish(operation, 503, operationUnknownBody(input.action));
    } finally {
      clearTimeout(timer);
      // A late asset write after a timeout/navigation must not resurrect a session.
      // Keep the operation slot until cleanup settles; never free it merely on abort.
      if (operation.sessionMayHaveChanged) {
        NativeAuthHost.quarantined = true;
        try { await this.store.clear(); } catch { /* Future session probes must still use the real Asset API. */ }
      }
      NativeAuthHost.activeAction = undefined;
    }
  }
}
