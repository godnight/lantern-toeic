import {practiceUnits,type PracticeSelectionIntent} from './practice-selection';
import type {Question} from './study-model';

/** New-edition selection is a view of an immutable installed catalogue.
 * Retired editions remain installed for historical attempts, due review and resume. */
export function activePracticeQuestions(questions:readonly Question[],ids?:readonly string[]):Question[]{
 const byId=new Map(questions.map(question=>[question.id,question]));
 if(byId.size!==questions.length)throw Error('Duplicate installed question');
 if(ids===undefined)return [...questions];
 const active=new Set(ids);
 if(active.size!==ids.length||ids.some(id=>!byId.has(id)))throw Error('Unknown or duplicate active question');
 for(const unit of practiceUnits(questions)){
  const count=unit.questions.filter(question=>active.has(question.id)).length;
  if(count!==0&&count!==unit.questions.length)throw Error('Active selection splits a complete material group');
 }
 return questions.filter(question=>active.has(question.id));
}

export function practicePoolForIntent(all:Question[],active:Question[],intent:PracticeSelectionIntent):Question[]{
 return intent==='wrong'||intent==='review'?all:active;
}

/** Keep old due groups and an existing queue available without offering unused
 * retired groups as fresh plan work. Unit identities and content stay unchanged. */
export function activePlanUnits<T extends {questionIds:readonly string[]}>(units:readonly T[],active:ReadonlySet<string>,retained:ReadonlySet<string>):T[]{
 return units.filter(unit=>unit.questionIds.every(id=>active.has(id))||unit.questionIds.some(id=>retained.has(id)));
}
