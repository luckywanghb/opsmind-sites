import {
  DeepSeekProvider,
  ModelGateway,
  ModelInvocationError,
  defaultRoutes,
  readStructuredReliabilityRecords,
  type StructuredNodeInvocationRecord,
} from '@/lib/agent/model';
import { runAgentWithTrace, type AgentProgressEvent } from '@/lib/agent/graph';
import { safeFailureSteps as projectSafeFailureSteps } from '@/lib/agent/errors';
import { serializeTroubleshootingState } from '@/lib/sop/machine';
import { publicTroubleshooting } from '@/lib/sop/projections';
import { ToolRegistry } from '@/lib/agent/tools';
import { defaultToolRegistrations } from '@/lib/agent/tools';
import {
  DEEPSEEK_MODEL_IDS,
  type ConfigModelRoutes,
  type ConfigSnapshot,
  type DeepSeekModelId,
} from '@/lib/config/contracts';
import {
  createInitialState,
  jsonBytes,
  MAX_PRIOR_EVIDENCE_BYTES,
  MAX_PRIOR_EVIDENCE_ITEMS,
  type ActionDecisionOutput,
  type ConversationStatus,
  type GroundedTerminalMode,
  type IdentityState,
  type JsonObject,
  MODEL_TASKS,
  STRUCTURED_FAILURE_CATEGORIES,
  type OpsAgentState,
  type OwnerIdentity,
  type PriorEvidenceRecord,
  type RecentCheckpoint,
  type RequestUnderstandingOutput,
  type RunRecord,
  type RunStepRecord,
  type SafeSourceContext,
  type TraceStep,
} from '@/lib/agent/types';
import {
  type ConversationLease,
  type ConversationRepository,
  type RunRepository,
} from '@/lib/server/persistence/contracts';
import { MAX_RUN_PROGRESS_EVENTS_BYTES, RUN_PROGRESS_EVENTS_METADATA_KEY } from '@/lib/server/persistence/contracts';
import type { SimulatedWorkOrderRepository } from '@/lib/server/persistence/work-orders';
import type { ConfigRepository, FeedbackRepository } from './config';
import { BUILTIN_CONFIG_VERSION_ID } from './config/defaults';
import type { ChatInput } from './api';

export interface SiteEnvironment {
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_BASE_URL?: string;
  OPSMIND_CHEAP_MODEL?: string;
  OPSMIND_STRONG_MODEL?: string;
  DEEPSEEK_REASONING_EFFORT?: string;
  DEEPSEEK_TIMEOUT_SECONDS?: string | number;
  OPSMIND_BUILD_SHA?: string;
  OPSMIND_APP_VERSION?: string;
  [key: string]: unknown;
}

export interface SiteRepositories {
  conversations: ConversationRepository;
  runs: RunRepository;
  config?: ConfigRepository;
  feedback?: FeedbackRepository;
  workOrders?: SimulatedWorkOrderRepository;
}

export interface ExecuteChatHooks {
  /** Live node-level progress while the agent graph runs. */
  onProgress?: (event: AgentProgressEvent) => void | Promise<void>;
}

export interface RuntimeBuildOptions {
  preview?: boolean;
  draftRevision?: number | null;
  ownerUserId?: string;
}

export interface SiteRuntime {
  gateway: ModelGateway;
  toolRegistry: ToolRegistry;
  repositories: SiteRepositories;
  environment: SiteEnvironment;
  configuration?: ConfigSnapshot;
  preview?: boolean;
  draftRevision?: number | null;
}

function allowlistedModel(value: unknown): value is DeepSeekModelId {
  return typeof value === 'string' && DEEPSEEK_MODEL_IDS.includes(value as DeepSeekModelId);
}

