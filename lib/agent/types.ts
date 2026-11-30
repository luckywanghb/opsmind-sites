/**
 * Provider-neutral OpsMind contracts.
 *
 * This file intentionally contains plain TypeScript values rather than SDK
 * or database models.  The graph, tools, and persistence adapters all share
 * these bounded shapes, while public route handlers expose only projections
 * of them.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export const MAX_MESSAGE_LENGTH = 8_000;
export const MAX_THREAD_ID_LENGTH = 128;
export const MAX_SOURCE_CONTEXT_LENGTH = 512;
export const RECENT_TURN_LIMIT = 6;
export const MAX_EVIDENCE_ITEMS = 50;
export const MAX_EVIDENCE_BYTES = 64 * 1024;
export const MAX_PRIOR_EVIDENCE_ITEMS = 12;
export const MAX_PRIOR_EVIDENCE_BYTES = 24 * 1024;
export const MAX_EVIDENCE_STRING_LENGTH = 2_000;
export const MAX_LOOP_ROUNDS = 8;
export const MAX_TOOL_CALLS = 12;
export const MAX_RETRIES = 2;
export const TOOL_TIMEOUT_SECONDS = 30;

export const PRIMARY_INTENTS = [
  'SYSTEM_OPERATION',
  'BUSINESS_RULE',
  'ACCESS_ISSUE',
  'WORKFLOW_ISSUE',
  'DATA_ISSUE',
  'OTHER',
] as const;
export type PrimaryIntent = (typeof PRIMARY_INTENTS)[number];

export const REQUEST_TYPES = [
  'HOW_TO',
  'EXPLAIN',
  'DIAGNOSE',
  'CHECK_STATUS',
  'EXECUTE_CHANGE',
  'CONTINUE_CASE',
  'CONFIRM_RESOLVED',
  'OTHER',
] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const RISK_SIGNALS = [
  'NONE',
  'PRIVILEGED_CHANGE',
  'BROAD_OUTAGE',
  'SECURITY_SUSPECTED',
  'DESTRUCTIVE_OPERATION',
] as const;
export type RiskSignal = (typeof RISK_SIGNALS)[number];

export const AGENT_ACTIONS = [
  'ASK_USER',
  'SEARCH',
  'REPLY',
  'SOP_GUIDE',
  'TRANSFER_HUMAN',
  'END_CONVERSATION',
] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];

export const TASK_STATUSES = [
  'ACTIVE',
  'WAITING_USER',
  'INVESTIGATING',
  'READY_TO_REPLY',
  'TRANSFERRED',
  'RESOLVED',
  'CLOSED',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const RESOLUTION_STATUSES = [
  'UNKNOWN',
  'UNRESOLVED',
  'PARTIALLY_RESOLVED',
  'RESOLVED',
] as const;
export type ResolutionStatus = (typeof RESOLUTION_STATUSES)[number];

export const CONVERSATION_STATUSES = [
  'ACTIVE',
  'WAITING_USER',
  'RESOLVED',
  'TRANSFERRED',
  'CLOSED',
] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const MODEL_PROFILES = ['CHEAP', 'STRONG', 'FALLBACK'] as const;
export type ModelProfile = (typeof MODEL_PROFILES)[number];

export const MODEL_TASKS = [
  'REQUEST_UNDERSTANDING',
  'ACTION_DECISION',
  'TOOL_SELECTION',
  'TOOL_RESULT_REVIEW',
  'CLARIFICATION',
  'RESPONSE_GENERATION',
  'HANDOFF_GENERATION',
  'SOP_STEP_DECISION',
] as const;
export type ModelTask = (typeof MODEL_TASKS)[number];

/**
 * Safe categories for a structured model invocation.  The first three are
 * content/field-contract failures that may receive one bounded correction;
 * response envelope, transport, grounding and tool-policy failures are kept
 * separate so they cannot be retried as if the model output were malformed.
 */
export const STRUCTURED_FAILURE_CATEGORIES = [
  'invocation_failed',
  'empty_output',
  'json_decode',
  'schema_mismatch',
  'response_metadata',
  'grounding_validation',
  'tool_policy',
] as const;
export type StructuredFailureCategory = (typeof STRUCTURED_FAILURE_CATEGORIES)[number];

