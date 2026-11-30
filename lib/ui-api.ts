/**
 * The browser side of the OpsMind contract.
 *
 * The API is intentionally consumed through a small normalization layer. It
 * keeps the page independent from the persistence models and gives the UI a
 * stable shape while the run detail contract continues to evolve.
 */

export type UiRole = 'user' | 'assistant';

export type UiResponseStatus =
  | 'decision_ready'
  | 'completed'
  | 'waiting_user'
  | 'transferred'
  | 'closed'
  | (string & {});

export interface UiThreadSummary {
  threadId: string;
  originalQuery: string;
  updatedAt: string;
  status: string;
  latestRunId: string | null;
}

export interface UiTurn {
  turnId: string;
  threadId: string;
  sequence: number;
  role: UiRole;
  content: string;
  requestId: string;
  runId: string;
  createdAt: string;
}

export interface UiUnderstanding {
  primaryIntent: string;
  requestType: string;
  symptom: string | null;
  entities: Record<string, unknown>;
  riskSignal: string;
  uncertainty: string | null;
}

export interface UiDecision {
  action: string;
  goal: string;
  rationale: string;
}

export interface UiTraceEntry {
  sequence?: number;
  node: string;
  task: string;
  profile: string;
  status: string;
  summary: string;
}

export interface UiEvidence {
  evidenceId: string | null;
  source: string;
  summary: string;
  keyFields: Record<string, unknown>;
  metadata: Record<string, unknown>;
  artifactRef: string | null;
  timestamp: string;
}

export interface UiHandoff {
  required: boolean;
  summary: string | null;
  /** MVP2.1: 结构化交接材料（存在时可复制/导出/补充）。 */
  document: UiHandoffDocument | null;
}

/** MVP2.1 交接材料关键事实（来源由系统装订）。 */
export interface UiHandoffFact {
  statement: string;
  source: 'SYSTEM_EVIDENCE' | 'USER_OBSERVATION' | 'UNVERIFIED' | (string & {});
  evidenceId: string | null;
  runId: string | null;
  stepIndex: number | null;
}

export interface UiHandoffStep {
  stepIndex: number;
  stepId: string;
  title: string;
  observationOutcome: string | null;
  observationText: string | null;
  resolution: string | null;
}

export interface UiHandoffSupplement {
  impactScope: string | null;
  contact: string | null;
  expectedBy: string | null;
  notes: string | null;
  updatedAt: string;
}

/** 结构化交接材料（已生成，未提交外部渠道）。 */
export interface UiHandoffDocument {
  handoffId: string;
  threadId: string | null;
  runId: string;
  status: string;
  createdAt: string;
  problemDescription: string;
  impactObjects: string[];
  confirmedFacts: UiHandoffFact[];
  stepsTaken: UiHandoffStep[];
  unknowns: string[];
  suggestedNextSteps: string[];
  userSupplement: UiHandoffSupplement | null;
}

export const SIMULATED_WORK_ORDER_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'PENDING_ACCEPTANCE',
  'CLOSED',
] as const;

export type SimulatedWorkOrderStatus =
  (typeof SIMULATED_WORK_ORDER_STATUSES)[number];

export const SIMULATED_WORK_ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: '待受理',
  IN_PROGRESS: '处理中',
  PENDING_ACCEPTANCE: '待验收确认',
  CLOSED: '已关闭',
};

/** 应用内演示模拟工单（由人工在交接卡片确认创建，按登录账号隔离）。 */
export interface UiSimulatedWorkOrder {
  workOrderId: string;
  threadId: string;
  handoffId: string;
  status: SimulatedWorkOrderStatus | (string & {});
  currentNode: string;
  currentHandler: string;
  problemSummary: string;
  impactObjects: string[];
  createdAt: string;
  updatedAt: string;
}

/** MVP2.0 排查会话投影（服务端从锁定的 SOP 版本解析当前步骤）。 */
export interface UiTroubleshootingStep {
  stepId: string;
  index: number;
  total: number;
  title: string;
  instruction: string;
  expectedObservation: string;
}

export interface UiTroubleshooting {
  sessionId: string;
  sopDocumentId: string;
  sopVersion: string;
  title: string;
  status:
    | 'ACTIVE'
    | 'AWAITING_OBSERVATION'
    | 'PAUSED'
    | 'RESOLVED'
    | 'EXITED_UNRESOLVED'
    | 'ABORTED'
    | (string & {});
  currentStep: UiTroubleshootingStep | null;
  presentedSteps: number;
  unknowns: string[];
  exitReason: string | null;
  updatedAt: string;
}

export const SOP_STATUS_LABELS: Record<string, string> = {
  ACTIVE: '排查中',
  AWAITING_OBSERVATION: '等待反馈',
  PAUSED: '已暂停',
  RESOLVED: '已解决',
  EXITED_UNRESOLVED: '未解决结束',
  ABORTED: '已中止',
};

export const SOP_EXIT_REASON_LABELS: Record<string, string> = {
  STEP_LIMIT: '达到最大步数',
  ATTEMPT_LIMIT: '多次反馈无效',
  USER_EXIT: '无法继续排查',
  TOPIC_CHANGED: '已切换话题',
};

function normalizeTroubleshootingStep(value: unknown): UiTroubleshootingStep | null {
  if (!isObject(value)) return null;
  const stepId = stringValue(value.step_id) ?? stringValue(value.stepId);
  const title = stringValue(value.title);
  const instruction = stringValue(value.instruction);
  const expected = stringValue(value.expected_observation) ?? stringValue(value.expectedObservation);
  if (!stepId || !title || !instruction || !expected) return null;
  return {
    stepId,
    index: numberValue(value.index) ?? 0,
    total: numberValue(value.total) ?? 0,
    title,
    instruction,
    expectedObservation: expected,
  };
}