export function buildProductionGateway(environment: SiteEnvironment, configuredRoutes?: ConfigModelRoutes): ModelGateway {
  if (typeof environment.DEEPSEEK_API_KEY !== 'string' || !environment.DEEPSEEK_API_KEY.trim()) {
    throw new ModelInvocationError('DeepSeek model provider is not configured');
  }
  const provider = new DeepSeekProvider({
    apiKey: environment.DEEPSEEK_API_KEY,
    baseUrl: typeof environment.DEEPSEEK_BASE_URL === 'string' ? environment.DEEPSEEK_BASE_URL : undefined,
    cheapModel: typeof environment.OPSMIND_CHEAP_MODEL === 'string' ? environment.OPSMIND_CHEAP_MODEL : undefined,
    strongModel: typeof environment.OPSMIND_STRONG_MODEL === 'string' ? environment.OPSMIND_STRONG_MODEL : undefined,
    reasoningEffort: typeof environment.DEEPSEEK_REASONING_EFFORT === 'string' ? environment.DEEPSEEK_REASONING_EFFORT : undefined,
    timeoutSeconds: typeof environment.DEEPSEEK_TIMEOUT_SECONDS === 'number' ? environment.DEEPSEEK_TIMEOUT_SECONDS : typeof environment.DEEPSEEK_TIMEOUT_SECONDS === 'string' ? Number(environment.DEEPSEEK_TIMEOUT_SECONDS) : undefined,
  });
  const routes = defaultRoutes();
  if (configuredRoutes) {
    for (const profile of ['CHEAP', 'STRONG', 'FALLBACK'] as const) {
      const route = configuredRoutes[profile];
      if (route?.provider === 'deepseek' && allowlistedModel(route.model)) {
        routes[profile] = { provider: 'deepseek', model: route.model };
      }
    }
  } else {
    if (allowlistedModel(environment.OPSMIND_CHEAP_MODEL)) routes.CHEAP.model = environment.OPSMIND_CHEAP_MODEL;
    if (allowlistedModel(environment.OPSMIND_STRONG_MODEL)) routes.STRONG.model = environment.OPSMIND_STRONG_MODEL;
    routes.FALLBACK.model = routes.CHEAP.model;
  }
  return new ModelGateway({ routes, providers: { deepseek: provider } });
}

export function buildSiteRuntime(
  environment: SiteEnvironment,
  repositories: SiteRepositories,
  configuration?: ConfigSnapshot,
  options: RuntimeBuildOptions = {},
): SiteRuntime {
  const { workOrders } = repositories;
  const { ownerUserId } = options;
  return {
    gateway: buildProductionGateway(environment, configuration?.routes),
    toolRegistry: new ToolRegistry(defaultToolRegistrations({
      knowledgeDocuments: configuration?.knowledgeDocuments,
      lookupWorkOrder: workOrders && ownerUserId && !options.preview
        ? async (workOrderId) => {
            const workOrder = await workOrders.getById({ ownerUserId, workOrderId });
            if (!workOrder) return null;
            return {
              result_status: 'found',
              work_order_id: workOrder.workOrderId,
              status: workOrder.status,
              current_node: workOrder.currentNode,
              current_handler: workOrder.currentHandler,
              waiting_hours: workOrder.status === 'CLOSED'
                ? 0
                : Math.floor(durationMs(workOrder.createdAt) / 3_600_000),
              abnormal: false,
            };
          }
        : undefined,
    })),
    repositories,
    environment,
    configuration,
    preview: options.preview === true,
    draftRevision: options.draftRevision ?? null,
  };
}

function now(): string {
  return new Date().toISOString();
}

function durationMs(startedAt: string): number {
  const value = Date.parse(startedAt);
  return Number.isFinite(value) ? Math.max(0, Date.now() - value) : 0;
}

function errorCode(error: unknown): string {
  const candidate = error as { code?: unknown };
  if (typeof candidate.code === 'string' && /^[A-Z][A-Z0-9_]{1,127}$/.test(candidate.code)) return candidate.code;
  if (error instanceof SyntaxError) return 'REQUEST_VALIDATION_FAILED';
  return 'INTERNAL_SERVER_ERROR';
}

export function safeSteps(error: unknown): RunStepRecord[] {
  return projectSafeFailureSteps(error, errorCode(error));
}