/** Public-safe metadata for one structured model attempt. */
export interface StructuredAttemptMetadata {
  attempt: number;
  correction: boolean;
  model: string;
  category: StructuredFailureCategory | null;
  latencyMs: number | null;
}

export const TERMINAL_MODES = [
  'REPLY',
  'ASK_USER',
  'TRANSFER_HUMAN',
  'END_CONVERSATION',
] as const;
export type GroundedTerminalMode = (typeof TERMINAL_MODES)[number];

export const PRESENTATION_INTENTS = [
  'FACTS',
  'FACT_SUMMARY',
  'FACTS_WITH_LIMITATION',
  'LIMITED_FACTS',
  'NOT_FOUND',
  'CLARIFICATION',
  'HANDOFF',
  'CLOSE',
] as const;
export type ResponsePresentationIntent = (typeof PRESENTATION_INTENTS)[number];

export const GROUNDING_LIMITATIONS = [
  'NONE',
  'CAUSE_UNAVAILABLE',
  'THRESHOLD_UNAVAILABLE',
  'ENTITLEMENT_UNAVAILABLE',
  'REMEDIATION_UNAVAILABLE',
  'MATCH_UNAVAILABLE',
  'SCOPE_UNAVAILABLE',
  'EVIDENCE_INSUFFICIENT',
  'MISSING_CAUSE',
  'MISSING_THRESHOLD',
] as const;
export type GroundingLimitation = (typeof GROUNDING_LIMITATIONS)[number];

export const CLARIFICATION_TARGETS = [
  'GENERIC',
  'IDENTIFIER',
  'USER_ID',
  'SYSTEM_ID',
  'SITE',
  'SCOPE',
] as const;
export type ClarificationTarget = (typeof CLARIFICATION_TARGETS)[number];

export const RUN_LIFECYCLE_STATUSES = ['STARTED', 'SUCCEEDED', 'FAILED'] as const;
export type RunLifecycleStatus = (typeof RUN_LIFECYCLE_STATUSES)[number];

export const TOOL_RESULT_STATUSES = [
  'found',
  'not_found',
  'insufficient_evidence',
] as const;
export type ToolResultStatus = (typeof TOOL_RESULT_STATUSES)[number];

export const TOOL_MODES = ['READ_ONLY', 'WRITE'] as const;
export type ToolMode = (typeof TOOL_MODES)[number];

export type ConversationRole = 'USER' | 'ASSISTANT';

export interface ConversationTurnContext {
  role: ConversationRole;
  content: string;
}

/**
 * MVP2.0 分步 SOP 排查契约。
 *
 * 排查会话状态机与单次 Run 解耦：进度落在 TroubleshootingState，随会话
 * checkpoint 持久化，刷新/重进后从 checkpoint 恢复，而不是从聊天历史
 * 文本推断。用户观察与用户反馈永远带 USER_OBSERVATION 来源标记，不得
 * 呈现为系统已验证事实。
 */
export const SOP_STEP_OUTCOMES = [
  'EFFECTIVE',
  'INEFFECTIVE',
  'UNCLEAR',
  'UNABLE',
] as const;
export type SopStepOutcome = (typeof SOP_STEP_OUTCOMES)[number];

export const SOP_SESSION_STATUSES = [
  'ACTIVE',
  'AWAITING_OBSERVATION',
  'PAUSED',
  'RESOLVED',
  'EXITED_UNRESOLVED',
  'ABORTED',
] as const;
export type SopSessionStatus = (typeof SOP_SESSION_STATUSES)[number];

/** Terminal statuses keep "用户确认解决" (RESOLVED) distinct from "模型回答结束/退出" (EXITED_UNRESOLVED, ABORTED). */
export const TERMINAL_SOP_SESSION_STATUSES = [
  'RESOLVED',
  'EXITED_UNRESOLVED',
  'ABORTED',
] as const;

export const SOP_OBSERVATION_SOURCE = 'USER_OBSERVATION' as const;

export interface SopObservationRecord {
  requestId: string;
  text: string;
  outcome: SopStepOutcome;
  source: typeof SOP_OBSERVATION_SOURCE;
  submittedAt: string;
}

export interface SopStepExecution {
  stepId: string;
  presentedAt: string;
  observation: SopObservationRecord | null;
  /** 该呈现上的观察尝试次数（UNCLEAR/UNABLE 计重试，受 maxAttemptsPerStep 约束）。 */
  attempts: number;
  resolution: 'ADVANCED' | 'BRANCHED' | null;
  nextStepId: string | null;
}

