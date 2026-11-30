import {
  LogQueryError,
  SYNTHETIC_LOG_RECORDS,
  queryLogs,
  validateLogQueryRequest,
  type LogQueryResult,
} from './logs';
import {
  boundedText,
  enumValue,
  finiteObject,
  isFiniteJson,
  isRecord,
  jsonBytes,
  type JsonObject,
  type ToolFieldPresentation,
  type ToolInvocationResult,
  type ToolRegistration,
  type ToolResponse,
  type ToolResultStatus,
  type ToolSpec,
} from './types';

const MAX_TOOL_RESULT_BYTES = 16 * 1024;

type WorkOrderRequest = { work_order_id: string };
export type WorkOrderResponse = ToolResponse & {
  result_status: ToolResultStatus;
  work_order_id: string;
  status: string | null;
  current_node: string | null;
  current_handler: string | null;
  waiting_hours: number | null;
  abnormal: boolean | null;
};

type PermissionRequest = { user_id: string; system_id: string };
type PermissionResponse = ToolResponse & {
  result_status: ToolResultStatus;
  user_id: string;
  system_id: string;
  roles: string[];
  permissions: string[];
  missing_permissions: string[];
};

type IncidentRequest = {
  system_id?: string;
  site?: string;
  site_id?: string;
  scope?: string;
};
type IncidentResponse = ToolResponse & {
  result_status: ToolResultStatus;
  system_id: string | null;
  site: string | null;
  site_id: string | null;
  scope: string | null;
  incident_id: string | null;
  incident_status: string | null;
  impact: string | null;
};

type KnowledgeRequest = { query: string; system_id?: string };
type KnowledgeResponse = ToolResponse & {
  result_status: ToolResultStatus;
  document_id?: string;
  chunk_id?: string;
  title?: string;
  section?: string | null;
  system_id?: string;
  document_type?: string;
  version?: string;
  updated_at?: string;
  excerpt?: string;
};

export type LogQueryResponse = ToolResponse & LogQueryResult;

export type OpsMindToolResponse =
  | WorkOrderResponse
  | PermissionResponse
  | IncidentResponse
  | KnowledgeResponse
  | LogQueryResponse;

function strictKeys(
  value: JsonObject,
  allowed: readonly string[],
  field: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key))
      throw new Error(`${field} contains an unknown field`);
  }
}

function requiredString(value: unknown, field: string, max = 512): string {
  return boundedText(value, max, field);
}

function optionalString(
  value: unknown,
  field: string,
  max = 512,
): string | undefined {
  if (value === undefined) return undefined;
  return requiredString(value, field, max);
}

function stringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > 50) {
    throw new Error(`${field} must be a bounded string array`);
  }
  return value.map((item) => requiredString(item, field, 256));
}

function status(value: unknown, field = 'result_status'): ToolResultStatus {
  return enumValue(
    value,
    ['found', 'not_found', 'insufficient_evidence'] as const,
    field,
  );
}

function validateWorkOrderRequest(value: JsonObject): WorkOrderRequest {
  strictKeys(value, ['work_order_id'], 'work_order_query');
  return {
    work_order_id: requiredString(value.work_order_id, 'work_order_id', 256),
  };
}

function validateWorkOrderResponse(value: unknown): WorkOrderResponse {
  if (!isRecord(value))
    throw new Error('work_order_query result must be an object');
  strictKeys(
    value as JsonObject,
    [
      'result_status',
      'message',
      'work_order_id',
      'status',
      'current_node',
      'current_handler',
      'waiting_hours',
      'abnormal',
    ],
    'work_order_query result',
  );
  const resultStatus = status(value.result_status);
  const workOrderId = requiredString(value.work_order_id, 'work_order_id', 256);
  for (const key of ['status', 'current_node', 'current_handler'] as const) {
    if (value[key] !== null && typeof value[key] !== 'string') {
      throw new Error(`work_order_query ${key} must be string or null`);
    }
  }
  if (
    value.waiting_hours !== null &&
    (typeof value.waiting_hours !== 'number' ||
      !Number.isFinite(value.waiting_hours) ||
      value.waiting_hours < 0)
  ) {
    throw new Error(
      'work_order_query waiting_hours must be non-negative or null',
    );
  }
  if (value.abnormal !== null && typeof value.abnormal !== 'boolean') {
    throw new Error('work_order_query abnormal must be boolean or null');
  }
  return {
    result_status: resultStatus,
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
    work_order_id: workOrderId,
    status: value.status as string | null,
    current_node: value.current_node as string | null,
    current_handler: value.current_handler as string | null,
    waiting_hours: value.waiting_hours as number | null,
    abnormal: value.abnormal as boolean | null,
  };
}

function validatePermissionRequest(value: JsonObject): PermissionRequest {
  strictKeys(value, ['user_id', 'system_id'], 'permission_query');
  return {
    user_id: requiredString(value.user_id, 'user_id', 256),
    system_id: requiredString(value.system_id, 'system_id', 256),
  };
}

function validatePermissionResponse(value: unknown): PermissionResponse {
  if (!isRecord(value))
    throw new Error('permission_query result must be an object');
  strictKeys(
    value as JsonObject,
    [
      'result_status',
      'message',
      'user_id',
      'system_id',
      'roles',
      'permissions',
      'missing_permissions',
    ],
    'permission_query result',
  );
  return {
    result_status: status(value.result_status),
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
    user_id: requiredString(value.user_id, 'user_id', 256),
    system_id: requiredString(value.system_id, 'system_id', 256),
    roles: stringArray(value.roles, 'roles'),
    permissions: stringArray(value.permissions, 'permissions'),
    missing_permissions: stringArray(
      value.missing_permissions,
      'missing_permissions',
    ),
  };
}

