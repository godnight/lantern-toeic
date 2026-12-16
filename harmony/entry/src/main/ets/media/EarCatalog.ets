import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';

export interface EarLine { id?: string; at: number; en: string; zh: string; usAt?: number; ukAt?: number; }
export interface EarItem { source: string; seconds: number; sha256: string; wordId?: string; programId?: string; lines: EarLine[]; }
export interface EarPlaylist { id: string; title: string; repetitions: number; distinctLines: number; seconds: number; items: EarItem[]; }
interface EarCatalog { schemaVersion: number; playlists: EarPlaylist[]; }

function text(value: string, maximum: number): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value);
}
function duration(value: number): boolean { return Number.isFinite(value) && value > 0 && value <= 3600; }

/** The signed package's selected catalog is the only authority. No private material is
 * compiled into ABC, and no URL/catalog supplied by the Web bridge can grant playback.
 * Missing, empty or malformed selections expose no playable native capability. */
export function loadEarPlaylists(context: common.UIAbilityContext): EarPlaylist[] {
  try {
    const bytes: Uint8Array = context.resourceManager.getRawFileContentSync('web/audio/ear-listening/catalog.json');
    if (bytes.length === 0 || bytes.length > 524288) return [];
    const catalog: EarCatalog = JSON.parse(new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(bytes)) as EarCatalog;
    if (catalog === null || typeof catalog !== 'object' || catalog.schemaVersion !== 1 ||
      !Array.isArray(catalog.playlists) || catalog.playlists.length > 20) return [];
    const identifiers: Set<string> = new Set<string>();
    for (const list of catalog.playlists) {
      if (list === null || typeof list !== 'object' || !text(list.id, 80) || !/^[a-z0-9-]+$/.test(list.id) ||
        identifiers.has(list.id) || !text(list.title, 80) || !Number.isInteger(list.repetitions) ||
        list.repetitions < 1 || list.repetitions > 2 || !Number.isInteger(list.distinctLines) ||
        list.distinctLines < 1 || list.distinctLines > 500 || !duration(list.seconds) ||
        !Array.isArray(list.items) || list.items.length === 0 || list.items.length > 1000 ||
        list.items.length % list.repetitions !== 0) return [];
      identifiers.add(list.id);
      let total: number = 0;
      let lineCount: number = 0;
      for (let index: number = 0; index < list.items.length; index++) {
        const item: EarItem = list.items[index];
        if (item === null || typeof item !== 'object' || typeof item.source !== 'string' ||
          !/^\/audio\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.mp3$/.test(item.source) || item.source.length > 240 ||
          !duration(item.seconds) || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256) ||
          !Array.isArray(item.lines) || item.lines.length === 0 || item.lines.length > 500) return [];
        let previous: number = -1;
        for (let lineIndex: number = 0; lineIndex < item.lines.length; lineIndex++) {
          const line: EarLine = item.lines[lineIndex];
          const until: number = lineIndex + 1 < item.lines.length ? item.lines[lineIndex + 1].at : item.seconds;
          if (line === null || typeof line !== 'object' || !Number.isFinite(line.at) || line.at < 0 ||
            line.at >= item.seconds || line.at <= previous || !text(line.en, 1000) || !text(line.zh, 1000) ||
            (line.ukAt !== undefined && (!Number.isFinite(line.ukAt) || line.ukAt < line.at || line.ukAt >= item.seconds))) return [];
          if (line.usAt !== undefined && (!Number.isFinite(line.usAt) || line.usAt <= line.at || line.ukAt === undefined ||
            !Number.isFinite(line.ukAt) || line.ukAt <= line.usAt || line.ukAt >= until)) return [];
          previous = line.at;
        }
        if (index < list.items.length / list.repetitions) lineCount += item.lines.length;
        else if (JSON.stringify(item) !== JSON.stringify(list.items[index % (list.items.length / list.repetitions)])) return [];
        total += item.seconds;
      }
      if (lineCount !== list.distinctLines || Math.abs(total - list.seconds) > 0.001) return [];
    }
    return catalog.playlists;
  } catch { return []; }
}

