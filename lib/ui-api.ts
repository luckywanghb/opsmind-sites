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
}

export interface UiThreadDetail {
  thread: UiThreadSummary & {
    createdAt: string;
    turnCount: number | null;
  };
  turns: UiTurn[];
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

function normalizeHandoff(value: unknown): UiHandoff | null {
  if (!isObject(value)) return null;
  return {
    required: value.required === true,
    summary: nullableString(value.summary),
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
  };
}

export async function sendChat(
  message: string,
  threadId?: string,
  signal?: AbortSignal,
): Promise<UiChatResponse> {
  const body: { message: string; thread_id?: string } = { message };
  if (threadId) body.thread_id = threadId;
  const payload = await requestJson('/api/v1/chat', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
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
  };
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
  ]);

  const runtimeMetadata = readSnakeOrCamel(
    value,
    'runtime_metadata',
    'runtimeMetadata',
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