function effectiveIdentity(owner: OwnerIdentity, input: ChatInput): { identity: IdentityState; safeSourceContext: SafeSourceContext; siteId: string | null } {
  const requestedSite = input.sourceContext.site_id;
  const siteId = typeof requestedSite === 'string' && requestedSite.trim() ? requestedSite.trim() : null;
  const sourceContext: JsonObject = { channel: input.sourceContext.channel ?? 'web-demo', user_id: owner.userId };
  if (siteId) sourceContext.site_id = siteId;
  return {
    identity: { userId: owner.userId, siteId, department: null, roles: [], sourceContext },
    safeSourceContext: { channel: typeof sourceContext.channel === 'string' ? sourceContext.channel : null, userId: owner.userId, siteId },
    siteId,
  };
}

function terminalStatus(state: OpsAgentState): string {
  switch (state.task.status) {
    case 'WAITING_USER': return 'waiting_user';
    case 'TRANSFERRED': return 'transferred';
    case 'RESOLVED': return 'completed';
    case 'CLOSED': return 'closed';
    default: return 'decision_ready';
  }
}

function conversationStatus(state: OpsAgentState): ConversationStatus {
  switch (state.task.status) {
    case 'WAITING_USER': return 'WAITING_USER';
    case 'TRANSFERRED': return 'TRANSFERRED';
    case 'RESOLVED': return 'RESOLVED';
    case 'CLOSED': return 'CLOSED';
    default: return 'ACTIVE';
  }
}

function previousResolution(state: OpsAgentState): 'UNKNOWN' | 'UNRESOLVED' | 'PARTIALLY_RESOLVED' | 'RESOLVED' {
  // MVP2.0: an unresolved SOP exit must stay honest in history even when the
  // thread had an earlier resolved case.
  if (state.troubleshooting?.status === 'EXITED_UNRESOLVED') return 'UNRESOLVED';
  if (state.troubleshooting?.status === 'RESOLVED') return 'RESOLVED';
  if (state.task.status === 'RESOLVED' || state.task.status === 'CLOSED') return 'RESOLVED';
  if (state.task.status === 'TRANSFERRED') return 'PARTIALLY_RESOLVED';
  if (state.conversation.previousResolutionStatus !== 'UNKNOWN') return state.conversation.previousResolutionStatus;
  return 'UNRESOLVED';
}

function scalarEntities(value: JsonObject): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, item] of Object.entries(value)) {
    if ((typeof item === 'string' && item.trim() && item.length <= 512) || (typeof item === 'number' && Number.isFinite(item)) || typeof item === 'boolean') result[key.slice(0, 256)] = item as string | number | boolean;
  }
  return result;
}

function compactPriorEvidence(
  prior: PriorEvidenceRecord[],
): PriorEvidenceRecord[] {
  // Replacing a key after deleting it keeps the surviving records ordered by
  // recency. The tail is therefore the newest evidence and the head is safe
  // to discard when either bounded budget is exceeded.
  const latestByKey = new Map<string, PriorEvidenceRecord>();
  for (const item of prior) {
    const key = `${item.runId}:${item.evidenceId}`;
    latestByKey.delete(key);
    latestByKey.set(key, item);
  }
  const compacted = [...latestByKey.values()];
  while (
    compacted.length > MAX_PRIOR_EVIDENCE_ITEMS ||
    jsonBytes(compacted) > MAX_PRIOR_EVIDENCE_BYTES
  ) {
    compacted.shift();
  }
  return compacted;
}

