'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {IDBFactory} = require('fake-indexeddb');
const syntheticExam = require('./fixtures/synthetic-exam.cjs');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');
const {root, plain, deferred, hookRenderer, entryHarness, workspaceDeclarations, rows} = require('./helpers/lr-entry-harness.cjs');

const today = '2026-11-29', timezone = 'Asia/Shanghai', ownerA = 'synthetic-A', ownerB = 'synthetic-B';
const start = Date.parse('2026-11-28T15:58:00Z'); // Midnight in the learner's zone falls during this exam.
const goal = {target: 800, startDate: '2026-11-25', examDate: '2027-04-30'};
const examDb = 'lantern-private-exams-v1';

async function createPaper(repo, id) {
  const paper = syntheticExam(id);
  const range = [{minCorrect: 0, maxCorrect: 50, minScore: 5, maxScore: 250},
    {minCorrect: 51, maxCorrect: 100, minScore: 250, maxScore: 495}];
  paper.scoreRanges = {source: 'TEST ONLY importer reference', listening: range, reading: range};
  const {summary} = await repo.importPackage(paper, start - 100);
  return {key: summary.key, paper};
}

async function finish(repo, paper, row) {
  const {id, startedAt, listeningDeadline} = row.attempt;
  await repo.answer(id, 1, paper.questions[0].answer, startedAt + 2000);
  await repo.resumeAttempt(id, listeningDeadline);
  await repo.answer(id, 101, paper.questions[100].answer, listeningDeadline + 3000);
  return repo.submit(id, listeningDeadline + 4000);
}

// This renderer runs the actual workspace owner, activation and hook expressions.
// React scheduling, account permission and browser IndexedDB use isolated test seams.
function diagnosticView(factory, beforeReturn) {
  const view = hookRenderer(), reads = [];
  const loader = createSourceLoader({root, globals: {indexedDB: factory}, imports: {
    react: view.react, './learning-access': {LearningAccessContext: {}},
  }});
  const storage = loader.load('lib/exam-storage.ts'), read = storage.readStoredExamAttempts;
  storage.readStoredExamAttempts = async (...args) => {
    const result = await read(...args);
    reads.push(args[0]);
    if (beforeReturn) await beforeReturn(args[0]);
    return result;
  };
  const {useLrExamDiagnostics} = loader.load('lib/use-lr-exam-diagnostics.ts');
  const state = {owner: ownerA, ready: true, recordsReadable: true, nativeMode: false, planRoute: null,
    profile: {timezone}, today, epoch: 1, signal: new AbortController()};
  let diagnostics;
  const accountAccess = () => state.recordsReadable;
  const updateProof = () => view.setProof({owner: state.owner, epoch: state.epoch, sessionSignal: state.signal.signal});
  function Host() {
    diagnostics = workspaceDeclarations(['examOwner', 'lrExamRows'], {...state, accountAccess, useLrExamDiagnostics}).lrExamRows;
    return null;
  }
  updateProof();
  view.mount(Host);
  return {view, loader, state, reads, get diagnostics() { return diagnostics; },
    openPlan() { state.planRoute = {initial: 'lr', id: 1}; view.render(); },
    switchTo(owner) {
      state.signal.abort();
      state.signal = new AbortController();
      state.epoch++;
      state.owner = owner;
      updateProof();
      view.render();
    }};
}

function workspaceContext(lrExamRows, day = today) {
  const bindings = {lrExamRows, today: day, pendingPractice: [], due: [], data: {attempts: []},
    installedLrCatalog: {identity: 'practice-v1:' + '0'.repeat(64), units: []}, lrSpentMinutes: {},
    vocabularyWorkflow: {projection: null}, practiceWorkflow: {sessions: []}};
  return plain(workspaceDeclarations(['lrDueIds', 'lrActiveIds', 'lrSelectedActiveIds', 'lrActiveSessions', 'lrContext'], bindings).lrContext);
}