function normalizeTroubleshooting(value: unknown): UiTroubleshooting | null {
  if (!isObject(value)) return null;
  const sessionId = stringValue(value.session_id) ?? stringValue(value.sessionId);
  const sopDocumentId = stringValue(value.sop_document_id) ?? stringValue(value.sopDocumentId);
  const status = stringValue(value.status);
  if (!sessionId || !sopDocumentId || !status) return null;
  return {
    sessionId,
    sopDocumentId,
    sopVersion: stringValue(value.sop_version) ?? stringValue(value.sopVersion) ?? '',
    title: stringValue(value.title) ?? sopDocumentId,
    status,
    currentStep: normalizeTroubleshootingStep(value.current_step ?? value.currentStep),
    presentedSteps: numberValue(value.presented_steps) ?? numberValue(value.presentedSteps) ?? 0,
    unknowns: arrayValue(value.unknowns).flatMap((item) => {
      const text = stringValue(item);
      return text ? [text] : [];
    }),
    exitReason: nullableString(value.exit_reason) ?? nullableString(value.exitReason),
    updatedAt: stringValue(value.updated_at) ?? stringValue(value.updatedAt) ?? '',
  };
}

/** Configuration identity recorded on a run by the server runtime. */
export interface UiRunConfiguration {
  snapshotId: string | null;
  versionId: string | null;
  draftRevision: number | null;
  preview: boolean;
}

export interface UiChatResponse {
  requestId: string;
  runId: string;
  threadId: string;
  status: UiResponseStatus;
  finalStatus: string | null;
  understanding: UiUnderstanding;
  decision: UiDecision;
  trace: UiTraceEntry[];
  finalReply: string | null;
  evidence: UiEvidence[];
  handoff: UiHandoff | null;
  troubleshooting: UiTroubleshooting | null;
}

export interface UiThreadDetail {
  thread: UiThreadSummary & {
    createdAt: string;
    turnCount: number | null;
  };
  turns: UiTurn[];
  /** MVP2.0: 恢复中的排查会话（来自会话 checkpoint）。 */
  troubleshooting: UiTroubleshooting | null;
  /** MVP2.1: 已生成的交接材料（刷新后仍可见）。 */
  handoff: UiHandoffDocument | null;
  /** 人工确认创建的演示模拟工单（刷新后仍可见；未建单为 null）。 */
  workOrder: UiSimulatedWorkOrder | null;
}

/**
 * Identifies the conversation view that started an asynchronous UI request.
 * A thread id alone is insufficient because the same thread can be reopened
 * while an older run lookup is still pending.
 */
export interface UiConversationView {
  generation: number;
  threadId: string | null;
}

/**
 * Return true only while an asynchronous result still belongs to the view
 * that requested it.
 */
export function isCurrentConversationView(
  expected: UiConversationView,
  current: UiConversationView,
): boolean {
  return (
    expected.generation === current.generation &&
    expected.threadId === current.threadId
  );
}

/**
 * Pick the run to show when restoring a persisted thread. The thread's
 * latest_run_id is authoritative when present; if an older API projection
 * omits it, use the latest persisted turn regardless of role. Failed and
 * closed runs can legitimately have only a USER turn.
 */
export function selectLatestRunId(
  thread: Pick<UiThreadSummary, 'latestRunId'>,
  turns: readonly UiTurn[],
): string | null {
  const persistedLatestRunId = thread.latestRunId?.trim();
  if (persistedLatestRunId) return persistedLatestRunId;

  let latestTurn: UiTurn | null = null;
  for (const turn of turns) {
    const runId = turn.runId.trim();
    if (!runId) continue;
    if (!latestTurn || turn.sequence >= latestTurn.sequence) {
      latestTurn = turn;
    }
  }
  return latestTurn?.runId.trim() ?? null;
}

/**
 * A deliberately tolerant projection of AgentRun. The persisted run endpoint
 * may add fields over time; `rawKeys` and `recognized` let the inspector say
 * what it knows without pretending to understand an unrecognized payload.
 */
export interface UiRunDetail {
  runId: string;
  threadId: string | null;
  requestId: string | null;
  lifecycleStatus: string | null;
  agentTerminalStatus: string | null;
  durationMs: number | null;
  inputMessage: string | null;
  sourceContext: Record<string, unknown>;
  finalReply: string | null;
  understanding: UiUnderstanding | null;
  decision: UiDecision | null;
  trace: UiTraceEntry[];
  evidence: UiEvidence[];
  handoff: UiHandoff | null;
  configuration: UiRunConfiguration | null;
  errorCode: string | null;
  rawKeys: string[];
  recognized: boolean;
  progressEvents: UiProgressEvent[];
}

export class UiApiError extends Error {
  readonly code: string;
  readonly requestId: string | null;
  readonly runId: string | null;
  readonly status: number | null;
  readonly endpoint: string;