export function checkpointFromState(state: OpsAgentState, lease: ConversationLease): RecentCheckpoint {
  const summaryParts = [state.understanding.primaryIntent, state.understanding.requestType, state.understanding.symptom].filter((item): item is string => Boolean(item));
  const currentPriorEvidence: PriorEvidenceRecord[] = state.evidence.items.flatMap((item) => {
    const evidenceId = typeof item.evidenceId === 'string' ? item.evidenceId.trim() : '';
    return evidenceId
      ? [{
          evidenceId,
          runId: lease.runId,
          source: item.source,
          summary: item.summary,
          keyFields: item.keyFields,
          timestamp: item.timestamp,
        }]
      : [];
  });
  const priorEvidence = compactPriorEvidence([
    ...(state.evidence.prior ?? []),
    ...currentPriorEvidence,
  ]);
  return {
    threadId: lease.threadId,
    revision: lease.revision + 1,
    originalQuery: state.conversation.originalQuery.slice(0, 8_000),
    previousResolutionStatus: previousResolution(state),
    siteId: state.identity.siteId,
    taskObjective: state.task.objective ? state.task.objective.slice(0, 2_000) : null,
    taskConstraints: state.task.constraints.slice(-20),
    confirmedFacts: state.facts.confirmed.slice(-20),
    unresolvedQuestions: state.facts.unresolvedQuestions.slice(-20),
    understandingSummary: summaryParts.join(' / ').slice(0, 2_000),
    importantEntities: { ...state.conversation.importantEntities, ...scalarEntities(state.understanding.entities) },
    lastAssistantMessage: state.conversation.lastAssistantMessage ? state.conversation.lastAssistantMessage.slice(-2_000) : null,
    latestRunId: lease.runId,
    ...(priorEvidence.length > 0 ? { priorEvidence } : {}),
    troubleshooting: state.troubleshooting
      ? serializeTroubleshootingState(state.troubleshooting)
      : null,
    handoff: state.handoff.document,
    updatedAt: now(),
  };
}

function baseRun(owner: OwnerIdentity, input: ChatInput, requestId: string, runId: string, threadId: string, sourceContext: SafeSourceContext, startedAt: string, runtime: SiteRuntime): RunRecord {
  const configuration = runtime.configuration;
  const buildSha = typeof runtime.environment.OPSMIND_BUILD_SHA === 'string' && runtime.environment.OPSMIND_BUILD_SHA.trim()
    ? runtime.environment.OPSMIND_BUILD_SHA.trim().slice(0, 256)
    : 'unknown';
  const appVersion = typeof runtime.environment.OPSMIND_APP_VERSION === 'string' && runtime.environment.OPSMIND_APP_VERSION.trim()
    ? runtime.environment.OPSMIND_APP_VERSION.trim().slice(0, 256)
    : 'opsmind-sites-mvp1';
  return {
    runId,
    requestId,
    threadId,
    ownerUserId: owner.userId,
    lifecycleStatus: 'STARTED',
    agentTerminalStatus: null,
    inputMessage: input.message,
    sourceContext,
    understanding: null,
    decision: null,
    finalReply: null,
    handoff: null,
    steps: [],
    evidence: [],
    startedAt,
    completedAt: null,
    durationMs: null,
    errorCode: null,
    runtimeMetadata: {
      app_version: appVersion,
      build_sha: buildSha,
      cheap_profile: configuration?.routes.CHEAP.model ?? 'deepseek',
      strong_profile: configuration?.routes.STRONG.model ?? 'deepseek',
      fallback_profile: configuration?.routes.FALLBACK.model ?? 'deepseek',
      configuration_snapshot_id: configuration?.snapshotId ?? BUILTIN_CONFIG_VERSION_ID,
      configuration_version_id: configuration?.versionId ?? BUILTIN_CONFIG_VERSION_ID,
      configuration_draft_revision: runtime.draftRevision == null ? '' : String(runtime.draftRevision),
      preview: runtime.preview === true ? 'true' : 'false',
    },
  };
}

function publicResponse(result: { state: OpsAgentState; trace: RunStepRecord[] }, requestId: string, runId: string, threadId: string): Record<string, unknown> {
  const state = result.state;
  const understanding: RequestUnderstandingOutput = {
    primaryIntent: state.understanding.primaryIntent ?? 'OTHER',
    requestType: state.understanding.requestType ?? 'OTHER',
    symptom: state.understanding.symptom,
    entities: state.understanding.entities,
    riskSignal: state.understanding.riskSignal,
    uncertainty: state.understanding.uncertainty,
  };
  const decision: ActionDecisionOutput = {
    action: state.decision.action ?? 'END_CONVERSATION',
    goal: state.decision.goal ?? 'complete bounded run',
    rationale: state.decision.rationale ?? 'bounded harness outcome',
  };
  return {
    request_id: requestId,
    run_id: runId,
    thread_id: threadId,
    status: terminalStatus(state),
    final_status: state.task.status,
    understanding: { primary_intent: understanding.primaryIntent, request_type: understanding.requestType, symptom: understanding.symptom, entities: understanding.entities, risk_signal: understanding.riskSignal, uncertainty: understanding.uncertainty },
    decision: { action: decision.action, goal: decision.goal, rationale: decision.rationale },
    trace: result.trace,
    final_reply: state.response.message,
    evidence: state.evidence.items.map((item) => ({ evidence_id: item.evidenceId, source: item.source, summary: item.summary, key_fields: item.keyFields, metadata: item.metadata, artifact_ref: item.artifactRef, timestamp: item.timestamp })),
    handoff: state.handoff.required || state.handoff.summary || state.handoff.document ? { required: state.handoff.required, summary: state.handoff.summary, document: state.handoff.document } : null,
    troubleshooting: publicTroubleshooting(state.troubleshooting),
  };
}

