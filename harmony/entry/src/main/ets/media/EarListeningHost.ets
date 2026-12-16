import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError, systemDateTime } from '@kit.BasicServicesKit';
import media from '@ohos.multimedia.media';
import audio from '@ohos.multimedia.audio';
import avSession from '@ohos.multimedia.avsession';
import backgroundTaskManager from '@ohos.resourceschedule.backgroundTaskManager';
import wantAgent from '@ohos.app.ability.wantAgent';
import { TrustedOwnerProvider, TrustedOwnerLease } from './VerifiedOwnerLease';
import { loadEarPlaylists, EarItem, EarPlaylist } from './EarCatalog';
import { trustedFrame } from '../auth/AuthPolicy';

interface EarCommand { action: string; playlist?: number; item?: number; position?: number; }
interface EarSnapshot { playlist: number; item: number; position: number; elapsed: number; total: number; playing: boolean; loading: boolean; error: boolean; }
type EarPhase = 'idle' | 'session' | 'player-create' | 'raw-fd' | 'initialize' | 'renderer' | 'prepare' | 'interrupt' | 'seek' | 'background-start' | 'focus' | 'play' | 'metadata' | 'pause' | 'release' | 'background-stop';
const PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":[{"scheme":"https","host":"lantern.local","port":"","path":""}],"methodList":[{"methodName":"command","urlPermissionList":[{"scheme":"https","host":"lantern.local","port":"","path":""}]}]}}';

/** Fixed packaged queue only. No remote URLs, file paths, tokens or owner identifiers cross this proxy.
 * The captured verified identity may finish the user-started queue while the foreground
 * lease is suspended; it never unlocks private study data and never extends its deadline. */
export class EarListeningHost {
  private playlists: EarPlaylist[] = [];
  private attached: boolean = false;
  private player: media.AVPlayer | undefined;
  private session: avSession.AVSession | undefined;
  private rawPath: string = '';
  private owner: TrustedOwnerLease | undefined;
  private deadlineTimer: number = -1;
  private background: boolean = false;
  private disposed: boolean = false;
  private wanted: boolean = false;
  private sequence: number = 0;
  private pending: Promise<void> = Promise.resolve();
  private state: EarSnapshot = { playlist: 0, item: 0, position: 0, elapsed: 0, total: 0, playing: false, loading: false, error: false };
  private lastNow: number = 0;
  private phase: EarPhase = 'idle';
  private controller: webview.WebviewController;
  private context: () => common.UIAbilityContext;
  private active: () => boolean;
  private provider: TrustedOwnerProvider;
  private canPlay: () => boolean;
  constructor(controller: webview.WebviewController, context: () => common.UIAbilityContext,
    active: () => boolean, provider: TrustedOwnerProvider, canPlay: () => boolean = () => true) {
    this.controller = controller; this.context = context; this.active = active; this.provider = provider;
    this.canPlay = canPlay;
  }

