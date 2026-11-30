import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyHandoffSupplement,
  buildHandoffDocument,
  parseHandoffSummary,
} from '../../lib/agent/handoff/build';
import { startSopSession, recordSopObservation } from '../../lib/sop/machine';
import type { EvidenceItem, PriorEvidenceRecord, TroubleshootingState } from '../../lib/agent/types';

const NOW = '2026-09-13T08:00:00.000Z';

function summary(overrides: Record<string, unknown> = {}) {
  return {
    problem_description: '设备台账导出失败，账号缺少 EQUIPMENT_LEDGER_VIEW 权限。',
    impact_objects: ['U10023', 'EquipFlow'],
    confirmed_facts: [
      { statement: '账号 U10023 缺少 EQUIPMENT_LEDGER_VIEW 权限。', evidence_id: 'E1', source: 'SYSTEM' },
      { statement: '用户表示已按流程提交权限申请。', evidence_id: null, source: 'USER' },
    ],
    unknowns: ['权限申请审批进度未知。'],
    suggested_next_steps: ['主管审批通过后重试导出。'],
    ...overrides,
  };
}

function evidence(): EvidenceItem[] {
  return [
    {
      evidenceId: 'E1',
      source: 'permission_query',
      summary: '权限查询',
      keyFields: { user_id: 'U10023', missing_permissions: ['EQUIPMENT_LEDGER_VIEW'] },
      metadata: { result_status: 'found' },
      artifactRef: null,
      timestamp: NOW,
    } as EvidenceItem,
  ];
}

function priorEvidence(overrides: Partial<PriorEvidenceRecord> = {}): PriorEvidenceRecord {
  return {
    evidenceId: 'E1',
    runId: 'run-prior',
    source: 'permission_query',
    summary: '上一轮权限查询',
    keyFields: { user_id: 'U10023' },
    timestamp: NOW,
    ...overrides,
  };
}

function session(): TroubleshootingState {
  const started = startSopSession({ threadId: 'thread-h1', sopDocumentId: 'SOP-LEDGER-EXPORT-001', now: NOW });
  return started.session;
}

function observedSession(): TroubleshootingState {
  const started = startSopSession({ threadId: 'thread-h1', sopDocumentId: 'SOP-LEDGER-EXPORT-001', now: NOW });
  return recordSopObservation({
    session: started.session,
    doc: started.doc,
    requestId: 'req-1',
    text: '系统提示无查看或导出权限',
    outcome: 'EFFECTIVE',
    branchCondition: '系统提示无查看或导出权限',
    now: '2026-09-13T08:05:00.000Z',
  }).session;
}

void test('parseHandoffSummary: 严格校验，缺字段/坏类型/未知来源拒绝', () => {
  const parsed = parseHandoffSummary(summary());
  assert.equal(parsed.problemDescription, '设备台账导出失败，账号缺少 EQUIPMENT_LEDGER_VIEW 权限。');
  assert.equal(parsed.confirmedFacts.length, 2);
  assert.throws(() => parseHandoffSummary({ ...summary(), problem_description: '' }), /problem_description/);
  assert.throws(() => parseHandoffSummary({ ...summary(), confirmed_facts: 'nope' }), /confirmed_facts/);
  assert.throws(
    () => parseHandoffSummary({ ...summary(), confirmed_facts: [{ statement: 'x', source: 'GUESS' }] }),
    /source/,
  );
  assert.throws(
    () => parseHandoffSummary({ ...summary(), confirmed_facts: [{ statement: '   ', source: 'SYSTEM' }] }),
    /statement/,
  );
});

void test('来源装订：SYSTEM 事实必须命中当次证据，否则降级 UNVERIFIED', () => {
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary(summary({
      confirmed_facts: [
        { statement: '账号 U10023 缺少 EQUIPMENT_LEDGER_VIEW 权限。', evidence_id: 'E1', source: 'SYSTEM' },
        { statement: '账号 U10045 也缺少权限。', evidence_id: 'E99', source: 'SYSTEM' },
        { statement: '用户表示已提交申请。', evidence_id: null, source: 'USER' },
      ],
    })),
    session: session(),
    evidenceItems: evidence(),
    runId: 'run-42',
    threadId: 'thread-h1',
    now: NOW,
  });
  const [valid, invalid, user] = doc.confirmedFacts;
  assert.deepEqual([valid.source, valid.evidenceId, valid.runId], ['SYSTEM_EVIDENCE', 'E1', 'run-42']);
  assert.deepEqual([invalid.source, invalid.evidenceId, invalid.runId], ['UNVERIFIED', null, null]);
  assert.deepEqual([user.source, user.evidenceId], ['USER_OBSERVATION', null]);
});

void test('前序证据装订：P 索引、唯一原始 E 与未知引用按边界绑定', () => {
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary({
      problem_description: '前序运行证据装订测试。',
      impact_objects: [],
      confirmed_facts: [
        { statement: 'P1 指向上一轮权限查询。', evidence_id: 'P1', source: 'SYSTEM' },
        { statement: '唯一的 E1 前序证据可回溯。', evidence_id: 'E1', source: 'SYSTEM' },
        { statement: '不存在的 P99 不得编造。', evidence_id: 'P99', source: 'SYSTEM' },
      ],
      unknowns: [],
      suggested_next_steps: [],
    }),
    session: null,
    evidenceItems: [],
    priorEvidence: [
      priorEvidence(),
    ],
    runId: 'run-handoff',
    threadId: 'thread-h1',
    now: NOW,
  });
  assert.deepEqual(
    doc.confirmedFacts.map((fact) => [fact.source, fact.evidenceId, fact.runId]),
    [
      ['SYSTEM_EVIDENCE', 'E1', 'run-prior'],
      ['SYSTEM_EVIDENCE', 'E1', 'run-prior'],
      ['UNVERIFIED', null, null],
    ],
  );
});

