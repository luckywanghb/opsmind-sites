import assert from 'node:assert/strict';
import test from 'node:test';

import { ToolRegistry } from '../../lib/agent/tools';

type JsonRecord = Record<string, unknown>;

function registry(): ToolRegistry {
  return new ToolRegistry();
}

function schemaOf(spec: JsonRecord): JsonRecord {
  const schema = spec.input_schema;
  assert.ok(schema && typeof schema === 'object' && !Array.isArray(schema));
  return schema as JsonRecord;
}

function propertiesOf(schema: JsonRecord): JsonRecord {
  const properties = schema.properties;
  assert.ok(
    properties && typeof properties === 'object' && !Array.isArray(properties),
  );
  return properties as JsonRecord;
}

void test('describe exposes each registered tool request contract separately from response fields', () => {
  const specs = registry().describe();
  const byName = new Map(
    specs.map((spec) => [String(spec.name), spec as JsonRecord]),
  );

  assert.deepEqual(
    [...byName.keys()],
    [
      'work_order_query',
      'permission_query',
      'incident_query',
      'knowledge_search',
      'log_query',
    ],
  );

  const expected = {
    work_order_query: {
      properties: { work_order_id: 256 },
      required: ['work_order_id'],
    },
    permission_query: {
      properties: { user_id: 256, system_id: 256 },
      required: ['user_id', 'system_id'],
    },
    incident_query: {
      properties: { system_id: 256, site: 256, site_id: 256, scope: 256 },
      required: [],
    },
    knowledge_search: {
      properties: { query: 512, system_id: 128 },
      required: ['query'],
    },
    log_query: {
      properties: {
        system_id: 256,
        start: 64,
        end: 64,
        level: 16,
        error_code: 64,
        keyword: 128,
      },
      required: ['system_id', 'start', 'end'],
    },
  } as const;

  for (const [name, contract] of Object.entries(expected)) {
    const spec = byName.get(name);
    assert.ok(spec);
    const schema = schemaOf(spec);
    const properties = propertiesOf(schema);
    assert.equal(schema.type, 'object');
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(
      Object.keys(properties).sort(),
      Object.keys(contract.properties).sort(),
    );
    assert.deepEqual(schema.required, contract.required);

    for (const [field, maxLength] of Object.entries(contract.properties)) {
      const property = properties[field];
      assert.ok(
        property && typeof property === 'object' && !Array.isArray(property),
      );
      const input = property as JsonRecord;
      assert.equal(input.type, 'string');
      assert.equal(input.minLength, 1);
      assert.equal(input.maxLength, maxLength);
      assert.equal(input.pattern, '\\S');
    }
  }

  const incidentSchema = schemaOf(byName.get('incident_query')!);
  assert.deepEqual(incidentSchema.anyOf, [
    { required: ['system_id'] },
    { required: ['site'] },
    { required: ['site_id'] },
    { required: ['scope'] },
  ]);

  const logQuery = byName.get('log_query')!;
  const logSchema = schemaOf(logQuery);
  assert.deepEqual(logSchema.required, ['system_id', 'start', 'end']);
  assert.match(String(logSchema.description), /24 小时/);
  assert.match(String(logSchema.description), /时区/);

  const knowledge = byName.get('knowledge_search')!;
  const knowledgeSchema = schemaOf(knowledge);
  assert.equal(Object.hasOwn(propertiesOf(knowledgeSchema), 'query'), true);
  assert.equal(Object.hasOwn(knowledge.fields as JsonRecord, 'query'), false);
  assert.match(String(knowledge.description), /incident_query/);
  assert.match(
    String(byName.get('incident_query')?.description),
    /knowledge_search/,
  );
});

void test('advertised input contract keeps strict validator behavior', () => {
  const tools = registry();

  assert.doesNotThrow(() =>
    tools.validateCall('knowledge_search', {
      query: '站点故障响应如何升级和恢复？',
      system_id: 'EquipFlow',
    }),
  );
  assert.throws(
    () =>
      tools.validateCall('knowledge_search', {
        query: '站点故障响应如何升级和恢复？',
        document_type: 'SOP',
      }),
    (error: unknown) =>
      error instanceof Error &&
      'code' in error &&
      error.code === 'TOOL_VALIDATION_FAILED',
  );
  assert.throws(
    () => tools.validateCall('knowledge_search', { system_id: 'EquipFlow' }),
    /query must be a non-blank string/,
  );
  assert.doesNotThrow(() =>
    tools.validateCall('incident_query', { site: '星川基地' }),
  );
  assert.throws(
    () => tools.validateCall('incident_query', {}),
    /needs a system, site, site_id, or scope/,
  );
  assert.doesNotThrow(() =>
    tools.validateCall('log_query', {
      system_id: 'EquipFlow',
      start: '2026-09-04T00:00:00+08:00',
      end: '2026-09-04T04:00:00+08:00',
    }),
  );
  assert.throws(
    () =>
      tools.validateCall('log_query', {
        system_id: 'EquipFlow',
        start: '2026-09-04T00:00:00+08:00',
        end: '2026-09-04T04:00:00+08:00',
        host: 'eqf-app-01',
      }),
    /unknown field/,
  );
  assert.throws(
    () => tools.validateCall('log_query', { system_id: 'EquipFlow' }),
    /start must be a non-blank string/,
  );
});

void test('describe returns detached input schemas', () => {
  const tools = registry();
  const first = tools.describe();
  const firstKnowledge = schemaOf(
    first.find((item) => item.name === 'knowledge_search')!,
  );
  const firstProperties = propertiesOf(firstKnowledge);
  (firstProperties.query as JsonRecord).maxLength = 1;
  (firstKnowledge.required as string[]).length = 0;

  const second = tools.describe();
  const secondKnowledge = schemaOf(
    second.find((item) => item.name === 'knowledge_search')!,
  );
  assert.equal(
    (propertiesOf(secondKnowledge).query as JsonRecord).maxLength,
    512,
  );
  assert.deepEqual(secondKnowledge.required, ['query']);
});
