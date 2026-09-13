import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LOG_DATA_VERSION,
  LOG_QUERY_MAX_ENTRIES,
  LOG_QUERY_MAX_SPAN_MS,
  LogQueryError,
  SYNTHETIC_LOG_RECORDS,
  queryLogs,
  validateLogQueryRequest,
} from '../../lib/agent/logs';
import {
  ToolRegistry,
  defaultToolRegistrations,
  toolEvidencePayload,
} from '../../lib/agent/tools';
import { jsonBytes, type JsonObject } from '../../lib/agent/types';

const DAY_START = '2026-09-04T00:00:00+08:00';
const DAY_END = '2026-09-04T23:59:59+08:00';

function registry(): ToolRegistry {
  return new ToolRegistry(defaultToolRegistrations());
}

async function executeLogQuery(args: JsonObject) {
  return registry().execute('log_query', args);
}

void test('数据集带版本并与既有合成对象真实关联', () => {
  assert.ok(LOG_DATA_VERSION.trim().length > 0);
  assert.ok(SYNTHETIC_LOG_RECORDS.length > 30);
  const incidentLinked = SYNTHETIC_LOG_RECORDS.filter(
    (record) => record.incidentId === 'INC20260904001',
  );
  assert.ok(incidentLinked.length >= 5);
  // 与 INC20260904001 时间重叠但无因果的记录（夜间报表任务）。
  const overlap = SYNTHETIC_LOG_RECORDS.find(
    (record) => record.errorCode === 'EF-REPORT-9010',
  );
  assert.ok(overlap);
  assert.equal(overlap.incidentId, null);
  assert.equal(overlap.timestamp.startsWith('2026-09-04T02:'), true);
  // 每条记录都是带显式时区的 ISO 8601。
  for (const record of SYNTHETIC_LOG_RECORDS) {
    assert.match(record.timestamp, /(Z|[+-]\d{2}:\d{2})$/);
    assert.ok(Number.isFinite(Date.parse(record.timestamp)));
    assert.ok(record.message.length <= 240);
  }
});

void test('结构校验：必填字段、未知字段、空白值', () => {
  assert.throws(
    () =>
      validateLogQueryRequest({
        system_id: 'EquipFlow',
        start: DAY_START,
      } as never),
    /end must be a non-blank string/,
  );
  assert.throws(
    () =>
      validateLogQueryRequest({
        system_id: 'EquipFlow',
        start: DAY_START,
        end: DAY_END,
        limit: 10,
      } as never),
    /unknown field/,
  );
  assert.throws(
    () =>
      validateLogQueryRequest({
        system_id: '  ',
        start: DAY_START,
        end: DAY_END,
      }),
    /non-blank/,
  );
});

void test('时间格式必须带显式时区，解析失败返回明确错误', async () => {
  for (const bad of [
    { start: '2026-09-04', end: DAY_END },
    { start: '2026-09-04T00:00:00', end: DAY_END },
    { start: 'not-a-time', end: DAY_END },
    { start: DAY_START, end: '2026-13-40T99:99:99+08:00' },
  ]) {
    const result = await executeLogQuery({ system_id: 'EquipFlow', ...bad });
    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, 'LOG_QUERY_INVALID_TIME');
    assert.equal(result.output, null);
  }
});

void test('范围错误：start 必须早于 end，跨度不得超过 24 小时', async () => {
  const inverted = await executeLogQuery({
    system_id: 'EquipFlow',
    start: DAY_END,
    end: DAY_START,
  });
  assert.equal(inverted.errorCode, 'LOG_QUERY_INVALID_RANGE');

  const tooWide = await executeLogQuery({
    system_id: 'EquipFlow',
    start: '2026-09-01T00:00:00+08:00',
    end: '2026-09-05T00:00:00+08:00',
  });
  assert.equal(tooWide.errorCode, 'LOG_QUERY_SPAN_TOO_LARGE');

  // 恰好 24 小时允许。
  const exact = await executeLogQuery({
    system_id: 'EquipFlow',
    start: '2026-09-04T00:00:00+08:00',
    end: '2026-09-05T00:00:00+08:00',
  });
  assert.equal(exact.status, 'completed');
  assert.equal(exact.errorCode, null);
  assert.ok(exact.output);
  assert.equal(
    (exact.output as unknown as { matched_total: number }).matched_total > 0,
    true,
  );
});

