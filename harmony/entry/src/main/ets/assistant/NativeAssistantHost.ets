import { webview } from '@kit.ArkWeb';
import { ONLINE_LEARNING_ASSISTANT_ENABLED } from '../build/BuildCapabilities';
import http from '@ohos.net.http';
import deviceInfo from '@ohos.deviceInfo';
import { util } from '@kit.ArkTS';
import { AssistantStream } from './AssistantStream';
import { AUTH_API_ORIGIN } from '../auth/AuthConfiguration';
import { trustedFrame, utf8Length } from '../auth/AuthPolicy';
import { TrustedOwnerLease, TrustedOwnerProvider } from '../media/VerifiedOwnerLease';
import { AssistantConfig, AssistantSecret, AssistantStore, PublicAssistantConfig,
  publicAssistantConfig, validAssistantConfig } from './AssistantStore';

interface AssistantRequest {
  version: number;
  id: string;
  owner: string;
  action: string;
  config?: AssistantConfig;
  apiKey?: string;
  question?: string;
  attachment?: string;
}
interface AssistantReply {
  version: number;
  id: string;
  ok: boolean;
  code?: string;
  config?: PublicAssistantConfig;
  answer?: string;
  partial?: boolean;
}
interface CompletionMessage { role: string; content: string; }
interface CompletionChoice { message: CompletionMessage; finish_reason?: string; }
interface CompletionResponse { choices: CompletionChoice[]; }
interface ThinkingMode { type: string; }
interface CompletionBody { model: string; messages: CompletionMessage[]; max_tokens: number; stream: boolean; thinking?: ThinkingMode; }
interface Operation {
  id: string;
  owner: TrustedOwnerLease;
  cancelled: boolean;
  network?: http.HttpRequest;
  abort?: () => void;
}
const PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":"/"}],' +
  '"methodList":[' + ['request', 'cancel'].map((method: string) => '{"methodName":"' + method +
  '","urlPermissionList":[{"scheme":"https","host":"lantern.local","port":"","path":"/"}]}').join(',') + ']}}';

function parseRequest(raw: string): AssistantRequest | undefined {
  if (typeof raw !== 'string' || utf8Length(raw) > 100000) return undefined;
  try {
    const request: AssistantRequest = JSON.parse(raw) as AssistantRequest;
    if (request === null || typeof request !== 'object' || request.version !== 1 ||
      typeof request.id !== 'string' || !/^assistant-[a-f0-9-]{36}$/.test(request.id) ||
      typeof request.owner !== 'string' || !/^usr_[a-f0-9-]{36}$/i.test(request.owner) ||
      !['status', 'save', 'clear', 'test', 'ask'].includes(request.action)) return undefined;
    const keys: string[] = ['version', 'id', 'owner', 'action'];
    if (request.action === 'save') {
      if (request.config === undefined || !validAssistantConfig(request.config) ||
        Object.keys(request.config).sort().join(',') !== 'baseUrl,model,provider' ||
        typeof request.apiKey !== 'string' || !/^[\x21-\x7e]{0,256}$/.test(request.apiKey)) return undefined;
      keys.push('config', 'apiKey');
    }
    if (request.action === 'ask') {
      if (typeof request.question !== 'string' || !request.question.trim() || request.question.length > 16000 ||
        typeof request.attachment !== 'string' || utf8Length(request.attachment) > 32768) return undefined;
      keys.push('question', 'attachment');
    }
    return Object.keys(request).sort().join(',') === keys.sort().join(',') ? request : undefined;
  } catch { return undefined; }
}

/** Only user-initiated assistant requests. The key stays in native Asset/HTTP memory. */
export class NativeAssistantHost {
  private store: AssistantStore = new AssistantStore();
  private operation: Operation | undefined = undefined;
  private disposed: boolean = false;
  private attached: boolean = false;
  private seen: Set<string> = new Set<string>();
  private unsubscribe: () => void;

