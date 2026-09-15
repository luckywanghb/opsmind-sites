import {
  CONFIG_SNAPSHOT_SCHEMA_VERSION,
  CONFIG_MODEL_PROFILES,
  type ConfigDraft,
  type ConfigDraftContent,
  type ConfigKnowledgeDocument,
  type ConfigModelRoutes,
  type ConfigPromptMap,
  type ConfigSnapshot,
} from '@/lib/config/contracts';
import {
  LEGACY_BUILTIN_V1_PROMPTS,
  LEGACY_BUILTIN_V2_PROMPTS,
  SOURCE_ADAPTED_DEFAULT_PROMPTS,
} from './source-prompts';

/**
 * Bump this identifier whenever the frozen knowledge documents or default
 * prompt/routes change. Historical runs keep the old value in metadata.
 */
export const BUILTIN_V3_CONFIG_VERSION_ID = 'builtin-v3' as const;
export const BUILTIN_CONFIG_VERSION_ID = BUILTIN_V3_CONFIG_VERSION_ID;
export const LEGACY_BUILTIN_V2_CONFIG_VERSION_ID = 'builtin-v2' as const;
export const LEGACY_BUILTIN_CONFIG_VERSION_ID = 'builtin-v1' as const;
export const BUILTIN_CONFIG_VERSION_IDS = [
  BUILTIN_CONFIG_VERSION_ID,
  LEGACY_BUILTIN_V2_CONFIG_VERSION_ID,
  LEGACY_BUILTIN_CONFIG_VERSION_ID,
] as const;
export type BuiltinConfigVersionId = (typeof BUILTIN_CONFIG_VERSION_IDS)[number];

/** Business guidance is additive to the safety and grounding instructions in prompts.ts. */
export const DEFAULT_CONFIG_PROMPTS: ConfigPromptMap = {
  ...SOURCE_ADAPTED_DEFAULT_PROMPTS,
};

export {
  LEGACY_BUILTIN_V1_PROMPTS,
  LEGACY_BUILTIN_V2_PROMPTS,
  SOURCE_ADAPTED_DEFAULT_PROMPTS,
} from './source-prompts';

/**
 * The v2/v3 releases freeze the knowledge snapshot alongside their Prompt
 * maps. Keep this copy independent from the tool fixture so a later fixture
 * change cannot rewrite either builtin version when an old snapshot is read.
 */
const BUILTIN_V2_KNOWLEDGE_DOCUMENTS: readonly ConfigKnowledgeDocument[] = [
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
] as const;

/**
 * Full v1 copy.  It intentionally duplicates the release boundary instead
 * of referring to v2, so later v2 knowledge edits cannot rewrite v1 history.
 */
const LEGACY_BUILTIN_V1_KNOWLEDGE_DOCUMENTS: readonly ConfigKnowledgeDocument[] = [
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
] as const;

const BUILTIN_V2_ROUTES: ConfigModelRoutes = {
  // The v2 reliability freeze uses Pro for every current model slot.
  // FALLBACK remains a reserved, non-dynamic slot.
  CHEAP: { profile: 'CHEAP', provider: 'deepseek', model: 'deepseek-v4-pro' },
  STRONG: { profile: 'STRONG', provider: 'deepseek', model: 'deepseek-v4-pro' },
  FALLBACK: { profile: 'FALLBACK', provider: 'deepseek', model: 'deepseek-v4-pro' },
};

const LEGACY_BUILTIN_V1_ROUTES: ConfigModelRoutes = {
  CHEAP: { profile: 'CHEAP', provider: 'deepseek', model: 'deepseek-v4-flash' },
  STRONG: { profile: 'STRONG', provider: 'deepseek', model: 'deepseek-v4-pro' },
  FALLBACK: { profile: 'FALLBACK', provider: 'deepseek', model: 'deepseek-v4-flash' },
};

function cloneDocuments(versionId: BuiltinConfigVersionId): ConfigKnowledgeDocument[] {
  const documents = versionId === LEGACY_BUILTIN_CONFIG_VERSION_ID
    ? LEGACY_BUILTIN_V1_KNOWLEDGE_DOCUMENTS
    : BUILTIN_V2_KNOWLEDGE_DOCUMENTS;
  return documents.map((document) => ({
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

function cloneRoutes(versionId: BuiltinConfigVersionId): ConfigModelRoutes {
  const routes = versionId === LEGACY_BUILTIN_CONFIG_VERSION_ID
    ? LEGACY_BUILTIN_V1_ROUTES
    : BUILTIN_V2_ROUTES;
  return Object.fromEntries(
    CONFIG_MODEL_PROFILES.map((profile) => [profile, { ...routes[profile] }]),
  ) as ConfigModelRoutes;
}

export function isBuiltinConfigVersionId(value: string): value is BuiltinConfigVersionId {
  return (BUILTIN_CONFIG_VERSION_IDS as readonly string[]).includes(value);
}

export function builtinSnapshot(versionId: BuiltinConfigVersionId = BUILTIN_CONFIG_VERSION_ID): ConfigSnapshot {
  const isLegacy = versionId === LEGACY_BUILTIN_CONFIG_VERSION_ID;
  const isLegacyV2 = versionId === LEGACY_BUILTIN_V2_CONFIG_VERSION_ID;
  const timestamp = isLegacy
    ? '2026-09-07T00:00:00.000Z'
    : isLegacyV2
      ? '2026-09-08T00:00:00.000Z'
      : '2026-09-15T00:00:00.000Z';
  return {
    snapshotId: versionId,
    versionId,
    schemaVersion: CONFIG_SNAPSHOT_SCHEMA_VERSION,
    createdAt: timestamp,
    publishedAt: timestamp,
    restoredFromVersionId: null,
    knowledgeDocuments: cloneDocuments(versionId),
    prompts: {
      ...(isLegacy
        ? LEGACY_BUILTIN_V1_PROMPTS
        : isLegacyV2
          ? LEGACY_BUILTIN_V2_PROMPTS
          : DEFAULT_CONFIG_PROMPTS),
    },
    routes: cloneRoutes(versionId),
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
