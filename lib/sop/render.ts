import type {
  FactsState,
  SopStepOutcome,
  TroubleshootingState,
} from '@/lib/agent/types';
import { findSopStep } from './documents';
import { lockedSopDocument } from './machine';
import { SOP_STATUS_LABELS } from './projections';
import type { SopDocument, SopStep } from './types';

/**
 * 排查回复的组合渲染（代码负责呈现，模型只产出 guidance 与决策）。
 *
 * 措辞纪律（设计约束 2、7）：
 * - 用户观察以「你的反馈（用户观察，未经系统验证）」呈现，绝不写成
 *   系统已验证事实。
 * - 未解决摘要只表达“已生成排查小结”，不宣称问题已解决或已提交。
 */

const OUTCOME_LABELS: Record<SopStepOutcome, string> = {
  EFFECTIVE: '有效',
  INEFFECTIVE: '未达成',
  UNCLEAR: '不清楚',
  UNABLE: '无法执行',
};

const EXIT_REASON_LABELS: Record<string, string> = {
  STEP_LIMIT: '达到 SOP 最大步数仍未确认解决',
  ATTEMPT_LIMIT: '同一步骤多次无法获得有效反馈',
  USER_EXIT: '用户表示无法继续排查',
  TOPIC_CHANGED: '话题已切换，本排查安全中止',
};

function stepOrdinal(doc: SopDocument, step: SopStep): string {
  const index = doc.steps.findIndex((item) => item.stepId === step.stepId);
  return `${index + 1}/${doc.steps.length}`;
}

function currentStepOf(session: TroubleshootingState): { doc: SopDocument; step: SopStep } | null {
  try {
    const doc = lockedSopDocument(session);
    const step = findSopStep(doc, session.currentStepId);
    if (!step) return null;
    return { doc, step };
  } catch {
    return null;
  }
}

export interface SopPresentationInput {
  session: TroubleshootingState;
  /** 模型对本次决策的一句执行提示（可为空）。 */
  guidance: string | null;
  /** 用户本轮输入（用于复述其观察）。 */
  message: string | null;
  /** 观察已被记录且刚推进/重试（渲染观察回执）。 */
  recordedOutcome: SopStepOutcome | null;
  /** DUPLICATE：同一提交已记录过。 */
  duplicate: boolean;
}

/** 步骤呈现 / 观察回执 / 暂停 / 恢复。 */
export function renderSopPresentation(input: SopPresentationInput): string {
  const { session } = input;
  const parts: string[] = [];
  const current = currentStepOf(session);

  if (input.duplicate) {
    parts.push('这条反馈已经记录过了，不会重复推进步骤。');
  }

  if (input.recordedOutcome && input.message) {
    parts.push(
      `已记录你的反馈（用户观察，未经系统验证）：「${input.message.slice(0, 200)}」——结果：${OUTCOME_LABELS[input.recordedOutcome]}。`,
    );
  }

  if (input.guidance?.trim()) {
    parts.push(input.guidance.trim().slice(0, 500));
  }

  switch (session.status) {
    case 'PAUSED':
      parts.push('排查已暂停。你可以随时说「继续排查」接着当前步骤，记录都会保留。');
      return parts.join('\n\n');
    case 'RESOLVED':
    case 'EXITED_UNRESOLVED':
    case 'ABORTED':
      break;
    default:
      break;
  }

  if (current) {
    const { doc, step } = current;
    parts.push(
      [
        `排查步骤 ${stepOrdinal(doc, step)}：${step.title}`,
        `操作指引：${step.instruction}`,
        `预期观察：${step.expectedObservation}`,
        '执行后请告诉我结果；如果执行后问题仍然存在、或这一步无法操作，直接说明即可。',
      ].join('\n'),
    );
  } else {
    parts.push('当前排查步骤暂时无法呈现（锁定的 SOP 版本不可用），请换一种方式描述你的问题。');
  }
  return parts.join('\n\n');
}

/** 确认解决回执。 */
export function renderSopResolved(session: TroubleshootingState): string {
  const status = SOP_STATUS_LABELS[session.status];
  const parts = [
    `好的，本次排查按你的确认标记为「${status}」。`,
    '说明：解决状态来自你的确认；我只提供了只读查询与分步指引，没有执行任何修复操作。',
  ];
  return parts.join('\n');
}

/** 未解决退出摘要（已查事实/已做步骤/观察记录/未知项/建议下一步）。 */
export function renderUnresolvedSummary(input: {
  session: TroubleshootingState;
  facts: FactsState;
}): string {
  const { session, facts } = input;
  const parts: string[] = ['排查未能确认解决，先给你一份小结（已生成材料，问题并未标记为已解决）。'];

  let doc: SopDocument | null = null;
  try {
    doc = lockedSopDocument(session);
  } catch {
    doc = null;
  }

  const factLines = facts.confirmed.slice(-8);
  parts.push(
    factLines.length > 0
      ? `已查事实（系统来源）：\n${factLines.map((item) => `- ${item}`).join('\n')}`
      : '已查事实（系统来源）：本次排查没有形成可引用的系统证据。',
  );

  const stepLines = session.steps
    .filter((step) => step.observation)
    .slice(-10)
    .map((step) => {
      const observation = step.observation;
      if (!observation) return null;
      const label = doc ? (findSopStep(doc, step.stepId)?.title ?? step.stepId) : step.stepId;
      return `- ${label}：${OUTCOME_LABELS[observation.outcome]}（用户观察，未经系统验证）`;
    })
    .filter((line): line is string => line !== null);
  parts.push(
    stepLines.length > 0
      ? `已做步骤与你的观察：\n${stepLines.join('\n')}`
      : '已做步骤与你的观察：没有记录到有效反馈。',
  );

  const unknownLines = [...session.unknowns, ...facts.unresolvedQuestions].slice(-10);
  parts.push(
    unknownLines.length > 0
      ? `仍未知：\n${unknownLines.map((item) => `- ${item}`).join('\n')}`
      : '仍未知：没有额外未确认项。',
  );

  const current = currentStepOf(session);
  if (current) {
    parts.push(`建议下一步（${current.doc.title} ${stepOrdinal(current.doc, current.step)}）：${current.step.title}——${current.step.instruction}`);
  } else {
    parts.push('建议下一步：把本小结交给值班运维或系统负责人继续处理。');
  }

  if (session.exitReason) {
    parts.push(`退出原因：${EXIT_REASON_LABELS[session.exitReason] ?? session.exitReason}。`);
  }
  return parts.join('\n\n');
}
