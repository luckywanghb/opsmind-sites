import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildHandoffDocument,
  parseHandoffSummary,
} from '../../lib/agent/handoff/build';
import {
  MAX_PRIOR_EVIDENCE_BYTES,
  MAX_PRIOR_EVIDENCE_ITEMS,
  type EvidenceItem,
  type HandoffDocument,
  type PriorEvidenceRecord,
  type RecentCheckpoint,
} from '../../lib/agent/types';
import {
  canonicalCheckpoint,
  canonicalHandoffDocument,
  canonicalRun,
  parseStoredJson,
} from '../../lib/server/persistence/validation';
import { ConversationDataIntegrityError } from '../../lib/server/persistence/errors';

const NOW = '2026-09-13T08:00:00.000Z';

function document(): HandoffDocument {
  return buildHandoffDocument({
    summary: parseHandoffSummary({
      problem_description: '设备台账导出失败。',
      impact_objects: ['U10023'],
      confirmed_facts: [
        { statement: '账号 U10023 缺少 EQUIPMENT_LEDGER_VIEW 权限。', evidence_id: 'E1', source: 'SYSTEM' },
        { statement: '用户表示已提交权限申请。', evidence_id: null, source: 'USER' },
      ],
      unknowns: ['审批进度未知。'],
      suggested_next_steps: ['主管审批通过后重试导出。'],
    }),
    session: null,
    evidenceItems: [{
      evidenceId: 'E1',
      source: 'permission_query',
      summary: '权限查询',
      keyFields: {},
      metadata: {},
      artifactRef: null,
      timestamp: NOW,
    } as EvidenceItem],
    runId: 'run-42',
    threadId: 'thread-h1',
    now: NOW,
    handoffId: 'handoff-test',
  });
}

function checkpoint(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    threadId: 'thread-h1',
    revision: 3,
    originalQuery: '设备台账导出失败',
    previousResolutionStatus: 'UNRESOLVED',
    siteId: null,
    taskObjective: null,
    taskConstraints: [],
    confirmedFacts: [],
    unresolvedQuestions: [],
    understandingSummary: 'WORKFLOW_ISSUE / DIAGNOSE',
    importantEntities: {},
    lastAssistantMessage: null,
    latestRunId: 'run-42',
    troubleshooting: null,
    updatedAt: NOW,
    ...overrides,
  };
}

function priorRecord(overrides: Partial<PriorEvidenceRecord> = {}): PriorEvidenceRecord {
  return {
    evidenceId: 'E1',
    runId: 'run-1',
    source: 'log_query',
    summary: '日志查询结果',
    keyFields: {
      system_id: 'SYS-1',
      entries: [{ timestamp: NOW, level: 'ERROR', message: 'timeout' }],
    },
    timestamp: NOW,
    ...overrides,
  };
}

void test('checkpoint 带交接材料：往返保持完整（含来源装订与用户补充）', () => {
  const withSupplement = {
    ...document(),
    userSupplement: {
      impactScope: '华东区全部门店',
      contact: '值班电话 8000',
      expectedBy: '今天 18:00 前',
      notes: '报错截图已发群里。',
      updatedAt: NOW,
    },
  };
  const parsed = canonicalCheckpoint(checkpoint({ handoff: withSupplement }));
  assert.equal(parsed.handoff?.handoffId, 'handoff-test');
  assert.equal(parsed.handoff?.status, 'GENERATED');
  assert.equal(parsed.handoff?.runId, 'run-42');
  const fact = parsed.handoff?.confirmedFacts[0];
  assert.deepEqual([fact?.source, fact?.evidenceId, fact?.runId], ['SYSTEM_EVIDENCE', 'E1', 'run-42']);
  assert.equal(parsed.handoff?.userSupplement?.impactScope, '华东区全部门店');
});

void test('旧 checkpoint 无 handoff 字段：兼容为 null', () => {
  const parsed = canonicalCheckpoint(checkpoint());
  assert.equal(parsed.handoff, null);
  assert.equal(parsed.priorEvidence, undefined);
});

void test('前序证据 checkpoint：roundtrip 保持 log-shaped keyFields，null/旧记录兼容', () => {
  const source = checkpoint({ priorEvidence: [priorRecord()] });
  const parsedStored = parseStoredJson(JSON.stringify(source), 'checkpoint_json');
  const first = canonicalCheckpoint(parsedStored);
  const second = canonicalCheckpoint(JSON.parse(JSON.stringify(first)) as RecentCheckpoint);
  assert.deepEqual(second.priorEvidence, [priorRecord()]);
  assert.equal(canonicalCheckpoint(checkpoint({ priorEvidence: null })).priorEvidence, undefined);
});

