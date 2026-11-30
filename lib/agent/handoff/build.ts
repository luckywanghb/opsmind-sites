/**
 * MVP2.1 结构化交接：材料组装（代码负责结构校验与来源装订）。
 *
 * 模型只产出 HandoffSummaryOutput（问题描述/影响对象/事实陈述/未知项/
 * 建议下一步）；来源装订全部由代码完成：
 * - SYSTEM 事实优先绑定当次 Run 的证据清单；交接生成步骤显式提供的前序
 *   Run 证据可以按 Pn 或唯一原始 evidenceId 绑定，否则降级为 UNVERIFIED
 *   （证据不足如实标注，绝不为好看而补全猜测）。
 * - 已做步骤与观察记录来自 MVP2.0 排查会话结构，观察一律标记
 *   USER_OBSERVATION。
 * - 用户补充只写入 userSupplement，与系统摘要分离，不升级为系统证据。
 */

import {
  HANDOFF_MODEL_FACT_SOURCES,
  MAX_HANDOFF_FACT_LENGTH,
  MAX_HANDOFF_IMPACT_OBJECTS,
  MAX_HANDOFF_ITEMS,
  MAX_HANDOFF_NEXT_STEPS,
  MAX_HANDOFF_PROBLEM_LENGTH,
  isRecord,
  type EvidenceItem,
  type HandoffDocument,
  type HandoffFact,
  type HandoffFactSource,
  type HandoffStepRecord,
  type HandoffSummaryOutput,
  type HandoffSupplementInput,
  type HandoffUserSupplement,
  type PriorEvidenceRecord,
  type TroubleshootingState,
} from '../types';
import { findSopStep, resolveSopDocument } from '@/lib/sop/documents';

const MAX_STATEMENT_LENGTH = MAX_HANDOFF_FACT_LENGTH;

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}

function boundedList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const entry of value) {
    const text = boundedText(entry, maxLength);
    if (text && !items.includes(text)) items.push(text);
    if (items.length >= maxItems) break;
  }
  return items;
}

/**
 * 严格解析 HANDOFF_GENERATION 结构化摘要输出。任何字段缺失/越界/类型
 * 错误都抛错（由结构化调用层计入矫正预算），绝不静默补默认值充当
 * 模型生成内容。
 */
export function parseHandoffSummary(value: unknown): HandoffSummaryOutput {
  if (!isRecord(value)) throw new Error('handoff summary must be an object');
  const problemDescription = boundedText(value.problem_description ?? value.problemDescription, MAX_HANDOFF_PROBLEM_LENGTH);
  if (!problemDescription) throw new Error('handoff summary problem_description is required');
  const factsValue = value.confirmed_facts ?? value.confirmedFacts;
  if (!Array.isArray(factsValue)) throw new Error('handoff summary confirmed_facts must be an array');
  const confirmedFacts: HandoffSummaryOutput['confirmedFacts'] = [];
  for (const entry of factsValue.slice(0, MAX_HANDOFF_ITEMS)) {
    if (!isRecord(entry)) throw new Error('handoff summary fact must be an object');
    const statement = boundedText(entry.statement, MAX_STATEMENT_LENGTH);
    if (!statement) throw new Error('handoff summary fact statement is required');
    const sourceRaw = entry.source ?? 'SYSTEM';
    if (typeof sourceRaw !== 'string' || !HANDOFF_MODEL_FACT_SOURCES.includes(sourceRaw as (typeof HANDOFF_MODEL_FACT_SOURCES)[number])) {
      throw new Error('handoff summary fact source must be SYSTEM or USER');
    }
    const evidenceId = boundedText(entry.evidence_id ?? entry.evidenceId, 64);
    confirmedFacts.push({ statement, evidenceId, source: sourceRaw as HandoffSummaryOutput['confirmedFacts'][number]['source'] });
  }
  return {
    problemDescription,
    impactObjects: boundedList(value.impact_objects ?? value.impactObjects, MAX_HANDOFF_IMPACT_OBJECTS, 200),
    confirmedFacts,
    unknowns: boundedList(value.unknowns, MAX_HANDOFF_ITEMS, MAX_STATEMENT_LENGTH),
    suggestedNextSteps: boundedList(value.suggested_next_steps ?? value.suggestedNextSteps, MAX_HANDOFF_NEXT_STEPS, MAX_STATEMENT_LENGTH),
  };
}

export interface BuildHandoffInput {
  summary: HandoffSummaryOutput;
  session: TroubleshootingState | null;
  evidenceItems: EvidenceItem[];
  /** Compact projections from preceding runs, supplied only by graph handoff. */
  priorEvidence?: PriorEvidenceRecord[];
  runId: string | null;
  threadId: string | null;
  now: string;
  handoffId?: string;
}