export interface TroubleshootingState {
  sessionId: string;
  threadId: string;
  sopDocumentId: string;
  /** 排查启动时锁定的 SOP 版本；知识更新不得改变已执行步骤的依据。 */
  sopVersion: string;
  currentStepId: string | null;
  status: SopSessionStatus;
  steps: SopStepExecution[];
  unknowns: string[];
  startedAt: string;
  updatedAt: string;
  exitReason: string | null;
}

export const SOP_DECISIONS = [
  'START',
  'RECORD_OBSERVATION',
  'PRESENT_STEP',
  'CONFIRM_RESOLVED',
  'PAUSE',
  'RESUME',
  'EXIT_UNRESOLVED',
  'ABORT',
  'NOT_SOP',
  // MVP2.2: 当前步骤需要日志证据时由模型选择；代码负责校验会话状态、
  // 预算并驱动一次受限 log_query，结果作为证据带回排查决策。
  'QUERY_LOGS',
] as const;
export type SopDecision = (typeof SOP_DECISIONS)[number];

/** Structured output of the SOP_STEP_DECISION model task (code owns validation). */
export interface SopStepDecisionOutput {
  decision: SopDecision;
  sopDocumentId: string | null;
  observationOutcome: SopStepOutcome | null;
  branchCondition: string | null;
  unknowns: string[];
  guidance: string;
}

export interface IdentityState {
  userId: string | null;
  siteId: string | null;
  department: string | null;
  roles: string[];
  sourceContext: JsonObject;
}

export interface ConversationState {
  threadId: string;
  originalQuery: string;
  currentQuery: string;
  summary: string;
  previousResolutionStatus: ResolutionStatus;
  recentTurns: ConversationTurnContext[];
  importantEntities: Record<string, string | number | boolean>;
  lastAssistantMessage: string | null;
}

export interface UnderstandingState {
  primaryIntent: PrimaryIntent | null;
  requestType: RequestType | null;
  symptom: string | null;
  entities: JsonObject;
  riskSignal: RiskSignal;
  uncertainty: string | null;
}

export interface TaskState {
  objective: string | null;
  status: TaskStatus;
  constraints: string[];
}

export interface LoopState {
  roundCount: number;
  toolCallCount: number;
  retryCount: number;
  maxRounds: number;
  maxToolCalls: number;
  maxRetries: number;
  toolTimeoutSeconds: number;
}

export interface FactsState {
  confirmed: string[];
  unresolvedQuestions: string[];
}

export interface EvidenceItem {
  evidenceId: string | null;
  source: string;
  summary: string;
  keyFields: JsonObject;
  metadata: JsonObject;
  artifactRef: string | null;
  timestamp: string;
}

/**
 * Compact evidence projection carried across conversation runs.  Prior
 * evidence is context for a later handoff only; it is not current-run
 * grounding evidence for ordinary replies.
 */
export interface PriorEvidenceRecord {
  evidenceId: string;
  runId: string;
  source: string;
  summary: string;
  keyFields: JsonObject;
  timestamp: string;
}

export interface EvidenceState {
  items: EvidenceItem[];
  /** Evidence from completed earlier runs, when a checkpoint supplied it. */
  prior?: PriorEvidenceRecord[];
}

export interface DecisionState {
  action: AgentAction | null;
  goal: string | null;
  rationale: string | null;
}

export interface ToolState {
  selectedTool: string | null;
  arguments: JsonObject;
  expectedResolution: string | null;
  reviewSummary: string | null;
  evidenceSufficient: boolean | null;
  recommendedAction: AgentAction | null;
  lastResultStatus: ToolResultStatus | null;
  lastErrorCode: string | null;
}

export interface SafetyState {
  capabilityMode: 'READ_ONLY';
  blockedReason: string | null;
}

/**
 * MVP2.1 结构化交接契约。
 *
 * 交接材料是在现有 handoff 结构（HandoffState / HANDOFF_GENERATION /
 * TRANSFER_HUMAN / agent_runs.handoff_json）之上扩展的一等对象，不另建
 * 平行概念。关键事实必须带来源（evidenceId / runId / 排查步骤序号）；
 * 用户补充与系统生成摘要分离保存，用户修改不升级为系统证据；未接外
 * 部渠道，材料状态只表达「已生成交接材料」，绝不表达「已提交」。
 */
