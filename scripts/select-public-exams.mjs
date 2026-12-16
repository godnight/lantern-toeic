import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import {auditProjection,createSourceReader,runtimeIndexGates} from './public-materials-preflight.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const encode=value=>Buffer.from(JSON.stringify(value));
const validHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const check=(value,message)=>{if(!value)throw Error('Public exam selection: '+message);};
const editions=new Map([['original-mock-a',3],['lantern-original-mock-b',3],['lantern-original-mock-c',1]]);
const displayTitles=new Map([['original-mock-a','微光英语原创模拟卷 A'],['lantern-original-mock-b','微光英语原创模拟卷 B'],['lantern-original-mock-c','微光英语原创模拟卷 C']]);
const fields=(value,keys)=>check(value&&Object.keys(value).sort().join(',')===[...keys].sort().join(','),'selection fields');
let model;
async function examModel(){
  if(!model){
    const source=await readFile(new URL('../lib/exam-model.ts',import.meta.url),'utf8');
    const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
    model=import('data:text/javascript;base64,'+Buffer.from(output+'\n//# sourceURL=public-exam-model.ts\n').toString('base64'));
  }
  return model;
}

/** Exact members of one package, using the product's existing parser and fingerprint.
 * This describes original bytes; it neither grants rights nor changes a private source. */
export async function describePublicExam(bytes){
  const api=await examModel();
  check(bytes.length<=api.EXAM_LIMITS.importBytes,'package size');
  const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  const exam=api.parseExamPackage(raw);
  check(editions.get(exam.id)===exam.version&&exam.source.classification==='original'&&exam.format===undefined,'unselected edition or third-party source');
  const {assets,...definition}=exam;
  const members=assets.map(asset=>{
    const body=Buffer.from(api.assetBytes(asset));
    return {id:asset.id,mime:asset.mime,bytes:body.length,sha256:sha(body)};
  });
  return {exam,definition,definitionSha256:sha(encode(definition)),assets:members,
    fingerprint:await api.fingerprintExam(exam),decodedBytes:members.reduce((sum,row)=>sum+row.bytes,0),
    sourceGates:runtimeIndexGates(raw,'embedded exam package')};
}

export async function readPublicExamInputs(io,selection,{channel='public-release',approvals=[]}={}){
  check(['public-release','isolated-build-test','audition-only'].includes(channel),'channel');
  if(selection===undefined)return {bundledExams:[],assets:new Map(),attributions:[]};
  fields(selection,['schemaVersion','packages']);
  check(selection.schemaVersion===1&&Array.isArray(selection.packages)&&selection.packages.length>0&&selection.packages.length<=3,'package list');
  const bundledExams=[],assets=new Map(),attributions=new Set(),seen=new Set();
  for(const item of selection.packages){
    fields(item,['path','bytes','sha256','examId','version','reviewPath','reviewSha256']);
    check(validHash(item.sha256)&&item.path==='content/exams/public-packages/'+item.sha256+'.json'&&
      editions.get(item.examId)===item.version&&!seen.has(item.examId)&&Number.isSafeInteger(item.bytes)&&item.bytes>0,'package identity');
    check(typeof item.reviewPath==='string'&&/^(docs|art|content)\/[A-Za-z0-9_./-]+\.json$/.test(item.reviewPath)&&
      !item.reviewPath.split('/').includes('..')&&!/(secret|credential|password|keystore|signing)/i.test(item.reviewPath)&&validHash(item.reviewSha256),'review path');
    seen.add(item.examId);
    const bytes=await io.bytes(item.path),reviewBytes=await io.bytes(item.reviewPath);
    check(bytes.length===item.bytes&&sha(bytes)===item.sha256&&sha(reviewBytes)===item.reviewSha256,'package or review changed');
    const review=JSON.parse(reviewBytes),description=await describePublicExam(bytes);
    check(description.exam.id===item.examId&&description.exam.version===item.version,'package identity differs');
    check(review.schemaVersion===1&&review.kind==='public-exam-publication'&&review.examId===item.examId&&review.version===item.version&&
      review.packageSha256===item.sha256&&review.definitionSha256===description.definitionSha256&&
      JSON.stringify(review.assets)===JSON.stringify(description.assets),'unreviewed definition or embedded member');
    fields(review.displaySource,['title','publisher','reference','rightsStatement']);
    check(Object.values(review.displaySource).every(value=>typeof value==='string'&&value.trim()&&value.length<=4000),'publication source text');
    const gates=[...description.sourceGates,...runtimeIndexGates(review,item.reviewPath),
      ...['formalAllowed','publishAllowed','humanReviewed','humanListeningPerformed'].map(field=>({source:item.reviewPath,field,value:review[field]===true}))];
    // Each embedded image/recording and the definition need their own exact record.
    const contents=new Map([[item.path,bytes],[item.path+'#definition',encode(description.definition)]]);
    const records=[{path:item.path,kind:'text',sha256:item.sha256,gates},
      {path:item.path+'#definition',kind:'text',sha256:description.definitionSha256,gates}];
    for(const [index,asset]of description.exam.assets.entries()){
      const member=description.assets[index],memberPath=item.path+'#asset/'+asset.id;
      contents.set(memberPath,Buffer.from((await examModel()).assetBytes(asset)));
      records.push({path:memberPath,kind:asset.mime.startsWith('audio/')?'audio':'image',sha256:member.sha256,gates});
    }
    // Built-in exams are a formal-only selection. An audition stage cannot
    // bypass the same explicit publication and per-member evidence.
    {
      const audit=await auditProjection({records,approvals,readAsset:row=>contents.get(row.path),readEvidence:file=>{
        check(typeof file==='string'&&/^(docs|art|content)\/[A-Za-z0-9_./-]+\.(json|md|txt)$/.test(file)&&!file.split('/').includes('..')&&
          !/(secret|credential|password|keystore|signing)/i.test(file),'unsafe evidence');return io.bytes(file);
      }});
      check(audit.materialsGate==='PASS',audit.decisions.filter(row=>row.status!=='APPROVED_EVIDENCE_MATCHED').map(row=>row.path+': '+row.reason).join('; '));
    }
    const url='/exams/'+item.sha256+'.json';
    assets.set('resources/rawfile/web'+url,bytes);
    bundledExams.push({examId:item.examId,version:item.version,title:description.exam.title,displayTitle:displayTitles.get(item.examId),bytes:item.bytes,sha256:item.sha256,
      path:url,fingerprint:description.fingerprint,decodedBytes:description.decodedBytes,displaySource:review.displaySource});
    for(const approval of approvals)if(contents.has(approval.path))attributions.add(approval.rights.source);
  }
  return {bundledExams,assets,attributions:[...attributions]};
}

export async function selectPublicExamInputs(root,selection,options){
  return readPublicExamInputs(await createSourceReader(root),selection,options);
}
