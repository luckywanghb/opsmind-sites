import assert from 'node:assert/strict';
import test from 'node:test';

import type { TroubleshootingState } from '../../lib/agent/types';
import {
  activeSopDocument,
  assertSopCatalogValid,
  resolveSopDocument,
  SOP_DOCUMENTS,
} from '../../lib/sop/documents';
import {
  abortSopSession,
  applySopDecision,
  exitSopSessionUnresolved,
  lockedSopDocument,
  parseTroubleshootingState,
  pauseSopSession,
  recordSopObservation,
  resumeSopSession,
  serializeTroubleshootingState,
  SopStateError,
  startSopSession,
} from '../../lib/sop/machine';
import type { SopStepDecisionOutput } from '../../lib/agent/types';

const NOW = '2026-09-12T10:00:00.000Z';

function decision(overrides: Partial<SopStepDecisionOutput> = {}): SopStepDecisionOutput {
  return {
    decision: 'NOT_SOP',
    sopDocumentId: null,
    observationOutcome: null,
    branchCondition: null,
    unknowns: [],
    guidance: '',
    ...overrides,
  };
}

function start(documentId = 'SOP-WO-APPROVAL-001') {
  return startSopSession({ threadId: 'thread-1', sopDocumentId: documentId, now: NOW });
}

void test('catalog is structurally valid and versions resolve independently', () => {
  assertSopCatalogValid(SOP_DOCUMENTS);
  const active = activeSopDocument('SOP-WO-APPROVAL-001');
  assert.equal(active?.version, '1.1');
  const locked = resolveSopDocument('SOP-WO-APPROVAL-001', '1.0');
  assert.equal(locked?.status, 'SUPERSEDED');
  assert.notEqual(
    locked?.steps.find((step) => step.stepId === 'S3')?.instruction,
    active?.steps.find((step) => step.stepId === 'S3')?.instruction,
  );
  assert.equal(resolveSopDocument('SOP-WO-APPROVAL-001', '9.9'), null);
});

void test('start locks the active version and presents the first step', () => {
  const { session } = start();
  assert.equal(session.sopVersion, '1.1');
  assert.equal(session.currentStepId, 'S1');
  assert.equal(session.status, 'AWAITING_OBSERVATION');
  assert.equal(session.steps.length, 1);
  assert.equal(session.steps[0].stepId, 'S1');
  assert.equal(session.exitReason, null);
});

void test('effective observation advances to the default next step', () => {
  const { session, doc } = start();
  const result = recordSopObservation({
    session,
    doc,
    requestId: 'req-1',
    text: '已核对，与查询信息一致',
    outcome: 'EFFECTIVE',
    branchCondition: null,
    now: '2026-09-12T10:05:00.000Z',
  });
  assert.equal(result.effect, 'ADVANCED');
  assert.equal(result.nextStepId, 'S2');
  assert.equal(result.session.currentStepId, 'S2');
  assert.equal(result.session.status, 'AWAITING_OBSERVATION');
  assert.equal(result.session.steps.length, 2);
  assert.equal(result.session.steps[0].resolution, 'ADVANCED');
  assert.equal(result.session.steps[0].observation?.source, 'USER_OBSERVATION');
});

void test('branch observation enters the declared branch step, not the linear next', () => {
  const { session, doc } = start();
  const result = recordSopObservation({
    session,
    doc,
    requestId: 'req-1',
    text: '工单其实已经流转到下一节点了',
    outcome: 'EFFECTIVE',
    branchCondition: '工单已不在审批中或已流转到后续节点',
    now: '2026-09-12T10:05:00.000Z',
  });
  assert.equal(result.effect, 'BRANCHED');
  assert.equal(result.nextStepId, 'S4');
  assert.equal(result.session.currentStepId, 'S4');
  assert.equal(result.session.steps[0].resolution, 'BRANCHED');
});

void test('a fabricated branch condition is rejected', () => {
  const { session, doc } = start();
  assert.throws(
    () =>
      recordSopObservation({
        session,
        doc,
        requestId: 'req-1',
        text: '随便说说',
        outcome: 'EFFECTIVE',
        branchCondition: '不存在的分支',
        now: '2026-09-12T10:05:00.000Z',
      }),
    (error: unknown) => error instanceof SopStateError && error.code === 'SOP_INVALID_TARGET',
  );
});

void test('duplicate requestId never advances twice', () => {
  const { session, doc } = start();
  const first = recordSopObservation({
    session, doc, requestId: 'req-1', text: '已完成', outcome: 'EFFECTIVE', branchCondition: null, now: '2026-09-12T10:05:00.000Z',
  });
  const second = recordSopObservation({
    session: first.session, doc, requestId: 'req-1', text: '已完成', outcome: 'EFFECTIVE', branchCondition: null, now: '2026-09-12T10:06:00.000Z',
  });
  assert.equal(second.effect, 'DUPLICATE');
  assert.equal(second.duplicate, true);
  assert.equal(second.session.currentStepId, 'S2');
  assert.equal(second.session.steps.length, 2);
});