test('first submitted local paper feeds raw Parts, elapsed time and missed items into the actual plan entry', async t => {
  const factory = new IDBFactory(), h = diagnosticView(factory);
  t.after(() => h.view.unmount());
  const {openExamRepository} = h.loader.load('lib/exam-storage.ts');
  const repo = await openExamRepository(ownerA, {factory});
  t.after(() => repo.close());
  const {key, paper} = await createPaper(repo, 'plan-local-first');
  const started = await repo.startAttempt(key, start, 'original-attempt');
  h.openPlan();
  await h.view.until(() => h.reads.includes(ownerA));
  assert.deepEqual(plain(h.diagnostics), [], 'in-progress exam cannot affect the plan');
  h.state.planRoute = null;
  h.view.render();
  const submitted = await finish(repo, paper, started);
  assert.match(submitted.result.referenceRange.disclaimer, /不是官方考试成绩/);
  const repeat = await repo.startAttempt(key, submitted.attempt.submittedAt + 1000, 'repeat-attempt');
  assert.equal((await finish(repo, paper, repeat)).result.firstAttempt, false);
  const before = await rows(factory, examDb, 'attempts');
  h.openPlan();
  await h.view.until(() => h.diagnostics.length === 7);
  assert.deepEqual(plain(h.diagnostics.map(r => [r.part, r.total, r.correct, r.unanswered, r.seconds])),
    plain(submitted.result.parts.map(r => [r.part, r.total, r.correct, r.unanswered, r.timeMs / 1000])));
  assert(h.diagnostics.every(r => r.assessedOn === today && r.source === 'local-exam' &&
    !Object.hasOwn(r, 'skill') && !Object.hasOwn(r, 'assisted')));
  assert.equal(new Set(h.diagnostics.map(r => r.id)).size, 7);
  const context = workspaceContext(h.diagnostics);
  assert.deepEqual([context.evidence, context.calibrations], [[], []]);
  const {buildLrGoalV2, lrDateOffset} = h.loader.load('lib/lr-goal-v2.ts');
  const plan = buildLrGoalV2(goal, context);
  for (const side of [plan.diagnostic.listening, plan.diagnostic.reading]) {
    assert.deepEqual([side.correct, side.unanswered, side.lowSample, side.weakSkill, side.scaledScore],
      [1, 99, true, null, null]);
  }
  assert.equal(plan.baseline, null);
  assert.equal(plan.assessment.observedTotal, null);
  assert.match(plan.assessment.priorities[0], /阅读定位、未答/);
  const entry = entryHarness({factory, context, live: {today}});
  t.after(() => entry.unmount());
  await entry.ready();
  entry.change('听读目标分', String(goal.target));
  entry.change('固定考试日', goal.examDate);
  assert.ok(entry.text.includes('待摸底 · 目标'+goal.target+' · 考试日'+goal.examDate));
  assert.match(entry.text, /完成摸底后再调整重点。暂不能估算达标时间。/);
  assert.match(entry.text, /未答\s*99\s*题/);
  const atAge = age => buildLrGoalV2(goal, {...context, today: lrDateOffset(today, age)});
  assert.equal(atAge(28).diagnostic.reading.unanswered, 99);
  assert.equal(atAge(29).diagnostic.reading.total, 0);
  assert.equal(atAge(-1).diagnostic.reading.total, 0);
  h.state.recordsReadable = false;
  h.view.render();
  assert.deepEqual(plain(h.diagnostics), []);
  assert.equal(buildLrGoalV2(goal, workspaceContext(h.diagnostics)).assessment.priorities[0], '听读均衡采样与错因');
  assert.deepEqual(await rows(factory, examDb, 'attempts'), before, 'reading and revocation did not mutate either exam');

  // Emulate removal of this isolated browser's source database between visits.
  // The product has no per-exam withdrawal action.
  repo.close();
  await new Promise((resolve, reject) => {
    const deletion = factory.deleteDatabase(examDb);
    deletion.onsuccess = resolve;
    deletion.onblocked = () => reject(Error('A plan read left the exam repository open'));
    deletion.onerror = () => reject(deletion.error);
  });
  const readsBeforeReentry = h.reads.length;
  h.state.recordsReadable = true;
  h.openPlan();
  await h.view.until(() => h.reads.length > readsBeforeReentry);
  assert.deepEqual(plain(h.diagnostics), []);
  assert.equal((await factory.databases()).some(db => db.name === examDb), false);
});

test('interruption and clock rollback disqualify independently submitted first papers', async t => {
  const factory = new IDBFactory(), loader = createSourceLoader({root, globals: {indexedDB: factory}});
  const {openExamRepository} = loader.load('lib/exam-storage.ts');
  const {lrExamDiagnostics} = loader.load('lib/lr-exam-diagnostics.ts');
  const repo = await openExamRepository(ownerA, {factory});
  t.after(() => repo.close());
  for (const problem of ['background', 'clock-rollback']) {
    const {key, paper} = await createPaper(repo, 'plan-' + problem);
    const started = await repo.startAttempt(key, start, problem);
    if (problem === 'background') {
      await repo.markInterrupted(problem, 'background', start + 500);
    } else {
      await repo.resumeAttempt(problem, start + 500);
      await repo.resumeAttempt(problem, start + 200);
    }
    const row = await finish(repo, paper, started);
    assert.equal(row.result.firstAttempt, true);
    assert.equal(row.result.integrity, 'interrupted');
    assert.equal(row.result.unanswered, 198);
    assert.deepEqual(plain(lrExamDiagnostics([row], ownerA, timezone)), []);
  }
  const {key} = await createPaper(repo, 'plan-blank');
  const {attempt} = await repo.startAttempt(key, start, 'blank');
  const blank = await repo.resumeAttempt(attempt.id, attempt.readingDeadline);
  assert.equal(blank.result.unanswered, 200);
  assert.deepEqual(plain(lrExamDiagnostics([blank], ownerA, timezone)), []);
});

test('delayed owner-A repository result never appears after B opens the plan', async t => {
  const factory = new IDBFactory(), gate = deferred(), h = diagnosticView(factory, owner => owner === ownerA && gate.promise);
  t.after(() => { gate.resolve(); h.view.unmount(); });
  const {openExamRepository} = h.loader.load('lib/exam-storage.ts');
  const repo = await openExamRepository(ownerA, {factory});
  t.after(() => repo.close());
  const {key, paper} = await createPaper(repo, 'plan-owner-switch');
  await finish(repo, paper, await repo.startAttempt(key, start, 'owner-a-paper'));
  h.openPlan();
  await h.view.until(() => h.reads.includes(ownerA));
  h.switchTo(ownerB);
  assert.deepEqual(plain(h.diagnostics), []);
  await h.view.until(() => h.reads.includes(ownerB));
  gate.resolve();
  await h.view.flush();
  assert.deepEqual(plain(h.diagnostics), []);
  h.switchTo(ownerA);
  await h.view.until(() => h.diagnostics.length === 7);
  h.switchTo(ownerB);
  assert.deepEqual(plain(h.diagnostics), [], 'a previous completed A read is hidden immediately too');
  h.state.nativeMode = true;
  h.switchTo(ownerA);
  await h.view.until(() => h.reads.includes('harmony-' + ownerA));
  assert.deepEqual(plain(h.diagnostics), [], 'the native mock exam uses its own account partition');
});
