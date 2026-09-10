import type { ModelProfile, ModelTask } from '@/lib/agent/types';

/**
 * MVP1.1 configuration wire contract.
 *
 * This module is intentionally dependency light and contains the only
 * frontend/backend shared types for configuration and feedback.  Runtime
 * validation lives in lib/server/config/validation.ts; these types describe
 * the public JSON shape and the immutable snapshot shape used by the server.
 */

export const CONFIG_CONTRACT_VERSION = 1 as const;
export const CONFIG_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export const DEEPSEEK_MODEL_IDS = [
  'deepseek-v4-flash',
  'deepseek-v4-pro',
] as const;
export type DeepSeekModelId = (typeof DEEPSEEK_MODEL_IDS)[number];
/** The only model OpsMind is allowed to invoke in production. */
export const DEEPSEEK_ACTIVE_MODEL_ID: DeepSeekModelId = 'deepseek-v4-flash';

export const CONFIG_VERSION_STATUSES = ['PUBLISHED'] as const;
export type ConfigVersionStatus = (typeof CONFIG_VERSION_STATUSES)[number];

export const FEEDBACK_CLASSIFICATIONS = [
  'INCORRECT',
  'INCOMPLETE',
  'UNSUPPORTED',
  'WRONG_TOOL',
  'WRONG_ROUTING',
  'OTHER',
] as const;
export type FeedbackClassification = (typeof FEEDBACK_CLASSIFICATIONS)[number];

export const CONFIG_ACTIONS = ['publish', 'restore'] as const;
export type ConfigAction = (typeof CONFIG_ACTIONS)[number];

export type ModelTaskKey = ModelTask;
export type ModelProfileKey = ModelProfile;

/** Public, allowlisted DeepSeek route. Credentials and URLs never cross this boundary. */
export interface ConfigModelRoute {
  profile: ModelProfile;
  provider: 'deepseek';
  model: DeepSeekModelId;
}

export type ConfigModelRoutes = { [P in ModelProfile]: ConfigModelRoute };

/** The editable representation accepted by draft writes. */
export interface ConfigKnowledgeDocumentInput {
  documentId?: string;
  title: string;
  systemId: string;
  documentType: string;
  version: string;
  updatedAt?: string;
  status?: 'ACTIVE' | 'RETIRED';
  content: string;
}

/** A document stored inside a published immutable snapshot. */
export interface ConfigKnowledgeDocument {
  documentId: string;
  title: string;
  systemId: string;
  documentType: string;
  version: string;
  updatedAt: string;
  status: 'ACTIVE' | 'RETIRED';
  content: string;
}

export type ConfigKnowledgeDocuments = readonly ConfigKnowledgeDocument[];

/** Every graph ModelTask has one business instruction in a snapshot. */
export type ConfigPromptMap = { [T in ModelTask]: string };

export interface ConfigDraftContent {
  knowledgeDocuments: readonly ConfigKnowledgeDocumentInput[];
  prompts: ConfigPromptMap;
  routes: ConfigModelRoutes;
}

export interface ConfigDraft extends ConfigDraftContent {
  revision: number;
  updatedAt: string | null;
}

/** Full content of an immutable, owner-scoped published snapshot. */
export interface ConfigSnapshot extends Omit<ConfigDraftContent, 'knowledgeDocuments'> {
  knowledgeDocuments: ConfigKnowledgeDocuments;
  snapshotId: string;
  versionId: string;
  schemaVersion: typeof CONFIG_SNAPSHOT_SCHEMA_VERSION;
  createdAt: string;
  publishedAt: string;
  restoredFromVersionId: string | null;
}

export interface ConfigVersionSummary {
  versionId: string;
  snapshotId: string;
  schemaVersion: typeof CONFIG_SNAPSHOT_SCHEMA_VERSION;
  createdAt: string;
  publishedAt: string;
  restoredFromVersionId: string | null;
  isActive: boolean;
}

export interface ConfigReadResponse {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  active: ConfigSnapshot;
  draft: ConfigDraft;
  versions: readonly ConfigVersionSummary[];
  allowedModels: readonly DeepSeekModelId[];
}

export interface ConfigVersionResponse {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  /** Published snapshots and owner-scoped persisted preview snapshots use the same read shape. */
  version: ConfigSnapshot;
}

export interface ConfigDraftWriteRequest extends ConfigDraftContent {
  expectedRevision: number;
}

export interface ConfigDraftWriteResponse {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  draft: ConfigDraft;
}

export interface ConfigActionRequest {
  action: ConfigAction;
  expectedRevision: number;
  versionId?: string;
}

export interface ConfigActionResponse {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  active: ConfigSnapshot;
  draft: ConfigDraft;
  versions: readonly ConfigVersionSummary[];
}

export interface ConfigPreviewRequest {
  message: string;
  /** Select a draft revision. Omit to use the latest currently stored draft. */
  draftRevision?: number;
  /** Select an existing immutable version. Mutually exclusive with draftRevision. */
  versionId?: string;
  sourceContext?: Record<string, unknown>;
}

export interface ConfigPreviewResponse {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  preview: true;
  runId: string;
  threadId: string;
  configuration: {
    snapshotId: string;
    versionId: string;
    draftRevision: number | null;
  };
  result: Record<string, unknown>;
}

export interface FeedbackRecord {
  feedbackId: string;
  runId: string;
  ownerUserId?: string;
  classification: FeedbackClassification;
  expectedResult: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackCreateRequest {
  runId: string;
  classification: FeedbackClassification;
  expectedResult: string;
  note?: string | null;
}

export interface FeedbackUpdateRequest {
  classification?: FeedbackClassification;
  expectedResult?: string;
  note?: string | null;
}

export interface FeedbackListResponse {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  feedback: readonly FeedbackRecord[];
}

export interface FeedbackResponse {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  feedback: FeedbackRecord;
}

/**
 * Canonical builtin-v2 defaults shown in the configuration page and used for
 * a new unconfigured owner. builtin-v1 and published owner snapshots keep
 * their own route copies.
 */
export const DEFAULT_CONFIG_MODEL_ROUTES: ConfigModelRoutes = {
  CHEAP: { profile: 'CHEAP', provider: 'deepseek', model: DEEPSEEK_ACTIVE_MODEL_ID },
  STRONG: { profile: 'STRONG', provider: 'deepseek', model: DEEPSEEK_ACTIVE_MODEL_ID },
  // Kept as an allowlisted configuration slot; MVP1.1 does not auto-retry
  // through FALLBACK when a model call fails.
  FALLBACK: { profile: 'FALLBACK', provider: 'deepseek', model: DEEPSEEK_ACTIVE_MODEL_ID },
};

export const CONFIG_MODEL_PROFILES: readonly ModelProfile[] = ['CHEAP', 'STRONG', 'FALLBACK'];
export const CONFIG_MODEL_TASKS: readonly ModelTask[] = [
  'REQUEST_UNDERSTANDING',
  'ACTION_DECISION',
  'TOOL_SELECTION',
  'TOOL_RESULT_REVIEW',
  'CLARIFICATION',
  'RESPONSE_GENERATION',
  'HANDOFF_GENERATION',
];