void test('前序证据装订：歧义的原始 E1 不选择任一 Run', () => {
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary({
      problem_description: '歧义前序证据测试。',
      impact_objects: [],
      confirmed_facts: [{ statement: '重复 E1 无法安全选择。', evidence_id: 'E1', source: 'SYSTEM' }],
      unknowns: [],
      suggested_next_steps: [],
    }),
    session: null,
    evidenceItems: [],
    priorEvidence: [
      priorEvidence({ runId: 'run-prior-a' }),
      priorEvidence({ runId: 'run-prior-b' }),
    ],
    runId: 'run-handoff',
    threadId: 'thread-h1',
    now: NOW,
  });
  assert.deepEqual([doc.confirmedFacts[0].source, doc.confirmedFacts[0].evidenceId, doc.confirmedFacts[0].runId], ['UNVERIFIED', null, null]);
});

void test('前序证据与当前 Run 同名时：当前证据绑定优先于前序证据', () => {
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary({
      problem_description: '当前证据优先测试。',
      impact_objects: [],
      confirmed_facts: [{ statement: 'E1 来自当前查询。', evidence_id: 'E1', source: 'SYSTEM' }],
      unknowns: [],
      suggested_next_steps: [],
    }),
    session: null,
    evidenceItems: evidence(),
    priorEvidence: [priorEvidence({ evidenceId: 'E1', runId: 'run-old' })],
    runId: 'run-current',
    threadId: 'thread-h1',
    now: NOW,
  });
  assert.deepEqual(
    [doc.confirmedFacts[0].source, doc.confirmedFacts[0].evidenceId, doc.confirmedFacts[0].runId],
    ['SYSTEM_EVIDENCE', 'E1', 'run-current'],
  );
});

void test('步骤装订：步骤序号/标题取自锁定 SOP 版本，观察为用户观察', () => {
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary(summary()),
    session: observedSession(),
    evidenceItems: evidence(),
    runId: 'run-42',
    threadId: 'thread-h1',
    now: NOW,
  });
  // 观察命中分支推进到 S2：S1 带观察记录，S2 为已呈现未确认。
  assert.equal(doc.stepsTaken.length, 2);
  assert.equal(doc.stepsTaken[0].stepIndex, 1);
  assert.equal(doc.stepsTaken[0].title, '核验导出权限');
  assert.equal(doc.stepsTaken[0].observationOutcome, 'EFFECTIVE');
  assert.match(doc.stepsTaken[0].observationText ?? '', /无查看或导出权限/);
  assert.equal(doc.stepsTaken[1].stepIndex, 2);
  assert.equal(doc.stepsTaken[1].title, '按流程申请权限');
  assert.equal(doc.stepsTaken[1].observationOutcome, null);
  assert.equal(doc.unknowns.includes('权限申请审批进度未知。'), true);
});

void test('未知项合并：会话 unknowns 未被模型覆盖时保留', () => {
  const s = observedSession();
  s.unknowns.push('审批人联系不上。');
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary(summary({ unknowns: [] })),
    session: s,
    evidenceItems: [],
    runId: 'run-42',
    threadId: 'thread-h1',
    now: NOW,
  });
  assert.deepEqual(doc.unknowns, ['审批人联系不上。']);
});

void test('用户补充与系统摘要分离：applyHandoffSupplement 只触碰 userSupplement', () => {
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary(summary()),
    session: session(),
    evidenceItems: evidence(),
    runId: 'run-42',
    threadId: 'thread-h1',
    now: NOW,
  });
  const before = JSON.stringify([doc.problemDescription, doc.confirmedFacts, doc.suggestedNextSteps]);
  const updated = applyHandoffSupplement(doc, {
    impactScope: '华东区全部门店',
    contact: '值班电话 8000',
    expectedBy: '今天 18:00 前',
    notes: '报错截图已发群里。',
  }, '2026-09-13T09:00:00.000Z');
  assert.equal(updated.userSupplement?.impactScope, '华东区全部门店');
  assert.equal(updated.userSupplement?.updatedAt, '2026-09-13T09:00:00.000Z');
  assert.equal(JSON.stringify([updated.problemDescription, updated.confirmedFacts, updated.suggestedNextSteps]), before);
  // 原对象不被修改（不可变更新）。
  assert.equal(doc.userSupplement, null);
});

void test('handoffId 稳定传入时复用（幂等），状态只表达已生成材料', () => {
  const doc = buildHandoffDocument({
    summary: parseHandoffSummary(summary()),
    session: null,
    evidenceItems: [],
    runId: 'run-42',
    threadId: 'thread-h1',
    now: NOW,
    handoffId: 'fixed-id',
  });
  assert.equal(doc.handoffId, 'fixed-id');
  assert.equal(doc.status, 'GENERATED');
  assert.deepEqual(doc.stepsTaken, []);
});
