import {validReviewDate} from '../scripts/public-materials-preflight.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
test('review date preserves explicit date-only precision and original timestamp',()=>{
 assert.equal(validReviewDate({reviewedAt:'2026-12-04',reviewedAtPrecision:'day'}),true);
 assert.equal(validReviewDate({reviewedAt:'2026-12-04T10:00:00+08:00'}),true);
 for(const row of [{reviewedAt:'2026-02-30',reviewedAtPrecision:'day'},{reviewedAt:'2026-12-04'},{reviewedAt:'2026-12-04T10:00:00Z',reviewedAtPrecision:'day'},{reviewedAt:'2026-12-04',reviewedAtPrecision:'month'}])assert.equal(validReviewDate(row),false);
});
