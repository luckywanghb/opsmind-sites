/**
 * MVP2.2 受限日志检索：合成日志数据集 + 有边界的只读查询。
 *
 * 设计边界（TASK-MVP2-03 / TASK-MVP2-000）：
 * - 数据集为合成数据，与既有合成对象通过明确标识与时间关联
 *   （INC20260904001/05001/6001、WO20260001、U10023:EquipFlow 等），
 *   带数据版本 LOG_DATA_VERSION，演示与回归使用同一基础资料。
 * - 时区基准：所有记录时间戳为带 +08:00 偏移的 ISO 8601（与演示口径
 *   一致）。查询参数必须带显式时区（Z 或 ±HH:MM），无时区一律拒绝并
 *   返回明确错误，不做隐式假设。
 * - 有边界检索：单次最多返回 LOG_QUERY_MAX_ENTRIES 条；时间跨度不得超过
 *   LOG_QUERY_MAX_SPAN_MS；超限返回截断标记与总命中数；参数语义错误
 *   （跨度/格式/枚举）抛出带明确 code 的 LogQueryError，绝不静默返回
 *   空结果。
 * - "没有查到"不等于"没有异常"；时间/对象一致只能说明相关，不能直接
 *   认定根因（数据集中特意安排了与 INC20260904001 时间重叠但无因果的
 *   夜间批处理错误，用于测试这一措辞边界）。
 */

import { boundedText, enumValue, isFiniteJson, type JsonObject } from './types';

export const LOG_DATA_VERSION = '2026-09-12.v1';

export const LOG_LEVELS = ['INFO', 'WARN', 'ERROR'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** 单次查询允许的最大时间跨度（24 小时）。 */
export const LOG_QUERY_MAX_SPAN_MS = 24 * 60 * 60 * 1_000;
/** 单次最多返回的日志条数；超出时 truncated=true 且 matched_total 为总命中数。 */
export const LOG_QUERY_MAX_ENTRIES = 20;
/** 单条日志片段的最大长度（数据集本身即受此约束）。 */
export const LOG_ENTRY_MESSAGE_MAX_LENGTH = 240;

export type LogQueryErrorCode =
  | 'LOG_QUERY_INVALID_TIME'
  | 'LOG_QUERY_INVALID_RANGE'
  | 'LOG_QUERY_SPAN_TOO_LARGE'
  | 'LOG_QUERY_UNSUPPORTED_LEVEL';

/** 语义级查询错误：由 registry.execute 透传 code，模型可据此修正参数重查。 */
export class LogQueryError extends Error {
  readonly code: LogQueryErrorCode;

  constructor(code: LogQueryErrorCode, message: string) {
    super(message);
    this.name = 'LogQueryError';
    this.code = code;
  }
}

export interface LogRecord {
  recordId: string;
  /** ISO 8601，带 +08:00 偏移。 */
  timestamp: string;
  systemId: string;
  host: string;
  level: LogLevel;
  errorCode: string | null;
  message: string;
  /** 与事件时间关联；null 表示无事件关联。 */
  incidentId: string | null;
  /** 与工单关联；null 表示无工单关联。 */
  workOrderId: string | null;
}

export interface LogQuery {
  systemId: string;
  startMs: number;
  endMs: number;
  start: string;
  end: string;
  level: LogLevel | null;
  errorCode: string | null;
  keyword: string | null;
}

export type LogQueryEntry = {
  timestamp: string;
  host: string;
  level: LogLevel;
  error_code: string | null;
  message: string;
  incident_id: string | null;
  work_order_id: string | null;
};

export type LogQueryResult = {
  result_status: 'found' | 'not_found';
  /** 查询条件回显（证据展示与复现查询用）。 */
  system_id: string;
  start: string;
  end: string;
  level: LogLevel | null;
  error_code: string | null;
  keyword: string | null;
  /** 总命中数（含未返回部分）。 */
  matched_total: number;
  returned: number;
  truncated: boolean;
  entries: LogQueryEntry[];
  data_version: string;
}

/** 带显式时区偏移的 ISO 8601（YYYY-MM-DDTHH:mm[:ss[.sss]](Z|±HH:MM)）。 */
const ISO_WITH_TIMEZONE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseLogTimestamp(value: string, field: string): number {
  const text = value.trim();
  if (!ISO_WITH_TIMEZONE.test(text)) {
    throw new LogQueryError(
      'LOG_QUERY_INVALID_TIME',
      `${field} must be ISO 8601 with an explicit timezone offset (e.g. 2026-09-04T00:00:00+08:00 or Z)`,
    );
  }
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) {
    throw new LogQueryError(
      'LOG_QUERY_INVALID_TIME',
      `${field} is not a valid calendar time`,
    );
  }
  return ms;
}

