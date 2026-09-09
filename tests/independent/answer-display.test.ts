import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  GroundingValidationError,
  renderGroundedResponse,
} from '../../lib/agent/grounding';
import {
  defaultToolRegistrations,
  ToolRegistry,
  toolEvidencePayload,
} from '../../lib/agent/tools';
import type {
  EvidenceItem,
  GroundedResponsePlanOutput,
  JsonObject,
} from '../../lib/agent/types';

const REGISTRY = new ToolRegistry(defaultToolRegistrations());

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

function evidenceFromOutput(
  evidenceId: string,
  source: string,
  output: JsonObject,
): EvidenceItem {
  return {
    evidenceId,
    source,
    summary: 'independent typed source snapshot',
    keyFields: output,
    metadata: { result_status: output.result_status },
    artifactRef: null,
    timestamp: '2026-09-09T00:00:00.000Z',
  };
}

async function runSource(
  evidenceId: string,
  source: string,
  args: JsonObject,
): Promise<EvidenceItem> {
  const result = await REGISTRY.execute(source, args);
  assert.equal(result.status, 'completed', source);
  assert.ok(result.output, source);
  return evidenceFromOutput(
    evidenceId,
    source,
    toolEvidencePayload(result.output),
  );
}

function errorCode(error: unknown): string | null {
  return error instanceof GroundingValidationError ? error.code : null;
}

