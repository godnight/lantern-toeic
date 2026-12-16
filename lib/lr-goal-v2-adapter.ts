import {practiceCatalogIdentity} from './practice-catalog-identity';
import type {Question} from './study-model';
import {buildLrGoalV2,type LrContextV2,type LrGoalV2,type LrUnitV2} from './lr-goal-v2';

export type LrClearanceV2={unitId:string;catalogIdentity:string;questionIds:readonly string[];rightsRef:string;humanReviewed:boolean;publishAllowed:boolean};
/** A clearance must bind the complete current content, not merely matching IDs.
 * Caller obtains this ledger from reviewed content admission. This does not grant rights. */
export function admitLrUnitsV2(questions:readonly Question[],ledger:readonly LrClearanceV2[]):LrUnitV2[]{
  const identity=practiceCatalogIdentity(questions),groups=new Map<string,Question[]>();
  for(const q of questions){const key=q.groupId?`${q.part}:${q.groupId}`:q.id;groups.set(key,[...(groups.get(key)??[]),q]);}
  if(new Set(questions.map(q=>q.id)).size!==questions.length||new Set(ledger.map(x=>x.unitId)).size!==ledger.length)throw Error('题库或准入身份重复');
  for(const row of ledger){const group=groups.get(row.unitId);if(!group||row.catalogIdentity!==identity||JSON.stringify(row.questionIds)!==JSON.stringify(group.map(q=>q.id)))throw Error('准入未绑定当前完整题组，停止使用');}
  return [...groups].map(([id,group])=>{const proof=ledger.find(x=>x.unitId===id),approved=!!proof&&proof.humanReviewed&&proof.publishAllowed&&!!proof.rightsRef;
    return {id,part:group[0].part,questionIds:group.map(q=>q.id),minutes:group.length*2,skills:[],clearance:approved?'approved':'unknown',...(proof?.rightsRef?{rightsRef:proof.rightsRef}:{})};});
}
/** Recompute eligibility at the actual click boundary. Never launch a stale plan queue. */
export function currentLrTaskV2(goal:LrGoalV2,context:LrContextV2,taskId:string,date:string,slotId:string){
  return buildLrGoalV2(goal,context).firstWeek.find(row=>row.date===date&&row.id===slotId)?.tasks.find(task=>task.id===taskId)??null;
}
/** Reuses the existing frozen installed practice admission, not public clearance.
 * Public mode still withholds these units. Does not change any source gate. */
export function installedLrUnitsV2(questions:readonly Question[],catalogs:readonly (readonly Question[])[]):{identity:string;units:LrUnitV2[]}{
  const identity=practiceCatalogIdentity(questions);
  if(!catalogs.some(c=>practiceCatalogIdentity(c)===identity))throw Error('当前已装题库身份未核，停止规划新题');
  return {identity,units:admitLrUnitsV2(questions,[]).map(unit=>({...unit,installedCatalogIdentity:identity}))};
}
