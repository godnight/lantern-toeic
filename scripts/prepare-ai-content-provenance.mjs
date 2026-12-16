import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),sha=b=>createHash('sha256').update(b).digest('hex');
const [input,out]=process.argv.slice(2);if(!input||!out)throw Error('Usage: EXACT_SOURCE_REPORT NEW_OUTPUT');
const bytes=await readFile(input),data=JSON.parse(bytes);
if(sha(bytes)!=='27957e7aec1e730250a316e29d8b9023e099771ff65bba57fdda02b9f0cab65b')throw Error('Unreviewed source report');
const sources=[];
for(const source of data.sourcePins){const normalized=source.path.replaceAll('\\','/'),mark='/discovery-feed-20261114/',at=normalized.lastIndexOf(mark);if(at<0)continue;const relative=normalized.slice(at+mark.length);if(sha(await readFile(path.join(root,relative)))!==source.sha256)throw Error('Source pin mismatch '+relative);sources.push({path:relative,sha256:source.sha256});}
const images=data.images.map(row=>({path:row.path,sha256:row.originalSha256,bytes:row.bytes,knownAi:row.aiStatus==='AI_SOURCE_EVIDENCE',producer:row.ContentProducerCandidate,productionId:row.ProduceIDCandidate,c2pa:row.C2PA}));
const exams=data.exams.map(row=>({id:row.id,version:row.version,packageSha256:row.packageSha256,definitionSha256:row.definitionSha256,text:row.textAiStatus==='AI_ASSISTED_TEXT_EXPLICITLY_DECLARED',assets:row.assets.map(asset=>({id:asset.id,mime:asset.mime,sha256:asset.sha256,bytes:asset.bytes,knownAi:asset.aiStatus==='SYNTHETIC_AUDIO_DECLARED_BY_EXACT_PACKAGE_SOURCE'||asset.C2PA.some(c=>c.trainedAlgorithmicMedia),producer:asset.ContentProducerCandidate,productionId:asset.ProduceIDCandidate,c2pa:asset.C2PA}))}));
const wordText=data.vocabularySnapshots.filter(row=>row.textAiStatus==='AI_ASSISTED_TEXT_EXPLICITLY_DECLARED').map(row=>({id:row.wordId,snapshotSha256:row.snapshotSha256}));
// The daily selectors already bind these files to their approved source and
// exact immutable revisions. Record full question hashes, never a prefix/ID rule.
const selection=JSON.parse(await readFile(path.join(root,'content/public-release-selection.json'))).dailyCourse;
const pins={...selection.inputs,...selection.answerRevision.inputs,...selection.auCompletion.inputs,...selection.auRevision.inputs};
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
async function selected(file){const body=await readFile(path.join(root,file));if(sha(body)!==pins[file])throw Error('Unselected daily provenance '+file);if(!sources.some(row=>row.path===file))sources.push({path:file,sha256:sha(body)});return JSON.parse(body);}
const questionText=[];
for(const [questions,declaration]of [
 ['content/candidates/cap01-reading-12w/questions.json','content/candidates/cap01-reading-12w/source.json'],
 ['content/candidates/cap01-listening-12w/questions.json','content/candidates/cap01-listening-12w/tracks.json'],
 ['content/candidates/cap01-au-completion-20261203/new-questions.json','content/candidates/cap01-au-completion-20261203/completed-tracks.json'],
]){if((await selected(declaration)).provenance?.kind!=='ai-assisted-original')throw Error('Missing explicit AI text declaration');for(const q of await selected(questions))questionText.push({id:q.id,snapshotSha256:sha(canonical(q))});}
for(const prefix of ['content/candidates/cap01-answer-revision-20261203','content/candidates/cap01-au-completion-20261203/revisions/r2']){
 const map=await selected(prefix+'/mapping.json'),added=await selected(prefix+'/new-questions.json');
 const originals=new Map(questionText.map(row=>[row.id,row.snapshotSha256]));
 for(const q of added){const link=map.oldToNewQuestions.find(row=>row.newId===q.id);if(!link||!originals.has(link.oldId))throw Error('Revision has no exact declared AI source');if(link.originalQuestionSha256&&link.originalQuestionSha256!==originals.get(link.oldId))throw Error('Revision original changed');questionText.push({id:q.id,snapshotSha256:sha(canonical(q))});}
}
const result={schemaVersion:1,kind:'exact-ai-content-source-registry',sourceReportSha256:sha(bytes),sources,images,exams,wordText,questionText};
await writeFile(out,JSON.stringify(result),{flag:'wx'});console.log(JSON.stringify({path:out,images:images.length,exams:exams.length,wordText:wordText.length,questionText:questionText.length,sha256:sha(await readFile(out))}));