void test('real registered work order, permission, incident, and knowledge sources render as readable groups', async () => {
  const evidence = await Promise.all([
    runSource('E1', 'work_order_query', { work_order_id: 'WO20260001' }),
    runSource('E2', 'permission_query', {
      user_id: 'U10023',
      system_id: 'EquipFlow',
    }),
    runSource('E3', 'incident_query', {
      system_id: 'EquipFlow',
      site: '星川基地',
    }),
    runSource('E4', 'knowledge_search', { query: '设备台账导出' }),
  ]);

  const rendered = renderGroundedResponse(
    plan([
      { evidenceId: 'E1', path: 'status' },
      { evidenceId: 'E1', path: 'current_handler' },
      { evidenceId: 'E2', path: 'missing_permissions' },
      { evidenceId: 'E3', path: 'incident_status' },
      { evidenceId: 'E3', path: 'impact' },
      { evidenceId: 'E4', path: 'title' },
      { evidenceId: 'E4', path: 'excerpt' },
    ]),
    evidence,
    REGISTRY,
  );

  assert.match(
    rendered,
    /工单查询结果：\n• 状态：审批中\n• 当前处理人：U10108/,
  );
  assert.match(rendered, /权限查询结果：\n• 缺失权限：EQUIPMENT_LEDGER_VIEW/);
  assert.match(rendered, /事件查询结果：\n• 事件状态：进行中/);
  assert.match(rendered, /• 影响描述：星川基地用户无法访问 EquipFlow/);
  assert.match(
    rendered,
    /知识检索结果：\n• 文档标题：EquipFlow 设备台账导出 SOP/,
  );
  assert.match(rendered, /• 来源片段：# 设备台账导出\n\n导出前确认/);
  assert.equal(rendered.includes('来源 work_order_query'), false);
  assert.equal(rendered.includes('\\n'), false);
  assert.equal(rendered.includes('\\_'), false);
});

void test('multiple evidence records from the same source stay in separate groups', async () => {
  const evidence = await Promise.all([
    runSource('E1', 'work_order_query', { work_order_id: 'WO20260001' }),
    runSource('E2', 'work_order_query', { work_order_id: 'WO20260002' }),
  ]);

  const rendered = renderGroundedResponse(
    plan([
      { evidenceId: 'E1', path: 'work_order_id' },
      { evidenceId: 'E1', path: 'status' },
      { evidenceId: 'E2', path: 'work_order_id' },
      { evidenceId: 'E2', path: 'status' },
    ]),
    evidence,
    REGISTRY,
  );

  assert.equal(
    rendered,
    '工单查询结果：\n• 工单编号：WO20260001\n• 状态：审批中\n\n' +
      '工单查询结果：\n• 工单编号：WO20260002\n• 状态：处理中',
  );
});

void test('unknown enum values remain literal for every mapped status field', () => {
  const cases = [
    {
      source: 'work_order_query',
      field: 'status',
      value: 'constructor',
      evidence: evidenceFromOutput('E1', 'work_order_query', {
        result_status: 'found',
        work_order_id: 'WO20260001',
        status: 'constructor',
        current_node: '设备主管审批',
        current_handler: 'U10108',
        waiting_hours: 4,
        abnormal: false,
      }),
    },
    {
      source: 'work_order_query',
      field: 'status',
      value: 'toString',
      evidence: evidenceFromOutput('E1', 'work_order_query', {
        result_status: 'found',
        work_order_id: 'WO20260001',
        status: 'toString',
        current_node: '设备主管审批',
        current_handler: 'U10108',
        waiting_hours: 4,
        abnormal: false,
      }),
    },
    {
      source: 'work_order_query',
      field: 'status',
      value: '__proto__',
      evidence: evidenceFromOutput('E1', 'work_order_query', {
        result_status: 'found',
        work_order_id: 'WO20260001',
        status: '__proto__',
        current_node: '设备主管审批',
        current_handler: 'U10108',
        waiting_hours: 4,
        abnormal: false,
      }),
    },
    {
      source: 'incident_query',
      field: 'incident_status',
      value: 'constructor',
      evidence: evidenceFromOutput('E1', 'incident_query', {
        result_status: 'found',
        system_id: 'EquipFlow',
        site: '星川基地',
        site_id: '星川基地',
        scope: null,
        incident_id: 'INC20260904001',
        incident_status: 'constructor',
        impact: 'impact',
      }),
    },
  ];

  for (const current of cases) {
    const rendered = renderGroundedResponse(
      plan([{ evidenceId: 'E1', path: current.field }]),
      [current.evidence],
      REGISTRY,
    );
    const expectedLabel =
      current.field === 'incident_status' ? '事件状态' : '状态';
    assert.equal(
      rendered,
      `${current.source === 'incident_query' ? '事件查询' : '工单查询'}结果：\n• ${expectedLabel}：${current.value}`,
    );
    assert.equal(rendered.includes('function Object'), false);
    assert.equal(rendered.includes('[object Object]'), false);
  }
});

void test('control characters are visible while ordinary punctuation, identifiers, and line breaks remain readable', () => {
  const value = 'A\tB\r\nC\u0000D\u007fE\u200bF\u2028G\u2029H';
  const evidence = evidenceFromOutput('E1', 'work_order_query', {
    result_status: 'found',
    work_order_id: 'WO20260001',
    status: value,
    current_node: '设备主管审批',
    current_handler: 'U10108',
    waiting_hours: 4,
    abnormal: false,
  });

  const rendered = renderGroundedResponse(
    plan([{ evidenceId: 'E1', path: 'status' }]),
    [evidence],
    REGISTRY,
  );

  assert.equal(
    rendered,
    '工单查询结果：\n• 状态：A[控制字符 U+0009]B\n' +
      'C[控制字符 U+0000]D[控制字符 U+007F]E[控制字符 U+200B]F' +
      '[控制字符 U+2028]G[控制字符 U+2029]H',
  );
  assert.equal(rendered.includes('\\u0000'), false);
  assert.equal(rendered.includes('\\u200b'), false);
});

void test('React receives the answer as a text node and escapes injection content', async () => {
  const injection = '<img src=x onerror=alert(1)> & # 标题\n正文';
  const html = renderToStaticMarkup(
    React.createElement(
      'p',
      { className: 'opsmind-assistant-content' },
      injection,
    ),
  );

  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&amp; # 标题\n正文/);
  assert.equal(html.includes('<img'), false);

  const source = await readFile(
    new URL('../../components/opsmind/ChatWorkspace.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    source,
    /<p className="opsmind-assistant-content">\{turn\.content\}<\/p>/,
  );
  assert.equal(source.includes('dangerouslySetInnerHTML'), false);
});

void test('grounding and read-only terminal boundaries remain enforced around display rendering', async () => {
  const evidence = await runSource('E1', 'work_order_query', {
    work_order_id: 'WO20260001',
  });

  assert.throws(
    () =>
      renderGroundedResponse(
        plan([{ evidenceId: 'E1', path: 'message' }]),
        [evidence],
        REGISTRY,
      ),
    (error: unknown) => errorCode(error) === 'EVIDENCE_FIELD_UNDECLARED',
  );
  assert.throws(
    () =>
      renderGroundedResponse(
        plan([{ evidenceId: 'E1', path: 'status' }]),
        [evidence],
        REGISTRY,
        'ASK_USER',
      ),
    (error: unknown) => errorCode(error) === 'GROUNDING_TERMINAL_MISMATCH',
  );
  assert.throws(
    () =>
      renderGroundedResponse(
        plan([{ evidenceId: 'E1', path: 'status' }], {
          terminalMode: 'END_CONVERSATION',
        }),
        [evidence],
        REGISTRY,
      ),
    (error: unknown) => errorCode(error) === 'GROUNDING_PLAN_INVALID',
  );

  const handoff = renderGroundedResponse(
    plan([{ evidenceId: 'E1', path: 'status' }], {
      terminalMode: 'TRANSFER_HUMAN',
      presentationIntent: 'HANDOFF',
      limitation: 'REMEDIATION_UNAVAILABLE',
    }),
    [evidence],
    REGISTRY,
  );
  assert.match(handoff, /本次只读运行未执行修改，需要转人工处理。/);
  assert.equal(
    REGISTRY.names().every(
      (name) => REGISTRY.get(name)?.spec.mode === 'READ_ONLY',
    ),
    true,
  );
});