function validateIncidentRequest(value: JsonObject): IncidentRequest {
  strictKeys(
    value,
    ['system_id', 'site', 'site_id', 'scope'],
    'incident_query',
  );
  const result: IncidentRequest = {};
  for (const key of ['system_id', 'site', 'site_id', 'scope'] as const) {
    const valueForKey = optionalString(value[key], key, 256);
    if (valueForKey !== undefined) result[key] = valueForKey;
  }
  if (!Object.values(result).some((item) => item.trim())) {
    throw new Error('incident_query needs a system, site, site_id, or scope');
  }
  return result;
}

function nullableStringField(value: unknown, field: string): string | null {
  if (value === null) return null;
  return requiredString(value, field, 1_000);
}

function validateIncidentResponse(value: unknown): IncidentResponse {
  if (!isRecord(value))
    throw new Error('incident_query result must be an object');
  strictKeys(
    value as JsonObject,
    [
      'result_status',
      'message',
      'system_id',
      'site',
      'site_id',
      'scope',
      'incident_id',
      'incident_status',
      'impact',
    ],
    'incident_query result',
  );
  return {
    result_status: status(value.result_status),
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
    system_id: nullableStringField(value.system_id, 'system_id'),
    site: nullableStringField(value.site, 'site'),
    site_id: nullableStringField(value.site_id, 'site_id'),
    scope: nullableStringField(value.scope, 'scope'),
    incident_id: nullableStringField(value.incident_id, 'incident_id'),
    incident_status: nullableStringField(
      value.incident_status,
      'incident_status',
    ),
    impact: nullableStringField(value.impact, 'impact'),
  };
}

function validateKnowledgeRequest(value: JsonObject): KnowledgeRequest {
  strictKeys(value, ['query', 'system_id'], 'knowledge_search');
  return {
    query: requiredString(value.query, 'query', 512),
    ...(value.system_id === undefined
      ? {}
      : { system_id: requiredString(value.system_id, 'system_id', 128) }),
  };
}

function validateKnowledgeResponse(value: unknown): KnowledgeResponse {
  if (!isRecord(value))
    throw new Error('knowledge_search result must be an object');
  strictKeys(
    value as JsonObject,
    [
      'result_status',
      'message',
      'document_id',
      'chunk_id',
      'title',
      'section',
      'system_id',
      'document_type',
      'version',
      'updated_at',
      'excerpt',
    ],
    'knowledge_search result',
  );
  const resultStatus = status(value.result_status);
  const optionalFields = [
    'document_id',
    'chunk_id',
    'title',
    'system_id',
    'document_type',
    'version',
    'updated_at',
    'excerpt',
  ] as const;
  const result: KnowledgeResponse = {
    result_status: resultStatus,
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
  };
  for (const field of optionalFields) {
    if (value[field] !== undefined)
      result[field] = requiredString(
        value[field],
        field,
        field === 'excerpt' ? 2_000 : 512,
      );
  }
  if (value.section !== undefined && value.section !== null) {
    result.section = requiredString(value.section, 'section', 512);
  } else if (value.section === null) {
    result.section = null;
  }
  if (resultStatus === 'found') {
    for (const field of [
      'document_id',
      'chunk_id',
      'title',
      'system_id',
      'document_type',
      'version',
      'updated_at',
      'excerpt',
    ] as const) {
      if (typeof result[field] !== 'string' || !result[field]) {
        throw new Error(`knowledge_search found result is missing ${field}`);
      }
    }
  } else if (resultStatus === 'not_found') {
    for (const field of optionalFields) {
      if (result[field] !== undefined)
        throw new Error('knowledge_search not-found cannot carry provenance');
    }
    if (result.section !== undefined)
      throw new Error('knowledge_search not-found cannot carry section');
  }
  return result;
}

function validateLogQueryResponse(value: unknown): LogQueryResponse {
  if (!isRecord(value)) throw new Error('log_query result must be an object');
  strictKeys(
    value as JsonObject,
    [
      'result_status',
      'message',
      'system_id',
      'start',
      'end',
      'level',
      'error_code',
      'keyword',
      'matched_total',
      'returned',
      'truncated',
      'entries',
      'data_version',
    ],
    'log_query result',
  );
  const resultStatus = status(value.result_status);
  if (resultStatus === 'insufficient_evidence') {
    throw new Error('log_query result_status must be found or not_found');
  }
  if (typeof value.matched_total !== 'number' || !Number.isInteger(value.matched_total) || value.matched_total < 0) {
    throw new Error('log_query matched_total must be a non-negative integer');
  }
  if (typeof value.returned !== 'number' || !Number.isInteger(value.returned) || value.returned < 0) {
    throw new Error('log_query returned must be a non-negative integer');
  }
  if (typeof value.truncated !== 'boolean') {
    throw new Error('log_query truncated must be boolean');
  }
  if (value.truncated !== (value.matched_total > value.returned)) {
    throw new Error('log_query truncated flag is inconsistent with counts');
  }
  if (!Array.isArray(value.entries) || value.entries.length > 20) {
    throw new Error('log_query entries must be a bounded array');
  }
  for (const entry of value.entries) {
    if (!isRecord(entry)) throw new Error('log_query entry must be an object');
    strictKeys(
      entry as JsonObject,
      ['timestamp', 'host', 'level', 'error_code', 'message', 'incident_id', 'work_order_id'],
      'log_query entry',
    );
    requiredString(entry.timestamp, 'entry.timestamp', 64);
    requiredString(entry.host, 'entry.host', 128);
    enumValue(entry.level, ['INFO', 'WARN', 'ERROR'] as const, 'entry.level');
    if (entry.error_code !== null) requiredString(entry.error_code, 'entry.error_code', 64);
    requiredString(entry.message, 'entry.message', 512);
    if (entry.incident_id !== null) requiredString(entry.incident_id, 'entry.incident_id', 64);
    if (entry.work_order_id !== null) requiredString(entry.work_order_id, 'entry.work_order_id', 64);
  }
  if (value.returned !== value.entries.length) {
    throw new Error('log_query returned must equal entries.length');
  }
  const response: LogQueryResponse = {
    result_status: resultStatus as LogQueryResponse['result_status'],
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
    system_id: requiredString(value.system_id, 'system_id', 256),
    start: requiredString(value.start, 'start', 64),
    end: requiredString(value.end, 'end', 64),
    level: value.level === null ? null : (requiredString(value.level, 'level', 16) as LogQueryResponse['level']),
    error_code: value.error_code === null ? null : requiredString(value.error_code, 'error_code', 64),
    keyword: value.keyword === null ? null : requiredString(value.keyword, 'keyword', 128),
    matched_total: value.matched_total,
    returned: value.returned,
    truncated: value.truncated,
    entries: value.entries as LogQueryResponse['entries'],
    data_version: requiredString(value.data_version, 'data_version', 64),
  };
  if (resultStatus === 'found' && response.entries.length === 0) {
    throw new Error('log_query found result must carry at least one entry');
  }
  return response;
}