/**
 * 语义校验 + 检索。结构校验（必填/未知字段/类型）由注册表的
 * validateRequest 完成；此处负责时间解析、范围、跨度与枚举边界。
 */
export function queryLogs(
  request: {
    system_id: string;
    start: string;
    end: string;
    level?: string;
    error_code?: string;
    keyword?: string;
  },
  records: readonly LogRecord[],
): LogQueryResult {
  const startMs = parseLogTimestamp(request.start, 'start');
  const endMs = parseLogTimestamp(request.end, 'end');
  if (startMs >= endMs) {
    throw new LogQueryError(
      'LOG_QUERY_INVALID_RANGE',
      'start must be earlier than end',
    );
  }
  if (endMs - startMs > LOG_QUERY_MAX_SPAN_MS) {
    throw new LogQueryError(
      'LOG_QUERY_SPAN_TOO_LARGE',
      `time range exceeds the ${LOG_QUERY_MAX_SPAN_MS / 3_600_000}h limit; narrow the window and retry`,
    );
  }
  let level: LogLevel | null = null;
  if (request.level !== undefined) {
    try {
      level = enumValue(request.level, LOG_LEVELS, 'level');
    } catch {
      throw new LogQueryError(
        'LOG_QUERY_UNSUPPORTED_LEVEL',
        `level must be one of ${LOG_LEVELS.join(' | ')}`,
      );
    }
  }
  const errorCode =
    request.error_code !== undefined ? request.error_code.trim() : null;
  const keyword =
    request.keyword !== undefined
      ? request.keyword.trim().toLocaleLowerCase()
      : null;

  const matched = records
    .filter((record) => {
      if (record.systemId !== request.system_id) return false;
      const ms = Date.parse(record.timestamp);
      if (ms < startMs || ms > endMs) return false;
      if (level !== null && record.level !== level) return false;
      if (errorCode && record.errorCode !== errorCode) return false;
      if (keyword) {
        const haystack =
          `${record.message}\n${record.errorCode ?? ''}\n${record.host}`.toLocaleLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    })
    .sort((left, right) =>
      left.timestamp === right.timestamp
        ? left.recordId.localeCompare(right.recordId)
        : left.timestamp < right.timestamp
          ? -1
          : 1,
    );

  const entries: LogQueryEntry[] = matched
    .slice(0, LOG_QUERY_MAX_ENTRIES)
    .map((record) => ({
      timestamp: record.timestamp,
      host: record.host,
      level: record.level,
      error_code: record.errorCode,
      message: record.message,
      incident_id: record.incidentId,
      work_order_id: record.workOrderId,
    }));

  return {
    result_status: matched.length > 0 ? 'found' : 'not_found',
    system_id: request.system_id,
    start: request.start,
    end: request.end,
    level,
    error_code: errorCode || null,
    keyword: request.keyword !== undefined ? request.keyword.trim() : null,
    matched_total: matched.length,
    returned: entries.length,
    truncated: matched.length > entries.length,
    entries,
    data_version: LOG_DATA_VERSION,
  };
}

/* ------------------------------------------------------------------ */
/* 合成日志数据集                                                      */
/*                                                                    */
/* 与既有合成对象的关联：                                             */
/* - INC20260904001（EquipFlow 星川基地无法访问，2026-09-04 凌晨）：   */
/*   EF-AUTH-5001 / EF-GATEWAY-5043 错误爆发，跨系统影响记录           */
/*   QH-INTEG-5501（QualityHub 调用下游失败）。                        */
/* - 同时段无因果样本：eqf-batch-01 的 EF-REPORT-9010 夜间报表任务      */
/*   失败（每夜定时任务固有失败，incident_id 为 null），用于验证         */
/*   "时间重叠 ≠ 根因"。                                               */
/* - INC20260905001（赤湾超时）与 INC20260906001（QualityHub 降级）。   */
/* - U10023:EquipFlow 台账导出权限缺失（SOP-LEDGER-EXPORT-001）：       */
/*   2026-09-12 的 EF-PERM-4031 权限校验失败记录。                     */
/* - 正常时段：两系统的例行心跳 INFO，2026-09-04 全天量级足以触发      */
/*   截断（matched_total > LOG_QUERY_MAX_ENTRIES）。                   */
/* ------------------------------------------------------------------ */

const CURATED_LOG_RECORDS: readonly LogRecord[] = [
  // INC20260904001：星川基地 EquipFlow 无法访问（2026-09-04 凌晨错误爆发）
  { recordId: 'LOG-0001', timestamp: '2026-09-04T01:55:00+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'INFO', errorCode: null, message: '例行健康检查通过，认证延迟 42ms', incidentId: null, workOrderId: null },
  { recordId: 'LOG-0002', timestamp: '2026-09-04T02:03:11+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'ERROR', errorCode: 'EF-AUTH-5001', message: '用户认证服务连接认证中心超时（3000ms），星川基地接入点', incidentId: 'INC20260904001', workOrderId: null },
  { recordId: 'LOG-0003', timestamp: '2026-09-04T02:04:02+08:00', systemId: 'EquipFlow', host: 'eqf-app-02', level: 'ERROR', errorCode: 'EF-AUTH-5001', message: '用户认证服务连接认证中心超时（3000ms），星川基地接入点', incidentId: 'INC20260904001', workOrderId: null },
  { recordId: 'LOG-0004', timestamp: '2026-09-04T02:10:47+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'ERROR', errorCode: 'EF-GATEWAY-5043', message: '接入网关到星川基地链路连接失败，重试 3 次均超时', incidentId: 'INC20260904001', workOrderId: null },
  // 与 INC20260904001 时间重叠但无因果：夜间报表任务固有失败（每夜定时）
  { recordId: 'LOG-0005', timestamp: '2026-09-04T02:15:30+08:00', systemId: 'EquipFlow', host: 'eqf-batch-01', level: 'ERROR', errorCode: 'EF-REPORT-9010', message: '夜间报表任务失败：上游数据未就绪（每日 02:15 定时任务）', incidentId: null, workOrderId: null },
  { recordId: 'LOG-0006', timestamp: '2026-09-04T02:31:05+08:00', systemId: 'EquipFlow', host: 'eqf-app-02', level: 'ERROR', errorCode: 'EF-GATEWAY-5043', message: '接入网关到星川基地链路连接失败，重试 3 次均超时', incidentId: 'INC20260904001', workOrderId: null },
  { recordId: 'LOG-0007', timestamp: '2026-09-04T03:05:52+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'ERROR', errorCode: 'EF-AUTH-5001', message: '用户认证服务连接认证中心超时（3000ms），星川基地接入点', incidentId: 'INC20260904001', workOrderId: null },
  { recordId: 'LOG-0008', timestamp: '2026-09-04T03:40:18+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'WARN', errorCode: 'EF-AUTH-5001', message: '认证服务连接开始恢复，仍有零星超时', incidentId: 'INC20260904001', workOrderId: null },
  { recordId: 'LOG-0009', timestamp: '2026-09-04T04:10:00+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'INFO', errorCode: null, message: '认证服务恢复正常，星川基地接入点延迟回到基线', incidentId: 'INC20260904001', workOrderId: null },
  // 跨系统关联：QualityHub 调用 EquipFlow 下游接口失败（同一事件窗口）
  { recordId: 'LOG-0010', timestamp: '2026-09-04T02:08:33+08:00', systemId: 'QualityHub', host: 'qh-app-01', level: 'ERROR', errorCode: 'QH-INTEG-5501', message: '调用 EquipFlow 设备接口失败：下游服务不可用（重试 2 次）', incidentId: 'INC20260904001', workOrderId: null },
  // INC20260905001：赤湾基地部分用户访问超时（2026-09-05 上午）
  { recordId: 'LOG-0011', timestamp: '2026-09-05T09:12:44+08:00', systemId: 'EquipFlow', host: 'eqf-app-02', level: 'WARN', errorCode: 'EF-NET-2002', message: '赤湾基地链路 RTT 812ms 超过告警阈值 500ms', incidentId: 'INC20260905001', workOrderId: null },
  { recordId: 'LOG-0012', timestamp: '2026-09-05T09:40:03+08:00', systemId: 'EquipFlow', host: 'eqf-app-02', level: 'WARN', errorCode: 'EF-NET-2002', message: '赤湾基地链路 RTT 905ms 超过告警阈值 500ms', incidentId: 'INC20260905001', workOrderId: null },
  { recordId: 'LOG-0013', timestamp: '2026-09-05T10:05:27+08:00', systemId: 'EquipFlow', host: 'eqf-app-02', level: 'INFO', errorCode: null, message: '赤湾基地链路质量恢复基线（RTT 130ms）', incidentId: 'INC20260905001', workOrderId: null },
  // INC20260906001：QualityHub 检验报告导出变慢（2026-09-06 下午）
  { recordId: 'LOG-0014', timestamp: '2026-09-06T14:02:19+08:00', systemId: 'QualityHub', host: 'qh-app-01', level: 'WARN', errorCode: 'QH-EXPORT-3105', message: '检验报告导出任务耗时 95s 超过阈值 60s（星川基地）', incidentId: 'INC20260906001', workOrderId: null },
  { recordId: 'LOG-0015', timestamp: '2026-09-06T14:20:51+08:00', systemId: 'QualityHub', host: 'qh-app-01', level: 'WARN', errorCode: 'QH-EXPORT-3105', message: '检验报告导出任务耗时 88s 超过阈值 60s（星川基地）', incidentId: 'INC20260906001', workOrderId: null },
  { recordId: 'LOG-0016', timestamp: '2026-09-06T15:00:00+08:00', systemId: 'QualityHub', host: 'qh-app-01', level: 'INFO', errorCode: null, message: '检验报告导出耗时回到阈值内（41s）', incidentId: 'INC20260906001', workOrderId: null },
  // 台账导出权限失败（U10023:EquipFlow 缺 EQUIPMENT_LEDGER_VIEW，关联 SOP-LEDGER-EXPORT-001）
  { recordId: 'LOG-0017', timestamp: '2026-09-12T10:21:07+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'ERROR', errorCode: 'EF-PERM-4031', message: '设备台账导出权限校验失败：用户 U10023 缺少 EQUIPMENT_LEDGER_VIEW', incidentId: null, workOrderId: null },
  { recordId: 'LOG-0018', timestamp: '2026-09-12T10:23:45+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'ERROR', errorCode: 'EF-PERM-4031', message: '设备台账导出权限校验失败：用户 U10023 缺少 EQUIPMENT_LEDGER_VIEW', incidentId: null, workOrderId: null },
  // 正常时段样本（用于"没有查到 ≠ 没有异常"之外的平稳对照）
  { recordId: 'LOG-0019', timestamp: '2026-09-12T09:00:00+08:00', systemId: 'QualityHub', host: 'qh-app-01', level: 'INFO', errorCode: null, message: '例行健康检查通过，导出队列长度 0', incidentId: null, workOrderId: null },
  { recordId: 'LOG-0020', timestamp: '2026-09-12T09:30:00+08:00', systemId: 'EquipFlow', host: 'eqf-app-01', level: 'INFO', errorCode: null, message: '例行健康检查通过，工单同步延迟 120ms', incidentId: null, workOrderId: null },
];

/**
 * 2026-09-04 全天两台 EquipFlow 应用主机的例行心跳（每 2 小时一条，
 * 确定性生成）。与策展记录合并后，09-04 全天宽查询的命中数超过单次
 * 返回上限，用于演示与回归"结果过多截断"。
 */
function heartbeatRecords(): LogRecord[] {
  const records: LogRecord[] = [];
  let sequence = 100;
  for (const host of ['eqf-app-01', 'eqf-app-02'] as const) {
    for (let hour = 6; hour <= 22; hour += 2) {
      sequence += 1;
      records.push({
        recordId: `LOG-0${sequence}`,
        timestamp: `2026-09-04T${String(hour).padStart(2, '0')}:00:00+08:00`,
        systemId: 'EquipFlow',
        host,
        level: 'INFO',
        errorCode: null,
        message: '例行健康检查通过',
        incidentId: null,
        workOrderId: null,
      });
    }
  }
  return records;
}

/** 默认合成日志数据集（冻结顺序：策展记录 + 心跳记录）。 */
export const SYNTHETIC_LOG_RECORDS: readonly LogRecord[] = Object.freeze([
  ...CURATED_LOG_RECORDS,
  ...heartbeatRecords(),
]);

/* ---------------------------- 结构校验 ---------------------------- */

export type LogQueryRequest = {
  system_id: string;
  start: string;
  end: string;
  level?: string;
  error_code?: string;
  keyword?: string;
};

/** 结构级校验：必填/未知字段/类型/长度。语义校验在 queryLogs 中。 */
export function validateLogQueryRequest(value: JsonObject): LogQueryRequest {
  const allowed = new Set([
    'system_id',
    'start',
    'end',
    'level',
    'error_code',
    'keyword',
  ]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new Error('log_query contains an unknown field');
    }
  }
  const request: LogQueryRequest = {
    system_id: boundedText(value.system_id, 256, 'system_id'),
    start: boundedText(value.start, 64, 'start'),
    end: boundedText(value.end, 64, 'end'),
  };
  if (value.level !== undefined)
    request.level = boundedText(value.level, 16, 'level');
  if (value.error_code !== undefined)
    request.error_code = boundedText(value.error_code, 64, 'error_code');
  if (value.keyword !== undefined)
    request.keyword = boundedText(value.keyword, 128, 'keyword');
  return request;
}

/** 响应形状自检（注册表 validateResponse 用）。 */
export function assertLogQueryResult(value: unknown): LogQueryResult {
  if (!isFiniteJson(value) || typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('log_query result must be an object');
  }
  const result = value as unknown as LogQueryResult;
  if (result.result_status !== 'found' && result.result_status !== 'not_found') {
    throw new Error('log_query result_status must be found or not_found');
  }
  if (!Array.isArray(result.entries) || result.entries.length > LOG_QUERY_MAX_ENTRIES) {
    throw new Error('log_query entries exceed the bounded result shape');
  }
  if (result.returned !== result.entries.length) {
    throw new Error('log_query returned must equal entries.length');
  }
  if (result.truncated !== (result.matched_total > result.entries.length)) {
    throw new Error('log_query truncated flag is inconsistent');
  }
  return result;
}
