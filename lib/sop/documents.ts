import {
  SopDocumentError,
  type SopDocument,
  type SopStep,
} from './types';

/**
 * 受版本管理的结构化 SOP 目录。
 *
 * 场景与既有合成数据真实关联：
 * - SOP-WO-APPROVAL-001 ↔ SYNTHETIC_WORK_ORDERS（WO20260001 停留
 *   "设备主管审批"，WO20260003/04 为异常样本）与 K006/K007。
 * - SOP-LEDGER-EXPORT-001 ↔ SYNTHETIC_PERMISSIONS（U10023:EquipFlow 缺
 *   EQUIPMENT_LEDGER_VIEW，U10045 全量权限）与 K002/K003。
 * - SOP-INCIDENT-STALL-001 ↔ SYNTHETIC_INCIDENTS（INC20260904001 ACTIVE）
 *   与 K005/K006。
 *
 * WO-APPROVAL 的 v1.0 已 SUPERSEDED、v1.1 为 ACTIVE：排查会话锁定的
 * 是启动时的版本，目录里存在更新版本不得悄悄改变已执行步骤的依据
 * （设计约束 3），resolveSopDocument 仍须能取回锁定的旧版本。
 */

const WO_APPROVAL_STEPS: SopStep[] = [
  {
    stepId: 'S1',
    title: '核对工单当前节点与处理人',
    instruction:
      '打开工单详情页，确认工单当前停留的审批节点名称、当前处理人编号以及已等待时长，并与我这边查询到的信息核对。',
    expectedObservation: '你能看到当前节点名称、处理人编号和等待时长，且与已查询的信息一致。',
    branches: [
      { condition: '工单已不在审批中或已流转到后续节点', nextStepId: 'S4' },
    ],
    nextStepId: 'S2',
  },
  {
    stepId: 'S2',
    title: '确认审批人权限与在岗状态',
    instruction:
      '核对该节点的审批人是否具备审批权限、是否处于在岗状态；没有权限页访问权限时，询问班组负责人确认。',
    expectedObservation: '确认审批人可以正常审批（有权限且在岗）。',
    branches: [
      { condition: '审批人无权限或不在岗', nextStepId: 'S5' },
    ],
    nextStepId: 'S3',
  },
  {
    stepId: 'S3',
    title: '发起催办或联系审批人',
    instruction:
      '在工单上使用催办功能，或通过通讯录联系当前处理人，说明工单已等待的时长，请其尽快处理。',
    expectedObservation: '审批人已处理工单，或给出明确的处理时限。',
    branches: [
      { condition: '催办后审批人仍无响应', nextStepId: 'S5' },
    ],
    nextStepId: 'S4',
  },
  {
    stepId: 'S4',
    title: '复核结果并确认流转',
    instruction:
      '等待一段时间后重新打开工单详情，核对工单是否已经流转到下一个节点。',
    expectedObservation: '工单已流转到下一节点，问题不再停留。',
    branches: [
      { condition: '执行后工单仍停留在原审批节点', nextStepId: 'S5' },
    ],
    nextStepId: null,
  },
  {
    stepId: 'S5',
    title: '升级处理',
    instruction:
      '将工单情况升级给上级主管或值班运维：说明工单编号、已等待时长、已完成的检查步骤和当前节点，请其介入处理。',
    expectedObservation: '升级被受理，并得到后续处理反馈。',
    branches: [],
    nextStepId: null,
  },
];

