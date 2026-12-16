import {createHash} from 'node:crypto';
import {auditProjection} from './public-materials-preflight.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
  : Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
    : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
const check = (ok, message) => { if (!ok) throw Error('Formal publication: ' + message); };
const shaOK = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fields = (value, names) => check(value && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === [...names].sort().join(','), 'unexpected fields');
const mutableFields = new Set(['formalAllowed','publishAllowed','humanReviewed','humanListeningPerformed',
  'humanAccepted','publicAllowed','privateOnly','contentReleaseEligible']);
const publicationPath = /^content\/formal-release-[0-9]{8}\/publication\.json$/;
const evidencePath = /^(?:docs|art|content)\/[A-Za-z0-9_./-]+\.(?:md|json|txt)$/;
const sourceFamilies = [
  /^content\/questions-v041-part1-twelve-(?:gate|media)\.json$/,
  /^(?:worker\/local-candidate-media-manifest|scripts\/local-candidate-images-manifest)\.json$/,
  /^content\/vocabulary-(?:full4109-private|v040-b02-private)\.json$/,
  /^content\/candidates\/cap01-(?:reading-12w|listening-12w|answer-revision-20261203|au-completion-20261203|au-revision-20261203)(?:\/[A-Za-z0-9_.-]+)+\.json$/,
  /^docs\/reviews\/(?:capacity-daily|ear-listening)-20261202\/materials\.json$/,
  /^public\/audio\/natural\/v040-(?:natural|kokoro)-[a-f0-9]{12}\/(?:manifest|admission)\.json$/,
  /^public\/audio\/ear-scenes-20261203-(?:numbers|us|uk)\/manifest\.json$/,
];

export function normalizedPublicationGates(gates = []) {
  const unique = new Map();
  for (const gate of gates) {
    check(gate && typeof gate.source === 'string' && gate.source && !gate.source.includes('*') &&
      typeof gate.field === 'string' && typeof gate.value === 'boolean', 'malformed source gate');
    const row = {source:gate.source,field:gate.field,value:gate.value};
    unique.set(canonical(row), row);
  }
  return [...unique.values()].sort((a,b) => canonical(a).localeCompare(canonical(b)));
}
export const publicationGatesSha256 = gates => sha(canonical(normalizedPublicationGates(gates)));
export function publicationSourcePath(source) {
  let file = source.split('#', 1)[0];
  if (file.startsWith('/audio/')) file = 'public' + file;
  check(sourceFamilies.some(pattern => pattern.test(file)), 'unreviewed source family: ' + source);
  return file;
}

const caches = new WeakMap();
const inputHashes = new WeakMap();
async function inputSha(io,path){
  let cache=inputHashes.get(io);if(!cache){cache=new Map();inputHashes.set(io,cache);}
  if(!cache.has(path))cache.set(path,sha(await io.bytes(path)));
  return cache.get(path);
}
async function readManifest(io, pin) {
  fields(pin, ['path','sha256']);
  check(publicationPath.test(pin.path) && shaOK(pin.sha256), 'publication reference');
  let cache = caches.get(io); if (!cache) { cache = new Map(); caches.set(io, cache); }
  const key = pin.path + ':' + pin.sha256;
  if (cache.has(key)) return cache.get(key);
  const bytes = await io.bytes(pin.path);
  check(sha(bytes) === pin.sha256, 'publication manifest changed');
  const value = JSON.parse(bytes);
  fields(value, ['schemaVersion','releaseId','review','members']);
  check(value.schemaVersion === 1 && /^[a-z0-9-]{1,80}$/.test(value.releaseId) &&
    Array.isArray(value.members) && value.members.length > 0 && value.members.length <= 30000, 'publication manifest');
  fields(value.review, ['path','sha256']);
  check(evidencePath.test(value.review.path) && !/(?:secret|credential|password|keystore|signing)/i.test(value.review.path) && shaOK(value.review.sha256) &&
    await inputSha(io,value.review.path) === value.review.sha256, 'publication review changed');
  const members = new Map();
  for (const member of value.members) {
    fields(member, ['path','sha256','priorGatesSha256','sources','supersedes']);
    check(typeof member.path === 'string' && member.path.length > 0 && !member.path.includes('*') &&
      !member.path.split('/').includes('..') && !members.has(member.path) && shaOK(member.sha256) &&
      shaOK(member.priorGatesSha256) && Array.isArray(member.sources) && member.sources.length > 0 &&
      Array.isArray(member.supersedes) && member.supersedes.length > 0, 'duplicate or broad publication member');
    const sourceSet = new Set();
    for (const source of member.sources) {
      fields(source, ['path','sha256']);
      check(sourceFamilies.some(pattern => pattern.test(source.path)) && shaOK(source.sha256) &&
        !sourceSet.has(source.path), 'duplicate or unknown source pin');
      sourceSet.add(source.path);
    }
    const replacements = new Set();
    for (const change of member.supersedes) {
      fields(change, ['source','field','from','to']);
      check(typeof change.source === 'string' && !change.source.includes('*') &&
        mutableFields.has(change.field) && change.from === false && change.to === true,
      'HOLD or unsupported declaration cannot be superseded');
      check(sourceSet.has(publicationSourcePath(change.source)), 'unbound declaration source');
      const id = canonical(change); check(!replacements.has(id), 'duplicate declaration'); replacements.add(id);
    }
    members.set(member.path, member);
  }
  const result = {...value,members}; cache.set(key,result); return result;
}

