import type { TroubleshootingState } from '@/lib/agent/types';
import { lockedSopDocument } from './machine';
import { findSopStep } from './documents';

/**
 * API/UI 投影：排查会话摘要。
 *
 * 只暴露恢复与展示所需的最小字段；当前步骤内容从锁定的 SOP 版本解析，
 * 绝不使用目录中的“最新版本”（设计约束 3）。
 */

export interface SopStepProjection {
  stepId: string;
  index: number;
  total: number;
  title: string;
  instruction: string;
  expectedObservation: string;
}

export interface TroubleshootingProjection {
  sessionId: string;
  sopDocumentId: string;
  sopVersion: string;
  title: string;
  status: TroubleshootingState['status'];
  currentStep: SopStepProjection | null;
  presentedSteps: number;
  unknowns: string[];
  exitReason: string | null;
  updatedAt: string;
}

export const SOP_STATUS_LABELS: Record<TroubleshootingState['status'], string> = {
  ACTIVE: '排查中',
  AWAITING_OBSERVATION: '等待反馈',
  PAUSED: '已暂停',
  RESOLVED: '已解决',
  EXITED_UNRESOLVED: '未解决结束',
  ABORTED: '已中止',
};

export function publicTroubleshooting(
  session: TroubleshootingState | null,
): TroubleshootingProjection | null {
  if (!session) return null;
  let title = session.sopDocumentId;
  let currentStep: SopStepProjection | null = null;
  try {
    const doc = lockedSopDocument(session);
    title = doc.title;
    const step = findSopStep(doc, session.currentStepId);
    if (step) {
      currentStep = {
        stepId: step.stepId,
        index: doc.steps.findIndex((item) => item.stepId === step.stepId) + 1,
        total: doc.steps.length,
        title: step.title,
        instruction: step.instruction,
        expectedObservation: step.expectedObservation,
      };
    }
  } catch {
    // A locked document missing from the catalog must not break the whole
    // thread projection; fall back to ids only.
  }
  return {
    sessionId: session.sessionId,
    sopDocumentId: session.sopDocumentId,
    sopVersion: session.sopVersion,
    title,
    status: session.status,
    currentStep,
    presentedSteps: session.steps.length,
    unknowns: session.unknowns.slice(-5),
    exitReason: session.exitReason,
    updatedAt: session.updatedAt,
  };
}
