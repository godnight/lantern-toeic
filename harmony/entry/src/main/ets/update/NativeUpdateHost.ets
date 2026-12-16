import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { updateManager } from '@kit.AppGalleryKit';

const PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":"/"}],' +
  '"methodList":[{"methodName":"request","urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":"/"}]},' +
  '{"methodName":"cancel","urlPermissionList":' +
  '[{"scheme":"https","host":"lantern.local","port":"","path":"/"}]}]}}';

function mainDocument(url: string): boolean {
  return /^https:\/\/lantern\.local\/?(?:[?#][^\s]*)?$/.test(url);
}

/** User-initiated, platform-owned update check/dialog. No URL or package input. */
export class NativeUpdateHost {
  private attached: boolean = false;
  private disposed: boolean = false;
  private busy: boolean = false;
  private available: boolean = false;
  private generation: number = 0;
  private requestId: string = '';
  private controller: webview.WebviewController;
  private active: () => boolean;
  private context: () => common.UIAbilityContext;

  constructor(controller: webview.WebviewController, active: () => boolean, context: () => common.UIAbilityContext) {
    this.controller = controller; this.active = active; this.context = context;
  }

  attach(): boolean {
    if (this.disposed) return false;
    try {
      this.controller.registerJavaScriptProxy(this, 'LanternUpdateHost', ['request', 'cancel'], [], PERMISSION);
      this.attached = true;
      return true;
    } catch { return false; }
  }

  private trusted(): boolean {
    if (this.disposed || !this.attached || !this.active()) return false;
    try {
      const frame: string = this.controller.getLastJavascriptProxyCallingFrameUrl();
      const current: string = this.controller.getUrl();
      return mainDocument(frame) && frame === current;
    } catch { return false; }
  }

  request(id: string, action: string): string {
    if (!this.trusted() || this.busy || typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(id) ||
      (action !== 'check' && action !== 'show') || (action === 'show' && !this.available)) return 'REJECTED';
    this.available = false;
    this.requestId = id;
    this.busy = true;
    const generation: number = ++this.generation;
    this.run(id, action, generation);
    return 'ACCEPTED';
  }

  cancel(id: string): string {
    if (!this.trusted() || id !== this.requestId) return 'REJECTED';
    this.invalidate();
    return 'ACCEPTED';
  }

  private current(generation: number): boolean {
    return !this.disposed && this.attached && this.active() && this.generation === generation;
  }

  private async run(id: string, action: string, generation: number): Promise<void> {
    let status: string = 'unavailable';
    try {
      if (action === 'check') {
        const result: updateManager.CheckUpdateResult = await updateManager.checkAppUpdate(this.context());
        if (result.updateAvailable === updateManager.UpdateAvailableCode.LATER_VERSION_EXIST) status = 'available';
        else if (result.updateAvailable === updateManager.UpdateAvailableCode.LATER_VERSION_NOT_EXIST) status = 'current';
      } else {
        const result: updateManager.ShowUpdateResultCode = await updateManager.showUpdateDialog(this.context());
        if (result === updateManager.ShowUpdateResultCode.SHOW_DIALOG_SUCCESS) status = 'dialog';
      }
    } catch { /* Fixed user-facing result; platform errors may carry private context. */ }
    this.busy = false;
    if (!this.current(generation)) return;
    this.available = status === 'available';
    try {
      this.controller.runJavaScript('window.dispatchEvent(new CustomEvent("lantern-app-update",{detail:{id:' +
        JSON.stringify(id) + ',status:' + JSON.stringify(status) + '}}));').catch(() => {});
    } catch { /* Document was replaced. */ }
  }

  invalidate(): void { this.generation++; this.available = false; }

  dispose(): void {
    this.invalidate(); this.disposed = true; this.attached = false;
    try { this.controller.deleteJavaScriptRegister('LanternUpdateHost'); } catch { /* Already detached. */ }
  }
}