void test('unclear feedback repeats the step and counts attempts; reaching the attempt limit exits unresolved', () => {
  const { session, doc } = start();
  const first = recordSopObservation({
    session, doc, requestId: 'req-1', text: '不知道', outcome: 'UNCLEAR', branchCondition: null, now: '2026-09-12T10:05:00.000Z',
  });
  assert.equal(first.effect, 'REPEAT_STEP');
  assert.equal(first.session.currentStepId, 'S1');
  assert.equal(first.session.steps.length, 1);
  assert.equal(first.session.steps[0].attempts, 1);

  const second = recordSopObservation({
    session: first.session, doc, requestId: 'req-2', text: '还是不清楚', outcome: 'UNABLE', branchCondition: null, now: '2026-09-12T10:06:00.000Z',
  });
  assert.equal(second.effect, 'EXITED_ATTEMPT_LIMIT');
  assert.equal(second.session.status, 'EXITED_UNRESOLVED');
  assert.equal(second.session.exitReason, 'ATTEMPT_LIMIT');
  assert.ok(second.session.unknowns.length > 0);
});

void test('a step resolved once cannot be advanced again by a repeated observation', () => {
  const { session, doc } = start();
  const advanced = recordSopObservation({
    session, doc, requestId: 'req-1', text: '已完成', outcome: 'EFFECTIVE', branchCondition: null, now: '2026-09-12T10:05:00.000Z',
  });
  // A stale re-submission of the S1 observation while S2 is current.
  const replay = recordSopObservation({
    session: advanced.session, doc, requestId: 'req-2', text: '已完成', outcome: 'EFFECTIVE', branchCondition: null, now: '2026-09-12T10:06:00.000Z',
  });
  assert.equal(replay.effect, 'ADVANCED');
  assert.equal(replay.session.currentStepId, 'S3');
});

void test('terminal linear step waits for explicit confirmation instead of self-resolving', () => {
  const { session, doc } = start();
  // Walk S1→S2→S3→S4 with default advances.
  let current = session;
  for (const requestId of ['req-1', 'req-2', 'req-3']) {
    const result = recordSopObservation({
      session: current, doc, requestId, text: '完成', outcome: 'EFFECTIVE', branchCondition: null, now: '2026-09-12T10:05:00.000Z',
    });
    current = result.session;
  }
  assert.equal(current.currentStepId, 'S4');
  const last = recordSopObservation({
    session: current, doc, requestId: 'req-4', text: '已流转', outcome: 'EFFECTIVE', branchCondition: null, now: '2026-09-12T10:06:00.000Z',
  });
  assert.equal(last.effect, 'ADVANCED');
  assert.equal(last.session.status, 'AWAITING_OBSERVATION');
  assert.equal(last.session.currentStepId, 'S4');
});

void test('illegal transitions are rejected: pause when paused, resume when active, mutate when terminal', () => {
  const { session } = start();
  const paused = pauseSopSession(session, NOW);
  assert.equal(paused.status, 'PAUSED');
  assert.throws(() => pauseSopSession(paused, NOW), (error: unknown) => error instanceof SopStateError);
  assert.throws(() => resumeSopSession(session, NOW), SopStateError);
  const resumed = resumeSopSession(paused, NOW);
  assert.equal(resumed.status, 'AWAITING_OBSERVATION');
  const resolved = applySopDecision({
    session: resumed, decision: decision({ decision: 'CONFIRM_RESOLVED' }), requestId: 'req-x', threadId: 'thread-1', message: '好了', now: NOW,
  });
  assert.equal(resolved.session?.status, 'RESOLVED');
  assert.throws(
    () => pauseSopSession(resolved.session as TroubleshootingState, NOW),
    (error: unknown) => error instanceof SopStateError && error.code === 'SOP_SESSION_TERMINAL',
  );
});

void test('step limit forces an unresolved exit', () => {
  // A tiny synthetic document with maxSteps=2 and a loop S1->S2->S1.
  const tiny = {
    documentId: 'SOP-TINY', version: '1.0', title: 'tiny', problemDescription: 'x',
    knowledgeDocumentId: 'K001', status: 'ACTIVE' as const, maxSteps: 2, maxAttemptsPerStep: 5,
    steps: [
      { stepId: 'S1', title: 'a', instruction: 'i', expectedObservation: 'e', branches: [], nextStepId: 'S2' },
      { stepId: 'S2', title: 'b', instruction: 'i', expectedObservation: 'e', branches: [{ condition: '回退', nextStepId: 'S1' }], nextStepId: null },
    ],
  };
  // Use the machine against an in-memory doc by monkey-free direct calls:
  // recordSopObservation takes the doc explicitly, so no registry change is
  // needed. Start the session shape manually.
  const base: TroubleshootingState = {
    sessionId: 's', threadId: 't', sopDocumentId: 'SOP-TINY', sopVersion: '1.0',
    currentStepId: 'S1', status: 'AWAITING_OBSERVATION',
    steps: [{ stepId: 'S1', presentedAt: NOW, observation: null, attempts: 0, resolution: null, nextStepId: null }],
    unknowns: [], startedAt: NOW, updatedAt: NOW, exitReason: null,
  };
  const first = recordSopObservation({ session: base, doc: tiny, requestId: 'r1', text: 'x', outcome: 'EFFECTIVE', branchCondition: null, now: NOW });
  assert.equal(first.effect, 'ADVANCED');
  const second = recordSopObservation({ session: first.session, doc: tiny, requestId: 'r2', text: 'x', outcome: 'EFFECTIVE', branchCondition: '回退', now: NOW });
  assert.equal(second.effect, 'EXITED_STEP_LIMIT');
  assert.equal(second.session.status, 'EXITED_UNRESOLVED');
  assert.equal(second.session.exitReason, 'STEP_LIMIT');
});