void test('level 枚举校验返回明确错误而不是静默空结果', async () => {
  const result = await executeLogQuery({
    system_id: 'EquipFlow',
    start: DAY_START,
    end: DAY_END,
    level: 'DEBUG',
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.errorCode, 'LOG_QUERY_UNSUPPORTED_LEVEL');
});

void test('有匹配：按系统+时间+级别+错误码+关键词过滤并按时序返回', async () => {
  const result = await executeLogQuery({
    system_id: 'EquipFlow',
    start: '2026-09-04T02:00:00+08:00',
    end: '2026-09-04T04:00:00+08:00',
    level: 'ERROR',
    error_code: 'EF-AUTH-5001',
  });
  assert.equal(result.status, 'completed');
  const output = result.output as unknown as {
    result_status: string;
    matched_total: number;
    returned: number;
    truncated: boolean;
    entries: Array<{
      timestamp: string;
      host: string;
      level: string;
      error_code: string | null;
      message: string;
      incident_id: string | null;
    }>;
    data_version: string;
  };
  assert.equal(output.result_status, 'found');
  assert.equal(output.matched_total, 3);
  assert.equal(output.returned, 3);
  assert.equal(output.truncated, false);
  assert.equal(output.data_version, LOG_DATA_VERSION);
  assert.ok(
    output.entries.every(
      (entry) => entry.level === 'ERROR' && entry.error_code === 'EF-AUTH-5001',
    ),
  );
  // 时间升序。
  const timestamps = output.entries.map((entry) => entry.timestamp);
  assert.deepEqual(timestamps, [...timestamps].sort());
  // 关键词过滤。
  const keyword = await executeLogQuery({
    system_id: 'EquipFlow',
    start: '2026-09-04T02:00:00+08:00',
    end: '2026-09-04T04:00:00+08:00',
    keyword: '报表',
  });
  const keywordOutput = keyword.output as unknown as {
    matched_total: number;
    entries: Array<{ error_code: string | null; incident_id: string | null }>;
  };
  assert.equal(keywordOutput.matched_total, 1);
  assert.equal(keywordOutput.entries[0].error_code, 'EF-REPORT-9010');
  // 时间重叠但无因果的记录保持 incident_id 为 null（相关≠根因的数据锚点）。
  assert.equal(keywordOutput.entries[0].incident_id, null);
});

void test('无匹配：not_found 回显查询条件且不带片段', async () => {
  const result = await executeLogQuery({
    system_id: 'EquipFlow',
    start: '2026-09-07T00:00:00+08:00',
    end: '2026-09-07T12:00:00+08:00',
  });
  assert.equal(result.status, 'completed');
  const output = result.output as unknown as Record<string, unknown>;
  assert.equal(output.result_status, 'not_found');
  assert.equal(output.matched_total, 0);
  assert.equal(output.returned, 0);
  assert.equal(output.truncated, false);
  assert.deepEqual(output.entries, []);
  assert.equal(output.system_id, 'EquipFlow');
  assert.equal(output.start, '2026-09-07T00:00:00+08:00');
});

void test('结果过多截断：truncated 标记与总命中数齐全，返回条数受限', async () => {
  const result = await executeLogQuery({
    system_id: 'EquipFlow',
    start: DAY_START,
    end: DAY_END,
  });
  assert.equal(result.status, 'completed');
  const output = result.output as unknown as {
    matched_total: number;
    returned: number;
    truncated: boolean;
    entries: unknown[];
  };
  assert.equal(output.truncated, true);
  assert.equal(output.returned, LOG_QUERY_MAX_ENTRIES);
  assert.equal(output.entries.length, LOG_QUERY_MAX_ENTRIES);
  assert.ok(output.matched_total > LOG_QUERY_MAX_ENTRIES);
});

void test('跨系统关联：同一事件窗口内另一系统的下游失败记录', async () => {
  const result = await executeLogQuery({
    system_id: 'QualityHub',
    start: '2026-09-04T02:00:00+08:00',
    end: '2026-09-04T03:00:00+08:00',
    level: 'ERROR',
  });
  const output = result.output as unknown as {
    matched_total: number;
    entries: Array<{ error_code: string | null; incident_id: string | null }>;
  };
  assert.equal(output.matched_total, 1);
  assert.equal(output.entries[0].error_code, 'QH-INTEG-5501');
  assert.equal(output.entries[0].incident_id, 'INC20260904001');
});

void test('权限失败记录与 U10023:EquipFlow 台账场景关联', async () => {
  const result = await executeLogQuery({
    system_id: 'EquipFlow',
    start: '2026-09-12T00:00:00+08:00',
    end: '2026-09-12T23:59:59+08:00',
    error_code: 'EF-PERM-4031',
  });
  const output = result.output as unknown as {
    matched_total: number;
    entries: Array<{ message: string }>;
  };
  assert.equal(output.matched_total, 2);
  assert.ok(output.entries[0].message.includes('U10023'));
  assert.ok(output.entries[0].message.includes('EQUIPMENT_LEDGER_VIEW'));
});

void test('响应与证据投影保持紧凑预算（限量限时）', async () => {
  const result = await executeLogQuery({
    system_id: 'EquipFlow',
    start: DAY_START,
    end: DAY_END,
  });
  assert.equal(result.status, 'completed');
  assert.ok(jsonBytes(result.output) <= 16 * 1024);
  const payload = toolEvidencePayload(result.output!);
  assert.equal(payload.truncated, true);
  assert.equal(typeof payload.matched_total, 'number');
  assert.ok(Array.isArray(payload.entries));
  // message 字段不进入证据投影。
  assert.equal(Object.hasOwn(payload, 'message'), false);
});

void test('queryLogs 直接抛出的语义错误带稳定 code', () => {
  assert.throws(
    () =>
      queryLogs(
        { system_id: 'EquipFlow', start: DAY_START, end: DAY_START },
        SYNTHETIC_LOG_RECORDS,
      ),
    (error: unknown) =>
      error instanceof LogQueryError && error.code === 'LOG_QUERY_INVALID_RANGE',
  );
  assert.ok(LOG_QUERY_MAX_SPAN_MS === 24 * 60 * 60 * 1_000);
});
