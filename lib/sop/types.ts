/**
 * MVP2.0 结构化 SOP 文档契约（lib/sop）。
 *
 * 结构化步骤是排查的执行依据；知识文档（knowledge_search 检索的
 * DEFAULT_KNOWLEDGE_DOCUMENTS）保留给检索引用。两者通过
 * knowledgeDocumentId + 版本语义关联，排查会话启动时锁定
 * (documentId, version)，途中知识更新不得改变已执行步骤的依据。
 */

export interface SopBranch {
  /** 用户观察命中该条件时进入分支（模型在结构化决策中回指此文本）。 */
  condition: string;
  nextStepId: string;
}

export interface SopStep {
  stepId: string;
  title: string;
  instruction: string;
  expectedObservation: string;
  branches: SopBranch[];
  /** 默认下一步；null 表示该步骤为线性终点（之后等待用户确认解决）。 */
  nextStepId: string | null;
}

export interface SopDocument {
  documentId: string;
  version: string;
  title: string;
  problemDescription: string;
  /** 关联的知识文档（knowledge_search 可检索引用的 SOP/FAQ 文本）。 */
  knowledgeDocumentId: string;
  status: 'ACTIVE' | 'SUPERSEDED';
  maxSteps: number;
  maxAttemptsPerStep: number;
  steps: SopStep[];
}

export class SopDocumentError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SopDocumentError';
    this.code = code;
  }
}