const LEDGER_EXPORT_STEPS: SopStep[] = [
  {
    stepId: 'S1',
    title: '核验导出权限',
    instruction:
      '在权限查看页确认当前账号是否具备设备台账的查看与导出权限；没有权限页访问权限时，尝试导出让系统给出权限提示。',
    expectedObservation: '你能看到当前账号的权限列表，或系统明确提示缺少的权限。',
    branches: [
      { condition: '系统提示无查看或导出权限', nextStepId: 'S2' },
    ],
    nextStepId: 'S3',
  },
  {
    stepId: 'S2',
    title: '按流程申请权限',
    instruction:
      '在内部门户打开“应用权限申请”，申请设备台账查看权限（EQUIPMENT_LEDGER_VIEW），填写系统、站点、用途与期限后提交。',
    expectedObservation: '申请已提交并进入主管与系统负责人审批。',
    branches: [],
    nextStepId: 'S3',
  },
  {
    stepId: 'S3',
    title: '检查导出参数',
    instruction:
      '进入“设备管理→设备台账”，核对筛选条件（基地、设备类别、状态）与导出格式，避免无范围的宽泛筛选，然后重试导出。',
    expectedObservation: '导出成功，或系统返回明确的参数错误提示。',
    branches: [
      { condition: '参数调整后仍导出失败', nextStepId: 'S4' },
    ],
    nextStepId: null,
  },
  {
    stepId: 'S4',
    title: '联系系统负责人',
    instruction:
      '将导出失败的现象、报错截图与账号信息反馈给 EquipFlow 系统负责人，请其核查服务端导出任务。',
    expectedObservation: '系统负责人确认问题并给出处理反馈。',
    branches: [],
    nextStepId: null,
  },
];

const INCIDENT_STALL_STEPS: SopStep[] = [
  {
    stepId: 'S1',
    title: '核验事件当前状态',
    instruction:
      '在事件管理页面查询该故障事件的当前状态、最近更新时间与影响范围，并与我这边查询到的事件信息核对。',
    expectedObservation: '你能看到事件的当前状态与最近更新时间。',
    branches: [
      { condition: '事件已恢复或已关闭', nextStepId: 'S4' },
    ],
    nextStepId: 'S2',
  },
  {
    stepId: 'S2',
    title: '确认事件处理人',
    instruction:
      '确认当前事件的处理人及其联系方式；事件无明确处理人时，记录值班运维的联系方式。',
    expectedObservation: '事件处理人明确，或已取得值班运维联系方式。',
    branches: [
      { condition: '事件处理人空缺', nextStepId: 'S5' },
    ],
    nextStepId: 'S3',
  },
  {
    stepId: 'S3',
    title: '补充信息并请求更新进展',
    instruction:
      '向处理人补充你观察到的影响范围与发生时间，请其更新事件进展并给出预计恢复时间。',
    expectedObservation: '处理人响应并给出进展更新或时限。',
    branches: [
      { condition: '补充信息后仍无响应', nextStepId: 'S5' },
    ],
    nextStepId: 'S4',
  },
  {
    stepId: 'S4',
    title: '复核恢复情况',
    instruction:
      '等待一段时间后复核事件状态与业务访问情况，确认事件是否更新或恢复。',
    expectedObservation: '事件状态已更新，或业务访问恢复正常。',
    branches: [
      { condition: '执行后事件状态仍无变化', nextStepId: 'S5' },
    ],
    nextStepId: null,
  },
  {
    stepId: 'S5',
    title: '升级或申请交接',
    instruction:
      '将事件升级至值班运维负责人，或在事件上申请交接给其他处理人，并说明已完成的核实步骤。',
    expectedObservation: '升级或交接被受理，事件有明确的后续负责人。',
    branches: [],
    nextStepId: null,
  },
];

