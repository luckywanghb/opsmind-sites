/**
 * Browser client for the owner-only MVP1.1 configuration surface.
 *
 * The request and response shapes are deliberately kept in lockstep with
 * lib/config/contracts.ts.  This module does not invent defaults or turn an
 * invalid response into a successful state: malformed JSON is surfaced as a
 * UiApiError so the settings page can keep the last known draft visible.
 */

import {
  CONFIG_CONTRACT_VERSION,
  CONFIG_MODEL_PROFILES,
  CONFIG_MODEL_TASKS,
  DEEPSEEK_MODEL_IDS,
  FEEDBACK_CLASSIFICATIONS,
  type ConfigActionRequest,
  type ConfigActionResponse,
  type ConfigDraftWriteRequest,
  type ConfigDraftWriteResponse,
  type ConfigKnowledgeDocument,
  type ConfigKnowledgeDocumentInput,
  type ConfigModelRoutes,
  type ConfigPreviewRequest,
  type ConfigPreviewResponse,
  type ConfigReadResponse,
  type ConfigSnapshot,
  type ConfigVersionResponse,
  type ConfigVersionSummary,
  type FeedbackCreateRequest,
  type FeedbackListResponse,
  type FeedbackRecord,
  type FeedbackResponse,
  type FeedbackUpdateRequest,
  type DeepSeekModelId,
  type FeedbackClassification,
} from '@/lib/config/contracts';
import { UiApiError } from '@/lib/ui-api';

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new UiApiError(`配置返回的数据缺少 ${field}。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return value;
}

function nullableString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new UiApiError(`配置返回的 ${field} 无法识别。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return value;
}

