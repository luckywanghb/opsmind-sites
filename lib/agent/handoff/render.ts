/**
 * MVP2.1 结构化交接呈现与导出格式（代码负责格式，模型只产出摘要）。
 *
 * 措辞纪律（设计约束 2、7）：
 * - 只表达「已生成交接材料」；未接外部工单渠道，绝不出现「已提交/
 *   已转派成功」类表述。
 * - 用户观察标注「用户观察，未经系统验证」；用户补充单独成节，明确
 *   说明不作为系统证据。
 */

/**
 * 结构化交接材料的导出输入形状：服务端 HandoffDocument 与前端
 * UiHandoffDocument 都满足该结构（前端类型更宽松，只读导出）。
 */
export interface HandoffDocumentLike {
  handoffId: string;
  threadId: string | null;
  runId: string;
  status: string;
  createdAt: string;
  problemDescription: string;
  impactObjects: string[];
  confirmedFacts: Array<{
    statement: string;
    source: string;
    evidenceId: string | null;
    runId: string | null;
    stepIndex: number | null;
  }>;
  stepsTaken: Array<{
    stepIndex: number;
    stepId: string;
    title: string;
    observationOutcome: string | null;
    observationText: string | null;
    resolution: string | null;
  }>;
  unknowns: string[];
  suggestedNextSteps: string[];
  userSupplement: {
    impactScope: string | null;
    contact: string | null;
    expectedBy: string | null;
    notes: string | null;
    updatedAt: string;
  } | null;
}

type HandoffFact = HandoffDocumentLike['confirmedFacts'][number];
type HandoffStepRecord = HandoffDocumentLike['stepsTaken'][number];

const FACT_SOURCE_LABELS: Record<string, string> = {
  SYSTEM_EVIDENCE: '系统证据',
  USER_OBSERVATION: '用户观察（未经系统验证）',
  UNVERIFIED: '未验证',
};

const OUTCOME_LABELS: Record<string, string> = {
  EFFECTIVE: '有效',
  INEFFECTIVE: '未达成',
  UNCLEAR: '不清楚',
  UNABLE: '无法执行',
};

function factSourceNote(fact: HandoffFact, handoffRunId: string): string {
  const sourceLabel = fact.source === 'SYSTEM_EVIDENCE' && fact.runId && fact.runId !== handoffRunId
    ? '系统证据（前序轮次）'
    : FACT_SOURCE_LABELS[fact.source];
  const parts: string[] = [sourceLabel];
  if (fact.evidenceId) parts.push(`证据 ${fact.evidenceId}`);
  if (fact.runId) parts.push(`Run ${fact.runId}`);
  if (fact.stepIndex !== null) parts.push(`排查步骤 ${fact.stepIndex}`);
  return parts.join(' · ');
}

function stepLine(step: HandoffStepRecord): string {
  const outcome = step.observationOutcome ? `——结果：${OUTCOME_LABELS[step.observationOutcome] ?? step.observationOutcome}` : '';
  const observation = step.observationText ? `；你的反馈：「${step.observationText}」（用户观察，未经系统验证）` : '';
  return `${step.stepIndex}. ${step.title}${outcome}${observation}`;
}

/** 交接生成回执（对话内消息）：状态诚实，只表达已生成材料。 */
export function renderHandoffGeneratedMessage(document: HandoffDocumentLike): string {
  return [
    '已生成交接材料（问题未标记为已解决，材料也未提交给任何外部渠道或工单系统）。',
    '',
    `问题：${document.problemDescription}`,
    document.stepsTaken.length > 0
      ? `已做排查步骤 ${document.stepsTaken.length} 步（含你的观察记录），关键事实均带来源标注。`
      : '关键事实均带来源标注。',
    '你可以在下方交接卡片中补充影响范围、联系方式与期望时限，并可一键复制或导出 Markdown 交给接手人。',
    '之后仍可继续对话补充信息，材料会随本会话保留。',
  ].join('\n');
}

