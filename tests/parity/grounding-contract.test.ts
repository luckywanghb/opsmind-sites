import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GroundingValidationError,
  renderGroundedResponse,
  stableEvidenceItems,
  validateEvidenceReferences,
} from '../../lib/agent/grounding';
import { defaultToolRegistrations, ToolRegistry } from '../../lib/agent/tools';
import type {
  EvidenceItem,
  GroundedResponsePlanOutput,
} from '../../lib/agent/types';

const REGISTRY = new ToolRegistry(defaultToolRegistrations());

function workOrderEvidence(
  evidenceId: string | null = 'E1',
  updates: Partial<EvidenceItem> = {},
): EvidenceItem {
  const keyFields: EvidenceItem['keyFields'] = {
    result_status: 'found',
    work_order_id: 'WO20260001',
    status: 'APPROVING',
    current_node: '设备主管审批',
    current_handler: 'U10108',
    waiting_hours: 4,
    abnormal: false,
  };
  Object.assign(keyFields, updates.keyFields);
  const metadata: EvidenceItem['metadata'] = { result_status: 'found' };
  Object.assign(metadata, updates.metadata);
  return {
    evidenceId,
    source: 'work_order_query',
    summary: 'typed tool snapshot',
    keyFields,
    metadata,
    artifactRef: null,
    timestamp: '2026-09-07T00:00:00.000Z',
  };
}

function plan(
  references: Array<{ evidenceId: string; path: string }>,
  updates: Partial<GroundedResponsePlanOutput> = {},
): GroundedResponsePlanOutput {
  return {
    terminalMode: 'REPLY',
    presentationIntent: 'FACTS',
    evidenceReferences: references,
    limitation: 'NONE',
    clarificationTarget: 'GENERIC',
    ...updates,
  };
}

function errorCode(error: unknown): string {
  assert.ok(error instanceof GroundingValidationError);
  return error.code;
}

void test('stable evidence IDs repair duplicates deterministically, including repeated object references', () => {
  const evidence = workOrderEvidence('E1');

  assert.deepEqual(
    stableEvidenceItems([evidence, evidence, workOrderEvidence(null)]).map(
      (item) => item.evidenceId,
    ),
    ['E1', 'E2', 'E3'],
  );
});

void test('grounding renders only declared current-run source fields', () => {
  const rendered = renderGroundedResponse(
    plan([
      { evidenceId: 'E1', path: 'status' },
      { evidenceId: 'E1', path: 'waiting_hours' },
      { evidenceId: 'E1', path: 'abnormal' },
    ]),
    [workOrderEvidence()],
    REGISTRY,
  );

  assert.equal(
    rendered,
    '工单查询结果：\n• 状态：审批中\n• 已等待：4 小时\n• 源异常标记：否',
  );
  assert.equal(rendered.includes('正常'), false);
  assert.equal(rendered.includes('超时'), false);
  assert.equal(rendered.includes('SLA'), false);
  assert.equal(rendered.includes('来源 work_order_query'), false);
  assert.equal(rendered.includes('\\'), false);
});

void test('NOT_FOUND renders only a typed not-found status', () => {
  const evidence: EvidenceItem = {
    evidenceId: 'E1',
    source: 'work_order_query',
    summary: 'typed not-found snapshot',
    keyFields: {
      result_status: 'not_found',
      work_order_id: 'WO-UNSEEN',
      status: null,
      current_node: null,
      current_handler: null,
      waiting_hours: null,
      abnormal: null,
    },
    metadata: { result_status: 'not_found' },
    artifactRef: null,
    timestamp: '2026-09-07T00:00:00.000Z',
  };

  const rendered = renderGroundedResponse(
    plan([{ evidenceId: 'E1', path: 'metadata.result_status' }], {
      presentationIntent: 'NOT_FOUND',
    }),
    [evidence],
    REGISTRY,
  );
  assert.equal(
    rendered,
    '工单查询结果：未找到匹配记录，无法提供未返回的业务事实。',
  );
  assert.equal(rendered.includes('WO-UNSEEN'), false);
});

void test('insufficient evidence does not infer a match explanation', () => {
  const evidence = workOrderEvidence('E1', {
    keyFields: { result_status: 'insufficient_evidence' },
    metadata: { result_status: 'insufficient_evidence' },
  });

  const rendered = renderGroundedResponse(
    plan([{ evidenceId: 'E1', path: 'metadata.result_status' }]),
    [evidence],
    REGISTRY,
  );

  assert.equal(rendered, '工单查询结果：当前证据不足。');
  assert.equal(rendered.includes('唯一匹配'), false);
});

void test('invalid, forged, duplicate, and old evidence references fail closed before rendering', () => {
  const evidence = [workOrderEvidence()];
  const cases: Array<{
    name: string;
    references: Array<{ evidenceId: string; path: string }>;
    expected: string;
  }> = [
    {
      name: 'unknown evidence ID',
      references: [{ evidenceId: 'E9', path: 'status' }],
      expected: 'EVIDENCE_ID_INVALID',
    },
    {
      name: 'old run ID',
      references: [{ evidenceId: 'E2', path: 'status' }],
      expected: 'EVIDENCE_ID_INVALID',
    },
    {
      name: 'undeclared field',
      references: [{ evidenceId: 'E1', path: 'source_file' }],
      expected: 'EVIDENCE_FIELD_UNDECLARED',
    },
    {
      name: 'duplicate reference',
      references: [
        { evidenceId: 'E1', path: 'status' },
        { evidenceId: 'E1', path: 'status' },
      ],
      expected: 'EVIDENCE_REFERENCE_DUPLICATE',
    },
  ];

  for (const current of cases) {
    assert.throws(
      () =>
        renderGroundedResponse(plan(current.references), evidence, REGISTRY),
      (error: unknown) => errorCode(error) === current.expected,
      current.name,
    );
  }
});

