import {
  CONFIG_MODEL_PROFILES,
  CONFIG_MODEL_TASKS,
  CONFIG_SNAPSHOT_SCHEMA_VERSION,
  DEEPSEEK_ACTIVE_MODEL_ID,
  DEEPSEEK_MODEL_IDS,
  FEEDBACK_CLASSIFICATIONS,
  type ConfigDraft,
  type ConfigDraftContent,
  type ConfigKnowledgeDocument,
  type ConfigKnowledgeDocuments,
  type ConfigModelRoute,
  type ConfigModelRoutes,
  type ConfigPromptMap,
  type ConfigSnapshot,
  type DeepSeekModelId,
  type FeedbackClassification,
} from '@/lib/config/contracts';
import { isRecord } from '@/lib/agent/types';
import { ConfigValidationError } from './errors';

const MAX_DOCUMENTS = 100;
const MAX_DOCUMENT_ID = 128;
const MAX_DOCUMENT_TITLE = 512;
const MAX_DOCUMENT_FIELD = 256;
const MAX_DOCUMENT_CONTENT = 64 * 1024;
const MAX_PROMPT_LENGTH = 8 * 1024;
const MAX_CONFIG_BYTES = 512 * 1024;
const MAX_NOTE_LENGTH = 4 * 1024;
const MAX_EXPECTED_RESULT_LENGTH = 8 * 1024;

function object(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) throw new ConfigValidationError(`${field} must be an object`);
  return value;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], field: string): void {
  const allowed = new Set(keys);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new ConfigValidationError(`${field} contains an unsupported field`);
  }
}

function text(value: unknown, field: string, max: number, allowBlank = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowBlank && !value.trim())) {
    throw new ConfigValidationError(`${field} is invalid`);
  }
  if (value.includes('\u0000')) throw new ConfigValidationError(`${field} contains an invalid character`);
  return value;
}

function markdownText(value: unknown, field: string): string {
  const raw = text(value, field, MAX_DOCUMENT_CONTENT);
  // Normalize line endings and discard non-printing control characters. Keep
  // Markdown syntax and HTML text as data; the UI owns escaped rendering.
  return Array.from(raw.replace(/\r\n?/g, '\n')).filter((character) => {
    const point = character.codePointAt(0) ?? 0;
    return point === 9 || point === 10 || point >= 32;
  }).join('');
}

function numberValue(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigValidationError(`${field} is invalid`);
  }
  return value;
}