function runSteps(trace: RunStepRecord[]): RunStepRecord[] {
  return trace.map((step, index) => ({ ...step, sequence: index, summary: step.summary.slice(0, 500) }));
}

const FORMAT_RELIABILITY_METADATA_KEY = 'format_reliability';
const SAFE_MODEL_IDS = new Set(DEEPSEEK_MODEL_IDS);
const SAFE_TASKS = new Set(MODEL_TASKS);
const SAFE_FAILURE_CATEGORIES = new Set(STRUCTURED_FAILURE_CATEGORIES);

function safeReliabilityRecords(records: readonly StructuredNodeInvocationRecord[]): StructuredNodeInvocationRecord[] {
  return records.filter((record) => {
    if (!record || typeof record.node !== 'string' || !/^[a-z_]{1,64}$/.test(record.node)) return false;
    if (!SAFE_TASKS.has(record.task) || (record.profile !== 'CHEAP' && record.profile !== 'STRONG')) return false;
    if (record.status !== 'completed' && record.status !== 'failed') return false;
    if (!Array.isArray(record.attempts) || record.attempts.length < 1 || record.attempts.length > 2) return false;
    return record.attempts.every((attempt) => SAFE_MODEL_IDS.has(attempt.model as (typeof DEEPSEEK_MODEL_IDS)[number])
      && Number.isInteger(attempt.attempt) && attempt.attempt >= 1 && attempt.attempt <= 2
      && typeof attempt.correction === 'boolean'
      && (attempt.category === null || SAFE_FAILURE_CATEGORIES.has(attempt.category))
      && (attempt.latencyMs === null || (typeof attempt.latencyMs === 'number' && Number.isFinite(attempt.latencyMs) && attempt.latencyMs >= 0)));
  }).map((record) => ({
    ...record,
    attempts: record.attempts.map((attempt) => ({ ...attempt })),
    correctionCount: Math.max(0, Math.min(2, Math.trunc(record.correctionCount))),
    recovered: record.recovered === true,
    failureCategory: record.failureCategory === null || SAFE_FAILURE_CATEGORIES.has(record.failureCategory) ? record.failureCategory : null,
  }));
}

function formatReliabilityMetadata(records: readonly StructuredNodeInvocationRecord[]): Record<string, string> {
  const safeRecords = safeReliabilityRecords(records);
  const relevant = safeRecords
    .filter((record) => record.status === 'failed' || record.correctionCount > 0)
    .slice(-8)
    .map((record) => ({
      node: record.node,
      task: record.task,
      profile: record.profile,
      status: record.status,
      model: record.attempts[0]?.model ?? 'unknown',
      correction_count: record.correctionCount,
      recovered: record.recovered,
      failure_category: record.failureCategory,
      elapsed_ms: record.attempts.reduce<number | null>((total, attempt) => {
        if (attempt.latencyMs === null) return total;
        return (total ?? 0) + attempt.latencyMs;
      }, null),
      attempts: record.attempts.map((attempt) => ({
        attempt: attempt.attempt,
        correction: attempt.correction,
        model: attempt.model,
        category: attempt.category,
        latency_ms: attempt.latencyMs,
      })),
    }));
  return {
    [FORMAT_RELIABILITY_METADATA_KEY]: JSON.stringify({
      max_extra_calls: 2,
      extra_calls: safeRecords.reduce((total, record) => total + record.correctionCount, 0),
      records: relevant,
    }),
  };
}