void test('forged evidence values must satisfy the registered tool response schema', () => {
  for (const [field, value] of [
    ['status', 123],
    ['waiting_hours', 'four'],
    ['abnormal', 'false'],
  ] as const) {
    const forged = workOrderEvidence('E1', {
      keyFields: { [field]: value },
    });
    assert.throws(
      () =>
        renderGroundedResponse(
          plan([{ evidenceId: 'E1', path: field }]),
          [forged],
          REGISTRY,
        ),
      (error: unknown) => errorCode(error) === 'EVIDENCE_FIELD_INVALID',
      field,
    );
  }
});

void test('metadata and key_fields result statuses cannot disagree', () => {
  const forged = workOrderEvidence('E1', {
    metadata: { result_status: 'not_found' },
  });

  assert.throws(
    () =>
      validateEvidenceReferences(
        plan([{ evidenceId: 'E1', path: 'metadata.result_status' }]),
        [forged],
        REGISTRY,
      ),
    (error: unknown) => errorCode(error) === 'EVIDENCE_FIELD_INVALID',
  );
});

void test('a found result cannot be relabeled as NOT_FOUND', () => {
  const rendered = renderGroundedResponse(
    plan([{ evidenceId: 'E1', path: 'status' }], {
      presentationIntent: 'NOT_FOUND',
    }),
    [workOrderEvidence()],
    REGISTRY,
  );

  assert.equal(
    rendered,
    '工单查询结果：\n• 状态：审批中\n\n当前没有可引用的来源字段，无法提供匹配记录之外的业务事实。',
  );
});

void test('grounding renders permission arrays and source punctuation as readable text', () => {
  const evidence: EvidenceItem = {
    evidenceId: 'E1',
    source: 'permission_query',
    summary: 'typed permission snapshot',
    keyFields: {
      result_status: 'found',
      user_id: 'U10023',
      system_id: 'EquipFlow',
      roles: ['EQUIPMENT_VIEWER'],
      permissions: ['EQUIPMENT_VIEW'],
      missing_permissions: ['EQUIPMENT_LEDGER_VIEW'],
    },
    metadata: { result_status: 'found' },
    artifactRef: null,
    timestamp: '2026-09-07T00:00:00.000Z',
  };

  const rendered = renderGroundedResponse(
    plan([
      { evidenceId: 'E1', path: 'missing_permissions' },
      { evidenceId: 'E1', path: 'permissions' },
    ]),
    [evidence],
    REGISTRY,
  );

  assert.equal(
    rendered,
    '权限查询结果：\n• 缺失权限：EQUIPMENT_LEDGER_VIEW\n• 已分配权限：EQUIPMENT_VIEW',
  );
  assert.equal(rendered.includes('\\_'), false);
});

void test('grounding marks invisible controls without escaping ordinary source punctuation', () => {
  const evidence = workOrderEvidence('E1', {
    keyFields: { status: 'STATE: A; B\nNEXT\u200b' },
  });
  const rendered = renderGroundedResponse(
    plan([{ evidenceId: 'E1', path: 'status' }]),
    [evidence],
    REGISTRY,
  );

  assert.equal(
    rendered,
    '工单查询结果：\n• 状态：STATE: A; B\nNEXT[控制字符 U+200B]',
  );
  assert.equal(rendered.includes('\\u200b'), false);
});

void test('unknown enum values remain literal instead of reading mapping prototypes', () => {
  for (const value of ['constructor', 'toString', '__proto__']) {
    const rendered = renderGroundedResponse(
      plan([{ evidenceId: 'E1', path: 'status' }]),
      [workOrderEvidence('E1', { keyFields: { status: value } })],
      REGISTRY,
    );

    assert.equal(rendered, `工单查询结果：\n• 状态：${value}`);
    assert.equal(rendered.includes('function Object'), false);
    assert.equal(rendered.includes('[object Object]'), false);
  }
});

void test('grounding keeps same-source evidence records separate', () => {
  const first = workOrderEvidence('E1', {
    keyFields: { work_order_id: 'WO20260001', status: 'APPROVING' },
  });
  const second = workOrderEvidence('E2', {
    keyFields: { work_order_id: 'WO20260002', status: 'IN_PROGRESS' },
  });

  const rendered = renderGroundedResponse(
    plan([
      { evidenceId: 'E1', path: 'work_order_id' },
      { evidenceId: 'E1', path: 'status' },
      { evidenceId: 'E2', path: 'work_order_id' },
      { evidenceId: 'E2', path: 'status' },
    ]),
    [first, second],
    REGISTRY,
  );

  assert.equal(
    rendered,
    '工单查询结果：\n• 工单编号：WO20260001\n• 状态：审批中\n\n工单查询结果：\n• 工单编号：WO20260002\n• 状态：处理中',
  );
});