const WORK_ORDER_FIELDS: Record<string, ToolFieldPresentation> = {
  result_status: {
    label: '查询结果状态',
    valueKind: 'string',
    semantic: 'result_status',
  },
  work_order_id: {
    label: '工单编号',
    valueKind: 'string',
    semantic: 'source identifier',
  },
  status: { label: '状态', valueKind: 'string', semantic: 'status' },
  current_node: {
    label: '当前节点',
    valueKind: 'string',
    semantic: 'source workflow node',
  },
  current_handler: {
    label: '当前处理人',
    valueKind: 'string',
    semantic: 'source handler identifier',
  },
  waiting_hours: {
    label: '已等待',
    unit: ' 小时',
    valueKind: 'number',
    semantic: 'duration',
  },
  abnormal: {
    label: '源异常标记',
    valueKind: 'boolean',
    semantic: 'source_flag',
  },
};

const PERMISSION_FIELDS: Record<string, ToolFieldPresentation> = {
  result_status: {
    label: '查询结果状态',
    valueKind: 'string',
    semantic: 'result_status',
  },
  user_id: { label: '用户标识', valueKind: 'string', semantic: 'fact' },
  system_id: { label: '系统标识', valueKind: 'string', semantic: 'fact' },
  roles: { label: '角色', valueKind: 'array', semantic: 'returned roles' },
  permissions: {
    label: '已分配权限',
    valueKind: 'array',
    semantic: 'permission',
  },
  missing_permissions: {
    label: '缺失权限',
    valueKind: 'array',
    semantic: 'missing_permission',
  },
};

const INCIDENT_FIELDS: Record<string, ToolFieldPresentation> = {
  result_status: {
    label: '查询结果状态',
    valueKind: 'string',
    semantic: 'result_status',
  },
  system_id: { label: '系统标识', valueKind: 'string', semantic: 'fact' },
  site: { label: '站点', valueKind: 'string', semantic: 'source scope' },
  site_id: { label: '站点标识', valueKind: 'string', semantic: 'scope' },
  scope: { label: '查询范围', valueKind: 'string', semantic: 'scope' },
  incident_id: {
    label: '事件编号',
    valueKind: 'string',
    semantic: 'source identifier',
  },
  incident_status: {
    label: '事件状态',
    valueKind: 'string',
    semantic: 'status',
  },
  impact: { label: '影响描述', valueKind: 'string', semantic: 'impact' },
};