  constructor(
    message: string,
    options: {
      code?: string;
      requestId?: string | null;
      runId?: string | null;
      status?: number | null;
      endpoint?: string;
    } = {},
  ) {
    super(message);
    this.name = 'UiApiError';
    this.code = options.code ?? 'API_ERROR';
    this.requestId = options.requestId ?? null;
    this.runId = options.runId ?? null;
    this.status = options.status ?? null;
    this.endpoint = options.endpoint ?? '';
  }
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function requiredString(value: unknown, field: string): string {
  const result = stringValue(value)?.trim();
  if (!result) {
    throw new UiApiError(`OpsMind 返回的数据缺少 ${field}。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return result;
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : stringValue(value);
}

function recordValue(value: unknown): JsonObject {
  return isObject(value) ? value : {};
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readSnakeOrCamel(record: JsonObject, snake: string, camel: string) {
  return record[snake] ?? record[camel];
}

function normalizeEvidence(value: unknown): UiEvidence {
  if (!isObject(value)) {
    throw new UiApiError('OpsMind 返回的证据字段无法识别。', {
      code: 'INVALID_RESPONSE',
    });
  }

  return {
    evidenceId: nullableString(
      readSnakeOrCamel(value, 'evidence_id', 'evidenceId'),
    ),
    source: requiredString(value.source, 'evidence.source'),
    summary: requiredString(value.summary, 'evidence.summary'),
    keyFields: recordValue(readSnakeOrCamel(value, 'key_fields', 'keyFields')),
    metadata: recordValue(value.metadata),
    artifactRef: nullableString(
      readSnakeOrCamel(value, 'artifact_ref', 'artifactRef'),
    ),
    timestamp:
      stringValue(value.timestamp) ?? stringValue(value.created_at) ?? '',
  };
}

function normalizeUnderstanding(value: unknown): UiUnderstanding {
  const record = recordValue(value);
  return {
    primaryIntent:
      stringValue(
        readSnakeOrCamel(record, 'primary_intent', 'primaryIntent'),
      ) ?? 'OTHER',
    requestType:
      stringValue(readSnakeOrCamel(record, 'request_type', 'requestType')) ??
      'OTHER',
    symptom: nullableString(record.symptom),
    entities: recordValue(record.entities),
    riskSignal:
      stringValue(readSnakeOrCamel(record, 'risk_signal', 'riskSignal')) ??
      'NONE',
    uncertainty: nullableString(record.uncertainty),
  };
}

function normalizeDecision(value: unknown): UiDecision {
  const record = recordValue(value);
  return {
    action: stringValue(record.action) ?? 'OTHER',
    goal: stringValue(record.goal) ?? '',
    rationale: stringValue(record.rationale) ?? '',
  };
}

function normalizeHandoffFact(value: unknown): UiHandoffFact | null {
  if (!isObject(value)) return null;
  const statement = stringValue(value.statement);
  if (!statement?.trim()) return null;
  return {
    statement,
    source: stringValue(value.source) ?? 'UNVERIFIED',
    evidenceId: nullableString(readSnakeOrCamel(value, 'evidence_id', 'evidenceId')),
    runId: nullableString(readSnakeOrCamel(value, 'run_id', 'runId')),
    stepIndex: numberValue(readSnakeOrCamel(value, 'step_index', 'stepIndex')),
  };
}

function normalizeHandoffStep(value: unknown): UiHandoffStep | null {
  if (!isObject(value)) return null;
  const title = stringValue(value.title);
  const stepIndex = numberValue(readSnakeOrCamel(value, 'step_index', 'stepIndex'));
  if (!title?.trim() || stepIndex === null) return null;
  return {
    stepIndex,
    stepId: stringValue(readSnakeOrCamel(value, 'step_id', 'stepId')) ?? '',
    title,
    observationOutcome: nullableString(readSnakeOrCamel(value, 'observation_outcome', 'observationOutcome')),
    observationText: nullableString(readSnakeOrCamel(value, 'observation_text', 'observationText')),
    resolution: nullableString(value.resolution),
  };
}

function normalizeHandoffSupplement(value: unknown): UiHandoffSupplement | null {
  if (!isObject(value)) return null;
  return {
    impactScope: nullableString(readSnakeOrCamel(value, 'impact_scope', 'impactScope')),
    contact: nullableString(value.contact),
    expectedBy: nullableString(readSnakeOrCamel(value, 'expected_by', 'expectedBy')),
    notes: nullableString(value.notes),
    updatedAt: stringValue(readSnakeOrCamel(value, 'updated_at', 'updatedAt')) ?? '',
  };
}

export function normalizeHandoffDocument(value: unknown): UiHandoffDocument | null {
  if (!isObject(value)) return null;
  const problemDescription = stringValue(readSnakeOrCamel(value, 'problem_description', 'problemDescription'));
  const runId = stringValue(readSnakeOrCamel(value, 'run_id', 'runId'));
  const createdAt = stringValue(readSnakeOrCamel(value, 'created_at', 'createdAt'));
  const handoffId = stringValue(readSnakeOrCamel(value, 'handoff_id', 'handoffId'));
  if (!problemDescription?.trim() || !runId || !createdAt || !handoffId) return null;
  return {
    handoffId,
    threadId: nullableString(readSnakeOrCamel(value, 'thread_id', 'threadId')),
    runId,
    status: stringValue(value.status) ?? 'GENERATED',
    createdAt,
    problemDescription,
    impactObjects: arrayValue(readSnakeOrCamel(value, 'impact_objects', 'impactObjects')).flatMap((item) => {
      const text = stringValue(item);
      return text?.trim() ? [text] : [];
    }),
    confirmedFacts: arrayValue(readSnakeOrCamel(value, 'confirmed_facts', 'confirmedFacts')).flatMap((item) => {
      const fact = normalizeHandoffFact(item);
      return fact ? [fact] : [];
    }),
    stepsTaken: arrayValue(readSnakeOrCamel(value, 'steps_taken', 'stepsTaken')).flatMap((item) => {
      const step = normalizeHandoffStep(item);
      return step ? [step] : [];
    }),
    unknowns: arrayValue(value.unknowns).flatMap((item) => {
      const text = stringValue(item);
      return text?.trim() ? [text] : [];
    }),
    suggestedNextSteps: arrayValue(readSnakeOrCamel(value, 'suggested_next_steps', 'suggestedNextSteps')).flatMap((item) => {
      const text = stringValue(item);
      return text?.trim() ? [text] : [];
    }),
    userSupplement: normalizeHandoffSupplement(value.user_supplement ?? value.userSupplement),
  };
}

function normalizeHandoff(value: unknown): UiHandoff | null {
  if (!isObject(value)) return null;
  return {
    required: value.required === true,
    summary: nullableString(value.summary),
    document: normalizeHandoffDocument(value.document),
  };
}

function normalizeRunConfiguration(value: unknown): UiRunConfiguration | null {
  if (!isObject(value)) return null;
  const snapshotId = stringValue(
    readSnakeOrCamel(
      value,
      'configuration_snapshot_id',
      'configurationSnapshotId',
    ),
  );
  const versionId = stringValue(
    readSnakeOrCamel(
      value,
      'configuration_version_id',
      'configurationVersionId',
    ),
  );
  const draftValue = readSnakeOrCamel(
    value,
    'configuration_draft_revision',
    'configurationDraftRevision',
  );
  const draftRevision =
    numberValue(draftValue) ??
    (typeof draftValue === 'string' && /^\d+$/u.test(draftValue)
      ? Number(draftValue)
      : null);
  if (
    snapshotId === null &&
    versionId === null &&
    draftRevision === null &&
    value.preview !== true &&
    value.preview !== 'true'
  ) {
    return null;
  }
  return {
    snapshotId,
    versionId,
    draftRevision,
    preview: value.preview === true || value.preview === 'true',
  };
}

function normalizeTrace(value: unknown): UiTraceEntry[] {
  return arrayValue(value).flatMap((item) => {
    if (!isObject(item)) return [];
    const node = stringValue(item.node);
    const task = stringValue(item.task);
    const profile = stringValue(item.profile);
    const summary = stringValue(item.summary);
    if (!node || !task || !profile || summary === null) return [];
    return [
      {
        sequence: numberValue(item.sequence) ?? undefined,
        node,
        task,
        profile,
        status: stringValue(item.status) ?? 'completed',
        summary,
      },
    ];
  });
}

function normalizeThreadSummary(value: unknown): UiThreadSummary {
  if (!isObject(value)) {
    throw new UiApiError('历史会话数据格式无法识别。', {
      code: 'INVALID_RESPONSE',
    });
  }

  return {
    threadId: requiredString(
      readSnakeOrCamel(value, 'thread_id', 'threadId'),
      'thread_id',
    ),
    originalQuery: requiredString(
      readSnakeOrCamel(value, 'original_query', 'originalQuery'),
      'original_query',
    ),
    updatedAt:
      stringValue(readSnakeOrCamel(value, 'updated_at', 'updatedAt')) ?? '',
    status: stringValue(value.status) ?? 'ACTIVE',
    latestRunId: nullableString(
      readSnakeOrCamel(value, 'latest_run_id', 'latestRunId'),
    ),
  };
}

function normalizeTurn(value: unknown, fallbackThreadId: string): UiTurn {
  if (!isObject(value)) {
    throw new UiApiError('会话内容格式无法识别。', {
      code: 'INVALID_RESPONSE',
    });
  }

  const roleValue = stringValue(value.role)?.toLowerCase();
  const role: UiRole | null =
    roleValue === 'user' || roleValue === 'human'
      ? 'user'
      : roleValue === 'assistant' || roleValue === 'agent'
        ? 'assistant'
        : null;
  if (!role) {
    throw new UiApiError('会话内容中的角色无法识别。', {
      code: 'INVALID_RESPONSE',
    });
  }

  return {
    turnId:
      stringValue(readSnakeOrCamel(value, 'turn_id', 'turnId')) ??
      `${fallbackThreadId}-${numberValue(value.sequence)?.toString() ?? ''}`,
    threadId:
      stringValue(readSnakeOrCamel(value, 'thread_id', 'threadId')) ??
      fallbackThreadId,
    sequence: numberValue(value.sequence) ?? 0,
    role,
    content: requiredString(value.content, 'turn.content'),
    requestId:
      stringValue(readSnakeOrCamel(value, 'request_id', 'requestId')) ?? '',
    runId: stringValue(readSnakeOrCamel(value, 'run_id', 'runId')) ?? '',
    createdAt:
      stringValue(readSnakeOrCamel(value, 'created_at', 'createdAt')) ?? '',
  };
}

function unwrapThreads(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isObject(value) && Array.isArray(value.threads)) return value.threads;
  throw new UiApiError('历史会话返回的数据格式无法识别。', {
    code: 'INVALID_RESPONSE',
    endpoint: '/api/v1/threads',
  });
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  try {
    const headers = new Headers(init?.headers);
    headers.set('Accept', 'application/json');
    if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, {
      ...init,
      cache: 'no-store',
      headers,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const bodyRecord = isObject(body) ? body : {};
      const errorRecord = isObject(bodyRecord.error) ? bodyRecord.error : {};
      throw new UiApiError(
        stringValue(errorRecord.message) ??
          `OpsMind 请求失败（${response.status}）。`,
        {
          code: stringValue(errorRecord.code) ?? `HTTP_${response.status}`,
          requestId: nullableString(errorRecord.request_id),
          runId: nullableString(errorRecord.run_id),
          status: response.status,
          endpoint: path,
        },
      );
    }
    return body;
  } catch (error) {
    if (error instanceof UiApiError) throw error;
    throw new UiApiError('无法连接 OpsMind API，请确认服务已启动。', {
      code: 'API_UNAVAILABLE',
      endpoint: path,
    });
  }
}

export async function listThreads(
  signal?: AbortSignal,
): Promise<UiThreadSummary[]> {
  const payload = await requestJson('/api/v1/threads?limit=50', { signal });
  return unwrapThreads(payload).map(normalizeThreadSummary);
}

export function normalizeSimulatedWorkOrder(
  value: unknown,
): UiSimulatedWorkOrder | null {
  if (!isObject(value)) return null;
  const workOrderId = stringValue(
    readSnakeOrCamel(value, 'work_order_id', 'workOrderId'),
  )?.trim();
  const threadId = stringValue(
    readSnakeOrCamel(value, 'thread_id', 'threadId'),
  )?.trim();
  const handoffId = stringValue(
    readSnakeOrCamel(value, 'handoff_id', 'handoffId'),
  )?.trim();
  const status = stringValue(value.status)?.trim();
  if (!workOrderId || !threadId || !handoffId || !status) return null;
  return {
    workOrderId,
    threadId,
    handoffId,
    status,
    currentNode:
      stringValue(readSnakeOrCamel(value, 'current_node', 'currentNode')) ?? '',
    currentHandler:
      stringValue(
        readSnakeOrCamel(value, 'current_handler', 'currentHandler'),
      ) ?? '',
    problemSummary:
      stringValue(
        readSnakeOrCamel(value, 'problem_summary', 'problemSummary'),
      ) ?? '',
    impactObjects: arrayValue(
      readSnakeOrCamel(value, 'impact_objects', 'impactObjects'),
    ).flatMap((item) => {
      const text = stringValue(item)?.trim();
      return text ? [text] : [];
    }),
    createdAt:
      stringValue(readSnakeOrCamel(value, 'created_at', 'createdAt')) ?? '',
    updatedAt:
      stringValue(readSnakeOrCamel(value, 'updated_at', 'updatedAt')) ?? '',
  };
}

export async function getThreadDetail(
  threadId: string,
  signal?: AbortSignal,
): Promise<UiThreadDetail> {
  const payload = await requestJson(
    `/api/v1/threads/${encodeURIComponent(threadId)}`,
    { signal },
  );
  if (!isObject(payload) || !isObject(payload.thread)) {
    throw new UiApiError('会话详情数据格式无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/threads/:id',
    });
  }
  const thread = normalizeThreadSummary(payload.thread);
  return {
    thread: {
      ...thread,
      createdAt:
        stringValue(
          readSnakeOrCamel(payload.thread, 'created_at', 'createdAt'),
        ) ?? '',
      turnCount: numberValue(
        readSnakeOrCamel(payload.thread, 'turn_count', 'turnCount'),
      ),
    },
    turns: arrayValue(payload.turns).map((turn) =>
      normalizeTurn(turn, thread.threadId),
    ),
    troubleshooting: normalizeTroubleshooting(
      isObject(payload.checkpoint) ? payload.checkpoint.troubleshooting : null,
    ),
    handoff: normalizeHandoffDocument(
      isObject(payload.checkpoint) ? payload.checkpoint.handoff : null,
    ),
    workOrder: normalizeSimulatedWorkOrder(
      readSnakeOrCamel(payload, 'work_order', 'workOrder'),
    ),
  };
}

/** MVP2.1: 用户补充修订交接材料（只写 userSupplement，不触碰系统摘要）。 */
export async function updateHandoffSupplement(
  threadId: string,
  fields: {
    impactScope?: string | null;
    contact?: string | null;
    expectedBy?: string | null;
    notes?: string | null;
  },
): Promise<UiHandoffDocument> {
  const payload = await requestJson(
    `/api/v1/threads/${encodeURIComponent(threadId)}/handoff`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        impact_scope: fields.impactScope ?? null,
        contact: fields.contact ?? null,
        expected_by: fields.expectedBy ?? null,
        notes: fields.notes ?? null,
      }),
    },
  );
  if (!isObject(payload) || !isObject(payload.handoff)) {
    throw new UiApiError('交接材料更新结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/threads/:id/handoff',
    });
  }
  const document = normalizeHandoffDocument(payload.handoff);
  if (!document) {
    throw new UiApiError('交接材料更新结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/threads/:id/handoff',
    });
  }
  return document;
}

/** 人工二次确认后，基于当前会话交接材料幂等创建应用内模拟工单。 */
export async function createSimulatedWorkOrder(
  threadId: string,
  clientRequestId?: string,
): Promise<{ workOrder: UiSimulatedWorkOrder; created: boolean }> {
  const payload = await requestJson(
    `/api/v1/threads/${encodeURIComponent(threadId)}/work-order`,
    {
      method: 'POST',
      body: JSON.stringify({
        client_request_id: clientRequestId ?? null,
      }),
    },
  );
  if (!isObject(payload)) {
    throw new UiApiError('模拟工单创建结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/threads/:id/work-order',
    });
  }
  const workOrder = normalizeSimulatedWorkOrder(
    readSnakeOrCamel(payload, 'work_order', 'workOrder'),
  );
  if (!workOrder) {
    throw new UiApiError('模拟工单创建结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/threads/:id/work-order',
    });
  }
  return {
    workOrder,
    created: payload.created !== false,
  };
}

/** 演示控制：推进当前登录用户模拟工单的状态（仅允许白名单状态流转）。 */
export async function advanceSimulatedWorkOrder(
  workOrderId: string,
  status: SimulatedWorkOrderStatus,
): Promise<UiSimulatedWorkOrder> {
  const payload = await requestJson(
    `/api/v1/work-orders/${encodeURIComponent(workOrderId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
  );
  if (!isObject(payload)) {
    throw new UiApiError('模拟工单状态更新结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/work-orders/:id',
    });
  }
  const workOrder = normalizeSimulatedWorkOrder(
    readSnakeOrCamel(payload, 'work_order', 'workOrder'),
  );
  if (!workOrder) {
    throw new UiApiError('模拟工单状态更新结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/work-orders/:id',
    });
  }
  return workOrder;
}

/** One live progress signal emitted by the streaming chat endpoint. */
export interface UiProgressEvent {
  node: string;
  phase: 'started' | 'completed' | 'failed' | (string & {});
  detail?: string | null;
}

/** A rendered step in the pending-turn live progress list. */
export interface UiProgressStep {
  key: string;
  node: string;
  label: string;
  detail: string | null;
  status: 'active' | 'done' | 'failed';
}

export const NODE_PROGRESS_LABELS: Record<string, string> = {
  understand_request: '意图识别',
  decide_action: '规划下一步',
  select_tool: '选择查询工具',
  execute_tool: '调用工具查询',
  review_tool_result: '分析查询结果',
  generate_clarification: '组织追问',
  generate_response: '生成答复',
  generate_handoff: '生成交接材料',
  runtime_limit: '达到运行上限',
  close_conversation: '结束会话',
  sop_decide: '排查步骤决策',
  present_sop_update: '呈现排查进展',
};

export const TOOL_PROGRESS_LABELS: Record<string, string> = {
  incident_query: '事件查询',
  work_order_query: '工单查询',
  permission_query: '权限查询',
  knowledge_search: '知识库检索',
  log_query: '日志检索',
};

export const ACTION_PROGRESS_LABELS: Record<string, string> = {
  SEARCH: '决定调用工具查询',
  REPLY: '决定生成答复',
  ASK_USER: '决定追问澄清',
  TRANSFER_HUMAN: '决定转人工处理',
  END_CONVERSATION: '决定结束会话',
};

function progressDetailLabel(
  node: string,
  detail: string | null | undefined,
): string | null {
  if (!detail) return null;
  if (node === 'select_tool' || node === 'execute_tool')
    return TOOL_PROGRESS_LABELS[detail] ?? detail;
  if (node === 'decide_action') return ACTION_PROGRESS_LABELS[detail] ?? null;
  return null;
}

/**
 * Fold one streamed progress event into the visible step list.  A `started`
 * event appends an active step; `completed`/`failed` resolve the matching
 * active step.  Repeated loop nodes (decide/select/execute/review) produce
 * one entry per round so the list honestly mirrors the run.
 */
export function reduceProgressEvent(
  steps: readonly UiProgressStep[],
  event: UiProgressEvent,
): UiProgressStep[] {
  const label = NODE_PROGRESS_LABELS[event.node] ?? event.node;
  if (event.phase === 'started') {
    const occurrence =
      steps.filter((step) => step.node === event.node).length + 1;
    return [
      // Safety net: never leave two active steps visible at once.
      ...steps.map((step) =>
        step.status === 'active' ? { ...step, status: 'done' as const } : step,
      ),
      {
        key: `${event.node}#${occurrence}`,
        node: event.node,
        label,
        detail: null,
        status: 'active',
      },
    ];
  }
  const next = [...steps];
  for (let index = next.length - 1; index >= 0; index -= 1) {
    if (next[index].node === event.node && next[index].status === 'active') {
      next[index] = {
        ...next[index],
        status: event.phase === 'failed' ? 'failed' : 'done',
        detail:
          progressDetailLabel(event.node, event.detail) ?? next[index].detail,
      };
      return next;
    }
  }
  return next;
}

export interface SendChatOptions {
  signal?: AbortSignal;
  onProgress?: (event: UiProgressEvent) => void;
  runId?: string;
}

function normalizeChatResponsePayload(payload: unknown): UiChatResponse {
  if (!isObject(payload)) {
    throw new UiApiError('OpsMind 返回的对话结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/chat',
    });
  }
  return {
    requestId: requiredString(payload.request_id, 'request_id'),
    runId: requiredString(payload.run_id, 'run_id'),
    threadId: requiredString(payload.thread_id, 'thread_id'),
    status: stringValue(payload.status) ?? 'decision_ready',
    finalStatus: nullableString(payload.final_status),
    understanding: normalizeUnderstanding(payload.understanding),
    decision: normalizeDecision(payload.decision),
    trace: normalizeTrace(payload.trace),
    finalReply: nullableString(payload.final_reply),
    evidence: arrayValue(payload.evidence).map(normalizeEvidence),
    handoff: normalizeHandoff(payload.handoff),
    troubleshooting: normalizeTroubleshooting(payload.troubleshooting),
  };
}

function chatHttpError(body: unknown, status: number): UiApiError {
  const bodyRecord = isObject(body) ? body : {};
  const errorRecord = isObject(bodyRecord.error) ? bodyRecord.error : {};
  return new UiApiError(
    stringValue(errorRecord.message) ?? `OpsMind 请求失败（${status}）。`,
    {
      code: stringValue(errorRecord.code) ?? `HTTP_${status}`,
      requestId: nullableString(errorRecord.request_id),
      runId: nullableString(errorRecord.run_id),
      status,
      endpoint: '/api/v1/chat',
    },
  );
}

function chatStreamError(body: unknown): UiApiError {
  const bodyRecord = isObject(body) ? body : {};
  const errorRecord = isObject(bodyRecord.error) ? bodyRecord.error : {};
  return new UiApiError(
    stringValue(errorRecord.message) ?? 'OpsMind 运行未能完成。',
    {
      code: stringValue(errorRecord.code) ?? 'INTERNAL_SERVER_ERROR',
      requestId: nullableString(errorRecord.request_id),
      runId: nullableString(errorRecord.run_id),
      endpoint: '/api/v1/chat',
    },
  );
}

/** Parse the `text/event-stream` chat response into progress + final result. */
async function readChatEventStream(
  response: Response,
  onProgress?: (event: UiProgressEvent) => void,
): Promise<UiChatResponse> {
  if (!response.body) {
    throw new UiApiError('OpsMind 返回的对话结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/chat',
    });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let resultPayload: unknown = null;
  let errorPayload: unknown = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const rawEvent = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
      let event = 'message';
      let data = '';
      for (const line of rawEvent.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trimStart();
      }
      if (!data) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        throw new UiApiError('OpsMind 返回的对话结果无法识别。', {
          code: 'INVALID_RESPONSE',
          endpoint: '/api/v1/chat',
        });
      }
      if (event === 'progress') {
        if (isObject(parsed) && typeof parsed.node === 'string') {
          onProgress?.({
            node: parsed.node,
            phase: stringValue(parsed.phase) ?? 'started',
            detail: nullableString(parsed.detail),
          });
        }
      } else if (event === 'result') {
        resultPayload = parsed;
      } else if (event === 'error') {
        errorPayload = parsed;
      }
    }
  }
  if (errorPayload !== null) throw chatStreamError(errorPayload);
  if (resultPayload === null) {
    throw new UiApiError('OpsMind 返回的对话结果无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/chat',
    });
  }
  return normalizeChatResponsePayload(resultPayload);
}

