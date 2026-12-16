/** Only the case and one-time challenge are entered by the user. */
export type ClosureInput = {caseId:string; challenge:string};
export type ClosureConfirmation = ClosureInput & {expectedOwnerId:string};
export type ClosureResult = 'confirmed'|'unauthenticated'|'refused'|'unavailable'|'unknown';
export type ConfirmClosure = (input:ClosureInput)=>Promise<ClosureResult>;

export function validClosureInput(value:ClosureInput) {
  return typeof value.caseId==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.caseId)
    && typeof value.challenge==='string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value.challenge);
}

export function validClosureConfirmation(value:unknown):value is ClosureConfirmation {
  if (!value || typeof value!=='object' || Object.keys(value).sort().join(',')!=='caseId,challenge,expectedOwnerId') return false;
  const body=value as ClosureConfirmation;
  return validClosureInput(body) && typeof body.expectedOwnerId==='string'
    && /^usr_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.expectedOwnerId);
}