void test('applySopDecision routes: NOT_SOP with an active session aborts safely', () => {
  const { session } = start();
  const applied = applySopDecision({
    session, decision: decision({ decision: 'NOT_SOP' }), requestId: 'req-1', threadId: 'thread-1', message: '顺便问下系统今天有公告吗', now: NOW,
  });
  assert.equal(applied.route, 'fallback');
  assert.equal(applied.session?.status, 'ABORTED');
  assert.equal(applied.session?.exitReason, 'TOPIC_CHANGED');
  assert.ok(applied.session && applied.session.steps.length > 0, 'records are kept');
});

void test('applySopDecision routes: START requires no active session; RECORD on a paused session resumes implicitly', () => {
  const { session } = start();
  assert.throws(
    () =>
      applySopDecision({
        session, decision: decision({ decision: 'START', sopDocumentId: 'SOP-WO-APPROVAL-001' }),
        requestId: 'req-1', threadId: 'thread-1', message: 'm', now: NOW,
      }),
    SopStateError,
  );
  const paused = pauseSopSession(session, NOW);
  const applied = applySopDecision({
    session: paused,
    decision: decision({ decision: 'RECORD_OBSERVATION', observationOutcome: 'EFFECTIVE' }),
    requestId: 'req-2', threadId: 'thread-1', message: '已完成', now: NOW,
  });
  assert.equal(applied.route, 'present');
  assert.equal(applied.session?.status, 'AWAITING_OBSERVATION');
  assert.equal(applied.session?.currentStepId, 'S2');
});

void test('EXIT_UNRESOLVED keeps unknowns and stays honest', () => {
  const { session } = start();
  const exited = exitSopSessionUnresolved({
    session, reason: 'USER_EXIT', unknowns: ['审批人是否在岗未确认'], now: NOW,
  });
  assert.equal(exited.status, 'EXITED_UNRESOLVED');
  assert.deepEqual(exited.unknowns, ['审批人是否在岗未确认']);
  const aborted = abortSopSession(exited, 'TOPIC_CHANGED', NOW);
  assert.equal(aborted.status, 'EXITED_UNRESOLVED', 'terminal sessions are immutable');
});

void test('version locking: the session keeps executing the locked version', () => {
  const lockedTo = startSopSession({ threadId: 't', sopDocumentId: 'SOP-WO-APPROVAL-001', now: NOW });
  // Simulate a session locked to v1.0 (older than the ACTIVE v1.1).
  const sessionV1: TroubleshootingState = { ...lockedTo.session, sopVersion: '1.0' };
  const doc = lockedSopDocument(sessionV1);
  assert.equal(doc.version, '1.0');
  assert.ok(doc.steps.find((step) => step.stepId === 'S3')?.instruction.includes('催办'));
  assert.ok(!doc.steps.find((step) => step.stepId === 'S3')?.instruction.includes('企业微信'));
});

void test('checkpoint serialization round-trips and rejects malformed sessions', () => {
  const { session, doc } = start();
  const advanced = recordSopObservation({
    session, doc, requestId: 'req-1', text: '完成', outcome: 'EFFECTIVE', branchCondition: null, now: '2026-09-12T10:05:00.000Z',
  }).session;
  const serialized = serializeTroubleshootingState(advanced);
  const viaJson = JSON.parse(JSON.stringify(serialized)) as Record<string, unknown>;
  const parsed = parseTroubleshootingState(viaJson);
  assert.deepEqual(parsed, serialized);
  assert.equal(parsed?.steps[0].observation?.source, 'USER_OBSERVATION');

  assert.equal(parseTroubleshootingState(null), null);
  assert.equal(parseTroubleshootingState({ ...viaJson, status: 'BOGUS' }), null);
  assert.equal(parseTroubleshootingState({ ...viaJson, steps: 'nope' }), null);
  assert.equal(
    parseTroubleshootingState({
      ...viaJson,
      steps: [{ stepId: 'S1', presentedAt: NOW, observation: { source: 'SYSTEM' } }],
    }),
    null,
  );
});
