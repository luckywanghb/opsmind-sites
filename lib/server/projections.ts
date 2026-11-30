import type {
  EvidenceItem,
  HandoffDocument,
  RecentCheckpoint,
  RunRecord,
} from '@/lib/agent/types';
import {
  publicTroubleshooting,
  type TroubleshootingProjection,
} from '@/lib/sop/projections';
import type {
  ConversationThreadDetail,
  ConversationThreadRecord,
  ConversationTurnRecord,
  RunRecordSummary,
} from './persistence/contracts';
import type { SimulatedWorkOrderRecord } from './persistence/work-orders';

function evidence(item: EvidenceItem): Record<string, unknown> {
  return {
    evidence_id: item.evidenceId,
    source: item.source,
    summary: item.summary,
    key_fields: item.keyFields,
    metadata: item.metadata,
    artifact_ref: item.artifactRef,
    timestamp: item.timestamp,
  };
}

/** MVP2.1 交接材料投影：随线程详情暴露，刷新后仍可见可复制。 */
export function publicHandoff(
  value: HandoffDocument | null,
): Record<string, unknown> | null {
  if (!value) return null;
  return {
    handoff_id: value.handoffId,
    thread_id: value.threadId,
    run_id: value.runId,
    status: value.status,
    created_at: value.createdAt,
    problem_description: value.problemDescription,
    impact_objects: value.impactObjects,
    confirmed_facts: value.confirmedFacts.map((fact) => ({
      statement: fact.statement,
      source: fact.source,
      evidence_id: fact.evidenceId,
      run_id: fact.runId,
      step_index: fact.stepIndex,
    })),
    steps_taken: value.stepsTaken.map((step) => ({
      step_index: step.stepIndex,
      step_id: step.stepId,
      title: step.title,
      observation_outcome: step.observationOutcome,
      observation_text: step.observationText,
      resolution: step.resolution,
    })),
    unknowns: value.unknowns,
    suggested_next_steps: value.suggestedNextSteps,
    user_supplement: value.userSupplement,
  };
}

export function publicSimulatedWorkOrder(value: SimulatedWorkOrderRecord) {
  return {
    work_order_id: value.workOrderId,
    thread_id: value.threadId,
    handoff_id: value.handoffId,
    status: value.status,
    current_node: value.currentNode,
    current_handler: value.currentHandler,
    problem_summary: value.problemSummary,
    impact_objects: value.impactObjects,
    created_at: value.createdAt,
    updated_at: value.updatedAt,
  };
}

function checkpoint(
  value: RecentCheckpoint | null,
): Record<string, unknown> | null {
  if (!value) return null;
  return {
    thread_id: value.threadId,
    revision: value.revision,
    original_query: value.originalQuery,
    previous_resolution_status: value.previousResolutionStatus,
    site_id: value.siteId,
    task_objective: value.taskObjective,
    task_constraints: value.taskConstraints,
    confirmed_facts: value.confirmedFacts,
    unresolved_questions: value.unresolvedQuestions,
    understanding_summary: value.understandingSummary,
    important_entities: value.importantEntities,
    last_assistant_message: value.lastAssistantMessage,
    latest_run_id: value.latestRunId,
    troubleshooting: publicTroubleshooting(value.troubleshooting),
    handoff: publicHandoff(value.handoff),
    updated_at: value.updatedAt,
  };
}

export type { TroubleshootingProjection };

export function publicThread(
  value: ConversationThreadRecord,
): Record<string, unknown> {
  return {
    thread_id: value.threadId,
    owner_user_id: value.ownerUserId,
    created_at: value.createdAt,
    updated_at: value.updatedAt,
    status: value.status,
    original_query: value.originalQuery,
    previous_resolution_status: value.previousResolutionStatus,
    latest_run_id: value.latestRunId,
    turn_count: value.turnCount,
    revision: value.revision,
    active_run_id: value.activeRunId,
  };
}

export function publicTurn(
  value: ConversationTurnRecord,
): Record<string, unknown> {
  return {
    turn_id: value.turnId,
    thread_id: value.threadId,
    sequence: value.sequence,
    role: value.role,
    content: value.content,
    request_id: value.requestId,
    run_id: value.runId,
    created_at: value.createdAt,
  };
}

export function publicThreadDetail(
  value: ConversationThreadDetail,
): Record<string, unknown> {
  return {
    thread: publicThread(value.thread),
    turns: value.turns.map(publicTurn),
    checkpoint: checkpoint(value.checkpoint),
  };
}

export function publicRunSummary(
  value: RunRecordSummary,
): Record<string, unknown> {
  return {
    run_id: value.runId,
    request_id: value.requestId,
    thread_id: value.threadId,
    owner_user_id: value.ownerUserId,
    lifecycle_status: value.lifecycleStatus,
    agent_terminal_status: value.agentTerminalStatus,
    started_at: value.startedAt,
    completed_at: value.completedAt,
    duration_ms: value.durationMs,
    error_code: value.errorCode,
  };
}

export function publicRun(value: RunRecord): Record<string, unknown> {
  let progress: unknown[] = [];
  try {
    const parsed = JSON.parse(value.runtimeMetadata.progress_events ?? '[]');
    if (Array.isArray(parsed)) progress = parsed;
  } catch {
    progress = [];
  }
  return {
    run_id: value.runId,
    request_id: value.requestId,
    thread_id: value.threadId,
    owner_user_id: value.ownerUserId,
    lifecycle_status: value.lifecycleStatus,
    agent_terminal_status: value.agentTerminalStatus,
    input_message: value.inputMessage,
    source_context: {
      channel: value.sourceContext.channel,
      user_id: value.sourceContext.userId,
      site_id: value.sourceContext.siteId,
    },
    understanding: value.understanding
      ? {
          primary_intent: value.understanding.primaryIntent,
          request_type: value.understanding.requestType,
          symptom: value.understanding.symptom,
          entities: value.understanding.entities,
          risk_signal: value.understanding.riskSignal,
          uncertainty: value.understanding.uncertainty,
        }
      : null,
    decision: value.decision
      ? {
          action: value.decision.action,
          goal: value.decision.goal,
          rationale: value.decision.rationale,
        }
      : null,
    final_reply: value.finalReply,
    handoff: value.handoff
      ? { required: value.handoff.required, summary: value.handoff.summary }
      : null,
    steps: value.steps.map((step) => ({
      sequence: step.sequence,
      node: step.node,
      task: step.task,
      profile: step.profile,
      status: step.status,
      summary: step.summary,
    })),
    evidence: value.evidence.map(evidence),
    started_at: value.startedAt,
    completed_at: value.completedAt,
    duration_ms: value.durationMs,
    error_code: value.errorCode,
    runtime_metadata: value.runtimeMetadata,
    progress,
  };
}
