import asset from '@ohos.security.asset';
import { BusinessError } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import { AUTH_API_ORIGIN, AUTH_SESSION_ALIAS } from '../auth/AuthConfiguration';

export interface AssistantConfig {
  provider: string;
  baseUrl: string;
  model: string;
}
export interface AssistantSecret extends AssistantConfig {
  version: number;
  origin: string;
  apiKey: string;
}
export interface PublicAssistantConfig extends AssistantConfig { hasKey: boolean; }

export function validAssistantConfig(value: AssistantConfig): boolean {
  if (value === null || typeof value !== 'object' || !['deepseek', 'custom'].includes(value.provider) ||
    typeof value.baseUrl !== 'string' || value.baseUrl.length > 256 ||
    !/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[a-zA-Z0-9._~-]+)*\/?$/.test(value.baseUrl) ||
    typeof value.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(value.model)) return false;
  return value.provider === 'custom' || (value.baseUrl === 'https://api.deepseek.com' &&
    ['deepseek-flash', 'deepseek-v4-pro'].includes(value.model));
}
export function publicAssistantConfig(value: AssistantSecret | undefined): PublicAssistantConfig {
  return { provider: value?.provider ?? 'deepseek', baseUrl: value?.baseUrl ?? 'https://api.deepseek.com',
    model: value?.model ?? 'deepseek-flash', hasKey: value !== undefined };
}

/** One protected configuration per verified account. Never exported to learning backups. */
export class AssistantStore {
  private query(uid: string): asset.AssetMap {
    if (!/^usr_[a-f0-9-]{36}$/i.test(uid)) throw new Error('storage');
    const values: asset.AssetMap = new Map<asset.Tag, asset.Value>();
    values.set(asset.Tag.ALIAS, new util.TextEncoder().encodeInto('assistant-v1:' + AUTH_SESSION_ALIAS + ':' + uid));
    return values;
  }
  async load(uid: string): Promise<AssistantSecret | undefined> {
    const query: asset.AssetMap = this.query(uid);
    query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    let rows: asset.AssetMap[];
    try { rows = await asset.query(query); }
    catch (error) { if ((error as BusinessError).code === 24000002) return undefined; throw new Error('storage'); }
    if (rows.length !== 1) throw new Error('storage');
    const bytes: asset.Value | undefined = rows[0].get(asset.Tag.SECRET);
    if (!(bytes instanceof Uint8Array) || bytes.length > 1024) throw new Error('storage');
    try {
      const value: AssistantSecret = JSON.parse(new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(bytes)) as AssistantSecret;
      if (value === null || typeof value !== 'object' || value.version !== 1 || value.origin !== AUTH_API_ORIGIN || !validAssistantConfig(value) ||
        typeof value.apiKey !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(value.apiKey)) throw new Error('storage');
      return value;
    } catch { throw new Error('storage'); }
  }
  async save(uid: string, value: AssistantSecret): Promise<void> {
    const bytes: Uint8Array = new util.TextEncoder().encodeInto(JSON.stringify(value));
    if (bytes.length > 1024 || !validAssistantConfig(value) || !/^[\x21-\x7e]{1,256}$/.test(value.apiKey)) throw new Error('invalid');
    const values: asset.AssetMap = this.query(uid);
    values.set(asset.Tag.SECRET, bytes);
    values.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_UNLOCKED);
    values.set(asset.Tag.SYNC_TYPE, asset.SyncType.NEVER);
    try { await asset.add(values); }
    catch (error) {
      if ((error as BusinessError).code !== 24000003) throw new Error('storage');
      const update: asset.AssetMap = new Map<asset.Tag, asset.Value>();
      update.set(asset.Tag.SECRET, bytes);
      await asset.update(this.query(uid), update);
    }
  }
  async clear(uid: string): Promise<void> {
    try { await asset.remove(this.query(uid)); }
    catch (error) { if ((error as BusinessError).code !== 24000002) throw new Error('storage'); }
  }
}