/** A publication successor is asset-scoped and binds the unmodified old
 * declaration. It never changes source documents, catalogue identities, or
 * HOLD decisions. Audition/qualification do not gain publication authority. */
export async function resolvePublicationRecords({io,records,approvals = [],channel = 'public-release'}) {
  check(['public-release','isolated-build-test','audition-only'].includes(channel), 'channel');
  if (channel !== 'public-release') return records;
  const byPath = new Map();
  for (const approval of approvals) {
    check(approval && typeof approval.path === 'string' && !byPath.has(approval.path), 'duplicate approval');
    byPath.set(approval.path, approval);
  }
  const resolved = [];
  for (const record of records) {
    const approval = byPath.get(record.path);
    if (!approval?.publication) { resolved.push(record); continue; }
    const prior = normalizedPublicationGates(record.gates);
    const denied = prior.filter(gate => gate.value === false);
    check(denied.length > 0 && denied.every(gate => mutableFields.has(gate.field)),
      'HOLD or unsupported declaration cannot be superseded');
    const manifest = await readManifest(io, approval.publication);
    const member = manifest.members.get(record.path);
    check(member && member.sha256 === record.sha256 && approval.sha256 === record.sha256 &&
      member.priorGatesSha256 === publicationGatesSha256(prior), 'asset or exact prior declarations changed: '+record.path);
    check(approval.scope === 'public-distribution' && approval.review?.status === 'approved' &&
      approval.rights?.status === 'verified' && typeof approval.rights.source === 'string' && approval.rights.source.trim(),
    'exact rights and review required');
    check(canonical(approval.review.evidence) === canonical(manifest.review), 'different reviewer evidence');
    for (const proof of [approval.review.evidence,approval.rights.evidence]) {
      fields(proof, ['path','sha256']);
      check(evidencePath.test(proof.path) && !/(?:secret|credential|password|keystore|signing)/i.test(proof.path) && shaOK(proof.sha256) && await inputSha(io,proof.path) === proof.sha256,
        'rights or review evidence changed');
    }
    const expectedChanges = denied.map(({source,field}) => ({source,field,from:false,to:true}));
    check(canonical(member.supersedes.map(canonical).sort()) === canonical(expectedChanges.map(canonical).sort()),
      'publication must enumerate every exact denied declaration');
    const sourceNames = [...new Set(prior.map(gate => publicationSourcePath(gate.source)))].sort();
    check(canonical(member.sources.map(source => source.path).sort()) === canonical(sourceNames), 'source member set');
    for (const source of member.sources) check(await inputSha(io,source.path) === source.sha256, 'source bytes changed: ' + source.path);
    resolved.push({...record,gates:prior.map(gate => ({...gate,value:true})),
      publication:{path:approval.publication.path,sha256:approval.publication.sha256,releaseId:manifest.releaseId}});
  }
  return resolved;
}

export async function auditPublishedProjection({io,channel = 'public-release',...options}) {
  const records = await resolvePublicationRecords({io,channel,records:options.records,approvals:options.approvals});
  return auditProjection({...options,records});
}