function mergeReliabilityMetadata(
  runtimeMetadata: Record<string, string>,
  records: readonly StructuredNodeInvocationRecord[],
): Record<string, string> {
  return { ...runtimeMetadata, ...formatReliabilityMetadata(records) };
}

function boundedProgressEventsJson(events: AgentProgressEvent[]): string {
  // Drop complete oldest events until the serialized array fits. This keeps
  // every persisted value valid JSON and retains the most recent UI state.
  while (events.length > 0) {
    const serialized = JSON.stringify(events);
    if (new TextEncoder().encode(serialized).byteLength <= MAX_RUN_PROGRESS_EVENTS_BYTES) return serialized;
    events.shift();
  }
  return '[]';
}

function mapPersistenceError(error: unknown, runId: string | null): Error {
  const code = errorCode(error);
  if (code === 'CONVERSATION_CONFLICT' || code === 'CONVERSATION_IDENTITY_CONFLICT') {
    const result = new Error(code);
    Object.assign(result, { status: 409, code, runId });
    return result;
  }
  if (code === 'CONVERSATION_NOT_FOUND') {
    const result = new Error(code);
    Object.assign(result, { status: 404, code, runId });
    return result;
  }
  const result = new Error(code);
  const safeCode = code.startsWith('CONVERSATION_') || code.startsWith('RUN_')
    ? code
    : 'RUN_PERSISTENCE_UNAVAILABLE';
  Object.assign(result, { status: 503, code: safeCode, runId });
  return result;
}

