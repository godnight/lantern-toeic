import { webview } from '@kit.ArkWeb';
import { ONLINE_LEARNING_ASSISTANT_ENABLED } from '../build/BuildCapabilities';
import { abilityAccessCtrl, common } from '@kit.AbilityKit';
import { speechRecognizer } from '@kit.CoreSpeechKit';
import { trustedFrame } from '../auth/AuthPolicy';
import { TrustedOwnerLease, TrustedOwnerProvider } from '../media/VerifiedOwnerLease';

interface SpeechRequest { version: number; id: string; owner: string; }
interface SpeechReply { version: number; id: string; ok: boolean; state?: string; text?: string; code?: string; }
interface SpeechOperation {
  id: string;
  owner: TrustedOwnerLease;
  engine?: speechRecognizer.SpeechRecognitionEngine;
  timer: number;
  text: string;
  listening: boolean;
  finishing: boolean;
  cancelled: boolean;
  creating: boolean;
  releasing: boolean;
}
const PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":"/"}],' +
  '"methodList":[' + ['start', 'finish', 'cancel'].map((method: string) => '{"methodName":"' + method +
  '","urlPermissionList":[{"scheme":"https","host":"lantern.local","port":"","path":"/"}]}').join(',') + ']}}';

/** Foreground, explicit short Mandarin dictation. System offline recognizer owns
 * microphone capture; no recording file, audio upload or model request exists. */
export class AssistantSpeechHost {
  private controller: webview.WebviewController;
  private context: () => common.UIAbilityContext;
  private active: () => boolean;
  private owners: TrustedOwnerProvider;
  private beforeCapture: () => Promise<void>;
  private operation: SpeechOperation | undefined = undefined;
  private attached: boolean = false;
  private disposed: boolean = false;
  private seen: Set<string> = new Set<string>();
  private unsubscribe: () => void;