void test('前序证据 checkpoint：缺字段、坏类型、超出条数或 UTF-8 字节预算均 fail closed', () => {
  const malformed = { ...priorRecord(), summary: null };
  assert.throws(
    () => canonicalCheckpoint(checkpoint({ priorEvidence: [malformed] })),
    ConversationDataIntegrityError,
  );
  assert.throws(
    () => canonicalCheckpoint(checkpoint({ priorEvidence: [{ ...priorRecord(), keyFields: { bad: Number.NaN } }] })),
    ConversationDataIntegrityError,
  );
  assert.throws(
    () => canonicalCheckpoint(checkpoint({ priorEvidence: Array.from({ length: MAX_PRIOR_EVIDENCE_ITEMS + 1 }, (_, index) => priorRecord({ evidenceId: `E${index + 1}` })) })),
    ConversationDataIntegrityError,
  );
  const oversized = Array.from(
    { length: MAX_PRIOR_EVIDENCE_ITEMS },
    (_, index) => priorRecord({ evidenceId: `E${index + 1}`, keyFields: { detail: '字'.repeat(Math.ceil(MAX_PRIOR_EVIDENCE_BYTES / 3)) } }),
  );
  assert.throws(
    () => canonicalCheckpoint(checkpoint({ priorEvidence: oversized })),
    ConversationDataIntegrityError,
  );
});

void test('交接材料损坏：fail closed（数据完整性错误）', () => {
  assert.throws(
    () => canonicalCheckpoint(checkpoint({ handoff: { not: 'a handoff' } })),
    ConversationDataIntegrityError,
  );
  // 系统证据事实缺失来源装订也被拒。
  const bad = document();
  bad.confirmedFacts[0] = { ...bad.confirmedFacts[0], evidenceId: null };
  assert.throws(() => canonicalHandoffDocument(bad), /source binding/);
  // 非系统证据事实携带 evidenceId 同样被拒（用户修改不得伪装系统证据）。
  const badUser = document();
  badUser.confirmedFacts[1] = { ...badUser.confirmedFacts[1], evidenceId: 'E1', runId: 'run-42' };
  assert.throws(() => canonicalHandoffDocument(badUser), /handoff fact/);
});

void test('snake_case 存储形态兼容解析', () => {
  const snake = JSON.parse(JSON.stringify(document())) as Record<string, unknown>;
  const parsed = canonicalHandoffDocument({
    ...snake,
    problem_description: snake.problemDescription,
    impact_objects: snake.impactObjects,
    confirmed_facts: snake.confirmedFacts,
    suggested_next_steps: snake.suggestedNextSteps,
    user_supplement: null,
    handoff_id: snake.handoffId,
    thread_id: snake.threadId,
    run_id: snake.runId,
    created_at: snake.createdAt,
  });
  assert.equal(parsed.problemDescription, '设备台账导出失败。');
  assert.equal(parsed.confirmedFacts[0].evidenceId, 'E1');
});

void test('run handoff_json：旧形态（无 document）兼容，新形态完整保留', () => {
  const base = {
    runId: 'run-42',
    requestId: 'req-42',
    threadId: 'thread-h1',
    ownerUserId: 'owner-1',
    lifecycleStatus: 'SUCCEEDED',
    agentTerminalStatus: 'transferred',
    inputMessage: '生成交接单',
    sourceContext: { channel: 'web-demo', user_id: 'owner-1' },
    understanding: {
      primaryIntent: 'ACCESS_ISSUE',
      requestType: 'EXECUTE_CHANGE',
      symptom: null,
      entities: {},
      riskSignal: 'NONE',
      uncertainty: null,
    },
    decision: { action: 'TRANSFER_HUMAN', goal: 'g', rationale: 'r' },
    finalReply: '已生成交接材料。',
    steps: [],
    evidence: [],
    startedAt: NOW,
    completedAt: NOW,
    durationMs: 10,
    errorCode: null,
    runtimeMetadata: {},
  };
  const legacy = canonicalRun({ ...base, handoff: { required: true, summary: 'legacy' } });
  assert.deepEqual(legacy.handoff, { required: true, summary: 'legacy', document: null });
  const structured = canonicalRun({
    ...base,
    handoff: { required: true, summary: 'message', document: document() },
  });
  assert.equal(structured.handoff?.document?.handoffId, 'handoff-test');
});

void test('checkpoint 序列化往返：JSON 序列化后再次校验保持一致', () => {
  const first = canonicalCheckpoint(checkpoint({ handoff: document() }));
  const second = canonicalCheckpoint(JSON.parse(JSON.stringify(first)) as RecentCheckpoint);
  assert.deepEqual(second.handoff, first.handoff);
});