export const HANDOFF_FACT_SOURCES = [
  'SYSTEM_EVIDENCE',
  'USER_OBSERVATION',
  'UNVERIFIED',
] as const;
export type HandoffFactSource = (typeof HANDOFF_FACT_SOURCES)[number];

export const HANDOFF_DOCUMENT_STATUSES = ['GENERATED'] as const;
export type HandoffDocumentStatus = (typeof HANDOFF_DOCUMENT_STATUSES)[number];

export const HANDOFF_MODEL_FACT_SOURCES = ['SYSTEM', 'USER'] as const;
export type HandoffModelFactSource = (typeof HANDOFF_MODEL_FACT_SOURCES)[number];

export const MAX_HANDOFF_PROBLEM_LENGTH = 1_000;
export const MAX_HANDOFF_ITEMS = 20;
export const MAX_HANDOFF_IMPACT_OBJECTS = 10;
export const MAX_HANDOFF_NEXT_STEPS = 10;
export const MAX_HANDOFF_FACT_LENGTH = 500;
export const MAX_HANDOFF_SUPPLEMENT_LENGTH = 500;

/** 关键事实：statement 为模型摘要，source 由代码装订，evidenceId/runId/stepIndex 可空。 */
export interface HandoffFact {
  statement: string;
  source: HandoffFactSource;
  evidenceId: string | null;
  /** 形成该证据的 Run（system 证据为生成材料当次 Run 的可追溯标识）。 */
  runId: string | null;
  /** 关联的排查步骤序号（1 起；无关联为 null）。 */
  stepIndex: number | null;
}

/** 已做排查步骤与观察记录（来自 MVP2.0 排查会话，观察一律为用户观察）。 */
export interface HandoffStepRecord {
  stepIndex: number;
  stepId: string;
  title: string;
  observationOutcome: SopStepOutcome | null;
  observationText: string | null;
  resolution: 'ADVANCED' | 'BRANCHED' | null;
}

/** 用户补充：与系统生成摘要分离保存，不作为系统证据。 */
export interface HandoffUserSupplement {
  impactScope: string | null;
  contact: string | null;
  expectedBy: string | null;
  notes: string | null;
  updatedAt: string;
}

export interface HandoffDocument {
  handoffId: string;
  threadId: string | null;
  /** 生成该材料的 Run id。 */
  runId: string;
  /** 只表达「已生成交接材料」；未接外部渠道，不存在「已提交」状态。 */
  status: HandoffDocumentStatus;
  createdAt: string;
  problemDescription: string;
  /** 影响对象（系统/工单/用户标识），模型产出、代码限界。 */
  impactObjects: string[];
  confirmedFacts: HandoffFact[];
  stepsTaken: HandoffStepRecord[];
  unknowns: string[];
  suggestedNextSteps: string[];
  userSupplement: HandoffUserSupplement | null;
}

/** HANDOFF_GENERATION 结构化摘要输出（模型侧契约，来源由代码装订校验）。 */
export interface HandoffSummaryOutput {
  problemDescription: string;
  impactObjects: string[];
  confirmedFacts: Array<{
    statement: string;
    evidenceId: string | null;
    source: HandoffModelFactSource;
  }>;
  unknowns: string[];
  suggestedNextSteps: string[];
}

export interface HandoffSupplementInput {
  impactScope: string | null;
  contact: string | null;
  expectedBy: string | null;
  notes: string | null;
}

export interface HandoffState {
  required: boolean;
  summary: string | null;
  /** MVP2.1: 结构化交接材料（旧 run 记录无此字段，读取为 null）。 */
  document: HandoffDocument | null;
}

export interface ResponseState {
  message: string | null;
  isFinal: boolean;
}

/** Run-scoped, non-persisted harness metadata the graph needs (e.g. idempotency keys). */
export interface RunMetaState {
  requestId: string | null;
  /** MVP2.1: 当前 Run 标识，用于交接材料来源装订。 */
  runId: string | null;
}

export interface OpsAgentState {
  meta: RunMetaState;
  identity: IdentityState;
  conversation: ConversationState;
  understanding: UnderstandingState;
  task: TaskState;
  loop: LoopState;
  facts: FactsState;
  evidence: EvidenceState;
  decision: DecisionState;
  tool: ToolState;
  safety: SafetyState;
  handoff: HandoffState;
  response: ResponseState;
  troubleshooting: TroubleshootingState | null;
}