  constructor(controller: webview.WebviewController, context: () => common.UIAbilityContext,
    active: () => boolean, owners: TrustedOwnerProvider, beforeCapture: () => Promise<void>) {
    this.controller = controller; this.context = context; this.active = active;
    this.owners = owners; this.beforeCapture = beforeCapture;
    this.unsubscribe = owners.subscribe(() => this.invalidate());
  }
  attach(): boolean {
    if (!ONLINE_LEARNING_ASSISTANT_ENABLED) return false;
    try {
      this.controller.registerJavaScriptProxy(this, 'LanternAssistantSpeechHost', ['start', 'finish', 'cancel'], [], PERMISSION);
      this.attached = true; return true;
    } catch { return false; }
  }
  busy(): boolean { return this.operation !== undefined; }
  private live(): boolean {
    try { return ONLINE_LEARNING_ASSISTANT_ENABLED && !this.disposed && this.attached && this.active() && trustedFrame(this.controller.getUrl()); }
    catch { return false; }
  }
  private caller(): boolean {
    try { return this.live() && trustedFrame(this.controller.getLastJavascriptProxyCallingFrameUrl()); }
    catch { return false; }
  }
  private current(operation: SpeechOperation): boolean {
    const owner: TrustedOwnerLease | undefined = this.owners.snapshot();
    return this.operation === operation && !operation.cancelled && this.live() && owner !== undefined &&
      owner.uid === operation.owner.uid && owner.authEpoch === operation.owner.authEpoch;
  }
  private reply(value: SpeechReply): void {
    if (!this.live()) return;
    const encoded: string = JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    this.controller.runJavaScript('window.__LANTERN_ASSISTANT_SPEECH__?.(' + encoded + ')').catch(() => {});
  }
  start(raw: string): void {
    if (!ONLINE_LEARNING_ASSISTANT_ENABLED) return;
    if (!this.caller() || typeof raw !== 'string' || raw.length > 256) return;
    let input: SpeechRequest;
    try { input = JSON.parse(raw) as SpeechRequest; } catch { return; }
    if (input === null || typeof input !== 'object' || Object.keys(input).sort().join(',') !== 'id,owner,version' ||
      input.version !== 1 || typeof input.id !== 'string' || !/^speech-[a-f0-9-]{36}$/.test(input.id) ||
      typeof input.owner !== 'string' || !/^usr_[a-f0-9-]{36}$/i.test(input.owner) || this.seen.has(input.id)) return;
    this.seen.add(input.id);
    if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value);
    const owner: TrustedOwnerLease | undefined = this.owners.snapshot();
    if (owner === undefined || owner.uid !== input.owner) { this.reply({ version: 1, id: input.id, ok: false, code: 'unauthorized' }); return; }
    if (this.busy()) { this.reply({ version: 1, id: input.id, ok: false, code: 'busy' }); return; }
    if (!canIUse('SystemCapability.AI.SpeechRecognizer')) { this.reply({ version: 1, id: input.id, ok: false, code: 'unsupported' }); return; }
    const operation: SpeechOperation = { id: input.id, owner: owner, timer: -1, text: '', listening: false,
      finishing: false, cancelled: false, creating: false, releasing: false };
    this.operation = operation;
    operation.timer = setTimeout(() => this.fail(operation, 'timeout'), 45000);
    void this.begin(operation);
  }
  private async begin(operation: SpeechOperation): Promise<void> {
    try {
      // The shared ear/guided-speaking gate is acquired before requesting mic.
      await this.beforeCapture();
      if (!this.current(operation)) return;
      const context: common.UIAbilityContext = this.context();
      const manager: abilityAccessCtrl.AtManager = abilityAccessCtrl.createAtManager();
      if (manager.verifyAccessTokenSync(context.applicationInfo.accessTokenId, 'ohos.permission.MICROPHONE') !== 0) {
        const permission = await manager.requestPermissionsFromUser(context, ['ohos.permission.MICROPHONE']);
        if (!this.current(operation)) return;
        if (permission.authResults.length !== 1 || permission.authResults[0] !== 0) { this.fail(operation, 'permission'); return; }
      }
      if (!this.current(operation)) return;
      operation.creating = true;
      const engine: speechRecognizer.SpeechRecognitionEngine = await speechRecognizer.createEngine({
        language: 'zh-CN', online: 1, extraParams: { locate: 'CN', recognizerMode: 'short' }
      });
      operation.creating = false;
      operation.engine = engine;
      if (!this.current(operation)) { this.release(operation); return; }
      engine.setListener({
        onStart: (id: string, message: string): void => {
          if (id !== operation.id || !this.current(operation)) return;
          operation.listening = true;
          clearTimeout(operation.timer);
          operation.timer = setTimeout(() => this.finishOperation(operation), 20000);
          this.reply({ version: 1, id: id, ok: true, state: 'listening' });
        },
        onEvent: (id: string, code: number, message: string): void => {},
        onResult: (id: string, result: speechRecognizer.SpeechRecognitionResult): void => {
          if (id !== operation.id || !this.current(operation)) return;
          if (typeof result.result !== 'string' || result.result.length > 16000) { this.fail(operation, 'recognition'); return; }
          // Short-mode results replace interim text; only a final clause is used.
          if (result.isFinal || result.isLast) operation.text = result.result;
        },
        onComplete: (id: string, message: string): void => {
          if (id !== operation.id || !this.current(operation)) return;
          const text: string = operation.text.trim();
          if (text) this.reply({ version: 1, id: id, ok: true, state: 'done', text: text });
          else this.reply({ version: 1, id: id, ok: false, code: 'empty' });
          this.release(operation);
        },
        onError: (id: string, code: number, message: string): void => {
          if (id === operation.id) this.fail(operation, 'recognition');
        }
      });
      engine.startListening({ sessionId: operation.id,
        audioInfo: { audioType: 'pcm', sampleRate: 16000, soundChannel: 1, sampleBit: 16 },
        extraParams: { recognitionMode: 0, vadBegin: 5000, vadEnd: 3000, maxAudioDuration: 20000 }
      });
    } catch (error) {
      operation.creating = false;
      this.fail(operation, (error as Error).message === 'busy' ? 'busy' : 'unavailable');
    }
  }
  finish(id: string): void {
    if (!this.caller() || this.operation?.id !== id) return;
    this.finishOperation(this.operation);
  }
  private finishOperation(operation: SpeechOperation): void {
    if (!this.current(operation) || !operation.listening || operation.finishing) return;
    operation.finishing = true;
    clearTimeout(operation.timer);
    operation.timer = setTimeout(() => this.fail(operation, 'timeout'), 5000);
    this.reply({ version: 1, id: operation.id, ok: true, state: 'finishing' });
    try { operation.engine?.finish(operation.id); } catch { this.fail(operation, 'recognition'); }
  }
  cancel(id: string): void {
    if (!this.caller() || this.operation?.id !== id) return;
    this.release(this.operation);
  }
  private fail(operation: SpeechOperation, code: string): void {
    if (this.current(operation)) this.reply({ version: 1, id: operation.id, ok: false, code: code });
    this.release(operation);
  }
  private release(operation: SpeechOperation): void {
    operation.cancelled = true;
    clearTimeout(operation.timer);
    operation.text = '';
    // A pending OS engine still owns the slot. Cancellation never opens a
    // second microphone while that creation/cleanup outcome is unknown.
    if (operation.creating || operation.releasing) return;
    operation.releasing = true;
    try { operation.engine?.cancel(operation.id); } catch {}
    try { operation.engine?.shutdown(); }
    catch { operation.releasing = false; return; }
    operation.engine = undefined; operation.releasing = false;
    if (this.operation === operation) this.operation = undefined;
  }
  invalidate(): void { if (this.operation !== undefined) this.release(this.operation); }
  dispose(): void {
    this.invalidate(); this.disposed = true; this.unsubscribe();
    if (this.attached) { try { this.controller.deleteJavaScriptRegister('LanternAssistantSpeechHost'); } catch {} }
    this.attached = false;
  }
}
