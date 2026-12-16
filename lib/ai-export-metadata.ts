import {getExamAiSource, getQuestionAiSource, getWordAiSource, type AigcMetadata, type AiSourceRecord} from './ai-content-provenance';
import {validAiExportMetadata} from './ai-export-metadata-format.mjs';

type MemberKind = 'word'|'question'|'exam'|'image'|'audio';
type Member = {kind:MemberKind; paths:string[]; sourceSha256:string; label:string; AIGC:AigcMetadata};
export type AiExportMetadata = {AIGC:{format:'lantern-ai-source-index-v1'; scope:'identified-members-only'; members:Member[]}};
const escape = (key:string|number) => String(key).replace(/~/g, '~0').replace(/\//g, '~1');
const object = (value:unknown):value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value);
function collector() {
  const members = new Map<string,Member>();
  const locations = new Map<string,Set<string>>();
  return {
    add(kind:MemberKind, path:string, source:AiSourceRecord|undefined) {
      if (!source) return;
      const key = kind+':'+source.sourceSha256;
      const prior = members.get(key);
      if (prior) {const paths=locations.get(key)!;if (!paths.has(path)) {paths.add(path);prior.paths.push(path);} return;}
      members.set(key, {kind, paths:[path], sourceSha256:source.sourceSha256, label:source.label, AIGC:{...source.AIGC}});
      locations.set(key,new Set([path]));
    },
    result():AiExportMetadata|undefined {
      if (!members.size) return;
      const metadata:AiExportMetadata = {AIGC:{format:'lantern-ai-source-index-v1', scope:'identified-members-only', members:[...members.values()]}};
      if (!validAiExportMetadata(metadata)) throw new Error('AI 来源索引无效，未完成导出');
      return metadata;
    },
  };
}

/** Catalog fingerprints already cover the normalized package including all
 * embedded media. A same-id user package with different content never matches.
 * The outer index describes original identities. Known MP3 export streams may
 * carry a reversible ID3 label; the persistent package and its identity stay put.
 */
export function examBackupAiMetadata(packages:readonly {id:string;version:number;fingerprint:string;assetIds:readonly string[]}[]):AiExportMetadata|undefined {
  const index = collector();
  packages.forEach((summary, position) => {
    const source = getExamAiSource(summary);
    if (!source) return;
    const path = '/packages/'+position;
    index.add('exam', path, source);
    for (const [id, asset] of Object.entries(source.assets)) {
      const assetIndex=summary.assetIds.indexOf(id);
      if(assetIndex<0)throw new Error('题包来源索引与媒体身份不符');
      index.add(asset.image?'image':'audio', path+'/assets/'+assetIndex, asset);
    }
  });
  return index.result();
}

/** Walk immutable exported objects only; strings (including the original
 * canonicalPayload) are not reparsed or rewritten. Match complete content
 * snapshots, never owner IDs, user notes, answers, or a vocabulary ID alone.
 */
export function workflowBackupAiMetadata(backup:{records:unknown;commands:unknown}):AiExportMetadata|undefined {
  const index = collector();
  function textSource(source:AiSourceRecord|undefined):AiSourceRecord|undefined {
    // Workflow snapshots contain teaching text, not the separate audio files.
    // A TTS-only match must not label an otherwise unproven text snapshot.
    return source?.text?{...source,label:source.textLabel==='AI 辅助'?'AI 辅助生成':'AI 生成'}:undefined;
  }
  function visit(value:unknown, path:string) {
    if (Array.isArray(value)) {value.forEach((item,i) => visit(item,path+'/'+i)); return;}
    if (!object(value)) return;
    if (typeof value.id==='string' && typeof value.word==='string' && typeof value.meaning==='string') index.add('word',path,textSource(getWordAiSource(value)));
    else if (typeof value.id==='string' && Array.isArray(value.options)) index.add('question',path,textSource(getQuestionAiSource(value)));
    for (const [key, item] of Object.entries(value)) visit(item,path+'/'+escape(key));
  }
  visit(backup.records,'/records'); visit(backup.commands,'/commands');
  return index.result();
}
