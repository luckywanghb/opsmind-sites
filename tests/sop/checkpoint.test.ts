import assert from 'node:assert/strict';
import test from 'node:test';

import { canonicalCheckpoint } from '../../lib/server/persistence/validation';
import { ConversationDataIntegrityError } from '../../lib/server/persistence/errors';
import {
  recordSopObservation,
  serializeTroubleshootingState,
  startSopSession,
} from '../../lib/sop/machine';

/**
 * checkpoint 序列化/恢复往返：排查会话随 RecentCheckpoint 进入 D1
 * checkpoint_json，读取时经 canonicalCheckpoint 强校验；损坏数据必须
 * 报数据完整性错误而不是被静默丢弃。
 */

const NOW = '2026-09-12T10:00:00.000Z';

function baseCheckpoint() {
  return {
    threadId: 'thread-cp',
    revision: 3,
    originalQuery: '工单卡住',
    previousResolutionStatus: 'UNRESOLVED',
    siteId: null,
    taskObjective: null,
    taskConstraints: [],
    confirmedFacts: ['工单停留审批'],
    unresolvedQuestions: [],
    understandingSummary: 'WORKFLOW_ISSUE / DIAGNOSE',
    importantEntities: { work_order_id: 'WO20260001' },
    lastAssistantMessage: '步骤 1/5',
    latestRunId: 'run-cp',
    updatedAt: NOW,
  };
}

void test('troubleshooting rides the checkpoint and round-trips through JSON', () => {
  const { session, doc } = startSopSession({
    threadId: 'thread-cp',
    sopDocumentId: 'SOP-WO-APPROVAL-001',
    now: NOW,
  });
  const advanced = recordSopObservation({
    session,
    doc,
    requestId: 'req-cp-1',
    text: '已完成',
    outcome: 'EFFECTIVE',
    branchCondition: null,
    now: '2026-09-12T10:01:00.000Z',
  }).session;

  const checkpoint = canonicalCheckpoint({
    ...baseCheckpoint(),
    troubleshooting: serializeTroubleshootingState(advanced),
  });
  assert.equal(checkpoint.troubleshooting?.currentStepId, 'S2');
  assert.equal(checkpoint.troubleshooting?.sopVersion, '1.1');

  // D1 存取模拟：JSON 序列化后重新 canonical。
  const stored = JSON.parse(JSON.stringify(checkpoint)) as unknown;
  const restored = canonicalCheckpoint(stored);
  assert.deepEqual(restored.troubleshooting, checkpoint.troubleshooting);
  assert.equal(restored.troubleshooting?.steps[0].observation?.source, 'USER_OBSERVATION');
});

void test('absent troubleshooting stays null (legacy checkpoints keep loading)', () => {
  const checkpoint = canonicalCheckpoint(baseCheckpoint());
  assert.equal(checkpoint.troubleshooting, null);
});

void test('malformed troubleshooting fails closed with a data integrity error', () => {
  assert.throws(
    () =>
      canonicalCheckpoint({
        ...baseCheckpoint(),
        troubleshooting: { status: 'BOGUS' },
      }),
    (error: unknown) => error instanceof ConversationDataIntegrityError,
  );
  assert.throws(
    () =>
      canonicalCheckpoint({
        ...baseCheckpoint(),
        troubleshooting: { ...serializeTroubleshootingState(startSopSession({ threadId: 't', sopDocumentId: 'SOP-WO-APPROVAL-001', now: NOW }).session), steps: [{ stepId: 'S1' }] },
      }),
    (error: unknown) => error instanceof ConversationDataIntegrityError,
  );
});

void test('snake_case stored checkpoints are accepted', () => {
  const { session } = startSopSession({
    threadId: 'thread-cp',
    sopDocumentId: 'SOP-LEDGER-EXPORT-001',
    now: NOW,
  });
  const snake = JSON.parse(JSON.stringify(session)) as Record<string, unknown>;
  const renamed: Record<string, unknown> = {
    session_id: snake.sessionId,
    sop_document_id: snake.sopDocumentId,
    sop_version: snake.sopVersion,
    current_step_id: snake.currentStepId,
    started_at: snake.startedAt,
    updated_at: snake.updatedAt,
    exit_reason: snake.exitReason,
    status: snake.status,
    steps: (snake.steps as unknown[]).map((step) => {
      const item = step as Record<string, unknown>;
      return {
        step_id: item.stepId,
        presented_at: item.presentedAt,
        observation: item.observation,
        attempts: item.attempts,
        resolution: item.resolution,
        next_step_id: item.nextStepId,
      };
    }),
    unknowns: snake.unknowns,
  };
  const checkpoint = canonicalCheckpoint({ ...baseCheckpoint(), troubleshooting: renamed });
  assert.equal(checkpoint.troubleshooting?.sopDocumentId, 'SOP-LEDGER-EXPORT-001');
  assert.equal(checkpoint.troubleshooting?.status, 'AWAITING_OBSERVATION');
});
