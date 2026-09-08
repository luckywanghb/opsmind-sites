import { DEFAULT_KNOWLEDGE_DOCUMENTS } from '@/lib/agent/tools';
import {
  CONFIG_MODEL_PROFILES,
  DEFAULT_CONFIG_MODEL_ROUTES,
  type ConfigDraft,
  type ConfigDraftContent,
  type ConfigKnowledgeDocument,
  type ConfigModelRoutes,
  type ConfigPromptMap,
  type ConfigSnapshot,
} from '@/lib/config/contracts';

/**
 * Bump this identifier whenever DEFAULT_KNOWLEDGE_DOCUMENTS or the default
 * prompt/routes change. Historical runs keep the old value in metadata;
 * this release's builtin content is therefore always identified as v1.
 */
export const BUILTIN_CONFIG_VERSION_ID = 'builtin-v1' as const;

/** Business guidance is additive to the safety and grounding instructions in prompts.ts. */
export const DEFAULT_CONFIG_PROMPTS: ConfigPromptMap = {
  REQUEST_UNDERSTANDING:
    '识别用户真正要解决的运维问题，保留明确的系统、站点、用户和工单标识；不要猜测缺失事实。',
  ACTION_DECISION:
    '优先使用已登记的只读查询；需要用户补充时只询问用户能够提供的信息；涉及变更、授权或广泛故障时转人工。',
  TOOL_SELECTION:
    '只选择一个已登记的只读工具，并严格填写该工具声明的参数。',
  TOOL_RESULT_REVIEW:
    '只总结工具实际返回的字段，区分已确认事实与仍缺少的信息，不把状态或时长解释成原因或 SLA。',
  CLARIFICATION:
    '用最少的问题补齐用户可提供的标识或范围；保持问题与当前查询直接相关。',
  RESPONSE_GENERATION:
    '用当前运行中的来源证据回答；说明证据来源和边界，不补写来源没有返回的原因、权限或处理结果。',
  HANDOFF_GENERATION:
    '清楚说明需要人工处理的边界，并保留已确认的来源事实；不要声称系统已执行变更。',
};

function cloneDocuments(): ConfigKnowledgeDocument[] {
  return DEFAULT_KNOWLEDGE_DOCUMENTS.map((document) => ({
    documentId: document.documentId,
    title: document.title,
    systemId: document.systemId,
    documentType: document.documentType,
    version: document.version,
    updatedAt: document.updatedAt,
    status: document.status,
    content: document.content,
  }));
}

function cloneRoutes(): ConfigModelRoutes {
  return Object.fromEntries(
    CONFIG_MODEL_PROFILES.map((profile) => [profile, { ...DEFAULT_CONFIG_MODEL_ROUTES[profile] }]),
  ) as ConfigModelRoutes;
}

export function builtinSnapshot(): ConfigSnapshot {
  const timestamp = '2026-09-07T00:00:00.000Z';
  return {
    snapshotId: BUILTIN_CONFIG_VERSION_ID,
    versionId: BUILTIN_CONFIG_VERSION_ID,
    schemaVersion: 1,
    createdAt: timestamp,
    publishedAt: timestamp,
    restoredFromVersionId: null,
    knowledgeDocuments: cloneDocuments(),
    prompts: { ...DEFAULT_CONFIG_PROMPTS },
    routes: cloneRoutes(),
  };
}

export function draftFromSnapshot(snapshot: ConfigSnapshot, revision = 0, updatedAt: string | null = null): ConfigDraft {
  return {
    revision,
    updatedAt,
    knowledgeDocuments: snapshot.knowledgeDocuments.map((document) => ({ ...document })),
    prompts: { ...snapshot.prompts },
    routes: Object.fromEntries(
      CONFIG_MODEL_PROFILES.map((profile) => [profile, { ...snapshot.routes[profile] }]),
    ) as ConfigModelRoutes,
  };
}

export function contentFromSnapshot(snapshot: ConfigSnapshot): ConfigDraftContent {
  return {
    knowledgeDocuments: snapshot.knowledgeDocuments.map((document) => ({ ...document })),
    prompts: { ...snapshot.prompts },
    routes: Object.fromEntries(
      CONFIG_MODEL_PROFILES.map((profile) => [profile, { ...snapshot.routes[profile] }]),
    ) as ConfigModelRoutes,
  };
}