function newId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `handoff-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** 装订步骤记录（来自排查会话结构；锁定的 SOP 版本不可用时退回呈现序号）。 */
function bindSteps(session: TroubleshootingState | null): HandoffStepRecord[] {
  if (!session) return [];
  const doc = resolveSopDocument(session.sopDocumentId, session.sopVersion);
  const records: HandoffStepRecord[] = [];
  session.steps.slice(-MAX_HANDOFF_ITEMS).forEach((step, index) => {
    const fromDoc = doc ? doc.steps.findIndex((item) => item.stepId === step.stepId) : -1;
    const stepIndex = fromDoc >= 0 ? fromDoc + 1 : index + 1;
    const title = doc ? (findSopStep(doc, step.stepId)?.title ?? step.stepId) : step.stepId;
    records.push({
      stepIndex,
      stepId: step.stepId,
      title,
      observationOutcome: step.observation?.outcome ?? null,
      observationText: step.observation ? step.observation.text.slice(0, MAX_STATEMENT_LENGTH) : null,
      resolution: step.resolution,
    });
  });
  return records;
}

/**
 * 装订事实来源：USER 永远保留用户观察；SYSTEM 事实优先绑定当前 Run，
 * 再按 Pn 位置或唯一的原始 evidenceId 绑定前序 Run，最后降级
 * UNVERIFIED。前序绑定保留原始 evidenceId/runId。
 */
function bindFacts(input: BuildHandoffInput): HandoffFact[] {
  const currentEvidenceIds = new Set(
    input.evidenceItems.map((item) => item.evidenceId),
  );
  const priorEvidence = input.priorEvidence ?? [];

  function priorByReference(reference: string): PriorEvidenceRecord | null {
    const position = /^P([1-9][0-9]*)$/.exec(reference);
    if (position) {
      const index = Number(position[1]) - 1;
      if (index >= 0 && index < priorEvidence.length) return priorEvidence[index];
    }
    const matches = priorEvidence.filter((item) => item.evidenceId === reference);
    return matches.length === 1 ? matches[0] : null;
  }

  const facts: HandoffFact[] = [];
  for (const fact of input.summary.confirmedFacts) {
    let source: HandoffFactSource;
    let evidenceId: string | null = null;
    let runId: string | null = null;
    if (fact.source === 'USER') {
      source = 'USER_OBSERVATION';
    } else if (fact.evidenceId && currentEvidenceIds.has(fact.evidenceId)) {
      source = 'SYSTEM_EVIDENCE';
      evidenceId = fact.evidenceId;
      runId = input.runId;
    } else if (fact.evidenceId) {
      const prior = priorByReference(fact.evidenceId);
      if (prior) {
        source = 'SYSTEM_EVIDENCE';
        evidenceId = prior.evidenceId;
        runId = prior.runId;
      } else {
        // 证据不足的项目如实标未验证，不补全猜测。
        source = 'UNVERIFIED';
      }
    } else {
      // 证据不足的项目如实标未验证，不补全猜测。
      source = 'UNVERIFIED';
    }
    facts.push({ statement: fact.statement, source, evidenceId, runId, stepIndex: null });
  }
  return facts.slice(0, MAX_HANDOFF_ITEMS);
}

/** 未知项：以模型产出为准，合并排查会话记录中尚未覆盖的未知项。 */
function bindUnknowns(summary: HandoffSummaryOutput, session: TroubleshootingState | null): string[] {
  const merged = [...summary.unknowns];
  for (const item of session?.unknowns ?? []) {
    const text = item.trim().slice(0, MAX_STATEMENT_LENGTH);
    if (text && !merged.includes(text)) merged.push(text);
  }
  return merged.slice(0, MAX_HANDOFF_ITEMS);
}

export function buildHandoffDocument(input: BuildHandoffInput): HandoffDocument {
  const stepsTaken = bindSteps(input.session);
  return {
    handoffId: input.handoffId ?? newId(),
    threadId: input.threadId,
    runId: input.runId ?? 'unknown-run',
    status: 'GENERATED',
    createdAt: input.now,
    problemDescription: input.summary.problemDescription,
    impactObjects: input.summary.impactObjects,
    confirmedFacts: bindFacts(input),
    stepsTaken,
    unknowns: bindUnknowns(input.summary, input.session),
    suggestedNextSteps: input.summary.suggestedNextSteps,
    userSupplement: null,
  };
}

/** 合并用户补充：只触碰 userSupplement，系统生成部分原样保留。 */
export function applyHandoffSupplement(
  document: HandoffDocument,
  fields: HandoffSupplementInput,
  now: string,
): HandoffDocument {
  const supplement: HandoffUserSupplement = {
    impactScope: boundedText(fields.impactScope, 500),
    contact: boundedText(fields.contact, 500),
    expectedBy: boundedText(fields.expectedBy, 500),
    notes: boundedText(fields.notes, 1000),
    updatedAt: now,
  };
  return { ...document, userSupplement: supplement };
}

export function emptySupplementInput(): HandoffSupplementInput {
  return { impactScope: null, contact: null, expectedBy: null, notes: null };
}