export const SOP_DOCUMENTS: readonly SopDocument[] = [
  {
    documentId: 'SOP-WO-APPROVAL-001',
    version: '1.0',
    title: '工单长时间停留审批中排查',
    problemDescription:
      '工单提交后长时间停留在某个审批节点没有流转，例如停留在"设备主管审批"。',
    knowledgeDocumentId: 'K006',
    status: 'SUPERSEDED',
    maxSteps: 8,
    maxAttemptsPerStep: 2,
    steps: WO_APPROVAL_STEPS,
  },
  {
    documentId: 'SOP-WO-APPROVAL-001',
    version: '1.1',
    title: '工单长时间停留审批中排查',
    problemDescription:
      '工单提交后长时间停留在某个审批节点没有流转，例如停留在"设备主管审批"。',
    knowledgeDocumentId: 'K006',
    status: 'ACTIVE',
    maxSteps: 8,
    maxAttemptsPerStep: 2,
    // v1.1 仅把 S3 催办改为企业微信催办；锁定 v1.0 的会话必须不受影响。
    steps: WO_APPROVAL_STEPS.map((step) =>
      step.stepId === 'S3'
        ? {
            ...step,
            instruction:
              '通过企业微信联系当前处理人，说明工单已等待的时长，请其尽快在系统中完成审批。',
          }
        : step,
    ),
  },
  {
    documentId: 'SOP-LEDGER-EXPORT-001',
    version: '1.0',
    title: '设备台账导出失败或无权限排查',
    problemDescription:
      '在 EquipFlow 导出设备台账时提示无权限或导出失败，没有拿到期望的文件。',
    knowledgeDocumentId: 'K002',
    status: 'ACTIVE',
    maxSteps: 6,
    maxAttemptsPerStep: 2,
    steps: LEDGER_EXPORT_STEPS,
  },
  {
    documentId: 'SOP-INCIDENT-STALL-001',
    version: '1.0',
    title: '故障申报后处理停滞排查',
    problemDescription:
      '故障申报后事件长时间没有进展，状态停留在处理中，没有人更新或恢复。',
    knowledgeDocumentId: 'K005',
    status: 'ACTIVE',
    maxSteps: 8,
    maxAttemptsPerStep: 2,
    steps: INCIDENT_STALL_STEPS,
  },
];

/** All versions of one document, newest first by registration order. */
export function sopDocumentVersions(documentId: string): SopDocument[] {
  return SOP_DOCUMENTS.filter((doc) => doc.documentId === documentId);
}

/** The version a new session may start on; SUPERSEDED versions are never selected. */
export function activeSopDocument(documentId: string): SopDocument | null {
  return (
    SOP_DOCUMENTS.find(
      (doc) => doc.documentId === documentId && doc.status === 'ACTIVE',
    ) ?? null
  );
}

/**
 * Resolve an exact locked version.  A session started under v1.0 must keep
 * executing v1.0 even after the catalog gains newer versions.
 */
export function resolveSopDocument(
  documentId: string,
  version: string,
): SopDocument | null {
  return (
    SOP_DOCUMENTS.find(
      (doc) => doc.documentId === documentId && doc.version === version,
    ) ?? null
  );
}

export function findSopStep(
  doc: SopDocument,
  stepId: string | null,
): SopStep | null {
  if (stepId === null) return null;
  return doc.steps.find((step) => step.stepId === stepId) ?? null;
}

/** Structural validation used by tests and the catalog contract. */
export function assertSopCatalogValid(docs: readonly SopDocument[]): void {
  const seen = new Set<string>();
  for (const doc of docs) {
    const key = `${doc.documentId}@${doc.version}`;
    if (seen.has(key)) {
      throw new SopDocumentError('SOP_CATALOG_DUPLICATE', `duplicate SOP version ${key}`);
    }
    seen.add(key);
    if (doc.steps.length === 0) {
      throw new SopDocumentError('SOP_CATALOG_EMPTY', `${key} has no steps`);
    }
    const ids = new Set(doc.steps.map((step) => step.stepId));
    if (ids.size !== doc.steps.length) {
      throw new SopDocumentError('SOP_CATALOG_STEP_ID', `${key} has duplicate step ids`);
    }
    for (const step of doc.steps) {
      for (const branch of step.branches) {
        if (!ids.has(branch.nextStepId)) {
          throw new SopDocumentError('SOP_CATALOG_BRANCH', `${key} ${step.stepId} branches to unknown step ${branch.nextStepId}`);
        }
      }
      if (step.nextStepId !== null && !ids.has(step.nextStepId)) {
        throw new SopDocumentError('SOP_CATALOG_NEXT', `${key} ${step.stepId} defaults to unknown step ${step.nextStepId}`);
      }
    }
  }
  const active = new Map<string, number>();
  for (const doc of docs) {
    if (doc.status === 'ACTIVE') {
      active.set(doc.documentId, (active.get(doc.documentId) ?? 0) + 1);
    }
  }
  for (const [documentId, count] of active) {
    if (count > 1) {
      throw new SopDocumentError('SOP_CATALOG_ACTIVE', `${documentId} has ${count} ACTIVE versions`);
    }
  }
}
