import {getExamProfile} from './exam-model';
import type {SavedExamAttempt} from './exam-storage';
import type {LrContextV2} from './lr-goal-v2';
import {studyDayKey} from './study-format';

export type LrDiagnostics = NonNullable<LrContextV2['diagnostics']>;

/** The exam repository grades against the saved form. Only its raw Part counts and time enter the plan. */
export function lrExamDiagnostics(records: readonly SavedExamAttempt[], examOwner: string, timezone: string): LrDiagnostics {
  const diagnostics: LrDiagnostics = [];
  for (const {attempt, result} of records) {
    if (attempt.ownerId !== examOwner || attempt.status !== 'submitted' || !result ||
        attempt.ordinal !== 1 || !result.firstAttempt || result.ordinal !== attempt.ordinal ||
        attempt.clockRollback || attempt.interruptions.length || result.integrity !== 'no-recorded-interruption' ||
        attempt.submittedAt === undefined || !Number.isFinite(new Date(attempt.submittedAt).getTime()) ||
        !Object.keys(attempt.answers).length) continue;
    const totals = getExamProfile(attempt.format).partCounts;
    if (result.parts.length !== totals.length || !result.parts.every((row, i) =>
      row.part === i + 1 && row.total === totals[i] &&
      [row.correct, row.unanswered, row.timeMs].every(n => Number.isSafeInteger(n) && n >= 0) &&
      row.correct + row.unanswered <= row.total)) continue;
    const assessedOn = studyDayKey(new Date(attempt.submittedAt), timezone);
    for (const part of result.parts) {
      diagnostics.push({
        id: `exam:${attempt.id}:part:${part.part}`, source: 'local-exam', firstAttempt: true,
        assessedOn, part: part.part, total: part.total, correct: part.correct,
        unanswered: part.unanswered, seconds: Math.round(part.timeMs / 1000)
      });
    }
  }
  return diagnostics;
}