export interface RequestUnderstandingOutput {
  primaryIntent: PrimaryIntent;
  requestType: RequestType;
  symptom: string | null;
  entities: JsonObject;
  riskSignal: RiskSignal;
  uncertainty: string | null;
}

export interface ActionDecisionOutput {
  action: AgentAction;
  goal: string;
  rationale: string;
}

export interface ToolSelectionOutput {
  selectedTool: string;
  arguments: JsonObject;
  expectedResolution: string;
}

export interface ToolResultReviewOutput {
  evidenceSufficient: boolean;
  summary: string;
  confirmedFacts: string[];
  unresolvedQuestions: string[];
  recommendedAction: AgentAction;
}

export interface EvidenceReference {
  evidenceId: string;
  path: string;
}

export interface GroundedResponsePlanOutput {
  terminalMode: GroundedTerminalMode;
  presentationIntent: ResponsePresentationIntent;
  evidenceReferences: EvidenceReference[];
  limitation: GroundingLimitation;
  clarificationTarget: ClarificationTarget;
}

export interface TraceStep {
  sequence: number;
  node: string;
  task: ModelTask | 'HARNESS';
  profile: ModelProfile | 'HARNESS';
  status: 'completed' | 'failed' | 'blocked';
  summary: string;
}

export interface AgentResult {
  state: OpsAgentState;
  trace: TraceStep[];
}