export async function sendChat(
  message: string,
  threadId?: string,
  options: SendChatOptions = {},
): Promise<UiChatResponse> {
  const body: { message: string; thread_id?: string; run_id?: string } = { message };
  if (threadId) body.thread_id = threadId;
  if (options.runId) body.run_id = options.runId;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let polling = false;
  let seenProgress = 0;
  if (options.runId && options.onProgress) {
    pollTimer = setInterval(() => {
      if (polling) return;
      polling = true;
      void getRunDetail(options.runId!)
        .then((detail) => {
          for (const event of detail.progressEvents.slice(seenProgress)) {
            options.onProgress?.(event);
          }
          seenProgress = detail.progressEvents.length;
        })
        .catch(() => undefined)
        .finally(() => {
          polling = false;
        });
    }, 350);
  }
  let response: Response;
  try {
    response = await fetch('/api/v1/chat', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    if (pollTimer) clearInterval(pollTimer);
    if (error instanceof UiApiError) throw error;
    throw new UiApiError('无法连接 OpsMind API，请确认服务已启动。', {
      code: 'API_UNAVAILABLE',
      endpoint: '/api/v1/chat',
    });
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream')) {
    // Tolerant fallback for a non-streaming deployment of the endpoint.
    const payload = await response.json().catch(() => null);
    if (pollTimer) clearInterval(pollTimer);
    if (!response.ok) throw chatHttpError(payload, response.status);
    return normalizeChatResponsePayload(payload);
  }
  if (!response.ok) {
    if (pollTimer) clearInterval(pollTimer);
    const payload = await response.json().catch(() => null);
    throw chatHttpError(payload, response.status);
  }
  try {
    return await readChatEventStream(
      response,
      options.runId ? undefined : options.onProgress,
    );
  } finally {
    if (pollTimer) clearInterval(pollTimer);
  }
}

export function normalizeRunDetail(
  value: unknown,
  expectedRunId?: string,
): UiRunDetail {
  if (!isObject(value)) {
    throw new UiApiError('运行详情数据格式无法识别。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/runs/:id',
    });
  }

  const stepsValue = value.steps ?? value.trace;
  const payloadRunId = stringValue(value.run_id) ?? stringValue(value.runId);
  if (!payloadRunId) {
    throw new UiApiError('运行详情缺少 run_id。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/runs/:id',
    });
  }
  if (expectedRunId && payloadRunId !== expectedRunId) {
    throw new UiApiError('运行详情与当前请求的 run_id 不匹配。', {
      code: 'INVALID_RESPONSE',
      endpoint: '/api/v1/runs/:id',
    });
  }

  const knownKeys = new Set([
    'run_id',
    'runId',
    'thread_id',
    'threadId',
    'owner_user_id',
    'ownerUserId',
    'request_id',
    'requestId',
    'lifecycle_status',
    'lifecycleStatus',
    'agent_terminal_status',
    'agentTerminalStatus',
    'duration_ms',
    'durationMs',
    'input_message',
    'inputMessage',
    'final_reply',
    'finalReply',
    'understanding',
    'decision',
    'steps',
    'trace',
    'evidence',
    'handoff',
    'error_code',
    'errorCode',
    'started_at',
    'startedAt',
    'completed_at',
    'completedAt',
    'source_context',
    'sourceContext',
    'runtime_metadata',
    'runtimeMetadata',
    'preview',
    'progress',
  ]);

  const runtimeMetadata = readSnakeOrCamel(
    value,
    'runtime_metadata',
    'runtimeMetadata',
  );

  const progressEvents = arrayValue(value.progress).flatMap((event) =>
    isObject(event) && typeof event.node === 'string'
      ? [{
          node: event.node,
          phase: stringValue(event.phase) ?? 'started',
          detail: nullableString(event.detail),
        } satisfies UiProgressEvent]
      : [],
  );

  return {
    runId: payloadRunId,
    threadId: nullableString(readSnakeOrCamel(value, 'thread_id', 'threadId')),
    requestId: nullableString(
      readSnakeOrCamel(value, 'request_id', 'requestId'),
    ),
    lifecycleStatus: nullableString(
      readSnakeOrCamel(value, 'lifecycle_status', 'lifecycleStatus'),
    ),
    agentTerminalStatus: nullableString(
      readSnakeOrCamel(value, 'agent_terminal_status', 'agentTerminalStatus'),
    ),
    durationMs: numberValue(
      readSnakeOrCamel(value, 'duration_ms', 'durationMs'),
    ),
    inputMessage: nullableString(
      readSnakeOrCamel(value, 'input_message', 'inputMessage'),
    ),
    sourceContext: recordValue(
      readSnakeOrCamel(value, 'source_context', 'sourceContext'),
    ),
    finalReply: nullableString(
      readSnakeOrCamel(value, 'final_reply', 'finalReply'),
    ),
    understanding: isObject(value.understanding)
      ? normalizeUnderstanding(value.understanding)
      : null,
    decision: isObject(value.decision)
      ? normalizeDecision(value.decision)
      : null,
    trace: normalizeTrace(stepsValue),
    evidence: arrayValue(value.evidence).flatMap((item) => {
      try {
        return [normalizeEvidence(item)];
      } catch {
        return [];
      }
    }),
    handoff: normalizeHandoff(value.handoff),
    configuration: normalizeRunConfiguration(
      isObject(runtimeMetadata)
        ? {
            ...runtimeMetadata,
            ...(value.preview === undefined ? {} : { preview: value.preview }),
          }
        : value,
    ),
    errorCode: nullableString(
      readSnakeOrCamel(value, 'error_code', 'errorCode'),
    ),
    rawKeys: Object.keys(value),
    recognized: Object.keys(value).every((key) => knownKeys.has(key)),
    progressEvents,
  };
}