export async function executeChat(runtime: SiteRuntime, owner: OwnerIdentity, input: ChatInput, requestId: string, runId: string, threadId: string, hooks: ExecuteChatHooks = {}): Promise<Record<string, unknown>> {
  const initialIdentity = effectiveIdentity(owner, input);
  let identity = initialIdentity.identity;
  let safeSourceContext = initialIdentity.safeSourceContext;
  const siteId = initialIdentity.siteId;
  const startedAt = now();
  let run = baseRun(owner, input, requestId, runId, threadId, safeSourceContext, startedAt, runtime);
  try {
    await runtime.repositories.runs.createStarted(run);
  } catch (error) {
    throw mapPersistenceError(error, runId);
  }
  let lease: ConversationLease;
  try {
    lease = await runtime.repositories.conversations.beginRun({ threadId, userId: owner.userId, siteId, message: input.message, requestId, runId, recentTurnLimit: 6 });
  } catch (error) {
    const failed: RunRecord = { ...run, lifecycleStatus: 'FAILED', completedAt: now(), durationMs: durationMs(startedAt), errorCode: errorCode(error), steps: safeSteps(error), runtimeMetadata: mergeReliabilityMetadata(run.runtimeMetadata, readStructuredReliabilityRecords(error)) };
    try { await runtime.repositories.runs.finalizeFailed({ run: failed }); } catch (persistenceError) { throw mapPersistenceError(persistenceError, runId); }
    throw mapPersistenceError(error, runId);
  }
  // An omitted site scope inherits the typed checkpoint scope.  The client
  // cannot inject that scope; it is restored only after the owner-scoped lease
  // has been acquired from D1.
  if (!siteId && lease.context.checkpoint?.siteId) {
    const restored = effectiveIdentity(owner, {
      ...input,
      sourceContext: { ...input.sourceContext, site_id: lease.context.checkpoint.siteId },
    });
    identity = restored.identity;
    safeSourceContext = restored.safeSourceContext;
    run = { ...run, sourceContext: safeSourceContext };
  }
  let result: { state: OpsAgentState; trace: TraceStep[]; reliabilityRecords: StructuredNodeInvocationRecord[] };
  const progressEvents: AgentProgressEvent[] = [];
  // `finalize` rewrites the whole runtime_metadata_json column from the
  // in-memory record, which would discard the progress events that
  // `updateProgress` merged in while the run was live.  Carry them onto the
  // terminal record so a refresh still sees the full node history.
  const terminalProgressMetadata = (): Record<string, string> =>
    progressEvents.length > 0
      ? { [RUN_PROGRESS_EVENTS_METADATA_KEY]: boundedProgressEventsJson(progressEvents) }
      : {};
  try {
    const state = createInitialState({ threadId, message: input.message, identity, context: lease.context, requestId, runId });
    result = await runAgentWithTrace(state, runtime.gateway, runtime.toolRegistry, {
      prompts: runtime.configuration?.prompts,
      useConfiguredProfiles: Boolean(runtime.configuration),
      onProgress: async (event) => {
        progressEvents.push(event);
        await runtime.repositories.runs.updateProgress?.({
          runId,
          userId: owner.userId,
          eventsJson: boundedProgressEventsJson(progressEvents),
        });
        await hooks.onProgress?.(event);
      },
    });
  } catch (error) {
    const failed: RunRecord = { ...run, lifecycleStatus: 'FAILED', completedAt: now(), durationMs: durationMs(startedAt), errorCode: errorCode(error), steps: safeSteps(error), runtimeMetadata: { ...mergeReliabilityMetadata(run.runtimeMetadata, readStructuredReliabilityRecords(error)), ...terminalProgressMetadata() } };
    try {
      await runtime.repositories.runs.finalizeFailed({ run: failed });
    } catch (persistenceError) {
      // The FAILED terminal write failed as well.  Release the conversation
      // claim on a best-effort basis before surfacing the persistence error,
      // so the thread is not wedged behind a stale activeRunId and the owner
      // can keep asking questions.
      try { await runtime.repositories.conversations.failRun(lease); } catch { /* preserve the terminal persistence error */ }
      throw mapPersistenceError(persistenceError, runId);
    }
    try { await runtime.repositories.conversations.failRun(lease); } catch (persistenceError) { throw mapPersistenceError(persistenceError, runId); }
    const mapped = new Error(errorCode(error));
    Object.assign(mapped, { status: errorCode(error).startsWith('MODEL_') ? 502 : 500, code: errorCode(error), runId });
    throw mapped;
  }
  const reliabilityMetadata = { ...mergeReliabilityMetadata(run.runtimeMetadata, result.reliabilityRecords), ...terminalProgressMetadata() };
  const response = publicResponse({ state: result.state, trace: runSteps(result.trace) }, requestId, runId, threadId);
  const succeeded: RunRecord = {
    ...run,
    lifecycleStatus: 'SUCCEEDED',
    agentTerminalStatus: terminalStatus(result.state),
    understanding: {
      primaryIntent: result.state.understanding.primaryIntent ?? 'OTHER',
      requestType: result.state.understanding.requestType ?? 'OTHER',
      symptom: result.state.understanding.symptom,
      entities: result.state.understanding.entities,
      riskSignal: result.state.understanding.riskSignal,
      uncertainty: result.state.understanding.uncertainty,
    },
    decision: {
      action: result.state.decision.action ?? 'END_CONVERSATION',
      goal: result.state.decision.goal ?? 'complete bounded run',
      rationale: result.state.decision.rationale ?? 'bounded harness outcome',
    },
    finalReply: result.state.response.message,
    handoff: result.state.handoff,
    steps: runSteps(result.trace),
    evidence: result.state.evidence.items,
    completedAt: now(),
    durationMs: durationMs(startedAt),
    runtimeMetadata: reliabilityMetadata,
  };
  try {
    await runtime.repositories.runs.finalizeSucceeded({ run: succeeded });
  } catch (error) {
    try { await runtime.repositories.conversations.failRun(lease); } catch { /* preserve original terminal persistence error */ }
    throw mapPersistenceError(error, runId);
  }
  try {
    const checkpoint = checkpointFromState(result.state, lease);
    await runtime.repositories.conversations.completeRun(lease, { assistantContent: result.state.response.message?.trim() ? result.state.response.message : null, checkpoint, status: conversationStatus(result.state), previousResolutionStatus: checkpoint.previousResolutionStatus });
  } catch (error) {
    try { await runtime.repositories.conversations.failRun(lease); } catch { /* the guarded completion may already have committed */ }
    throw mapPersistenceError(error, runId);
  }
  return response;
}

export type { GroundedTerminalMode };