  attach(): boolean {
    if (this.disposed) return false;
    if (this.attached) return true;
    this.playlists = loadEarPlaylists(this.context());
    if (this.playlists.length === 0) return false;
    this.state.total = this.playlists[0].seconds;
    try { this.controller.registerJavaScriptProxy(this, 'LanternEarHost', ['command'], [], PERMISSION); this.attached = true; return true; }
    catch { return false; }
  }
  command(raw: string): string {
    let frame: string;
    try { frame = this.controller.getLastJavascriptProxyCallingFrameUrl(); } catch { return ''; }
    if (this.disposed || !this.attached || !this.active() || !trustedFrame(frame) || raw.length > 512) return '';
    try {
      const request: EarCommand = JSON.parse(raw) as EarCommand;
      if (request.action === 'state') { this.validOwner(); return JSON.stringify(this.state); }
      if (request.action === 'pause') this.pause();
      else if (request.action === 'stop') this.stop();
      else if (request.action === 'play') {
        const lease: TrustedOwnerLease | undefined = this.provider.snapshot();
        if (lease === undefined) return '';
        if (this.owner !== undefined && this.owner.uid !== lease.uid) this.stop();
        if (request.playlist !== undefined) {
          if (!Number.isInteger(request.playlist) || request.playlist < 0 || request.playlist >= this.playlists.length) return '';
          const list: EarPlaylist = this.playlists[request.playlist];
          const item: number = request.item ?? 0;
          const position: number = request.position ?? 0;
          if (!Number.isInteger(item) || item < 0 || item >= list.items.length || !Number.isFinite(position) || position < 0 || position >= list.items[item].seconds) return '';
          this.sequence++;
          this.state.playlist = request.playlist; this.state.item = item; this.state.position = position;
          this.state.total = list.seconds;
        }
        this.owner = lease; this.armDeadline(); this.play();
      } else return '';
      return JSON.stringify(this.state);
    } catch { return ''; }
  }
  /** Auth mutations/document replacement stop immediately; a lifecycle-only check preserves the bounded queue. */
  identityChanged(uid?: string): void { if (uid === undefined || this.owner !== undefined && this.owner.uid !== uid) this.stop(); }
  pause(): void {
    this.wanted = false; this.sequence++; this.state.loading = false; this.state.playing = false; this.emit();
    this.enqueue(async () => { this.phase = 'pause'; if (this.player?.state === 'playing') await this.player.pause(); await this.endBackground(); await this.publishSession(); });
  }
  async pauseForCapture(): Promise<void> {
    this.pause(); await this.pending;
    if (this.player?.state === 'playing') throw new Error('Audio pause unconfirmed');
  }
  stop(): void {
    this.wanted = false; this.sequence++; this.owner = undefined;
    if (this.deadlineTimer !== -1) { clearTimeout(this.deadlineTimer); this.deadlineTimer = -1; }
    this.state = { playlist: 0, item: 0, position: 0, elapsed: 0, total: this.playlists.length > 0 ? this.playlists[0].seconds : 0, playing: false, loading: false, error: false };
    this.emit();
    this.enqueue(async () => { await this.releasePlayer(); await this.endBackground(); const session = this.session; this.session = undefined; if (session !== undefined) await session.destroy(); });
  }
  dispose(): void { this.stop(); this.disposed = true; try { this.controller.deleteJavaScriptRegister('LanternEarHost'); } catch {} }
  private validOwner(): boolean {
    const now: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP, false);
    if (this.owner === undefined) return false;
    if (!Number.isFinite(now) || now < this.lastNow || now >= this.owner.expiresAtUptimeMs) { this.stop(); return false; }
    this.lastNow = now; return true;
  }
  private armDeadline(): void {
    if (this.deadlineTimer !== -1) clearTimeout(this.deadlineTimer);
    if (!this.validOwner()) return;
    this.deadlineTimer = setTimeout(() => { this.deadlineTimer = -1; this.stop(); }, this.owner!.expiresAtUptimeMs - this.lastNow);
  }
  private enqueue(action: () => Promise<void>): void {
    this.pending = this.pending.then(action).catch((error: BusinessError) => {
      this.reportFailure(error);
      this.wanted = false; this.state.playing = false; this.state.loading = false; this.state.error = true; this.emit();
      // No automatic replay after focus loss, missing media, task denial or unknown completion.
      return this.releasePlayer().then(() => this.endBackground()).catch(() => {});
    });
  }
  private reportFailure(error: BusinessError): void {
    // Only fixed stage/state labels and a bounded numeric SDK code. Never log
    // error messages, asset paths, owner identity or provider configuration.
    const code: number = Number.isSafeInteger(error?.code) && error.code >= 0 && error.code <= 2147483647 ? error.code : 0;
    let state: string = this.player?.state ?? 'none';
    if (!['idle', 'initialized', 'prepared', 'playing', 'paused', 'stopped', 'completed', 'error', 'released', 'none'].includes(state)) state = 'unknown';
    console.warn('[LANTERN_EAR] stage=' + this.phase + ' code=' + code + ' state=' + state);
  }
  private play(): void {
    if (this.disposed || !this.attached || this.playlists.length === 0 || !this.validOwner() || !this.canPlay()) return;
    // An explicit sentence selection already replaced item/position, while
    // elapsed is not recalculated until emit(). Check the selected point itself.
    const items: EarItem[] = this.playlists[this.state.playlist].items;
    if (this.state.item === items.length - 1 && this.state.position >= items[this.state.item].seconds) { this.state.item = 0; this.state.position = 0; }
    // A replacement AVPlayer can report its initial zero while preparing. Keep
    // the requested point independent of those events until restoration ends.
    const restorePosition: number = this.state.position;
    this.wanted = true; this.state.loading = true; this.state.error = false;
    const sequence: number = ++this.sequence; this.emit();
    this.enqueue(async () => {
      if (!this.current(sequence)) return;
      await this.releasePlayer();
      if (!this.current(sequence)) return;
      this.phase = 'session';
      await this.ensureSession();
      if (!this.current(sequence)) return;
      const item: EarItem = this.playlists[this.state.playlist].items[this.state.item];
      this.phase = 'player-create';
      const player: media.AVPlayer = await media.createAVPlayer();
      this.player = player;
      if (!this.current(sequence)) { await this.releasePlayer(); return; }
      this.rawPath = 'web' + item.source;
      this.phase = 'raw-fd';
      const raw = await this.context().resourceManager.getRawFd(this.rawPath);
      if (!this.current(sequence)) { await this.releasePlayer(); return; }
      let positionReady: boolean = false;
      player.on('timeUpdate', (position: number) => {
        if (!positionReady || this.player !== player || sequence !== this.sequence || !this.wanted) return;
        this.state.position = Math.max(0, Math.min(item.seconds, position / 1000)); this.emit();
      });
      player.on('audioInterrupt', (event: audio.InterruptEvent) => {
        if (this.player === player && sequence === this.sequence && (event.hintType === audio.InterruptHint.INTERRUPT_HINT_PAUSE || event.hintType === audio.InterruptHint.INTERRUPT_HINT_STOP)) this.pause();
      });
      player.on('audioOutputDeviceChangeWithInfo', (event: audio.AudioStreamDeviceChangeInfo) => {
        if (this.player === player && sequence === this.sequence && event.changeReason === audio.AudioStreamDeviceChangeReason.REASON_OLD_DEVICE_UNAVAILABLE) this.pause();
      });
      player.on('error', (error: BusinessError) => { if (this.player === player && sequence === this.sequence) { this.reportFailure(error); this.pause(); this.state.error = true; this.emit(); } });
      let initialized: (() => void) | undefined = undefined;
      player.on('stateChange', (state: string) => {
        if (state === 'initialized') { initialized?.(); return; }
        if (this.player !== player || sequence !== this.sequence || state !== 'completed' || !this.wanted) return;
        const list: EarPlaylist = this.playlists[this.state.playlist];
        if (this.state.item + 1 < list.items.length) { this.state.item++; this.state.position = 0; this.play(); }
        else { this.state.position = item.seconds; this.pause(); }
      });
      this.phase = 'initialize';
      await new Promise<void>((resolve, reject) => {
        const timeout: number = setTimeout(() => reject(new Error('Media init timeout')), 10000);
        initialized = () => { clearTimeout(timeout); resolve(); };
        player.fdSrc = { fd: raw.fd, offset: raw.offset, length: raw.length };
      });
      if (!this.current(sequence)) { await this.releasePlayer(); return; }
      this.phase = 'renderer';
      player.audioRendererInfo = { usage: audio.StreamUsage.STREAM_USAGE_MUSIC, rendererFlags: 0 };
      this.phase = 'prepare';
      await player.prepare();
      if (!this.current(sequence)) { await this.releasePlayer(); return; }
      // SDK: renderer information belongs to initialized; interrupt mode is a
      // prepared-state property and must still precede the first play call.
      this.phase = 'interrupt';
      player.audioInterruptMode = audio.InterruptMode.INDEPENDENT_MODE;
      if (restorePosition > 0) {
        this.phase = 'seek';
        await new Promise<void>((resolve, reject) => {
          const timeout: number = setTimeout(() => reject(new Error('Media seek timeout')), 10000);
          player.on('seekDone', () => { clearTimeout(timeout); resolve(); });
          player.seek(Math.floor(restorePosition * 1000));
        });
      }
      if (!this.current(sequence)) { await this.releasePlayer(); return; }
      await this.startBackground();
      if (!this.current(sequence)) { await this.releasePlayer(); await this.endBackground(); return; }
      // System controls can be used with another learning player visible. Await
      // its pause before acquiring audio, rather than briefly overlapping it.
      this.phase = 'focus';
      if (this.active()) await this.controller.runJavaScript('window.__lanternEarFocus?.()');
      if (!this.current(sequence)) { await this.releasePlayer(); await this.endBackground(); return; }
      this.phase = 'play';
      await player.play();
      if (!this.current(sequence)) { await player.pause(); await this.endBackground(); return; }
      positionReady = true;
      this.state.loading = false; this.state.playing = true; this.emit(); await this.publishSession();
    });
  }
  private current(sequence: number): boolean {
    if (this.disposed || sequence !== this.sequence || !this.wanted || !this.validOwner()) return false;
    if (!this.canPlay()) { this.pause(); return false; }
    return true;
  }
  private async releasePlayer(): Promise<void> {
    this.phase = 'release';
    const player: media.AVPlayer | undefined = this.player;
    const path: string = this.rawPath;
    if (player !== undefined) { if (player.state === 'playing') await player.pause(); await player.release(); }
    this.player = undefined;
    if (path) await this.context().resourceManager.closeRawFd(path);
    this.rawPath = '';
  }
  private async ensureSession(): Promise<void> {
    if (this.session !== undefined) return;
    const session: avSession.AVSession = await avSession.createAVSession(this.context(), '微光英语 · 磨耳朵', 'audio');
    this.session = session;
    session.on('play', () => { if (this.validOwner()) { this.controller.runJavaScript('window.__lanternEarFocus?.()').catch(() => {}); this.play(); } });
    session.on('pause', () => this.pause()); session.on('stop', () => this.stop());
    await session.activate();
  }
  private async startBackground(): Promise<void> {
    if (this.background) return;
    this.phase = 'background-start';
    const agent = await wantAgent.getWantAgent({ wants: [{ bundleName: 'com.lantern.toeic', abilityName: 'EntryAbility' }],
      operationType: wantAgent.OperationType.START_ABILITY, requestCode: 41, wantAgentFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG] });
    await backgroundTaskManager.startBackgroundRunning(this.context(), backgroundTaskManager.BackgroundMode.AUDIO_PLAYBACK, agent);
    this.background = true;
  }
  private async endBackground(): Promise<void> {
    if (!this.background) return;
    this.phase = 'background-stop';
    await backgroundTaskManager.stopBackgroundRunning(this.context()); this.background = false;
  }
  private async publishSession(): Promise<void> {
    if (this.session === undefined) return;
    this.phase = 'metadata';
    const list: EarPlaylist = this.playlists[this.state.playlist];
    await this.session.setAVMetadata({ assetId: list.id, title: list.title, artist: '微光英语 · 磨耳朵', duration: Math.round(list.seconds * 1000) });
    await this.session.setAVPlaybackState({ state: this.state.playing ? avSession.PlaybackState.PLAYBACK_STATE_PLAY : avSession.PlaybackState.PLAYBACK_STATE_PAUSE,
      position: { elapsedTime: Math.round(this.state.elapsed * 1000), updateTime: Date.now() }, speed: 1 });
  }
  private emit(): void {
    const items: EarItem[] = this.playlists[this.state.playlist]?.items ?? [];
    let elapsed: number = this.state.position;
    for (let i: number = 0; i < this.state.item; i++) elapsed += items[i].seconds;
    this.state.elapsed = elapsed;
    if (this.active() && !this.disposed) this.controller.runJavaScript('window.__lanternEarReceive?.(' + JSON.stringify(this.state) + ')').catch(() => {});
  }
}
