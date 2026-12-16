const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const keys = (value, allowed) => object(value) && Object.keys(value).length === allowed.length && Object.keys(value).every(key => allowed.includes(key));
const fields = ['Label', 'ContentProducer', 'ProduceID', 'ReservedCode1', 'ContentPropagator', 'PropagateID', 'ReservedCode2'];
const text = (value, max) => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f]/.test(value);

/** Application-specific JSON container index, referencing the TC260 text-file
 * guide's other-format provision. This is not a file-format certification.
 * An imported index never grants content identity or alters teaching/fact data.
 */
export function validAiExportMetadata(value) {
  if (!keys(value, ['AIGC'])) return false;
  const index = value.AIGC;
  if (!keys(index, ['format', 'scope', 'members']) || index.format !== 'lantern-ai-source-index-v1' || index.scope !== 'identified-members-only' || !Array.isArray(index.members) || !index.members.length || index.members.length > 100000) return false;
  let locations = 0;
  for (const member of index.members) {
    if (!keys(member, ['kind', 'paths', 'sourceSha256', 'label', 'AIGC']) || !['word', 'question', 'exam', 'image', 'audio'].includes(member.kind) || !/^[a-f0-9]{64}$/.test(member.sourceSha256) || !text(member.label, 200) || !Array.isArray(member.paths) || !member.paths.length) return false;
    locations += member.paths.length;
    if (locations > 500000 || member.paths.some(path => !text(path, 2048) || !path.startsWith('/') || /~(?![01])/.test(path))) return false;
    if (!keys(member.AIGC, fields) || member.AIGC.Label !== '1' || fields.some(field => !text(member.AIGC[field], 4096))) return false;
  }
  return true;
}