export interface ToolInvocationResult {
  toolName: string;
  status: 'completed' | 'failed' | 'blocked';
  output: ToolResponse | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface ToolResponse {
  result_status: ToolResultStatus;
  message?: string;
  [key: string]: JsonValue | undefined;
}

export interface ToolFieldPresentation {
  label: string;
  unit?: string;
  valueKind: 'string' | 'number' | 'boolean' | 'array' | 'object';
  semantic?: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  mode: ToolMode;
  timeoutSeconds: number;
  retryable: boolean;
  fields: Record<string, ToolFieldPresentation>;
}

export interface ToolRegistration<Req extends JsonObject = JsonObject, Res extends ToolResponse = ToolResponse> {
  spec: ToolSpec;
  validateRequest(value: JsonObject): Req;
  validateResponse(value: unknown): Res;
  execute(request: Req): Promise<Res>;
}

export interface RecentCheckpoint {
  threadId: string;
  revision: number;
  originalQuery: string;
  previousResolutionStatus: ResolutionStatus;
  siteId: string | null;
  taskObjective: string | null;
  taskConstraints: string[];
  confirmedFacts: string[];
  unresolvedQuestions: string[];
  understandingSummary: string;
  importantEntities: Record<string, string | number | boolean>;
  lastAssistantMessage: string | null;
  latestRunId: string | null;
  /** Compact evidence projections from preceding runs, when present. */
  priorEvidence?: PriorEvidenceRecord[];
  /** MVP2.0: persisted troubleshooting session (null when no session exists). */
  troubleshooting: TroubleshootingState | null;
  /** MVP2.1: 结构化交接材料（随会话持久化，刷新后仍可见；无则 null）。 */
  handoff: HandoffDocument | null;
  updatedAt: string;
}

export interface ConversationContextSnapshot {
  threadId: string;
  checkpoint: RecentCheckpoint | null;
  recentTurns: ConversationTurnContext[];
}

export interface OwnerIdentity {
  userId: string;
  email: string;
  displayName: string;
}

export interface SafeSourceContext {
  channel: string | null;
  userId: string;
  siteId: string | null;
}

export interface RunStepRecord {
  sequence: number;
  node: string;
  task: ModelTask | 'HARNESS';
  profile: ModelProfile | 'HARNESS';
  status: 'completed' | 'failed' | 'blocked';
  summary: string;
}

export interface RunRecord {
  runId: string;
  requestId: string;
  threadId: string | null;
  ownerUserId: string;
  lifecycleStatus: RunLifecycleStatus;
  agentTerminalStatus: string | null;
  inputMessage: string;
  sourceContext: SafeSourceContext;
  understanding: RequestUnderstandingOutput | null;
  decision: ActionDecisionOutput | null;
  finalReply: string | null;
  handoff: HandoffState | null;
  steps: RunStepRecord[];
  evidence: EvidenceItem[];
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  errorCode: string | null;
  runtimeMetadata: Record<string, string>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFiniteJson(value: unknown, depth = 0): value is JsonValue {
  if (depth > 4) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isFiniteJson(item, depth + 1));
  if (!isRecord(value)) return false;
  return Object.keys(value).every(
    (key) => key.length <= 256 && isFiniteJson(value[key], depth + 1),
  );
}

export function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

export function boundedText(value: unknown, max: number, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} must be a non-blank string`);
  }
  if (value.length > max) throw new Error(`${field} exceeds its size limit`);
  return value;
}

export function finiteObject(value: unknown, field: string): JsonObject {
  if (!isRecord(value) || !isFiniteJson(value)) {
    throw new Error(`${field} must be a finite JSON object`);
  }
  return value as JsonObject;
}

export function uniqueBoundedStrings(
  values: unknown,
  maxItems: number,
  maxLength: number,
  field: string,
): string[] {
  if (!Array.isArray(values) || values.length > maxItems) {
    throw new Error(`${field} must be a bounded string array`);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const item = boundedText(value, maxLength, field);
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

export function enumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new Error(`${field} has an unsupported value`);
  }
  return value as T;
}

export function createInitialState(input: {
  threadId: string;
  message: string;
  identity: IdentityState;
  context?: ConversationContextSnapshot | null;
  requestId?: string | null;
  /** MVP2.1: 当前 Run 标识（交接材料来源装订）。 */
  runId?: string | null;
}): OpsAgentState {
  const checkpoint = input.context?.checkpoint;
  const recentTurns = (input.context?.recentTurns ?? []).slice(-RECENT_TURN_LIMIT);
  const originalQuery = checkpoint?.originalQuery ?? input.message;
  return {
    meta: { requestId: input.requestId ?? null, runId: input.runId ?? null },
    identity: input.identity,
    conversation: {
      threadId: input.threadId,
      originalQuery,
      currentQuery: input.message,
      summary: checkpoint?.understandingSummary ?? '',
      previousResolutionStatus: checkpoint?.previousResolutionStatus ?? 'UNKNOWN',
      recentTurns: recentTurns.map((turn) => ({
        role: turn.role,
        content: turn.content.slice(-2_000),
      })),
      importantEntities: checkpoint?.importantEntities ? { ...checkpoint.importantEntities } : {},
      lastAssistantMessage: checkpoint?.lastAssistantMessage ?? null,
    },
    understanding: {
      primaryIntent: null,
      requestType: null,
      symptom: null,
      entities: {},
      riskSignal: 'NONE',
      uncertainty: null,
    },
    task: {
      objective: checkpoint?.taskObjective ?? null,
      status: 'ACTIVE',
      constraints: [...(checkpoint?.taskConstraints ?? [])],
    },
    loop: {
      roundCount: 0,
      toolCallCount: 0,
      retryCount: 0,
      maxRounds: MAX_LOOP_ROUNDS,
      maxToolCalls: MAX_TOOL_CALLS,
      maxRetries: MAX_RETRIES,
      toolTimeoutSeconds: TOOL_TIMEOUT_SECONDS,
    },
    facts: {
      confirmed: [...(checkpoint?.confirmedFacts ?? [])],
      unresolvedQuestions: [...(checkpoint?.unresolvedQuestions ?? [])],
    },
    evidence: {
      items: [],
      // The array is intentionally copied so a run cannot mutate the
      // checkpoint-owned collection while graph nodes update current evidence.
      prior: [...(checkpoint?.priorEvidence ?? [])],
    },
    decision: { action: null, goal: null, rationale: null },
    tool: {
      selectedTool: null,
      arguments: {},
      expectedResolution: null,
      reviewSummary: null,
      evidenceSufficient: null,
      recommendedAction: null,
      lastResultStatus: null,
      lastErrorCode: null,
    },
    safety: { capabilityMode: 'READ_ONLY', blockedReason: null },
    handoff: { required: false, summary: null, document: checkpoint?.handoff ?? null },
    response: { message: null, isFinal: false },
    troubleshooting: checkpoint?.troubleshooting
      ? { ...checkpoint.troubleshooting, steps: checkpoint.troubleshooting.steps.map((step) => ({ ...step, observation: step.observation ? { ...step.observation } : null })), unknowns: [...checkpoint.troubleshooting.unknowns] }
      : null,
  };
}
