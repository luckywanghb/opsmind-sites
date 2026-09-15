import {
  MAX_MESSAGE_LENGTH,
  MAX_SOURCE_CONTEXT_LENGTH,
  MAX_THREAD_ID_LENGTH,
  finiteObject,
  isRecord,
  boundedText,
  type JsonObject,
  type OwnerIdentity,
} from '@/lib/agent/types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly runId: string | null;

  constructor(status: number, code: string, message: string, runId: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.runId = runId;
  }
}

export function newRequestId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function newRunId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `run-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function newThreadId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `thread-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export interface ChatInput {
  message: string;
  threadId: string | null;
  runId: string | null;
  sourceContext: JsonObject;
}

function isBlankOrFormatOnly(value: string): boolean {
  return !Array.from(value).some((character) => !/\s/u.test(character) && !/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(character));
}

export async function parseChatInput(request: Request): Promise<ChatInput> {
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const bytes = Number(contentLength);
    if (Number.isFinite(bytes) && bytes > MAX_MESSAGE_LENGTH + MAX_SOURCE_CONTEXT_LENGTH * 8_000) {
      throw new ApiError(422, 'REQUEST_BODY_TOO_LARGE', '请求体超过允许大小。');
    }
  }
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求格式无法识别。');
  }
  if (!isRecord(payload)) throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求必须是 JSON 对象。');
  const allowed = new Set(['message', 'thread_id', 'run_id', 'source_context']);
  if (Object.keys(payload).some((key) => !allowed.has(key))) throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求包含不支持的字段。');
  if (typeof payload.message !== 'string' || payload.message.length < 1 || payload.message.length > MAX_MESSAGE_LENGTH || isBlankOrFormatOnly(payload.message)) {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'message 必须是非空文本。');
  }
  if (payload.thread_id !== undefined && payload.thread_id !== null && (typeof payload.thread_id !== 'string' || payload.thread_id.length < 1 || payload.thread_id.length > MAX_THREAD_ID_LENGTH || !payload.thread_id.trim())) {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'thread_id 无效。');
  }
  if (payload.run_id !== undefined && payload.run_id !== null && (typeof payload.run_id !== 'string' || payload.run_id.length < 1 || payload.run_id.length > MAX_THREAD_ID_LENGTH || !payload.run_id.trim())) {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'run_id 无效。');
  }
  let sourceContext: JsonObject;
  try {
    sourceContext = payload.source_context === undefined ? {} : finiteObject(payload.source_context, 'source_context');
  } catch {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'source_context 必须是有限 JSON 对象。');
  }
  return {
    message: payload.message,
    threadId: payload.thread_id === undefined || payload.thread_id === null ? null : payload.thread_id,
    runId: payload.run_id === undefined || payload.run_id === null ? null : payload.run_id,
    sourceContext,
  };
}

export function parseLimit(request: Request, defaultLimit = 50): number {
  const value = new URL(request.url).searchParams.get('limit');
  if (value === null || value === '') return defaultLimit;
  if (!/^[0-9]+$/u.test(value)) throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'limit 无效。');
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'limit 必须介于 1 和 100 之间。');
  }
  return limit;
}

export function parsePathId(value: string, field: string, maxLength = MAX_THREAD_ID_LENGTH): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', `${field} 无效。`);
  }
  if (!decoded.trim() || decoded.length > maxLength) throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', `${field} 无效。`);
  return decoded;
}

export function effectiveSourceContext(input: JsonObject, owner: OwnerIdentity): {
  sourceContext: JsonObject;
  siteId: string | null;
} {
  const sourceContext: JsonObject = {
    user_id: owner.userId,
  };
  if (typeof input.channel === 'string') sourceContext.channel = boundedText(input.channel, MAX_SOURCE_CONTEXT_LENGTH, 'source_context.channel');
  const siteIdValue = input.site_id;
  if (siteIdValue !== undefined && siteIdValue !== null) sourceContext.site_id = boundedText(siteIdValue, MAX_SOURCE_CONTEXT_LENGTH, 'source_context.site_id');
  return {
    sourceContext,
    siteId: typeof sourceContext.site_id === 'string' ? sourceContext.site_id : null,
  };
}

export function jsonResponse(body: unknown, status: number, requestId: string, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('x-request-id', requestId);
  return new Response(JSON.stringify(body), { status, headers });
}

export function successResponse(body: unknown, requestId: string, status = 200): Response {
  return jsonResponse(body, status, requestId);
}

export function errorInfo(error: unknown, requestId: string): { status: number; body: JsonObject } {
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown; runId?: unknown };
  const code = typeof candidate.code === 'string' ? candidate.code : 'INTERNAL_SERVER_ERROR';
  const inferredStatus = code === 'OWNER_AUTHENTICATION_REQUIRED'
    ? 401
    : code === 'RUN_NOT_FOUND' || code === 'CONVERSATION_NOT_FOUND'
      ? 404
      : code === 'CONVERSATION_CONFLICT' || code === 'CONVERSATION_IDENTITY_CONFLICT'
        ? 409
        : code === 'REQUEST_VALIDATION_FAILED' || code === 'REQUEST_BODY_TOO_LARGE'
          ? 422
          : code.startsWith('MODEL_')
            ? 502
            : code === 'RUN_PERSISTENCE_UNAVAILABLE' || code.startsWith('CONVERSATION_') || code.startsWith('RUN_')
              ? 503
              : 500;
  const status = typeof candidate.status === 'number' && candidate.status >= 400 && candidate.status <= 599 ? candidate.status : inferredStatus;
  const message = status >= 500 ? (code === 'MODEL_INVOCATION_FAILED' ? '模型服务暂不可用。' : code === 'MODEL_STRUCTURED_OUTPUT_INVALID' ? '模型返回格式无法验证。' : 'OpsMind 服务暂不可用。') : typeof candidate.message === 'string' ? candidate.message : '请求无法完成。';
  const runId = typeof candidate.runId === 'string' ? candidate.runId : null;
  return { status, body: { error: { code, message, request_id: requestId, ...(runId ? { run_id: runId } : {}) } } };
}

/**
 * Emit a sanitized, single-line error record into the worker log pipeline so
 * a production failure can be traced by request ID. Only the public error
 * code, HTTP status and run correlation are logged; provider messages and
 * other free-form error text must never reach logs unredacted.
 */
export function logApiFailure(requestId: string, error: unknown, status: number): void {
  if (status < 500) return;
  const candidate = error as { code?: unknown; runId?: unknown };
  console.error(JSON.stringify({
    opsmind_event: 'api_failure',
    request_id: requestId,
    status,
    code: typeof candidate.code === 'string' ? candidate.code : 'INTERNAL_SERVER_ERROR',
    ...(typeof candidate.runId === 'string' ? { run_id: candidate.runId } : {}),
  }));
}

export function errorResponse(error: unknown, requestId: string): Response {
  const { status, body } = errorInfo(error, requestId);
  logApiFailure(requestId, error, status);
  return jsonResponse(body, status, requestId);
}

export function notFoundResponse(requestId: string, code: 'RUN_NOT_FOUND' | 'CONVERSATION_NOT_FOUND'): Response {
  return jsonResponse({ error: { code, message: code === 'RUN_NOT_FOUND' ? '运行记录不存在。' : '会话不存在。', request_id: requestId } }, 404, requestId);
}