const KNOWLEDGE_FIELDS: Record<string, ToolFieldPresentation> = {
  result_status: {
    label: '检索状态',
    valueKind: 'string',
    semantic: 'result_status',
  },
  document_id: {
    label: '文档编号',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
  chunk_id: {
    label: '片段编号',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
  title: {
    label: '文档标题',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
  section: { label: '章节', valueKind: 'string', semantic: 'nearest heading' },
  system_id: {
    label: '系统',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
  document_type: {
    label: '文档类型',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
  version: {
    label: '版本',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
  updated_at: {
    label: '更新时间',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
  excerpt: {
    label: '来源片段',
    valueKind: 'string',
    semantic: 'selected chunk only',
  },
};

const LOG_FIELDS: Record<string, ToolFieldPresentation> = {
  result_status: {
    label: '查询结果状态',
    valueKind: 'string',
    semantic: 'result_status',
  },
  system_id: { label: '查询系统', valueKind: 'string', semantic: 'query condition' },
  start: { label: '起始时间（含）', valueKind: 'string', semantic: 'query condition' },
  end: { label: '结束时间（含）', valueKind: 'string', semantic: 'query condition' },
  level: { label: '级别过滤', valueKind: 'string', semantic: 'query condition' },
  error_code: { label: '错误码过滤', valueKind: 'string', semantic: 'query condition' },
  keyword: { label: '关键词过滤', valueKind: 'string', semantic: 'query condition' },
  matched_total: {
    label: '总命中数',
    valueKind: 'number',
    semantic: 'bounded result count',
  },
  returned: {
    label: '返回条数',
    valueKind: 'number',
    semantic: 'bounded result count',
  },
  truncated: {
    label: '结果是否被截断',
    valueKind: 'boolean',
    semantic: 'truncation flag',
  },
  entries: {
    label: '日志片段（时间/主机/级别/错误码/内容/关联标识）',
    valueKind: 'array',
    semantic: 'returned log excerpts',
  },
  data_version: {
    label: '数据版本',
    valueKind: 'string',
    semantic: 'versioned provenance',
  },
};

export interface KnowledgeDocument {
  documentId: string;
  title: string;
  systemId: string;
  documentType: string;
  version: string;
  updatedAt: string;
  status: 'ACTIVE' | 'RETIRED';
  content: string;
}

/**
 * Optional inputs for a server-composed run. Leaving them out keeps the
 * original synthetic fixtures available for parity and local probes.
 */
export interface DefaultToolRegistrationOptions {
  knowledgeDocuments?: readonly KnowledgeDocument[];
  lookupWorkOrder?: (workOrderId: string) => Promise<WorkOrderResponse | null>;
}

interface KnowledgeChunk extends KnowledgeDocument {
  chunkId: string;
  section: string | null;
  start: number;
  excerpt: string;
}

export const DEFAULT_KNOWLEDGE_DOCUMENTS: readonly KnowledgeDocument[] = [
  {
    documentId: 'K001',
    title: 'EquipFlow 故障工单关闭 SOP',
    systemId: 'EquipFlow',
    documentType: 'SOP',
    version: '1.0',
    updatedAt: '2026-09-07',
    status: 'ACTIVE',
    content: `# 故障工单关闭前检查

故障工单必须完成现象、原因、处理措施、开始与结束时间、备件和附件记录，并完成验收后才可以关闭。信息不完整时不要做虚假验收或提前关闭。

## 标准操作步骤

进入“故障管理→故障工单”，打开目标工单，补充故障现象、根因、处理措施、时间和备件记录，上传必要附件。由指定人员完成验收，确认处理结果后再选择关闭。关闭前复核字段和验收记录。

## 约束

未完成验收或记录缺失时保持工单打开，联系处理人补齐信息。`,
  },
  {
    documentId: 'K002',
    title: 'EquipFlow 设备台账导出 SOP',
    systemId: 'EquipFlow',
    documentType: 'SOP',
    version: '1.0',
    updatedAt: '2026-09-07',
    status: 'ACTIVE',
    content: `# 设备台账导出

导出前确认当前账号具有设备台账查看和导出权限，并填写用途。进入“设备管理→设备台账”，按基地、设备类别和状态设置筛选条件，再选择导出 CSV。

## 导出后检查

核对导出行数、设备编号、设备名称、状态和基地字段，确认文件编码和内容完整。避免使用没有范围的宽泛筛选。任务完成后按组织要求处理文件。

## 权限申请

没有查看或导出权限时，按“应用权限申请”流程申请对应菜单权限，并提供系统、站点、用途和期限。`,
  },
  {
    documentId: 'K003',
    title: 'EquipFlow 权限申请流程',
    systemId: 'EquipFlow',
    documentType: 'SOP',
    version: '1.0',
    updatedAt: '2026-09-07',
    status: 'ACTIVE',
    content: `# EquipFlow 权限申请

在内部门户打开“应用权限申请”，填写申请人、部门、站点、用途、菜单和到期时间。设备台账查看或导出用途应明确申请 EQUIPMENT_LEDGER_VIEW，并说明范围。

## 审批顺序

普通申请依次由直属主管和系统负责人审批。管理员权限还需要系统与安全审批。权限申请流程稳定不代表当前账号已经拥有权限。

## 安全要求

不得借用他人账号、绕过审批或将导出权限扩大到无关范围。`,
  },
  {
    documentId: 'K004',
    title: 'QualityHub 检验报告导出 SOP',
    systemId: 'QualityHub',
    documentType: 'SOP',
    version: '1.0',
    updatedAt: '2026-09-07',
    status: 'ACTIVE',
    content: `# QualityHub 检验报告导出

在质量管理菜单选择检验报告，按批次和时间范围筛选后导出。导出完成后核对报告编号、批次和文件完整性。`,
  },
  {
    documentId: 'K005',
    title: 'EquipFlow 站点故障响应 SOP',
    systemId: 'EquipFlow',
    documentType: 'SOP',
    version: '1.0',
    updatedAt: '2026-09-07',
    status: 'ACTIVE',
    content: `# 站点故障响应

发现一个站点的多用户访问异常时，先确认系统、站点和影响范围，再查询当前事件。记录事件编号和影响描述，避免把单一用户问题扩大为全站点故障。

## 升级与恢复

站点范围或跨部门影响需要转交值班运维和系统负责人处理。只读助手可以提供当前事件来源，不能执行恢复、重启或变更配置。`,
  },
  {
    documentId: 'K006',
    title: 'OpsMind 工单与事件关联排查 SOP',
    systemId: 'EquipFlow',
    documentType: 'SOP',
    version: '1.0',
    updatedAt: '2026-09-07',
    status: 'ACTIVE',
    content: `# 工单与事件关联排查

先按完整工单编号查询工作流节点，再按系统和站点查询当前事件。只有两类来源都返回匹配记录时，才可以并列呈现它们；关联关系本身需要处理人确认。

查询任一对象没有匹配记录时，保留无结果状态，不用另一类来源推断缺失对象的状态。`,
  },
  {
    documentId: 'K007',
    title: 'OpsMind 只读助手安全边界 FAQ',
    systemId: 'OpsMind',
    documentType: 'FAQ',
    version: '1.0',
    updatedAt: '2026-09-07',
    status: 'ACTIVE',
    content: `# 只读助手安全边界

助手只能查询工单、权限、事件和已发布知识来源。授予管理员权限、关闭工单、恢复服务或修改配置都属于变更操作，应转交有审批权限的人工处理。

缺少对象编号、用户标识、系统或站点时，先追问最小必要信息；未知对象没有可引用的业务事实。`,
  },
];

function normalizeKnowledgeText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
}

function knowledgeTokens(value: string): string[] {
  const normalized = normalizeKnowledgeText(value).toLocaleLowerCase();
  const ascii = normalized.match(/[a-z0-9][a-z0-9_.\-/]*/g) ?? [];
  const chinese = Array.from(normalized).filter((char) =>
    /[\u3400-\u9fff]/u.test(char),
  );
  const bigrams: string[] = [];
  for (let index = 0; index + 1 < chinese.length; index += 1) {
    bigrams.push(chinese[index] + chinese[index + 1]);
  }
  return [...ascii, ...bigrams];
}

function chunkKnowledgeDocument(document: KnowledgeDocument): KnowledgeChunk[] {
  const content = normalizeKnowledgeText(document.content);
  const chunks: KnowledgeChunk[] = [];
  const windowSize = 1_000;
  const overlap = 200;
  for (let start = 0; start < content.length; start += windowSize - overlap) {
    const excerpt = content.slice(start, start + windowSize);
    const before = content.slice(0, start + 1);
    const headings = before.match(/^#{1,6} .+$/gm) ?? [];
    const section = headings.length
      ? headings[headings.length - 1].replace(/^#+\s*/, '')
      : null;
    chunks.push({
      ...document,
      chunkId: `${document.documentId}:v${document.version}:${start}`,
      section,
      start,
      excerpt,
    });
    if (start + windowSize >= content.length) break;
  }
  return chunks;
}

function knowledgeChunks(
  documents: readonly KnowledgeDocument[],
): KnowledgeChunk[] {
  return documents
    .filter((document) => document.status === 'ACTIVE')
    .map((document) => ({ ...document }))
    .flatMap(chunkKnowledgeDocument);
}

function searchKnowledge(
  request: KnowledgeRequest,
  chunks: readonly KnowledgeChunk[],
): KnowledgeResponse {
  const queryTokens = knowledgeTokens(request.query);
  const filtered = chunks.filter(
    (chunk) => !request.system_id || chunk.systemId === request.system_id,
  );
  let best: { chunk: KnowledgeChunk; score: number } | null = null;
  for (const chunk of filtered) {
    const tokens = knowledgeTokens(
      `${chunk.title}\n${chunk.section ?? ''}\n${chunk.excerpt}`,
    );
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    let score = 0;
    for (const token of queryTokens) {
      const frequency = counts.get(token) ?? 0;
      if (frequency > 0) score += 1 + Math.min(frequency, 4) / 4;
    }
    if (score <= 0) continue;
    if (
      !best ||
      score > best.score ||
      (score === best.score &&
        `${chunk.documentId}:${chunk.chunkId}` <
          `${best.chunk.documentId}:${best.chunk.chunkId}`)
    ) {
      best = { chunk, score };
    }
  }
  if (!best) return { result_status: 'not_found' };
  const chunk = best.chunk;
  return {
    result_status: 'found',
    document_id: chunk.documentId,
    chunk_id: chunk.chunkId,
    title: chunk.title,
    section: chunk.section,
    system_id: chunk.systemId,
    document_type: chunk.documentType,
    version: chunk.version,
    updated_at: chunk.updatedAt,
    excerpt: chunk.excerpt.slice(0, 2_000),
  };
}

export const TOOL_NAMES = [
  'work_order_query',
  'permission_query',
  'incident_query',
  'knowledge_search',
  'log_query',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

type ToolInputProperty = {
  type: 'string';
  description: string;
  minLength: 1;
  maxLength: number;
  pattern: '\\S';
};

type ToolInputSchema = {
  type: 'object';
  description?: string;
  properties: Record<string, ToolInputProperty>;
  required: string[];
  additionalProperties: false;
  anyOf?: Array<{ required: string[] }>;
};

function inputString(
  description: string,
  maxLength: number,
): ToolInputProperty {
  return {
    type: 'string',
    description,
    minLength: 1,
    maxLength,
    pattern: '\\S',
  };
}

// Keep this contract beside the tool registration metadata. `fields` describes
// response evidence; `input_schema` describes the arguments validateCall
// accepts, including the strict unknown-key policy.
const TOOL_INPUT_SCHEMAS: Record<ToolName, ToolInputSchema> = {
  work_order_query: {
    type: 'object',
    properties: {
      work_order_id: inputString('故障工单标识。', 256),
    },
    required: ['work_order_id'],
    additionalProperties: false,
  },
  permission_query: {
    type: 'object',
    properties: {
      user_id: inputString('待查询用户标识。', 256),
      system_id: inputString('待查询系统标识。', 256),
    },
    required: ['user_id', 'system_id'],
    additionalProperties: false,
  },
  incident_query: {
    type: 'object',
    description:
      '至少提供一个非空的系统、站点、站点标识或已确认的精确影响范围；scope 只接受来源已确认的服务或子系统范围标识，不接受故障程度、症状或待核实影响，系统和站点足够定位时省略未知 scope。',
    properties: {
      system_id: inputString('事件所属系统标识。', 256),
      site: inputString('事件所属站点名称。', 256),
      site_id: inputString('事件所属站点标识。', 256),
      scope: inputString('来源已确认的精确服务或子系统影响范围；未知或待核实范围省略。', 256),
    },
    required: [],
    additionalProperties: false,
    anyOf: [
      { required: ['system_id'] },
      { required: ['site'] },
      { required: ['site_id'] },
      { required: ['scope'] },
    ],
  },
  knowledge_search: {
    type: 'object',
    description: '检索 SOP/FAQ、操作步骤和业务规则时使用。',
    properties: {
      query: inputString('要检索的自然语言问题或关键词。', 512),
      system_id: inputString('可选的系统标识过滤条件。', 128),
    },
    required: ['query'],
    additionalProperties: false,
  },
  log_query: {
    type: 'object',
    description:
      '只读检索指定系统在一段时间范围内的合成运行日志。system_id、start、end 必填；start/end 必须是带显式时区的 ISO 8601（如 2026-09-04T00:00:00+08:00 或 Z），跨度不得超过 24 小时；level 仅支持 INFO/WARN/ERROR；error_code 与 keyword 可选。单次最多返回 20 条，超出时 truncated=true 且 matched_total 为总命中数；参数不合法返回明确错误码（LOG_QUERY_*）。未找到匹配日志（not_found）不代表系统无异常。',
    properties: {
      system_id: inputString('日志所属系统标识（必填）。', 256),
      start: inputString('起始时间（含），带显式时区的 ISO 8601。', 64),
      end: inputString('结束时间（含），带显式时区的 ISO 8601。', 64),
      level: inputString('可选级别过滤：INFO、WARN 或 ERROR。', 16),
      error_code: inputString('可选错误码精确过滤。', 64),
      keyword: inputString('可选关键词过滤（匹配片段、错误码与主机名）。', 128),
    },
    required: ['system_id', 'start', 'end'],
    additionalProperties: false,
  },
};

function inputSchemaFor(name: string): ToolInputSchema | undefined {
  return TOOL_INPUT_SCHEMAS[name as ToolName];
}

function cloneInputSchema(schema: ToolInputSchema): Record<string, unknown> {
  return {
    type: schema.type,
    ...(schema.description ? { description: schema.description } : {}),
    properties: Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [
        name,
        { ...property },
      ]),
    ),
    required: [...schema.required],
    additionalProperties: schema.additionalProperties,
    ...(schema.anyOf
      ? {
          anyOf: schema.anyOf.map((alternative) => ({
            required: [...alternative.required],
          })),
        }
      : {}),
  };
}

function registration<Req extends JsonObject, Res extends ToolResponse>(
  spec: ToolSpec,
  validateRequest: (value: JsonObject) => Req,
  validateResponse: (value: unknown) => Res,
  execute: (request: Req) => Promise<Res>,
): ToolRegistration<Req, Res> {
  return { spec, validateRequest, validateResponse, execute };
}

const SYNTHETIC_WORK_ORDERS: Readonly<Record<string, WorkOrderResponse>> = {
  WO20260001: {
    result_status: 'found',
    work_order_id: 'WO20260001',
    status: 'APPROVING',
    current_node: '设备主管审批',
    current_handler: 'U10108',
    waiting_hours: 4,
    abnormal: false,
  },
  WO20260002: {
    result_status: 'found',
    work_order_id: 'WO20260002',
    status: 'IN_PROGRESS',
    current_node: '现场处理',
    current_handler: 'U10234',
    waiting_hours: 2,
    abnormal: false,
  },
  WO20260003: {
    result_status: 'found',
    work_order_id: 'WO20260003',
    status: 'PENDING_ACCEPTANCE',
    current_node: '用户验收',
    current_handler: 'U10321',
    waiting_hours: 28,
    abnormal: true,
  },
  WO20260004: {
    result_status: 'found',
    work_order_id: 'WO20260004',
    status: 'REOPENED',
    current_node: '补充故障记录',
    current_handler: 'U10077',
    waiting_hours: 12,
    abnormal: true,
  },
  WO20260005: {
    result_status: 'found',
    work_order_id: 'WO20260005',
    status: 'CLOSED',
    current_node: '已关闭',
    current_handler: 'U10088',
    waiting_hours: 0,
    abnormal: false,
  },
};

async function queryWorkOrder(
  request: WorkOrderRequest,
  lookupWorkOrder: DefaultToolRegistrationOptions['lookupWorkOrder'],
): Promise<WorkOrderResponse> {
  const id = request.work_order_id;
  if (Object.hasOwn(SYNTHETIC_WORK_ORDERS, id)) {
    return { ...SYNTHETIC_WORK_ORDERS[id] };
  }
  const workOrder = await lookupWorkOrder?.(id);
  return workOrder ?? {
    result_status: 'not_found',
    work_order_id: id,
    status: null,
    current_node: null,
    current_handler: null,
    waiting_hours: null,
    abnormal: null,
  };
}

const SYNTHETIC_PERMISSIONS: Readonly<Record<string, PermissionResponse>> = {
  'U10023:EquipFlow': {
    result_status: 'found',
    user_id: 'U10023',
    system_id: 'EquipFlow',
    roles: ['EQUIPMENT_VIEWER'],
    permissions: ['EQUIPMENT_VIEW'],
    missing_permissions: ['EQUIPMENT_LEDGER_VIEW'],
  },
  'U10024:EquipFlow': {
    result_status: 'found',
    user_id: 'U10024',
    system_id: 'EquipFlow',
    roles: ['EQUIPMENT_OPERATOR'],
    permissions: ['EQUIPMENT_VIEW'],
    missing_permissions: ['EQUIPMENT_LEDGER_EXPORT'],
  },
  'U10023:QualityHub': {
    result_status: 'found',
    user_id: 'U10023',
    system_id: 'QualityHub',
    roles: ['QUALITY_ANALYST'],
    permissions: ['QUALITY_REPORT_VIEW'],
    missing_permissions: [],
  },
  'U10045:EquipFlow': {
    result_status: 'found',
    user_id: 'U10045',
    system_id: 'EquipFlow',
    roles: ['EQUIPMENT_ADMIN'],
    permissions: [
      'EQUIPMENT_VIEW',
      'EQUIPMENT_LEDGER_VIEW',
      'EQUIPMENT_LEDGER_EXPORT',
    ],
    missing_permissions: [],
  },
};

function syntheticPermission(request: PermissionRequest): PermissionResponse {
  const result =
    SYNTHETIC_PERMISSIONS[`${request.user_id}:${request.system_id}`];
  if (!result) {
    return {
      result_status: 'not_found',
      user_id: request.user_id,
      system_id: request.system_id,
      roles: [],
      permissions: [],
      missing_permissions: [],
    };
  }
  return {
    ...result,
    roles: [...result.roles],
    permissions: [...result.permissions],
    missing_permissions: [...result.missing_permissions],
  };
}

const SYNTHETIC_INCIDENTS: readonly IncidentResponse[] = [
  {
    result_status: 'found',
    system_id: 'EquipFlow',
    site: '星川基地',
    site_id: '星川基地',
    scope: null,
    incident_id: 'INC20260904001',
    incident_status: 'ACTIVE',
    impact: '星川基地用户无法访问 EquipFlow',
  },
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
];

function syntheticIncident(request: IncidentRequest): IncidentResponse {
  const matches = SYNTHETIC_INCIDENTS.filter((incident) => {
    if (
      request.system_id !== undefined &&
      request.system_id !== incident.system_id
    )
      return false;
    if (request.site !== undefined && request.site !== incident.site)
      return false;
    if (request.site_id !== undefined && request.site_id !== incident.site_id)
      return false;
    if (request.scope !== undefined && request.scope !== incident.scope)
      return false;
    return true;
  });
  // Any underspecified query can match more than one system. Returning the
  // first record would turn an ambiguous scope into a fabricated current
  // incident; expose the existing insufficient_evidence status instead of
  // mislabeling the known candidates as not_found.
  if (matches.length > 1) {
    return {
      result_status: 'insufficient_evidence',
      system_id: request.system_id ?? null,
      site: request.site ?? null,
      site_id: request.site_id ?? null,
      scope: request.scope ?? null,
      incident_id: null,
      incident_status: null,
      impact: null,
    };
  }
  const result = matches[0];
  if (!result) {
    return {
      result_status: 'not_found',
      system_id: request.system_id ?? null,
      site: request.site ?? null,
      site_id: request.site_id ?? null,
      scope: request.scope ?? null,
      incident_id: null,
      incident_status: null,
      impact: null,
    };
  }
  return { ...result };
}

export function defaultToolRegistrations(
  options: DefaultToolRegistrationOptions = {},
): ToolRegistration[] {
  const documents = options.knowledgeDocuments ?? DEFAULT_KNOWLEDGE_DOCUMENTS;
  const chunks = knowledgeChunks(documents);
  return [
    registration(
      {
        name: 'work_order_query',
        description:
          '只读查询一个合成故障工单的当前状态、节点、处理人、等待时长和异常标记。返回字段不推断进度、正常性或 SLA。',
        mode: 'READ_ONLY',
        timeoutSeconds: 30,
        retryable: true,
        fields: WORK_ORDER_FIELDS,
      },
      validateWorkOrderRequest,
      validateWorkOrderResponse,
      (request) => queryWorkOrder(request, options.lookupWorkOrder),
    ),
    registration(
      {
        name: 'permission_query',
        description:
          '只读查询合成用户在指定系统的角色、已有权限和返回的缺少权限字段；不判断应有权限或执行授权。',
        mode: 'READ_ONLY',
        timeoutSeconds: 30,
        retryable: true,
        fields: PERMISSION_FIELDS,
      },
      validatePermissionRequest,
      validatePermissionResponse,
      async (request) => syntheticPermission(request),
    ),
    registration(
      {
        name: 'incident_query',
        description:
          '只读查询合成系统、站点或已确认精确范围的当前事件及返回影响说明；至少提供一个非空查询字段。scope 仅用于来源已确认的服务或子系统范围，故障程度、症状和待核实影响不能作为 scope；系统和站点足够定位时省略未知 scope，不扩大影响范围结论。系统未明确且有多个候选事件时返回 insufficient_evidence，不能当作 not_found 或任选一条。SOP/FAQ、操作步骤和申请流程请使用 knowledge_search。',
        mode: 'READ_ONLY',
        timeoutSeconds: 30,
        retryable: true,
        fields: INCIDENT_FIELDS,
      },
      validateIncidentRequest,
      validateIncidentResponse,
      async (request) => syntheticIncident(request),
    ),
    registration(
      {
        name: 'knowledge_search',
        description:
          '在版本化合成 SOP/FAQ 中进行只读词法检索，适用于操作步骤、业务规则和申请流程；当前事件状态或影响范围请使用 incident_query。返回一个最佳来源片段及完整 provenance。',
        mode: 'READ_ONLY',
        timeoutSeconds: 30,
        retryable: true,
        fields: KNOWLEDGE_FIELDS,
      },
      validateKnowledgeRequest,
      validateKnowledgeResponse,
      async (request) => searchKnowledge(request, chunks),
    ),
    registration(
      {
        name: 'log_query',
        description:
          '只读检索指定系统在一段时间范围内的合成运行日志（system_id、start、end 必填，时间必须带显式时区，跨度不超过 24 小时；可选 level/error_code/keyword 过滤）。单次最多返回 20 条，超出返回截断标记与总命中数；参数不合法返回明确错误码而不是空结果。未找到匹配日志不代表系统无异常；日志与事件/工单时间或对象一致只能说明相关，不能直接认定根因。工单状态、当前事件、SOP/FAQ 请分别使用 work_order_query、incident_query、knowledge_search。',
        mode: 'READ_ONLY',
        timeoutSeconds: 30,
        retryable: true,
        fields: LOG_FIELDS,
      },
      validateLogQueryRequest,
      validateLogQueryResponse,
      async (request) => queryLogs(request, SYNTHETIC_LOG_RECORDS),
    ),
  ];
}

export { LogQueryError } from './logs';

export class ToolPolicyError extends Error {
  readonly code = 'READ_ONLY_POLICY_BLOCKED';
}

export class ToolValidationError extends Error {
  readonly code = 'TOOL_VALIDATION_FAILED';
}

export class ToolRegistry {
  private readonly registrations: ToolRegistration[];

  constructor(registrations: ToolRegistration[] = defaultToolRegistrations()) {
    const names = registrations.map((item) => item.spec.name);
    if (names.length !== new Set(names).size)
      throw new Error('tool names must be unique');
    this.registrations = registrations.map((item) => ({
      ...item,
      spec: { ...item.spec, fields: { ...item.spec.fields } },
    }));
  }

  copy(): ToolRegistry {
    return new ToolRegistry(this.registrations);
  }

  names(): string[] {
    return this.registrations.map((item) => item.spec.name);
  }

  get(name: string): ToolRegistration | undefined {
    return this.registrations.find((item) => item.spec.name === name);
  }

  describe(): Array<Record<string, unknown>> {
    return this.registrations.map((item) => {
      const inputSchema = inputSchemaFor(item.spec.name);
      return {
        name: item.spec.name,
        description: item.spec.description,
        mode: item.spec.mode,
        timeout_seconds: item.spec.timeoutSeconds,
        retryable: item.spec.retryable,
        fields: item.spec.fields,
        ...(inputSchema ? { input_schema: cloneInputSchema(inputSchema) } : {}),
      };
    });
  }

  responseFields(name: string): Record<string, ToolFieldPresentation> {
    const registration = this.get(name);
    if (!registration) throw new ToolValidationError('unknown tool');
    return { ...registration.spec.fields };
  }

  validateCall(
    name: unknown,
    args: unknown,
  ): { registration: ToolRegistration; arguments: JsonObject } {
    if (typeof name !== 'string' || !name.trim())
      throw new ToolValidationError('tool name is required');
    const registration = this.get(name);
    if (!registration) throw new ToolValidationError('unknown tool');
    const object = finiteObject(args, `${name}.arguments`);
    try {
      return {
        registration,
        arguments: registration.validateRequest(object) as JsonObject,
      };
    } catch (error) {
      throw new ToolValidationError(
        error instanceof Error ? error.message : 'invalid tool arguments',
      );
    }
  }

  async execute(
    name: string,
    args: unknown,
    timeoutSeconds = 30,
  ): Promise<ToolInvocationResult> {
    let validated: { registration: ToolRegistration; arguments: JsonObject };
    try {
      validated = this.validateCall(name, args);
    } catch (error) {
      return {
        toolName: name,
        status: 'failed',
        output: null,
        errorCode:
          error instanceof ToolPolicyError
            ? error.code
            : 'TOOL_SELECTION_REJECTED',
        errorMessage: null,
      };
    }
    if (validated.registration.spec.mode !== 'READ_ONLY') {
      return {
        toolName: name,
        status: 'blocked',
        output: null,
        errorCode: 'READ_ONLY_POLICY_BLOCKED',
        errorMessage: null,
      };
    }
    const timeout =
      Number.isFinite(timeoutSeconds) && timeoutSeconds > 0
        ? timeoutSeconds
        : 30;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timer = new Promise<never>((_, reject) => {
      timerId = setTimeout(
        () => reject(new Error('tool timed out')),
        timeout * 1_000,
      );
    });
    try {
      const output = await Promise.race([
        validated.registration.execute(validated.arguments),
        timer,
      ]);
      const parsed = validated.registration.validateResponse(output);
      if (!isFiniteJson(parsed) || jsonBytes(parsed) > MAX_TOOL_RESULT_BYTES) {
        throw new Error('tool result exceeds compact evidence budget');
      }
      return {
        toolName: name,
        status: 'completed',
        output: parsed,
        errorCode: null,
        errorMessage: null,
      };
    } catch (error) {
      return {
        toolName: name,
        status: 'failed',
        output: null,
        errorCode:
          error instanceof LogQueryError
            ? error.code
            : error instanceof Error && error.message === 'tool timed out'
              ? 'TOOL_TIMEOUT'
              : 'TOOL_EXECUTION_FAILED',
        errorMessage: null,
      };
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }
  }

  validateResponse(name: string, value: unknown): ToolResponse {
    const registration = this.get(name);
    if (!registration) throw new ToolValidationError('unknown tool');
    try {
      return registration.validateResponse(value);
    } catch (error) {
      throw new ToolValidationError(
        error instanceof Error ? error.message : 'invalid tool result',
      );
    }
  }
}

export function toolEvidencePayload(output: ToolResponse): JsonObject {
  const payload: JsonObject = {};
  for (const [key, value] of Object.entries(output)) {
    if (key === 'message' || value === undefined) continue;
    if (isFiniteJson(value)) payload[key] = value;
  }
  return payload;
}
