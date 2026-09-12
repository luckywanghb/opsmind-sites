import assert from 'node:assert/strict';
import test from 'node:test';

import {
  publicRun,
  publicRunSummary,
  publicThreadDetail,
} from '../../lib/server/projections';
import type {
  ConversationThreadDetail,
  RunRecordSummary,
} from '../../lib/server/persistence/contracts';
import type { RunRecord } from '../../lib/agent/types';

const thread = {
  threadId: 'thread-projection-test',
  ownerUserId: 'owner-projection-test',
  createdAt: '2026-09-07T00:00:00.000Z',
  updatedAt: '2026-09-07T00:01:00.000Z',
  status: 'RESOLVED',
  originalQuery: '工单状态？',
  previousResolutionStatus: 'RESOLVED',
  latestRunId: 'run-projection-test',
  turnCount: 2,
  revision: 2,
  activeRunId: null,
} as const;

const detail: ConversationThreadDetail = {
  thread,
  turns: [
    {
      turnId: 'turn-user-projection-test',
      threadId: thread.threadId,
      sequence: 1,
      role: 'USER',
      content: '工单状态？',
      requestId: 'request-projection-test',
      runId: thread.latestRunId,
      createdAt: thread.createdAt,
    },
    {
      turnId: 'turn-assistant-projection-test',
      threadId: thread.threadId,
      sequence: 2,
      role: 'ASSISTANT',
      content: '来源 work_order_query：状态=APPROVING',
      requestId: 'request-projection-test',
      runId: thread.latestRunId,
      createdAt: thread.updatedAt,
    },
  ],
  checkpoint: {
    threadId: thread.threadId,
    revision: 2,
    originalQuery: thread.originalQuery,
    previousResolutionStatus: 'RESOLVED',
    siteId: 'SITE-1',
    taskObjective: '查看工单状态',
    taskConstraints: ['只读'],
    confirmedFacts: ['状态字段已返回'],
    unresolvedQuestions: [],
    understandingSummary: 'WORKFLOW_ISSUE / CHECK_STATUS',
    importantEntities: { work_order_id: 'WO20260001' },
    lastAssistantMessage: '来源 work_order_query：状态=APPROVING',
    latestRunId: thread.latestRunId,
    troubleshooting: null,
    handoff: null,
    updatedAt: thread.updatedAt,
  },
};

const runSummary: RunRecordSummary = {
  runId: 'run-projection-test',
  requestId: 'request-projection-test',
  threadId: thread.threadId,
  ownerUserId: thread.ownerUserId,
  lifecycleStatus: 'SUCCEEDED',
  agentTerminalStatus: 'completed',
  startedAt: thread.createdAt,
  completedAt: thread.updatedAt,
  durationMs: 1,
  errorCode: null,
};

const run: RunRecord = {
  ...runSummary,
  inputMessage: thread.originalQuery,
  sourceContext: {
    channel: 'portal',
    userId: thread.ownerUserId,
    siteId: 'SITE-1',
  },
  understanding: {
    primaryIntent: 'WORKFLOW_ISSUE',
    requestType: 'CHECK_STATUS',
    symptom: '工单等待',
    entities: { work_order_id: 'WO20260001' },
    riskSignal: 'NONE',
    uncertainty: null,
  },
  decision: {
    action: 'REPLY',
    goal: '返回当前状态',
    rationale: '当前运行有状态证据',
  },
  finalReply: '来源 work_order_query：状态=APPROVING',
  handoff: { required: false, summary: null, document: null },
  steps: [
    {
      sequence: 0,
      node: 'generate_response',
      task: 'RESPONSE_GENERATION',
      profile: 'CHEAP',
      status: 'completed',
      summary: 'final response generated',
    },
  ],
  evidence: [
    {
      evidenceId: 'E1',
      source: 'work_order_query',
      summary: 'typed tool snapshot',
      keyFields: { result_status: 'found', status: 'APPROVING' },
      metadata: { result_status: 'found' },
      artifactRef: null,
      timestamp: thread.updatedAt,
    },
  ],
  runtimeMetadata: {
    app_version: 'opsmind-sites-mvp1',
    provider: 'deepseek',
  },
};

void test('thread projection is snake_case and preserves ordered safe turns/checkpoint', () => {
  const projected = publicThreadDetail(detail) as Record<string, unknown>;
  const projectedThread = projected.thread as Record<string, unknown>;
  const projectedTurn = (projected.turns as Array<Record<string, unknown>>)[0];
  const projectedCheckpoint = projected.checkpoint as Record<string, unknown>;

  assert.equal(projectedThread.thread_id, thread.threadId);
  assert.equal(projectedThread.latest_run_id, thread.latestRunId);
  assert.equal(projectedThread.owner_user_id, thread.ownerUserId);
  assert.equal(projectedTurn.request_id, 'request-projection-test');
  assert.equal(projectedTurn.run_id, thread.latestRunId);
  assert.equal(projectedCheckpoint.thread_id, thread.threadId);
  assert.equal(projectedCheckpoint.important_entities instanceof Object, true);
  assert.equal(Object.hasOwn(projectedThread, 'threadId'), false);
  assert.equal(Object.hasOwn(projectedTurn, 'createdAt'), false);
});

void test('run projections expose typed safe fields without provider payloads or internal aliases', () => {
  const summary = publicRunSummary(runSummary) as Record<string, unknown>;
  const projected = publicRun(run) as Record<string, unknown>;
  const serialized = JSON.stringify(projected);

  assert.equal(summary.run_id, run.runId);
  assert.equal(summary.lifecycle_status, 'SUCCEEDED');
  assert.equal(projected.input_message, run.inputMessage);
  assert.deepEqual(projected.source_context, {
    channel: 'portal',
    user_id: thread.ownerUserId,
    site_id: 'SITE-1',
  });
  assert.deepEqual(projected.understanding, {
    primary_intent: 'WORKFLOW_ISSUE',
    request_type: 'CHECK_STATUS',
    symptom: '工单等待',
    entities: { work_order_id: 'WO20260001' },
    risk_signal: 'NONE',
    uncertainty: null,
  });
  assert.deepEqual(projected.evidence, [
    {
      evidence_id: 'E1',
      source: 'work_order_query',
      summary: 'typed tool snapshot',
      key_fields: { result_status: 'found', status: 'APPROVING' },
      metadata: { result_status: 'found' },
      artifact_ref: null,
      timestamp: thread.updatedAt,
    },
  ]);
  assert.equal(Object.hasOwn(projected, 'provider_payload'), false);
  assert.equal(Object.hasOwn(projected, 'prompt'), false);
  assert.equal(serialized.includes('secret'), false);
  assert.equal(Object.hasOwn(projected, 'runId'), false);
});