/** 纯文本导出（一键复制）。 */
export function handoffToPlainText(document: HandoffDocumentLike): string {
  const lines: string[] = [];
  lines.push('【OpsMind 交接材料】（已生成材料，未提交外部渠道）');
  lines.push('');
  lines.push('一、问题描述');
  lines.push(document.problemDescription);
  if (document.impactObjects.length > 0) {
    lines.push('');
    lines.push('二、影响对象');
    for (const item of document.impactObjects) lines.push(`- ${item}`);
  }
  lines.push('');
  lines.push('三、已确认事实（含来源）');
  if (document.confirmedFacts.length > 0) {
    for (const fact of document.confirmedFacts) lines.push(`- ${fact.statement}（${factSourceNote(fact, document.runId)}）`);
  } else {
    lines.push('- 暂无系统确认事实。');
  }
  lines.push('');
  lines.push('四、已做排查步骤与你的观察');
  if (document.stepsTaken.length > 0) {
    for (const step of document.stepsTaken) lines.push(`- ${stepLine(step)}`);
  } else {
    lines.push('- 无排查步骤记录。');
  }
  lines.push('');
  lines.push('五、仍未知');
  if (document.unknowns.length > 0) {
    for (const item of document.unknowns) lines.push(`- ${item}`);
  } else {
    lines.push('- 无额外未确认项。');
  }
  lines.push('');
  lines.push('六、建议下一步');
  if (document.suggestedNextSteps.length > 0) {
    for (const item of document.suggestedNextSteps) lines.push(`- ${item}`);
  } else {
    lines.push('- 由接手人结合现场情况决定。');
  }
  lines.push('');
  lines.push('七、用户补充（用户提供，未经系统验证，不作为系统证据）');
  const supplement = document.userSupplement;
  if (supplement && (supplement.impactScope || supplement.contact || supplement.expectedBy || supplement.notes)) {
    if (supplement.impactScope) lines.push(`- 影响范围：${supplement.impactScope}`);
    if (supplement.contact) lines.push(`- 联系方式：${supplement.contact}`);
    if (supplement.expectedBy) lines.push(`- 期望时限：${supplement.expectedBy}`);
    if (supplement.notes) lines.push(`- 备注：${supplement.notes}`);
  } else {
    lines.push('- 暂无用户补充。');
  }
  lines.push('');
  lines.push(`生成时间：${document.createdAt} · 生成 Run：${document.runId}`);
  return lines.join('\n');
}

/** Markdown 导出（前端下载）。 */
export function handoffToMarkdown(document: HandoffDocumentLike): string {
  const lines: string[] = [];
  lines.push('# OpsMind 交接材料');
  lines.push('');
  lines.push('> 状态：已生成交接材料（未提交外部渠道；问题未标记为已解决）。');
  lines.push('');
  lines.push('## 问题描述');
  lines.push('');
  lines.push(document.problemDescription);
  lines.push('');
  if (document.impactObjects.length > 0) {
    lines.push('## 影响对象');
    lines.push('');
    for (const item of document.impactObjects) lines.push(`- ${item}`);
    lines.push('');
  }
  lines.push('## 已确认事实（含来源）');
  lines.push('');
  if (document.confirmedFacts.length > 0) {
    for (const fact of document.confirmedFacts) {
      lines.push(`- ${fact.statement}`);
      lines.push(`  - 来源：${factSourceNote(fact, document.runId)}`);
    }
  } else {
    lines.push('- 暂无系统确认事实。');
  }
  lines.push('');
  lines.push('## 已做排查步骤与你的观察');
  lines.push('');
  if (document.stepsTaken.length > 0) {
    for (const step of document.stepsTaken) lines.push(`- ${stepLine(step)}`);
  } else {
    lines.push('- 无排查步骤记录。');
  }
  lines.push('');
  lines.push('## 仍未知');
  lines.push('');
  if (document.unknowns.length > 0) {
    for (const item of document.unknowns) lines.push(`- ${item}`);
  } else {
    lines.push('- 无额外未确认项。');
  }
  lines.push('');
  lines.push('## 建议下一步');
  lines.push('');
  if (document.suggestedNextSteps.length > 0) {
    for (const item of document.suggestedNextSteps) lines.push(`- ${item}`);
  } else {
    lines.push('- 由接手人结合现场情况决定。');
  }
  lines.push('');
  lines.push('## 用户补充（用户提供，未经系统验证，不作为系统证据）');
  lines.push('');
  const supplement = document.userSupplement;
  if (supplement && (supplement.impactScope || supplement.contact || supplement.expectedBy || supplement.notes)) {
    if (supplement.impactScope) lines.push(`- 影响范围：${supplement.impactScope}`);
    if (supplement.contact) lines.push(`- 联系方式：${supplement.contact}`);
    if (supplement.expectedBy) lines.push(`- 期望时限：${supplement.expectedBy}`);
    if (supplement.notes) lines.push(`- 备注：${supplement.notes}`);
  } else {
    lines.push('- 暂无用户补充。');
  }
  lines.push('');
  lines.push(`---`);
  lines.push(`生成时间：${document.createdAt} · 生成 Run：${document.runId}`);
  return lines.join('\n');
}
