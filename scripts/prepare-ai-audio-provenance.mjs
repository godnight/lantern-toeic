import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const sha=b=>createHash('sha256').update(b).digest('hex');
const root=fileURLToPath(new URL('../',import.meta.url));
const check=(ok,message)=>{if(!ok)throw Error('AI source registry: '+message);};
export async function prepareAudioProvenance(proposalFile,out){
  const bytes=await readFile(proposalFile),proposal=JSON.parse(bytes);
  check(proposal.kind==='SOURCE_MATCHED_METADATA_INPUT_PROPOSAL_NOT_READY_TO_WRITE'&&proposal.unmatchedAudioFiles===0,'unsupported proposal');
  const relative=file=>{const name=file.replaceAll('\\','/'),mark='/discovery-feed-20261114/';const i=name.lastIndexOf(mark);const result=i<0?name:name.slice(i+mark.length);check(!path.isAbsolute(result)&&!result.split('/').includes('..')&&/^(public|content)\//.test(result),'source outside repository');return result;};
  const sources=[];
  for(const item of proposal.sources){const file=relative(item.path);check(sha(await readFile(path.join(root,file)))===item.sha256,'source pin differs: '+file);sources.push({path:file,sha256:item.sha256});}
  const rows=proposal.items.map(item=>{
    check(/^resources\/rawfile\/web\/audio\/.+\.(mp3|wav)$/.test(item.path)&&/^[a-f0-9]{64}$/.test(item.originalSha256)&&Number.isSafeInteger(item.bytes)&&item.bytes>0&&item.Label==='1'&&item.localProductionIdCandidates.length>0,'invalid audio member');
    const references=item.sources.map(s=>({...s,path:relative(s.path)}));check(references.every(s=>sources.some(p=>p.path===s.path)),'unregistered source');
    return {path:item.path,sha256:item.originalSha256,bytes:item.bytes,productionRecords:item.localProductionIdCandidates,engines:item.engineEvidence,references};
  });
  check(new Set(rows.map(r=>r.path)).size===rows.length&&rows.length===proposal.sourceMatchedAudioFiles,'duplicate or incomplete registry');
  const output={schemaVersion:1,kind:'exact-ai-audio-source-registry',producer:'微光英语',propagator:'微光英语',identityRule:'com.lantern.toeic:sha256:<originalSha256>',identityBasis:'Locally registered content identity, identical production and first-distribution ID; not a vendor/filing number.',proposalSha256:sha(bytes),sources,rows};
  await writeFile(out,JSON.stringify(output),{flag:'wx'});return {path:out,rows:rows.length,sha256:sha(await readFile(out))};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){const args=process.argv.slice(2);if(args.length!==2)throw Error('Usage: SOURCE_MATCHED_PROPOSAL NEW_OUTPUT');console.log(JSON.stringify(await prepareAudioProvenance(...args)));}
