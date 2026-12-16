import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {selectPublicInputs} from './select-public-release-inputs.mjs';
import {selectPhotoAuditionInputs} from './select-photo-audition.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const versions=new Map([
 [25,'practice-v1:2b6851308add5d8191b8d8de695e7ffe10d998fb9b004430ad76c2fed622c2b5'],
 [37,'practice-v1:684ca0bf4f69aaaa4b1af10d214ebae12a01bb4ee799f1a91ccfa9bf1e9c091d'],
]);
const model={bytes:6195209,sha256:'53203c7702453b3030afcef95811aff07b937c3ac7305fdb778667c2566c05cc'};
/** Selection and public-review gates finish before creating output or compiling.
 * Formal input is always the repository ledger, never a caller approval flag. */
export async function selectPwaProductInputs({root,selection,channel='isolated-candidate',gradingModelFile}){
 let selected,publication;
 if(channel==='public-release'){
  if(selection!==undefined)throw Error('formal PWA uses repository selection');
  const selectionBytes=await fs.readFile(path.join(root,'content/public-release-selection.json'));
  const ledgerBytes=await fs.readFile(path.join(root,'content/formal-materials-approvals.json'));
  selection=JSON.parse(selectionBytes);const ledger=JSON.parse(ledgerBytes);
  if(!Array.isArray(selection.questions)||!selection.questions.length)throw Error('formal PWA selection is empty');
  if(ledger.schemaVersion!==1||!Array.isArray(ledger.assets))throw Error('invalid formal PWA approval ledger');
  selected=await selectPublicInputs({root,selection,approvals:ledger.assets,qualification:false});
  publication={channel,materialsGate:'PASS',selectionSha256:sha(selectionBytes),approvalLedgerSha256:sha(ledgerBytes)};
 }else if(channel==='isolated-candidate'){
  if(!selection)throw Error('isolated PWA selection required');
  const {earListening,dailyCourse,...base}=selection;selected=await selectPhotoAuditionInputs(root,base);
 }else throw Error('unsupported PWA release channel');
 const catalogVersion='practice-v1:'+sha(JSON.stringify(canonical(selected.questions)));
 if(versions.get(selected.questions.length)!==catalogVersion)throw Error('PWA catalogue is not supported by the fixed service grader');
 if(channel==='public-release'&&!gradingModelFile)throw Error('formal PWA requires the fixed service grading model');
 if(gradingModelFile){
  const bytes=await fs.readFile(gradingModelFile);if(bytes.length!==model.bytes||sha(bytes)!==model.sha256)throw Error('PWA grading model pin mismatch');
  const {preparePracticeGrader}=await import(pathToFileURL(path.resolve(gradingModelFile)).href),grader=await preparePracticeGrader();
  for(const q of selected.questions)for(let choice=0;choice<q.options.length;choice++)if(grader.grade({catalogVersion,qid:q.id,choice}).correct!==(choice===q.correctIndex))throw Error('PWA grading model disagrees');
 }
 if(publication)publication={...publication,gradingModelSha256:model.sha256,catalogVersion};
 return {selected,catalogVersion,publication,gradingModelVerified:!!gradingModelFile};
}