function integer(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new UiApiError(`配置返回的 ${field} 无法识别。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return value;
}

function booleanValue(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new UiApiError(`配置返回的 ${field} 无法识别。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return value;
}

function object(value: unknown, field: string): JsonObject {
  if (!isObject(value)) {
    throw new UiApiError(`配置返回的 ${field} 无法识别。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return value;
}

function array(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new UiApiError(`配置返回的 ${field} 无法识别。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return value;
}

function oneOf<T extends string>(
  value: unknown,
  values: readonly T[],
  field: string,
): T {
  if (typeof value !== 'string' || !values.includes(value as T)) {
    throw new UiApiError(`配置返回的 ${field} 不在允许范围内。`, {
      code: 'INVALID_RESPONSE',
    });
  }
  return value as T;
}

function contractVersion(value: unknown): void {
  if (value !== CONFIG_CONTRACT_VERSION) {
    throw new UiApiError('配置接口版本不兼容，无法安全展示设置。', {
      code: 'CONFIG_CONTRACT_UNSUPPORTED',
    });
  }
}

function parseSnapshotDocument(
  value: unknown,
  index: number,
): ConfigKnowledgeDocument {
  const record = object(value, `knowledgeDocuments[${index}]`);
  return {
    documentId: requiredString(
      record.documentId,
      `knowledgeDocuments[${index}].documentId`,
    ),
    title: requiredString(record.title, `knowledgeDocuments[${index}].title`),
    systemId: requiredString(
      record.systemId,
      `knowledgeDocuments[${index}].systemId`,
    ),
    documentType: requiredString(
      record.documentType,
      `knowledgeDocuments[${index}].documentType`,
    ),
    version: requiredString(
      record.version,
      `knowledgeDocuments[${index}].version`,
    ),
    updatedAt: requiredString(
      record.updatedAt,
      `knowledgeDocuments[${index}].updatedAt`,
    ),
    status: oneOf(
      record.status,
      ['ACTIVE', 'RETIRED'] as const,
      `knowledgeDocuments[${index}].status`,
    ),
    content:
      typeof record.content === 'string'
        ? record.content
        : (() => {
            throw new UiApiError(
              `配置返回的 knowledgeDocuments[${index}].content 无法识别。`,
              {
                code: 'INVALID_RESPONSE',
              },
            );
          })(),
  };
}

function parseDocumentInput(
  value: unknown,
  index: number,
): ConfigKnowledgeDocumentInput {
  const record = object(value, `knowledgeDocuments[${index}]`);
  const documentId =
    record.documentId === undefined
      ? undefined
      : requiredString(
          record.documentId,
          `knowledgeDocuments[${index}].documentId`,
        );
  const status =
    record.status === undefined
      ? undefined
      : oneOf(
          record.status,
          ['ACTIVE', 'RETIRED'] as const,
          `knowledgeDocuments[${index}].status`,
        );
  return {
    ...(documentId ? { documentId } : {}),
    title: requiredString(record.title, `knowledgeDocuments[${index}].title`),
    systemId: requiredString(
      record.systemId,
      `knowledgeDocuments[${index}].systemId`,
    ),
    documentType: requiredString(
      record.documentType,
      `knowledgeDocuments[${index}].documentType`,
    ),
    version: requiredString(
      record.version,
      `knowledgeDocuments[${index}].version`,
    ),
    ...(record.updatedAt !== undefined
      ? {
          updatedAt: requiredString(
            record.updatedAt,
            `knowledgeDocuments[${index}].updatedAt`,
          ),
        }
      : {}),
    ...(status ? { status } : {}),
    content:
      typeof record.content === 'string'
        ? record.content
        : (() => {
            throw new UiApiError(
              `配置返回的 knowledgeDocuments[${index}].content 无法识别。`,
              {
                code: 'INVALID_RESPONSE',
              },
            );
          })(),
  };
}

function parsePrompts(value: unknown): ConfigSnapshot['prompts'] {
  const record = object(value, 'prompts');
  const result = {} as ConfigSnapshot['prompts'];
  for (const task of CONFIG_MODEL_TASKS) {
    result[task] = requiredString(record[task], `prompts.${task}`);
  }
  return result;
}

function parseRoutes(value: unknown): ConfigModelRoutes {
  const record = object(value, 'routes');
  const result = {} as ConfigModelRoutes;
  for (const profile of CONFIG_MODEL_PROFILES) {
    const route = object(record[profile], `routes.${profile}`);
    result[profile] = {
      profile: oneOf(
        route.profile,
        CONFIG_MODEL_PROFILES,
        `routes.${profile}.profile`,
      ),
      provider:
        route.provider === 'deepseek'
          ? 'deepseek'
          : (() => {
              throw new UiApiError(
                `配置返回的 routes.${profile}.provider 不在允许范围内。`,
                {
                  code: 'INVALID_RESPONSE',
                },
              );
            })(),
      model: oneOf(route.model, DEEPSEEK_MODEL_IDS, `routes.${profile}.model`),
    };
  }
  return result;
}

function parseDraftContent(value: unknown): {
  knowledgeDocuments: ConfigKnowledgeDocumentInput[];
  prompts: ConfigSnapshot['prompts'];
  routes: ConfigModelRoutes;
} {
  const record = object(value, 'draft');
  return {
    knowledgeDocuments: array(
      record.knowledgeDocuments,
      'knowledgeDocuments',
    ).map(parseDocumentInput),
    prompts: parsePrompts(record.prompts),
    routes: parseRoutes(record.routes),
  };
}

function parseDraft(value: unknown): ConfigReadResponse['draft'] {
  const record = object(value, 'draft');
  const content = parseDraftContent(record);
  return {
    ...content,
    revision: integer(record.revision, 'draft.revision'),
    updatedAt: nullableString(record.updatedAt, 'draft.updatedAt'),
  };
}

function parseSnapshot(value: unknown): ConfigSnapshot {
  const record = object(value, 'snapshot');
  const content = parseDraftContent(record);
  const knowledgeDocuments = array(
    record.knowledgeDocuments,
    'knowledgeDocuments',
  ).map(parseSnapshotDocument);
  const schemaVersion = integer(record.schemaVersion, 'snapshot.schemaVersion');
  if (schemaVersion !== 1) {
    throw new UiApiError('配置快照 schema 版本不兼容，无法安全展示设置。', {
      code: 'CONFIG_SCHEMA_UNSUPPORTED',
    });
  }
  return {
    ...content,
    knowledgeDocuments,
    snapshotId: requiredString(record.snapshotId, 'snapshot.snapshotId'),
    versionId: requiredString(record.versionId, 'snapshot.versionId'),
    schemaVersion: 1,
    createdAt: requiredString(record.createdAt, 'snapshot.createdAt'),
    publishedAt: requiredString(record.publishedAt, 'snapshot.publishedAt'),
    restoredFromVersionId: nullableString(
      record.restoredFromVersionId,
      'snapshot.restoredFromVersionId',
    ),
  };
}

function parseVersionSummary(
  value: unknown,
  index: number,
): ConfigVersionSummary {
  const record = object(value, `versions[${index}]`);
  return {
    versionId: requiredString(record.versionId, `versions[${index}].versionId`),
    snapshotId: requiredString(
      record.snapshotId,
      `versions[${index}].snapshotId`,
    ),
    schemaVersion: integer(
      record.schemaVersion,
      `versions[${index}].schemaVersion`,
    ) as 1,
    createdAt: requiredString(record.createdAt, `versions[${index}].createdAt`),
    publishedAt: requiredString(
      record.publishedAt,
      `versions[${index}].publishedAt`,
    ),
    restoredFromVersionId: nullableString(
      record.restoredFromVersionId,
      `versions[${index}].restoredFromVersionId`,
    ),
    isActive: booleanValue(record.isActive, `versions[${index}].isActive`),
  };
}

function parseConfigRead(value: unknown): ConfigReadResponse {
  const record = object(value, 'config');
  contractVersion(record.contractVersion);
  const allowedModels = array(record.allowedModels, 'allowedModels').map(
    (model, index) =>
      oneOf(model, DEEPSEEK_MODEL_IDS, `allowedModels[${index}]`),
  );
  const versions = array(record.versions, 'versions').map(parseVersionSummary);
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    active: parseSnapshot(record.active),
    draft: parseDraft(record.draft),
    versions,
    allowedModels,
  };
}

function parseActionResponse(value: unknown): ConfigActionResponse {
  const record = object(value, 'config action');
  contractVersion(record.contractVersion);
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    active: parseSnapshot(record.active),
    draft: parseDraft(record.draft),
    versions: array(record.versions, 'versions').map(parseVersionSummary),
  };
}

function parsePreview(value: unknown): ConfigPreviewResponse {
  const record = object(value, 'preview');
  contractVersion(record.contractVersion);
  if (record.preview !== true) {
    throw new UiApiError('试验接口没有返回 preview 标记。', {
      code: 'INVALID_RESPONSE',
    });
  }
  const configuration = object(record.configuration, 'preview.configuration');
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    preview: true,
    runId: requiredString(record.runId, 'preview.runId'),
    threadId: requiredString(record.threadId, 'preview.threadId'),
    configuration: {
      snapshotId: requiredString(
        configuration.snapshotId,
        'preview.configuration.snapshotId',
      ),
      versionId: requiredString(
        configuration.versionId,
        'preview.configuration.versionId',
      ),
      draftRevision:
        configuration.draftRevision === null
          ? null
          : integer(
              configuration.draftRevision,
              'preview.configuration.draftRevision',
            ),
    },
    result: object(record.result, 'preview.result'),
  };
}