  private controller: webview.WebviewController;
  private active: () => boolean;
  private owners: TrustedOwnerProvider;
  constructor(controller: webview.WebviewController, active: () => boolean, owners: TrustedOwnerProvider) {
    this.controller = controller; this.active = active; this.owners = owners;
    this.unsubscribe = owners.subscribe(() => this.invalidate());
  }
  attach(): boolean {
    if (!ONLINE_LEARNING_ASSISTANT_ENABLED) return false;
    try {
      this.controller.registerJavaScriptProxy(this, 'LanternAssistantHost', ['request', 'cancel'], [], PERMISSION);
      this.attached = true; return true;
    } catch { return false; }
  }
  private live(): boolean {
    try { return ONLINE_LEARNING_ASSISTANT_ENABLED && !this.disposed && this.attached && this.active() && trustedFrame(this.controller.getUrl()); }
    catch { return false; }
  }
  private current(operation: Operation): boolean {
    const owner: TrustedOwnerLease | undefined = this.owners.snapshot();
    return this.operation === operation && !operation.cancelled && this.live() && owner !== undefined &&
      owner.uid === operation.owner.uid && owner.authEpoch === operation.owner.authEpoch;
  }
  private reply(value: AssistantReply): void {
    if (!this.live()) return;
    const encoded: string = JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    this.controller.runJavaScript('window.__LANTERN_ASSISTANT_REPLY__?.(' + encoded + ')').catch(() => {});
  }
  request(raw: string): void {
    if (!ONLINE_LEARNING_ASSISTANT_ENABLED) return;
    let frame: string;
    try { frame = this.controller.getLastJavascriptProxyCallingFrameUrl(); } catch { return; }
    if (!trustedFrame(frame) || !this.live()) return;
    const input: AssistantRequest | undefined = parseRequest(raw);
    if (input === undefined) return;
    if (this.seen.has(input.id)) return;
    this.seen.add(input.id);
    if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value);
    const owner: TrustedOwnerLease | undefined = this.owners.snapshot();
    if (owner === undefined || owner.uid !== input.owner) {
      this.reply({ version: 1, id: input.id, ok: false, code: 'unauthorized' }); return;
    }
    if (deviceInfo.sdkApiVersion < 23) {
      this.reply({ version: 1, id: input.id, ok: false, code: 'unavailable' }); return;
    }
    if (this.operation !== undefined) {
      this.reply({ version: 1, id: input.id, ok: false, code: 'busy' }); return;
    }
    const operation: Operation = { id: input.id, owner: owner, cancelled: false };
    this.operation = operation;
    void this.perform(input, operation);
  }
  private async perform(input: AssistantRequest, operation: Operation): Promise<void> {
    if (!ONLINE_LEARNING_ASSISTANT_ENABLED) return;
    try {
      let secret: AssistantSecret | undefined;
      if (input.action === 'clear') await this.store.clear(operation.owner.uid);
      else secret = await this.store.load(operation.owner.uid);
      if (!this.current(operation)) return;
      if (input.action === 'save') {
        const config: AssistantConfig = input.config!;
        const sameTarget: boolean = secret !== undefined && secret.provider === config.provider && secret.baseUrl === config.baseUrl;
        const key: string = input.apiKey || (sameTarget ? secret!.apiKey : '');
        if (!key) throw new Error('invalid');
        secret = { version: 1, origin: AUTH_API_ORIGIN, provider: config.provider,
          baseUrl: config.baseUrl.replace(/\/$/, ''), model: config.model, apiKey: key };
        await this.store.save(operation.owner.uid, secret);
      }
      if (!this.current(operation)) return;
      if (input.action === 'ask' || input.action === 'test') {
        if (secret === undefined) throw new Error('unconfigured');
        const question: string = input.action === 'test' ? 'Reply with OK.' : input.question! +
          (input.attachment ? '\n\n用户附加的文本\n' + input.attachment : '');
        const answer: string = await this.complete(secret, question, input.action === 'test', operation);
        if (this.current(operation)) this.reply({ version: 1, id: input.id, ok: true,
          answer: input.action === 'test' ? undefined : answer });
      } else if (this.current(operation)) {
        this.reply({ version: 1, id: input.id, ok: true, config: publicAssistantConfig(secret) });
      }
    } catch (error) {
      if (this.current(operation)) {
        const message: string = (error as Error).message;
        const code: string = ['invalid','unconfigured','storage','auth','balance','rate','response','timeout','network'].includes(message) ? message : 'network';
        this.reply({ version: 1, id: input.id, ok: false, code: code });
      }
    } finally {
      try { operation.network?.destroy(); } catch {}
      if (this.operation === operation) this.operation = undefined;
    }
  }
  private async complete(secret: AssistantSecret, question: string, testing: boolean, operation: Operation): Promise<string> {
    if (!ONLINE_LEARNING_ASSISTANT_ENABLED) throw new Error('unavailable');
    const request: http.HttpRequest = http.createHttp();
    operation.network = request;
    const messages: CompletionMessage[] = [{ role: 'user', content: question }];
    const payload: CompletionBody = { model: secret.model, messages: messages, max_tokens: testing ? 32 : 2048, stream: !testing };
    if (secret.provider === 'deepseek') payload.thinking = { type: 'disabled' };
    const body: string = JSON.stringify(payload);
    const options: http.HttpRequestOptions = {
      method: http.RequestMethod.POST, header: { 'Content-Type': 'application/json', 'Accept': testing ? 'application/json' : 'text/event-stream',
        'Authorization': 'Bearer ' + secret.apiKey }, extraData: body, usingCache: false,
      expectDataType: http.HttpDataType.STRING, connectTimeout: 10000, readTimeout: 60000,
      maxLimit: 262144, maxRedirects: 0
    };
    if (!testing) return this.stream(request, secret.baseUrl + '/chat/completions', options, operation);
    let response: http.HttpResponse;
    try {
      response = await request.request(secret.baseUrl + '/chat/completions', options);
    } catch (error) { throw new Error((error as Error).message.includes('timed') ? 'timeout' : 'network'); }
    if (!this.current(operation)) throw new Error('network');
    if (response.responseCode === 401 || response.responseCode === 403) throw new Error('auth');
    if (response.responseCode === 402) throw new Error('balance');
    if (response.responseCode === 429) throw new Error('rate');
    if (response.responseCode !== 200 || typeof response.result !== 'string') throw new Error('response');
    try {
      const value: CompletionResponse = JSON.parse(response.result) as CompletionResponse;
      const answer: string = value.choices[0].message.content;
      if (typeof answer !== 'string' || answer.trim().length === 0 || utf8Length(answer) > 131072) throw new Error();
      return answer;
    } catch { throw new Error('response'); }
  }
  private async stream(request: http.HttpRequest, url: string, options: http.HttpRequestOptions, operation: Operation): Promise<string> {
    const parser: AssistantStream = new AssistantStream();
    const decoder: util.TextDecoder = new util.TextDecoder('utf-8', { fatal: true });
    let count: number = 0;
    let last: string = '';
    let ended: boolean = false;
    let status: number = 0;
    let malformed: boolean = false;
    return new Promise<string>((resolve, reject) => {
      let settled: boolean = false;
      const fail = (code: string): void => {
        if (settled) return;
        settled = true; clearTimeout(timer); operation.abort = undefined;
        try { request.destroy(); } catch {}
        reject(new Error(code));
      };
      const finish = (): void => {
        if (settled || !ended || !status) return;
        if (!this.current(operation)) { fail('network'); return; }
        if (status === 401 || status === 403) { fail('auth'); return; }
        if (status === 402) { fail('balance'); return; }
        if (status === 429) { fail('rate'); return; }
        if (status !== 200 || malformed) { fail('response'); return; }
        try {
          // API 12+ preserves final UTF-8 validation. The deprecated
          // decodeWithStream returns undefined for empty input on Harmony.
          parser.push(decoder.decodeToString(new Uint8Array(0), { stream: false }));
          const answer: string = parser.finish();
          settled = true; clearTimeout(timer); operation.abort = undefined; resolve(answer);
        } catch { fail('response'); }
      };
      const timer: number = setTimeout(() => fail('timeout'), 60000);
      operation.abort = () => fail('network');
      request.on('dataReceive', (chunk: ArrayBuffer) => {
        if (settled || !this.current(operation)) { fail('network'); return; }
        count += chunk.byteLength;
        if (count > 262144) { fail('response'); return; }
        try {
          const answer: string = parser.push(decoder.decodeToString(new Uint8Array(chunk), { stream: true }));
          if (answer !== last && answer) {
            last = answer;
            this.reply({ version: 1, id: operation.id, ok: true, partial: true, answer: answer });
          }
        } catch {
          // Error bodies need their HTTP status mapped first; discard their text.
          malformed = true;
          if (status === 200) fail('response');
        }
      });
      request.on('dataEnd', () => { ended = true; finish(); });
      request.requestInStream(url, options).then((code: number) => { status = code; finish(); })
        .catch(() => fail('network'));
    });
  }
  cancel(id: string): void {
    let frame: string;
    try { frame = this.controller.getLastJavascriptProxyCallingFrameUrl(); } catch { return; }
    if (!trustedFrame(frame) || !this.live() || this.operation?.id !== id) return;
    this.invalidate();
  }
  invalidate(): void {
    if (this.operation !== undefined) {
      this.operation.cancelled = true;
      this.operation.abort?.();
      try { this.operation.network?.destroy(); } catch {}
    }
  }
  dispose(): void {
    this.invalidate(); this.unsubscribe(); this.disposed = true;
    try { this.controller.deleteJavaScriptRegister('LanternAssistantHost'); } catch {}
  }
}
