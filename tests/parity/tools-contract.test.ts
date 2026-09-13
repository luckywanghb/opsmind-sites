import assert from 'node:assert/strict';
import test from 'node:test';

import {
  defaultToolRegistrations,
  ToolRegistry,
  toolEvidencePayload,
} from '../../lib/agent/tools';

type JsonRecord = Record<string, unknown>;

function registry(): ToolRegistry {
  return new ToolRegistry(defaultToolRegistrations());
}

function outputOf(
  result: Awaited<ReturnType<ToolRegistry['execute']>>,
): JsonRecord {
  assert.equal(result.status, 'completed');
  assert.equal(result.errorCode, null);
  assert.ok(result.output);
  return result.output as unknown as JsonRecord;
}

void test('the default registry exposes the five read-only MVP capabilities', () => {
  const tools = registry();

  assert.deepEqual(tools.names(), [
    'work_order_query',
    'permission_query',
    'incident_query',
    'knowledge_search',
    'log_query',
  ]);
  assert.ok(
    tools
      .describe()
      .every(
        (spec) => spec.mode === 'READ_ONLY' && spec.timeout_seconds === 30,
      ),
  );
  const incident = tools.describe().find((spec) => spec.name === 'incident_query');
  assert.ok(incident);
  const inputSchema = incident.input_schema as
    | {
        description?: string;
        properties?: Record<string, { description?: string }>;
      }
    | undefined;
  assert.ok(inputSchema);
  assert.match(
    inputSchema.description ?? '',
    /scope 只接受来源已确认的服务或子系统范围标识/,
  );
  assert.match(
    inputSchema.properties?.scope?.description ?? '',
    /未知或待核实范围省略/,
  );
});

void test('synthetic tool fixtures return their typed found values', async () => {
  const tools = registry();

  const workOrder = outputOf(
    await tools.execute('work_order_query', { work_order_id: 'WO20260001' }),
  );
  assert.deepEqual(workOrder, {
    result_status: 'found',
    work_order_id: 'WO20260001',
    status: 'APPROVING',
    current_node: '设备主管审批',
    current_handler: 'U10108',
    waiting_hours: 4,
    abnormal: false,
  });

  const permission = outputOf(
    await tools.execute('permission_query', {
      user_id: 'U10023',
      system_id: 'EquipFlow',
    }),
  );
  assert.deepEqual(permission, {
    result_status: 'found',
    user_id: 'U10023',
    system_id: 'EquipFlow',
    roles: ['EQUIPMENT_VIEWER'],
    permissions: ['EQUIPMENT_VIEW'],
    missing_permissions: ['EQUIPMENT_LEDGER_VIEW'],
  });

  const incident = outputOf(
    await tools.execute('incident_query', {
      system_id: 'EquipFlow',
      site: '星川基地',
    }),
  );
  assert.deepEqual(incident, {
    result_status: 'found',
    system_id: 'EquipFlow',
    site: '星川基地',
    site_id: '星川基地',
    scope: null,
    incident_id: 'INC20260904001',
    incident_status: 'ACTIVE',
    impact: '星川基地用户无法访问 EquipFlow',
  });
});

void test('knowledge search matches each shipped synthetic document by lexical content', async () => {
  const tools = registry();
  const cases = [
    ['故障工单关闭前验收要求', 'K001', 'EquipFlow 故障工单关闭 SOP'],
    ['导出设备台账前要做什么', 'K002', 'EquipFlow 设备台账导出 SOP'],
    ['管理员权限审批顺序', 'K003', 'EquipFlow 权限申请流程'],
    ['质量管理检验报告按批次导出', 'K004', 'QualityHub 检验报告导出 SOP'],
  ] as const;

  for (const [query, documentId, title] of cases) {
    const output = outputOf(await tools.execute('knowledge_search', { query }));
    assert.equal(output.result_status, 'found');
    assert.equal(output.document_id, documentId);
    assert.equal(output.title, title);
    assert.equal(
      output.system_id,
      documentId === 'K004' ? 'QualityHub' : 'EquipFlow',
    );
    assert.equal(output.document_type, 'SOP');
    assert.equal(output.version, '1.0');
    assert.equal(output.updated_at, '2026-09-07');
    assert.equal(output.chunk_id, `${documentId}:v1.0:0`);
    assert.equal(typeof output.excerpt, 'string');
  }
});

void test('each read-only tool returns a typed not-found result without fixture leakage', async () => {
  const tools = registry();
  const cases = [
    ['work_order_query', { work_order_id: 'WO-UNSEEN' }],
    ['permission_query', { user_id: 'U-UNSEEN', system_id: 'EquipFlow' }],
    ['incident_query', { system_id: 'EquipFlow', site: '未登记站点' }],
    ['knowledge_search', { query: 'quantumphotosynthesis' }],
  ] as const;

  for (const [name, args] of cases) {
    const output = outputOf(await tools.execute(name, args));
    assert.equal(output.result_status, 'not_found');
    assert.equal(JSON.stringify(output).includes('source_file'), false);
    assert.equal(JSON.stringify(output).includes('WO20260001'), false);
    assert.equal(JSON.stringify(output).includes('INC20260904001'), false);
    assert.equal(JSON.stringify(output).includes('K001'), false);
  }

  const workOrder = outputOf(
    await tools.execute('work_order_query', { work_order_id: 'WO-UNSEEN' }),
  );
  assert.deepEqual(workOrder, {
    result_status: 'not_found',
    work_order_id: 'WO-UNSEEN',
    status: null,
    current_node: null,
    current_handler: null,
    waiting_hours: null,
    abnormal: null,
  });

  const knowledge = outputOf(
    await tools.execute('knowledge_search', { query: 'quantumphotosynthesis' }),
  );
  assert.deepEqual(knowledge, { result_status: 'not_found' });
});

void test('knowledge evidence is a compact safe projection without source_file or unselected content', async () => {
  const tools = registry();
  const result = await tools.execute('knowledge_search', {
    query: '设备台账怎么导出？',
  });
  const output = outputOf(result);
  const payload = toolEvidencePayload(result.output!);
  const serialized = JSON.stringify(payload, null, 2);

  assert.equal(output.document_id, 'K002');
  assert.equal(Object.hasOwn(payload, 'source_file'), false);
  assert.equal(Object.hasOwn(payload, 'content'), false);
  assert.equal(serialized.includes('source_file'), false);
  assert.equal(serialized.includes('K002:v1.0:1000'), false);
  assert.ok(typeof payload.excerpt === 'string');
});

void test('tool validation rejects unknown fields and malformed not-found provenance', () => {
  const tools = registry();

  assert.throws(
    () =>
      tools.validateResponse('work_order_query', {
        result_status: 'found',
        work_order_id: 'WO20260001',
        status: 'APPROVING',
        current_node: '设备主管审批',
        current_handler: 'U10108',
        waiting_hours: 4,
        abnormal: false,
        fabricated_fact: 'ignore me',
      }),
    /unknown field/,
  );
  assert.throws(
    () =>
      tools.validateResponse('knowledge_search', {
        result_status: 'not_found',
        document_id: 'K001',
      }),
    /not-found cannot carry provenance/,
  );
});