function parseFeedback(value: unknown): FeedbackRecord {
  const record = object(value, 'feedback');
  return {
    feedbackId: requiredString(record.feedbackId, 'feedback.feedbackId'),
    runId: requiredString(record.runId, 'feedback.runId'),
    ...(record.ownerUserId === undefined
      ? {}
      : {
          ownerUserId: requiredString(
            record.ownerUserId,
            'feedback.ownerUserId',
          ),
        }),
    classification: oneOf(
      record.classification,
      FEEDBACK_CLASSIFICATIONS,
      'feedback.classification',
    ),
    expectedResult: requiredString(
      record.expectedResult,
      'feedback.expectedResult',
    ),
    note: nullableString(record.note, 'feedback.note'),
    createdAt: requiredString(record.createdAt, 'feedback.createdAt'),
    updatedAt: requiredString(record.updatedAt, 'feedback.updatedAt'),
  };
}

function parseFeedbackList(value: unknown): FeedbackListResponse {
  const record = object(value, 'feedback list');
  contractVersion(record.contractVersion);
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    feedback: array(record.feedback, 'feedback').map(parseFeedback),
  };
}

function parseFeedbackResponse(value: unknown): FeedbackResponse {
  const record = object(value, 'feedback response');
  contractVersion(record.contractVersion);
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    feedback: parseFeedback(record.feedback),
  };
}