function id(): string {
  const cryptoApi = globalThis.crypto as Crypto & { randomUUID?: () => string };
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  return `cfg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function documentId(value: unknown, field: string): string {
  const result = text(value, field, MAX_DOCUMENT_ID).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(result)) {
    throw new ConfigValidationError(`${field} is invalid`);
  }
  return result;
}

function canonicalDocument(value: unknown, index: number): ConfigKnowledgeDocument {
  const record = object(value, `knowledgeDocuments[${index}]`);
  exactKeys(record, ['documentId', 'title', 'systemId', 'documentType', 'version', 'updatedAt', 'status', 'content'], `knowledgeDocuments[${index}]`);
  const status = record.status === undefined ? 'ACTIVE' : record.status;
  if (status !== 'ACTIVE' && status !== 'RETIRED') throw new ConfigValidationError(`knowledgeDocuments[${index}].status is invalid`);
  return {
    documentId: record.documentId === undefined ? `doc-${id()}` : documentId(record.documentId, `knowledgeDocuments[${index}].documentId`),
    title: text(record.title, `knowledgeDocuments[${index}].title`, MAX_DOCUMENT_TITLE),
    systemId: text(record.systemId, `knowledgeDocuments[${index}].systemId`, MAX_DOCUMENT_FIELD),
    documentType: text(record.documentType, `knowledgeDocuments[${index}].documentType`, MAX_DOCUMENT_FIELD),
    version: text(record.version, `knowledgeDocuments[${index}].version`, MAX_DOCUMENT_FIELD),
    updatedAt: record.updatedAt === undefined ? new Date().toISOString().slice(0, 10) : text(record.updatedAt, `knowledgeDocuments[${index}].updatedAt`, MAX_DOCUMENT_FIELD),
    status,
    content: markdownText(record.content, `knowledgeDocuments[${index}].content`),
  };
}

function canonicalPrompts(value: unknown): ConfigPromptMap {
  const record = object(value, 'prompts');
  exactKeys(record, CONFIG_MODEL_TASKS, 'prompts');
  const prompts = {} as ConfigPromptMap;
  for (const task of CONFIG_MODEL_TASKS) prompts[task] = text(record[task], `prompts.${task}`, MAX_PROMPT_LENGTH);
  return prompts;
}

function canonicalRoute(value: unknown, profile: (typeof CONFIG_MODEL_PROFILES)[number]): ConfigModelRoute {
  const record = object(value, `routes.${profile}`);
  exactKeys(record, ['profile', 'provider', 'model'], `routes.${profile}`);
  if (record.profile !== profile || record.provider !== 'deepseek') throw new ConfigValidationError(`routes.${profile} is invalid`);
  if (typeof record.model !== 'string' || !DEEPSEEK_MODEL_IDS.includes(record.model as DeepSeekModelId)) {
    throw new ConfigValidationError(`routes.${profile}.model is not allowlisted`);
  }
  return { profile, provider: 'deepseek', model: record.model as DeepSeekModelId };
}

function canonicalRoutes(value: unknown): ConfigModelRoutes {
  const record = object(value, 'routes');
  exactKeys(record, CONFIG_MODEL_PROFILES, 'routes');
  return Object.fromEntries(CONFIG_MODEL_PROFILES.map((profile) => [profile, canonicalRoute(record[profile], profile)])) as ConfigModelRoutes;
}

export function canonicalDraftContent(value: unknown): ConfigDraftContent {
  const record = object(value, 'configuration');
  exactKeys(record, ['knowledgeDocuments', 'prompts', 'routes'], 'configuration');
  if (!Array.isArray(record.knowledgeDocuments) || record.knowledgeDocuments.length > MAX_DOCUMENTS) {
    throw new ConfigValidationError('knowledgeDocuments is invalid');
  }
  const knowledgeDocuments = record.knowledgeDocuments.map(canonicalDocument);
  if (new Set(knowledgeDocuments.map((document) => document.documentId)).size !== knowledgeDocuments.length) {
    throw new ConfigValidationError('knowledgeDocuments contains duplicate documentId');
  }
  const content: ConfigDraftContent = {
    knowledgeDocuments,
    prompts: canonicalPrompts(record.prompts),
    routes: canonicalRoutes(record.routes),
  };
  if (new TextEncoder().encode(JSON.stringify(content)).byteLength > MAX_CONFIG_BYTES) {
    throw new ConfigValidationError('configuration exceeds its size budget');
  }
  return content;
}

export function canonicalDraft(value: unknown): ConfigDraft {
  const record = object(value, 'draft');
  exactKeys(record, ['revision', 'updatedAt', 'knowledgeDocuments', 'prompts', 'routes'], 'draft');
  const content = canonicalDraftContent({
    knowledgeDocuments: record.knowledgeDocuments,
    prompts: record.prompts,
    routes: record.routes,
  });
  return {
    ...content,
    knowledgeDocuments: content.knowledgeDocuments as ConfigKnowledgeDocuments,
    revision: numberValue(record.revision, 'draft.revision', 0, Number.MAX_SAFE_INTEGER),
    updatedAt: record.updatedAt === null ? null : text(record.updatedAt, 'draft.updatedAt', 128),
  };
}

export function canonicalSnapshot(value: unknown): ConfigSnapshot {
  const record = object(value, 'snapshot');
  exactKeys(record, ['snapshotId', 'versionId', 'schemaVersion', 'createdAt', 'publishedAt', 'restoredFromVersionId', 'knowledgeDocuments', 'prompts', 'routes'], 'snapshot');
  const content = canonicalDraftContent({
    knowledgeDocuments: record.knowledgeDocuments,
    prompts: record.prompts,
    routes: record.routes,
  });
  return {
    ...content,
    knowledgeDocuments: content.knowledgeDocuments as ConfigKnowledgeDocuments,
    snapshotId: text(record.snapshotId, 'snapshot.snapshotId', MAX_DOCUMENT_ID),
    versionId: text(record.versionId, 'snapshot.versionId', MAX_DOCUMENT_ID),
    schemaVersion: numberValue(record.schemaVersion, 'snapshot.schemaVersion', CONFIG_SNAPSHOT_SCHEMA_VERSION, CONFIG_SNAPSHOT_SCHEMA_VERSION) as 1,
    createdAt: text(record.createdAt, 'snapshot.createdAt', 128),
    publishedAt: text(record.publishedAt, 'snapshot.publishedAt', 128),
    restoredFromVersionId: record.restoredFromVersionId === null ? null : text(record.restoredFromVersionId, 'snapshot.restoredFromVersionId', MAX_DOCUMENT_ID),
  };
}

export function canonicalClassification(value: unknown): FeedbackClassification {
  if (typeof value !== 'string' || !FEEDBACK_CLASSIFICATIONS.includes(value as FeedbackClassification)) {
    throw new ConfigValidationError('classification is invalid');
  }
  return value as FeedbackClassification;
}

export function canonicalExpectedResult(value: unknown): string {
  return text(value, 'expectedResult', MAX_EXPECTED_RESULT_LENGTH);
}

export function canonicalNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return text(value, 'note', MAX_NOTE_LENGTH, true);
}

export function cloneDraftContent(content: ConfigDraftContent): ConfigDraftContent {
  return {
    knowledgeDocuments: content.knowledgeDocuments.map((document) => ({ ...document })),
    prompts: { ...content.prompts },
    routes: Object.fromEntries(CONFIG_MODEL_PROFILES.map((profile) => [profile, {
      ...content.routes[profile],
      model: DEEPSEEK_ACTIVE_MODEL_ID,
    }])) as ConfigModelRoutes,
  };
}

export function cloneSnapshot(snapshot: ConfigSnapshot): ConfigSnapshot {
  return {
    ...snapshot,
    knowledgeDocuments: snapshot.knowledgeDocuments.map((document) => ({ ...document })),
    prompts: { ...snapshot.prompts },
    routes: Object.fromEntries(CONFIG_MODEL_PROFILES.map((profile) => [profile, {
      ...snapshot.routes[profile],
      model: DEEPSEEK_ACTIVE_MODEL_ID,
    }])) as ConfigModelRoutes,
  };
}

export { MAX_EXPECTED_RESULT_LENGTH, MAX_NOTE_LENGTH };