export async function getRunDetail(
  runId: string,
  signal?: AbortSignal,
): Promise<UiRunDetail> {
  const payload = await requestJson(
    `/api/v1/runs/${encodeURIComponent(runId)}`,
    { signal },
  );
  return normalizeRunDetail(payload, runId);
}

/**
 * A run is pending while its persisted lifecycle is still STARTED.  Missing
 * or unrecognized statuses are treated as terminal so a restore never polls
 * forever against an older API projection.
 */
export function isRunPending(
  detail: Pick<UiRunDetail, 'lifecycleStatus'>,
): boolean {
  return detail.lifecycleStatus?.trim().toUpperCase() === 'STARTED';
}

/** Replay persisted progress events into the visible pending-step list. */
export function foldProgressEvents(
  events: readonly UiProgressEvent[],
): UiProgressStep[] {
  let steps: UiProgressStep[] = [];
  for (const event of events) {
    steps = reduceProgressEvent(steps, event);
  }
  return steps;
}

export interface WatchRunProgressOptions {
  /** Progress events already replayed by the caller (avoids duplicates). */
  initialProgressCount?: number;
  intervalMs?: number;
  signal?: AbortSignal;
  onProgress?: (event: UiProgressEvent) => void;
  /** Fires on every successful poll, including the terminal one. */
  onUpdate?: (detail: UiRunDetail) => void;
  /** Fires once when the run leaves STARTED; polling stops afterwards. */
  onTerminal?: (detail: UiRunDetail) => void;
}

