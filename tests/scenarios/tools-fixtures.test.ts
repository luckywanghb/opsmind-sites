import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_KNOWLEDGE_DOCUMENTS,
  ToolRegistry,
  defaultToolRegistrations,
  type KnowledgeDocument,
} from '../../lib/agent/tools';

type JsonRecord = Record<string, unknown>;

function outputOf(
  result: Awaited<ReturnType<ToolRegistry['execute']>>,
): JsonRecord {
  assert.equal(result.status, 'completed');
  assert.equal(result.errorCode, null);
  assert.ok(result.output);
  return result.output as unknown as JsonRecord;
}

void test('expanded synthetic records remain typed and unknown identifiers stay not_found', async () => {
  const tools = new ToolRegistry(defaultToolRegistrations());

  assert.deepEqual(
    outputOf(
      await tools.execute('work_order_query', { work_order_id: 'WO20260003' }),
    ),
    {
      result_status: 'found',
      work_order_id: 'WO20260003',
      status: 'PENDING_ACCEPTANCE',
      current_node: '用户验收',
      current_handler: 'U10321',
      waiting_hours: 28,
      abnormal: true,
    },
  );
  assert.deepEqual(
    outputOf(
      await tools.execute('permission_query', {
        user_id: 'U10024',
        system_id: 'EquipFlow',
      }),
    ),
    {
      result_status: 'found',
      user_id: 'U10024',
      system_id: 'EquipFlow',
      roles: ['EQUIPMENT_OPERATOR'],
      permissions: ['EQUIPMENT_VIEW'],
      missing_permissions: ['EQUIPMENT_LEDGER_EXPORT'],
    },
  );
  assert.deepEqual(
    outputOf(
      await tools.execute('incident_query', {
        system_id: 'EquipFlow',
        site: '赤湾基地',
      }),
    ),
    {
      result_status: 'found',
      system_id: 'EquipFlow',
      site: '赤湾基地',
      site_id: '赤湾基地',
      scope: null,
      incident_id: 'INC20260905001',
      incident_status: 'INVESTIGATING',
      impact: '赤湾基地部分用户访问 EquipFlow 超时',
    },
  );

  const unknown = outputOf(
    await tools.execute('work_order_query', { work_order_id: 'WO20269999' }),
  );
  assert.equal(unknown.result_status, 'not_found');
  assert.equal(unknown.status, null);
  assert.equal(unknown.current_node, null);
});

void test('underspecified incident queries preserve ambiguity and resolve unique sites', async () => {
  const tools = new ToolRegistry(defaultToolRegistrations());

  const systemAmbiguous = outputOf(
    await tools.execute('incident_query', { system_id: 'EquipFlow' }),
  );
  assert.deepEqual(systemAmbiguous, {
    result_status: 'insufficient_evidence',
    system_id: 'EquipFlow',
    site: null,
    site_id: null,
    scope: null,
    incident_id: null,
    incident_status: null,
    impact: null,
  });

  assert.deepEqual(
    outputOf(
      await tools.execute('incident_query', { system_id: 'QualityHub' }),
    ),
    {
      result_status: 'found',
      system_id: 'QualityHub',
      site: '星川基地',
      site_id: '星川基地',
      scope: '检验报告服务',
      incident_id: 'INC20260906001',
      incident_status: 'DEGRADED',
      impact: '星川基地 QualityHub 检验报告导出变慢',
    },
  );

  const ambiguous = outputOf(
    await tools.execute('incident_query', { site: '星川基地' }),
  );
  assert.deepEqual(ambiguous, {
    result_status: 'insufficient_evidence',
    system_id: null,
    site: '星川基地',
    site_id: null,
    scope: null,
    incident_id: null,
    incident_status: null,
    impact: null,
  });

  assert.deepEqual(
    outputOf(await tools.execute('incident_query', { site: '赤湾基地' })),
    {
      result_status: 'found',
      system_id: 'EquipFlow',
      site: '赤湾基地',
      site_id: '赤湾基地',
      scope: null,
      incident_id: 'INC20260905001',
      incident_status: 'INVESTIGATING',
      impact: '赤湾基地部分用户访问 EquipFlow 超时',
    },
  );

  assert.equal(
    outputOf(
      await tools.execute('incident_query', { system_id: 'UnknownSystem' }),
    ).result_status,
    'not_found',
  );
});

void test('default knowledge corpus covers incident, correlation, and read-only boundary guidance', async () => {
  const tools = new ToolRegistry(defaultToolRegistrations());
  assert.ok(DEFAULT_KNOWLEDGE_DOCUMENTS.length >= 7);

  const cases = [
    ['站点故障响应', 'K005'],
    ['工单与事件关联排查', 'K006'],
    ['只读助手安全边界', 'K007'],
  ] as const;
  for (const [query, documentId] of cases) {
    const result = outputOf(await tools.execute('knowledge_search', { query }));
    assert.equal(result.result_status, 'found');
    assert.equal(result.document_id, documentId);
  }
});

void test('knowledgeDocuments injection scopes a registry to the provided active snapshot', async () => {
  const customDocument: KnowledgeDocument = {
    documentId: 'CUSTOM-1',
    title: 'Custom maintenance guide',
    systemId: 'CustomOps',
    documentType: 'SOP',
    version: '7.2',
    updatedAt: '2026-09-08',
    status: 'ACTIVE',
    content: '# Custom maintenance guide\n\n蓝杉泵站需要执行低温校准。',
  };
  const retiredDocument: KnowledgeDocument = {
    ...customDocument,
    documentId: 'CUSTOM-RETIRED',
    title: 'Retired guide',
    status: 'RETIRED',
    content: '# Retired guide\n\n红杉泵站需要执行旧校准。',
  };
  const tools = new ToolRegistry(
    defaultToolRegistrations({
      knowledgeDocuments: [customDocument, retiredDocument],
    }),
  );

  const custom = outputOf(
    await tools.execute('knowledge_search', {
      query: '蓝杉泵站低温校准',
      system_id: 'CustomOps',
    }),
  );
  assert.equal(custom.result_status, 'found');
  assert.equal(custom.document_id, 'CUSTOM-1');
  assert.equal(custom.version, '7.2');
  assert.equal(custom.updated_at, '2026-09-08');

  const defaultOnly = outputOf(
    await tools.execute('knowledge_search', {
      query: '故障工单关闭前验收要求',
    }),
  );
  assert.deepEqual(defaultOnly, { result_status: 'not_found' });

  const retired = outputOf(
    await tools.execute('knowledge_search', {
      query: '红杉',
      system_id: 'CustomOps',
    }),
  );
  assert.deepEqual(retired, { result_status: 'not_found' });

  // Composition must not mutate the backend-owned snapshot object.
  assert.equal(customDocument.status, 'ACTIVE');
  assert.equal(customDocument.content.includes('蓝杉泵站'), true);
});
