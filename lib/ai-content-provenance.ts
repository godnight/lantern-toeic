import {canonicalHash,canonicalJson} from './domain-command';
import {AI_CONTENT_PROVENANCE} from './ai-content-provenance-data';

export type AiDisclosure={text:boolean;audio:boolean;image:boolean;label:string;textLabel?:'AI 生成'|'AI 辅助'};
export type AigcMetadata={Label:'1';ContentProducer:string;ProduceID:string;ReservedCode1:string;ContentPropagator:string;PropagateID:string;ReservedCode2:string};
export type AiSourceRecord=AiDisclosure&{sourceSha256:string;AIGC:AigcMetadata};
export type AiExamSummary={id?:string;examId?:string;version:number;fingerprint:string};
type ExamRecord=AiSourceRecord&{assets:Record<string,AiSourceRecord>};
type Table={schemaVersion:number;questions:Record<string,AiSourceRecord>;words:Record<string,AiSourceRecord>;ears:Record<string,AiSourceRecord>;exams:Record<string,ExamRecord>;assets:Record<string,AiSourceRecord>};
const table=AI_CONTENT_PROVENANCE as Table;
export function aiSnapshotHash(value:unknown):string|undefined{try{return canonicalHash(canonicalJson(value));}catch{return undefined;}}
function snapshot(rows:Record<string,AiSourceRecord>,value:unknown){const key=aiSnapshotHash(value);return key?rows[key]:undefined;}
function disclosure(row:AiSourceRecord|undefined):AiDisclosure|undefined{return row?{text:row.text,audio:row.audio,image:row.image,label:row.label,...(row.textLabel?{textLabel:row.textLabel}:{})}:undefined;}
function exam(summary:AiExamSummary):ExamRecord|undefined{const id=summary.id??summary.examId;return typeof id==='string'&&Number.isSafeInteger(summary.version)&&/^sha256:[a-f0-9]{64}$/.test(summary.fingerprint)?table.exams[id+'@'+summary.version+':'+summary.fingerprint]:undefined;}
export const getQuestionAiDisclosure=(question:unknown)=>disclosure(snapshot(table.questions,question));
export const getWordAiDisclosure=(word:unknown)=>disclosure(snapshot(table.words,word));
export const getEarAiDisclosure=(item:unknown)=>disclosure(snapshot(table.ears,item));
export const getAssetAiDisclosure=(url:string)=>disclosure(table.assets[url]);
export const getExamAiDisclosure=(summary:AiExamSummary)=>disclosure(exam(summary));
export const getExamAssetAiDisclosure=(summary:AiExamSummary,assetId:string)=>disclosure(exam(summary)?.assets[assetId]);
/** Export annotations are outside the immutable teaching/fact objects. They
 * assert only exact catalogued content, never a whole personal backup. */
export const getWordAiSource=(word:unknown)=>snapshot(table.words,word);
export const getQuestionAiSource=(question:unknown)=>snapshot(table.questions,question);
export const getExamAiSource=(summary:AiExamSummary)=>exam(summary);