export interface RunProgressWatcher {
  stop: () => void;
}

/**
 * Poll one persisted run until it reaches a terminal lifecycle.  This is the
 * refresh-recovery counterpart of the sendChat live polling: after a reload
 * there is no SSE stream, so the in-progress run is resumed from persisted
 * progress and watched until the final state lands.  Poll failures are
 * swallowed like the live poller; only `stop()` ends the watch early.
 */
export function watchRunProgress(
  runId: string,
  options: WatchRunProgressOptions = {},
): RunProgressWatcher {
  const intervalMs = options.intervalMs ?? 1200;
  let stopped = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let seenProgress = Math.max(0, options.initialProgressCount ?? 0);

  const stop = () => {
    stopped = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick();
    }, intervalMs);
  };

  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const detail = await getRunDetail(runId, options.signal);
      if (stopped) return;
      for (const event of detail.progressEvents.slice(seenProgress)) {
        options.onProgress?.(event);
      }
      seenProgress = Math.max(seenProgress, detail.progressEvents.length);
      options.onUpdate?.(detail);
      if (!isRunPending(detail)) {
        options.onTerminal?.(detail);
        stop();
        return;
      }
    } catch {
      // Mirror the live poller: transient poll failures just skip a beat.
    } finally {
      inFlight = false;
    }
    schedule();
  };

  options.signal?.addEventListener('abort', stop, { once: true });
  schedule();
  return { stop };
}