function parseVersionResponse(value: unknown): ConfigVersionResponse {
  const record = object(value, 'config version');
  contractVersion(record.contractVersion);
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    version: parseSnapshot(record.version),
  };
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  try {
    const headers = new Headers(init?.headers);
    headers.set('Accept', 'application/json');
    if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, { ...init, cache: 'no-store', headers });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const bodyRecord = isObject(body) ? body : {};
      const errorRecord = isObject(bodyRecord.error) ? bodyRecord.error : {};
      throw new UiApiError(
        typeof errorRecord.message === 'string'
          ? errorRecord.message
          : `OpsMind 请求失败（${response.status}）。`,
        {
          code:
            typeof errorRecord.code === 'string'
              ? errorRecord.code
              : `HTTP_${response.status}`,
          requestId:
            typeof errorRecord.request_id === 'string'
              ? errorRecord.request_id
              : null,
          runId:
            typeof errorRecord.run_id === 'string' ? errorRecord.run_id : null,
          status: response.status,
          endpoint: path,
        },
      );
    }
    return body;
  } catch (error) {
    if (error instanceof UiApiError) throw error;
    throw new UiApiError('无法连接 OpsMind 配置接口，请确认服务已启动。', {
      code: 'API_UNAVAILABLE',
      endpoint: path,
    });
  }
}

function jsonBody(value: unknown): RequestInit {
  return { method: 'POST', body: JSON.stringify(value) };
}

export async function getConfig(
  signal?: AbortSignal,
): Promise<ConfigReadResponse> {
  return parseConfigRead(await requestJson('/api/v1/config', { signal }));
}

export async function getConfigVersion(
  versionId: string,
  signal?: AbortSignal,
): Promise<ConfigVersionResponse> {
  if (!versionId.trim())
    throw new UiApiError('versionId 不能为空。', {
      code: 'REQUEST_VALIDATION_FAILED',
    });
  return parseVersionResponse(
    await requestJson(
      `/api/v1/config/versions/${encodeURIComponent(versionId)}`,
      { signal },
    ),
  );
}

export async function saveConfigDraft(
  payload: ConfigDraftWriteRequest,
  signal?: AbortSignal,
): Promise<ConfigDraftWriteResponse> {
  const value = await requestJson('/api/v1/config', {
    method: 'PUT',
    body: JSON.stringify(payload),
    signal,
  });
  const record = object(value, 'draft response');
  contractVersion(record.contractVersion);
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    draft: parseDraft(record.draft),
  };
}

export async function applyConfigAction(
  payload: ConfigActionRequest,
  signal?: AbortSignal,
): Promise<ConfigActionResponse> {
  return parseActionResponse(
    await requestJson('/api/v1/config', { ...jsonBody(payload), signal }),
  );
}

export async function runConfigPreview(
  payload: ConfigPreviewRequest,
  signal?: AbortSignal,
): Promise<ConfigPreviewResponse> {
  return parsePreview(
    await requestJson('/api/v1/config/preview', {
      ...jsonBody(payload),
      signal,
    }),
  );
}

export async function listFeedback(
  signal?: AbortSignal,
): Promise<FeedbackListResponse> {
  return parseFeedbackList(await requestJson('/api/v1/feedback', { signal }));
}

export async function createFeedback(
  payload: FeedbackCreateRequest,
  signal?: AbortSignal,
): Promise<FeedbackResponse> {
  return parseFeedbackResponse(
    await requestJson('/api/v1/feedback', { ...jsonBody(payload), signal }),
  );
}

export async function updateFeedback(
  feedbackId: string,
  payload: FeedbackUpdateRequest,
  signal?: AbortSignal,
): Promise<FeedbackResponse> {
  if (!feedbackId.trim())
    throw new UiApiError('feedbackId 不能为空。', {
      code: 'REQUEST_VALIDATION_FAILED',
    });
  return parseFeedbackResponse(
    await requestJson(`/api/v1/feedback/${encodeURIComponent(feedbackId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      signal,
    }),
  );
}

export {
  CONFIG_MODEL_PROFILES,
  CONFIG_MODEL_TASKS,
  DEEPSEEK_MODEL_IDS,
  FEEDBACK_CLASSIFICATIONS,
};
export type { DeepSeekModelId, FeedbackClassification };
