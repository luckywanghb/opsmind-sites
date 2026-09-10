import { END, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';

import {
  ModelGateway,
  ModelInvocationError,
  ModelStructuredOutputError,
  attachStructuredReliabilityRecords,
  attachStructuredNodeDiagnostic,
  createStructuredCorrectionBudget,
  parseActionDecision,
  parseGroundedPlan,
  parseToolReview,
  parseToolSelection,
  parseUnderstanding,
  readStructuredInvocationMetadata,
  type StructuredCorrectionBudget,
  type StructuredNodeInvocationRecord,
  type ModelInvocation,
} from './model';
import {
  groundedPlanMessages,
  decisionMessages,
  reviewMessages,
  safeTraceSummary,
  toolSelectionMessages,
  understandingMessages,
} from './prompts';
import {
  GroundingValidationError,
  renderGroundedResponse,
  stableEvidenceItems,
  validateEvidenceReferences,
} from './grounding';
import { attachSafeTraceEvents } from './errors';
import { ToolRegistry, ToolValidationError, toolEvidencePayload } from './tools';
import {
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_ITEMS,
  isFiniteJson,
  jsonBytes,
  type ActionDecisionOutput,
  type AgentAction,
  type AgentResult,
  type EvidenceItem,
  type GroundedResponsePlanOutput,
  type ModelTask,
  type OpsAgentState,
  type RequestUnderstandingOutput,
  type TaskStatus,
  type ToolInvocationResult,
  type TraceStep,
} from './types';
import type { ConfigPromptMap } from '@/lib/config/contracts';

const AgentGraphState = new StateSchema({
  agent: z.custom<OpsAgentState>(() => true),
  trace: z.array(z.custom<TraceStep>(() => true)).default(() => []),
  transientResult: z.custom<ToolInvocationResult | null>(() => true).default(null),
  executedSignatures: z.array(z.string()).default(() => []),
  correctionBudget: z.custom<StructuredCorrectionBudget>(() => true).default(() => createStructuredCorrectionBudget()),
});

const MAX_EVIDENCE_ITEM_BYTES = 16 * 1024;
// One understanding node, at most eight decision rounds, at most twelve
// tool triplets (select/execute/review), and one terminal node. This leaves a
// small fixed margin while keeping the LangGraph budget below an unbounded
// graph recursion setting.
export const GRAPH_RECURSION_LIMIT = 64;

type GraphState = typeof AgentGraphState.State;
type GraphUpdate = typeof AgentGraphState.Update;

function canonical(value: OpsAgentState): OpsAgentState {
  if (!value || !value.conversation || !value.loop || !value.evidence) throw new Error('invalid agent state');
  return value;
}

function withTask(state: OpsAgentState, status: TaskStatus): OpsAgentState {
  return { ...state, task: { ...state.task, status } };
}

function withDecision(state: OpsAgentState, decision: ActionDecisionOutput): OpsAgentState {
  return {
    ...state,
    decision: { action: decision.action, goal: decision.goal, rationale: decision.rationale },
    task: { ...state.task, objective: decision.goal },
  };
}

function withUnderstanding(state: OpsAgentState, understanding: RequestUnderstandingOutput): OpsAgentState {
  const importantEntities = { ...state.conversation.importantEntities };
  for (const [key, value] of Object.entries(understanding.entities)) {
    if (key.length > 256) continue;
    if (typeof value === 'string' && value.trim() && value.length <= 512) importantEntities[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) importantEntities[key] = value;
    else if (typeof value === 'boolean') importantEntities[key] = value;
  }
  if (state.identity.siteId) importantEntities.site_id = state.identity.siteId;
  const boundedEntities = Object.fromEntries(Object.entries(importantEntities).slice(-20));
  return {
    ...state,
    conversation: { ...state.conversation, importantEntities: boundedEntities },
    understanding: {
      primaryIntent: understanding.primaryIntent,
      requestType: understanding.requestType,
      symptom: understanding.symptom,
      entities: understanding.entities,
      riskSignal: understanding.riskSignal,
      uncertainty: understanding.uncertainty,
    },
  };
}

function appendTrace(trace: TraceStep[], entry: Omit<TraceStep, 'sequence'>): TraceStep[] {
  return [...trace, { ...entry, sequence: trace.length + 1, summary: safeTraceSummary(entry.summary) }];
}

function profileForTask(task: ModelTask, configured = false): 'CHEAP' | 'STRONG' {
  return configured && (task === 'CLARIFICATION' || task === 'RESPONSE_GENERATION' || task === 'HANDOFF_GENERATION')
    ? 'STRONG'
    : 'CHEAP';
}

function traceModel(trace: TraceStep[], node: string, task: ModelTask, summary: string, configured = false): TraceStep[] {
  return appendTrace(trace, { node, task, profile: profileForTask(task, configured), status: 'completed', summary });
}

function traceFailure(trace: TraceStep[], node: string, task: ModelTask, summary: string, configured = false): TraceStep[] {
  return appendTrace(trace, { node, task, profile: profileForTask(task, configured), status: 'failed', summary });
}

function traceHarness(trace: TraceStep[], node: string, task: ModelTask, status: TraceStep['status'], summary: string): TraceStep[] {
  return appendTrace(trace, { node, task, profile: 'HARNESS', status, summary });
}

function modelFailure(error: unknown): error is ModelInvocationError | ModelStructuredOutputError {
  return error instanceof ModelInvocationError || error instanceof ModelStructuredOutputError;
}

/**
 * Carry only the real graph events observed before a node threw.  A typed
 * model failure also receives a node diagnostic; arbitrary internal errors
 * deliberately receive no fabricated failed node.
 */
function annotateNodeFailure(
  error: unknown,
  trace: TraceStep[],
  node: string,
  task: ModelTask,
  configured = false,
): void {
  if (!modelFailure(error)) {
    attachSafeTraceEvents(error, trace);
    return;
  }
  const failedTrace = traceFailure(trace, node, task, error.code, configured);
  attachSafeTraceEvents(error, failedTrace);
  attachStructuredNodeDiagnostic(error, { node, task, logicalProfile: profileForTask(task, configured), metadata: readStructuredInvocationMetadata(error) });
}

function taskForAction(action: AgentAction): TaskStatus {
  return {
    SEARCH: 'INVESTIGATING',
    ASK_USER: 'WAITING_USER',
    REPLY: 'READY_TO_REPLY',
    TRANSFER_HUMAN: 'TRANSFERRED',
    END_CONVERSATION: 'CLOSED',
  }[action] as TaskStatus;
}

function languageHandoff(state: OpsAgentState): string {
  return /[\u3400-\u9fff]/u.test(state.conversation.currentQuery)
    ? '工具或运行边界要求转人工处理。'
    : 'The tool or runtime boundary requires human handling.';
}

function toolSignature(name: string, args: Record<string, unknown>): string {
  const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => [key, stable(item)]));
    }
    return value;
  };
  return JSON.stringify(stable({ tool_name: name, arguments: args }));
}

/**
 * A model must not narrow or broaden a current incident query away from a
 * system already identified by the understanding/context state.  This is a
 * pre-execution policy check: it never fills arguments or retries the model.
 */
function confirmedSystemId(state: OpsAgentState): string | null {
  const current = state.understanding.entities.system_id;
  if (typeof current === 'string' && current.trim()) return current;
  // A carried entity is authoritative only for an explicit continuation. A
  // fresh request may legitimately target another system, so do not let an
  // old checkpoint silently constrain it.
  if (state.understanding.requestType !== 'CONTINUE_CASE') return null;
  const carried = state.conversation.importantEntities.system_id;
  return typeof carried === 'string' && carried.trim() ? carried : null;
}

function isIdentifierCharacter(value: string | undefined): boolean {
  return value !== undefined && /^[A-Za-z0-9._/-]$/u.test(value);
}

function containsExactIdentifier(text: string, identifier: string): boolean {
  let start = 0;
  while (start < text.length) {
    const index = text.indexOf(identifier, start);
    if (index < 0) return false;
    if (!isIdentifierCharacter(text[index - 1]) && !isIdentifierCharacter(text[index + identifier.length])) return true;
    start = index + identifier.length;
  }
  return false;
}

function workOrderIsCurrentEvidence(state: OpsAgentState, workOrderId: string): boolean {
  return state.evidence.items.some((item) => item.keyFields.work_order_id === workOrderId);
}

function explicitWorkOrderIds(text: string): Set<string> {
  const ids = new Set<string>();
  const tokenPattern = /[A-Za-z0-9][A-Za-z0-9._/-]{1,255}/gu;
  for (const match of text.matchAll(tokenPattern)) {
    const token = match[0];
    const start = match.index ?? 0;
    const context = text.slice(Math.max(0, start - 20), start);
    if (/^WO[A-Za-z0-9._/-]+$/iu.test(token) || /工单|work[\s_-]*order|ticket/iu.test(context)) ids.add(token);
  }
  return ids;
}

function workOrderIsTrustedContinuation(state: OpsAgentState, workOrderId: string): boolean {
  if (state.understanding.requestType !== 'CONTINUE_CASE') return false;
  if (containsExactIdentifier(state.conversation.originalQuery, workOrderId)) return true;
  if (state.conversation.recentTurns.some((turn) => turn.role === 'USER' && containsExactIdentifier(turn.content, workOrderId))) return true;
  return false;
}

function validateWorkOrderArgument(state: OpsAgentState, args: Record<string, unknown>): void {
  const workOrderId = args.work_order_id;
  if (typeof workOrderId !== 'string' || !workOrderId.trim()) {
    throw new ToolValidationError('work_order_query requires a current work_order_id');
  }
  const currentIds = explicitWorkOrderIds(state.conversation.currentQuery);
  if (currentIds.size > 0) {
    if (currentIds.has(workOrderId) && containsExactIdentifier(state.conversation.currentQuery, workOrderId)) return;
    throw new ToolValidationError('work_order_query must preserve the current work_order_id');
  }
  if (containsExactIdentifier(state.conversation.currentQuery, workOrderId) || workOrderIsCurrentEvidence(state, workOrderId) || workOrderIsTrustedContinuation(state, workOrderId)) return;
  throw new ToolValidationError('work_order_query must preserve a work_order_id from a trusted source');
}

function validateContextualToolArguments(
  state: OpsAgentState,
  selectedTool: string,
  args: Record<string, unknown>,
): void {
  if (selectedTool === 'incident_query') {
    const knownSystemId = confirmedSystemId(state);
    if (knownSystemId && args.system_id !== knownSystemId) {
      throw new ToolValidationError('incident_query must preserve the confirmed system_id');
    }
    return;
  }
  if (selectedTool === 'work_order_query') validateWorkOrderArgument(state, args);
}

function nextEvidenceId(items: EvidenceItem[]): string {
  const used = new Set(items.map((item) => item.evidenceId).filter((item): item is string => Boolean(item)));
  let index = 1;
  while (used.has(`E${index}`)) index += 1;
  return `E${index}`;
}

function addEvidence(state: OpsAgentState, execution: ToolInvocationResult): OpsAgentState {
  if (!execution.output || execution.status !== 'completed') return state;
  const keyFields = toolEvidencePayload(execution.output);
  if (!isFiniteJson(keyFields) || jsonBytes(keyFields) > MAX_EVIDENCE_ITEM_BYTES) throw new Error('evidence exceeds compact budget');
  const item: EvidenceItem = {
    evidenceId: nextEvidenceId(state.evidence.items),
    source: execution.toolName,
    summary: `${execution.toolName}: ${execution.output.result_status}`,
    keyFields,
    metadata: { result_status: execution.output.result_status, reviewed: true },
    artifactRef: null,
    timestamp: new Date().toISOString(),
  };
  const items = stableEvidenceItems([...state.evidence.items, item]);
  if (items.length > MAX_EVIDENCE_ITEMS || jsonBytes(items) > MAX_EVIDENCE_BYTES) throw new Error('evidence exceeds run budget');
  return { ...state, evidence: { items } };
}

function setBlocked(state: OpsAgentState, reason: string): OpsAgentState {
  return {
    ...state,
    safety: { ...state.safety, blockedReason: reason },
    decision: { action: 'TRANSFER_HUMAN', goal: languageHandoff(state), rationale: languageHandoff(state) },
    handoff: { required: true, summary: null },
    task: { ...state.task, status: 'TRANSFERRED' },
  };
}

async function invoke<T>(
  gateway: ModelGateway,
  task: ModelTask,
  profile: 'CHEAP' | 'STRONG',
  messages: Parameters<ModelGateway['invokeStructured']>[0]['messages'],
  parser: (value: unknown) => T,
  node: string,
  correctionBudget: StructuredCorrectionBudget,
  reliabilityRecords: StructuredNodeInvocationRecord[],
): Promise<ModelInvocation<T>> {
  try {
    const result = await gateway.invokeStructured<T>({ task, profile, messages }, parser, { node, correctionBudget });
    reliabilityRecords.push({
      node,
      task,
      profile,
      status: 'completed',
      attempts: result.metadata.attempts ?? [],
      correctionCount: result.metadata.correctionCount ?? 0,
      recovered: result.metadata.recovered ?? false,
      failureCategory: result.metadata.failureCategory ?? null,
    });
    return result;
  } catch (error) {
    const metadata = readStructuredInvocationMetadata(error);
    if (metadata) reliabilityRecords.push({ node, task, profile, status: 'failed', ...metadata });
    throw error;
  }
}

/** Keep successful provider attempts while recording a later node boundary failure. */
function markNodeFailure(
  reliabilityRecords: StructuredNodeInvocationRecord[],
  node: string,
  category: 'grounding_validation' | 'tool_policy',
): void {
  const record = [...reliabilityRecords].reverse().find((item) => item.node === node && item.status === 'completed');
  if (!record) return;
  record.status = 'failed';
  // `recovered` describes the terminal node outcome. The attempts still
  // preserve that a correction produced parseable output, while a later
  // grounding or policy boundary means the node/run did not recover.
  record.recovered = false;
  record.failureCategory = category;
}

function actionRoute(state: GraphState): string {
  const action = canonical(state.agent).decision.action;
  if (!action) return 'generate_handoff';
  if (action === 'SEARCH') return state.agent.loop.toolCallCount >= state.agent.loop.maxToolCalls ? 'runtime_limit' : 'select_tool';
  if (action === 'ASK_USER') return 'generate_clarification';
  if (action === 'REPLY') return 'generate_response';
  if (action === 'TRANSFER_HUMAN') return 'generate_handoff';
  return 'close_conversation';
}

function selectedToolRoute(state: GraphState): string {
  return state.agent.safety.blockedReason || !state.agent.tool.selectedTool ? 'generate_handoff' : 'execute_tool';
}

function executeRoute(state: GraphState): string {
  return state.agent.safety.blockedReason ? 'generate_handoff' : 'review_tool_result';
}

function reviewRoute(state: GraphState): string {
  const agent = canonical(state.agent);
  if (agent.safety.blockedReason) return 'generate_handoff';
  if ((agent.tool.lastErrorCode && agent.loop.retryCount >= agent.loop.maxRetries) || agent.loop.roundCount >= agent.loop.maxRounds) return 'runtime_limit';
  return 'decide_action';
}

export type AgentProgressPhase = 'started' | 'completed' | 'failed';

/**
 * Coarse live progress signal for the chat UI.  `detail` carries the selected
 * tool name for tool nodes and the chosen action for decide_action; it is
 * never a free-form model string.
 */
export interface AgentProgressEvent {
  node: string;
  phase: AgentProgressPhase;
  detail: string | null;
}

export interface AgentGraphOptions {
  prompts?: Partial<ConfigPromptMap>;
  /** Receives node start/completion/failure signals while the graph runs. */
  onProgress?: (event: AgentProgressEvent) => void | Promise<void>;
  /** Keep the legacy CHEAP trace/profile behavior for unconfigured test runtimes. */
  useConfiguredProfiles?: boolean;
  /** Internal safe attempt records collected for run metadata. */
  reliabilityRecords?: StructuredNodeInvocationRecord[];
}

export function buildAgentGraph(gateway: ModelGateway, suppliedRegistry?: ToolRegistry, options: AgentGraphOptions = {}) {
  const registry = (suppliedRegistry ?? new ToolRegistry()).copy();
  const reliabilityRecords = options.reliabilityRecords ?? [];

  const onProgress = options.onProgress;
  const progressDetail = (node: string, update: GraphUpdate): string | null => {
    const agent = update.agent;
    if (!agent) return null;
    if (node === 'select_tool' || node === 'execute_tool') return agent.tool.selectedTool;
    if (node === 'decide_action') return agent.decision.action;
    if (node === 'understand_request') return agent.understanding.primaryIntent;
    return null;
  };
  const withProgress = (
    node: string,
    handler: (state: GraphState) => Promise<GraphUpdate>,
  ): ((state: GraphState) => Promise<GraphUpdate>) =>
    async (state: GraphState): Promise<GraphUpdate> => {
      if (!onProgress) return handler(state);
      await onProgress({ node, phase: 'started', detail: null });
      try {
        const update = await handler(state);
        await onProgress({ node, phase: 'completed', detail: progressDetail(node, update) });
        return update;
      } catch (error) {
        await onProgress({ node, phase: 'failed', detail: null });
        throw error;
      }
    };

  const graph = new StateGraph(AgentGraphState)
    .addNode('understand_request', withProgress('understand_request', async (state: GraphState): Promise<GraphUpdate> => {
      try {
        const invocation = await invoke(gateway, 'REQUEST_UNDERSTANDING', profileForTask('REQUEST_UNDERSTANDING', options.useConfiguredProfiles), understandingMessages(state.agent, options.prompts), parseUnderstanding, 'understand_request', state.correctionBudget, reliabilityRecords);
        const output = invocation.value;
        return { agent: withUnderstanding(state.agent, output), trace: traceModel(state.trace, 'understand_request', 'REQUEST_UNDERSTANDING', `${output.primaryIntent} / ${output.requestType}`, options.useConfiguredProfiles) };
      } catch (error) {
        annotateNodeFailure(error, state.trace, 'understand_request', 'REQUEST_UNDERSTANDING', options.useConfiguredProfiles);
        throw error;
      }
    }))
    .addNode('decide_action', withProgress('decide_action', async (state: GraphState): Promise<GraphUpdate> => {
      try {
        const invocation = await invoke(gateway, 'ACTION_DECISION', profileForTask('ACTION_DECISION', options.useConfiguredProfiles), decisionMessages(state.agent, registry, options.prompts), parseActionDecision, 'decide_action', state.correctionBudget, reliabilityRecords);
        const output = invocation.value;
        const agent = withDecision(state.agent, output);
        return {
          agent: { ...withTask(agent, taskForAction(output.action)), loop: { ...agent.loop, roundCount: agent.loop.roundCount + 1 } },
          trace: traceModel(state.trace, 'decide_action', 'ACTION_DECISION', output.action, options.useConfiguredProfiles),
        };
      } catch (error) {
        annotateNodeFailure(error, state.trace, 'decide_action', 'ACTION_DECISION', options.useConfiguredProfiles);
        throw error;
      }
    }))
    .addNode('select_tool', withProgress('select_tool', async (state: GraphState): Promise<GraphUpdate> => {
      try {
        const invocation = await invoke(gateway, 'TOOL_SELECTION', profileForTask('TOOL_SELECTION', options.useConfiguredProfiles), toolSelectionMessages(state.agent, registry, options.prompts), parseToolSelection, 'select_tool', state.correctionBudget, reliabilityRecords);
        const output = invocation.value;
        const call = registry.validateCall(output.selectedTool, output.arguments);
        validateContextualToolArguments(state.agent, call.registration.spec.name, call.arguments);
        const agent: OpsAgentState = {
          ...state.agent,
          tool: {
            ...state.agent.tool,
            selectedTool: call.registration.spec.name,
            arguments: call.arguments,
            expectedResolution: output.expectedResolution,
            lastErrorCode: null,
          },
        };
        return { agent, trace: traceModel(state.trace, 'select_tool', 'TOOL_SELECTION', call.registration.spec.name, options.useConfiguredProfiles) };
      } catch (error) {
        // Provider and structured-output failures remain failures.  A typed
        // tool-selection/policy rejection is the safe handoff path.
        if (modelFailure(error)) {
          annotateNodeFailure(error, state.trace, 'select_tool', 'TOOL_SELECTION', options.useConfiguredProfiles);
          throw error;
        }
        markNodeFailure(reliabilityRecords, 'select_tool', 'tool_policy');
        const agent = setBlocked(state.agent, 'TOOL_SELECTION_REJECTED');
        return {
          agent,
          trace: appendTrace(state.trace, { node: 'select_tool', task: 'TOOL_SELECTION', profile: 'CHEAP', status: 'blocked', summary: 'TOOL_SELECTION_REJECTED' }),
        };
      }
    }))
    .addNode('execute_tool', withProgress('execute_tool', async (state: GraphState): Promise<GraphUpdate> => {
      const agent = state.agent;
      const selectedTool = agent.tool.selectedTool;
      if (!selectedTool) return { agent: setBlocked(agent, 'TOOL_NOT_SELECTED'), transientResult: { toolName: 'unselected_tool', status: 'failed', output: null, errorCode: 'TOOL_NOT_SELECTED', errorMessage: null } };
      const signature = toolSignature(selectedTool, agent.tool.arguments);
      if (state.executedSignatures.includes(signature)) {
        const duplicate: ToolInvocationResult = { toolName: selectedTool, status: 'failed', output: null, errorCode: 'DUPLICATE_TOOL_CALL', errorMessage: null };
        return {
          agent: { ...agent, loop: { ...agent.loop, toolCallCount: agent.loop.toolCallCount + 1, retryCount: Math.min(agent.loop.maxRetries, agent.loop.retryCount + 1) }, tool: { ...agent.tool, lastResultStatus: null, lastErrorCode: duplicate.errorCode } },
          transientResult: duplicate,
          trace: traceHarness(state.trace, 'execute_tool', 'TOOL_SELECTION', 'failed', 'DUPLICATE_TOOL_CALL'),
        };
      }
      const result = await registry.execute(selectedTool, agent.tool.arguments, agent.loop.toolTimeoutSeconds);
      const nextState: OpsAgentState = {
        ...agent,
        loop: { ...agent.loop, toolCallCount: agent.loop.toolCallCount + 1, retryCount: Math.min(agent.loop.maxRetries, agent.loop.retryCount + (result.errorCode ? 1 : 0)) },
        tool: { ...agent.tool, lastResultStatus: result.output?.result_status ?? null, lastErrorCode: result.errorCode },
      };
      const blocked = result.errorCode === 'READ_ONLY_POLICY_BLOCKED';
      if (blocked) markNodeFailure(reliabilityRecords, 'select_tool', 'tool_policy');
      return {
        agent: blocked ? setBlocked(nextState, 'READ_ONLY_POLICY_BLOCKED') : nextState,
        transientResult: result,
        executedSignatures: [...state.executedSignatures, signature],
        trace: traceHarness(state.trace, 'execute_tool', 'TOOL_SELECTION', blocked ? 'blocked' : result.errorCode ? 'failed' : 'completed', result.errorCode ?? `${selectedTool}: ${result.output?.result_status ?? 'failed'}`),
      };
    }))
    .addNode('review_tool_result', withProgress('review_tool_result', async (state: GraphState): Promise<GraphUpdate> => {
      const transient = state.transientResult;
      if (!transient) throw new Error('missing transient tool result');
      try {
        const invocation = await invoke(gateway, 'TOOL_RESULT_REVIEW', profileForTask('TOOL_RESULT_REVIEW', options.useConfiguredProfiles), reviewMessages(state.agent, transient, registry, options.prompts), parseToolReview, 'review_tool_result', state.correctionBudget, reliabilityRecords);
        const output = invocation.value;
        const withEvidence = addEvidence(state.agent, transient);
        const agent: OpsAgentState = {
          ...withEvidence,
          facts: {
            confirmed: [...new Set([...withEvidence.facts.confirmed, ...output.confirmedFacts])].slice(-20),
            unresolvedQuestions: [...new Set([...withEvidence.facts.unresolvedQuestions, ...output.unresolvedQuestions])].slice(-20),
          },
          tool: { ...withEvidence.tool, reviewSummary: output.summary, evidenceSufficient: output.evidenceSufficient, recommendedAction: output.recommendedAction },
        };
        return { agent, transientResult: null, trace: traceModel(state.trace, 'review_tool_result', 'TOOL_RESULT_REVIEW', 'TOOL_RESULT_REVIEW_COMPLETED', options.useConfiguredProfiles) };
      } catch (error) {
        annotateNodeFailure(error, state.trace, 'review_tool_result', 'TOOL_RESULT_REVIEW', options.useConfiguredProfiles);
        throw error;
      }
    }))
    .addNode('generate_clarification', withProgress('generate_clarification', async (state: GraphState): Promise<GraphUpdate> => {
      try {
        const invocation = await invoke(gateway, 'CLARIFICATION', profileForTask('CLARIFICATION', options.useConfiguredProfiles), groundedPlanMessages(state.agent, 'ASK_USER', registry, options.prompts), (value) => parseGroundedPlan(value, 'ASK_USER'), 'generate_clarification', state.correctionBudget, reliabilityRecords);
        const plan = invocation.value as GroundedResponsePlanOutput;
        validateEvidenceReferences(plan, state.agent.evidence.items, registry, 'ASK_USER');
        const message = renderGroundedResponse(plan, state.agent.evidence.items, registry, 'ASK_USER');
        return { agent: { ...withTask(state.agent, 'WAITING_USER'), response: { message, isFinal: false }, conversation: { ...state.agent.conversation, lastAssistantMessage: message } }, trace: traceModel(state.trace, 'generate_clarification', 'CLARIFICATION', 'clarification generated', options.useConfiguredProfiles) };
      } catch (error) {
        if (error instanceof GroundingValidationError) markNodeFailure(reliabilityRecords, 'generate_clarification', 'grounding_validation');
        const failure = modelFailure(error)
          ? error
          : new ModelStructuredOutputError(
              error instanceof GroundingValidationError
                ? 'grounded clarification plan failed evidence validation'
                : 'grounded clarification plan failed',
              error instanceof GroundingValidationError ? 'grounding_validation' : 'schema_mismatch',
            );
        annotateNodeFailure(failure, state.trace, 'generate_clarification', 'CLARIFICATION', options.useConfiguredProfiles);
        throw failure;
      }
    }))
    .addNode('generate_response', withProgress('generate_response', async (state: GraphState): Promise<GraphUpdate> => {
      try {
        const invocation = await invoke(gateway, 'RESPONSE_GENERATION', profileForTask('RESPONSE_GENERATION', options.useConfiguredProfiles), groundedPlanMessages(state.agent, 'REPLY', registry, options.prompts), (value) => parseGroundedPlan(value, 'REPLY'), 'generate_response', state.correctionBudget, reliabilityRecords);
        const plan = invocation.value as GroundedResponsePlanOutput;
        validateEvidenceReferences(plan, state.agent.evidence.items, registry, 'REPLY');
        const message = renderGroundedResponse(plan, state.agent.evidence.items, registry, 'REPLY');
        return { agent: { ...withTask(state.agent, 'RESOLVED'), response: { message, isFinal: true }, conversation: { ...state.agent.conversation, lastAssistantMessage: message } }, trace: traceModel(state.trace, 'generate_response', 'RESPONSE_GENERATION', 'final response generated', options.useConfiguredProfiles) };
      } catch (error) {
        if (error instanceof GroundingValidationError) markNodeFailure(reliabilityRecords, 'generate_response', 'grounding_validation');
        const failure = modelFailure(error)
          ? error
          : new ModelStructuredOutputError(
              error instanceof GroundingValidationError
                ? 'grounded response plan failed evidence validation'
                : 'grounded response plan failed',
              error instanceof GroundingValidationError ? 'grounding_validation' : 'schema_mismatch',
            );
        annotateNodeFailure(failure, state.trace, 'generate_response', 'RESPONSE_GENERATION', options.useConfiguredProfiles);
        throw failure;
      }
    }))
    .addNode('generate_handoff', withProgress('generate_handoff', async (state: GraphState): Promise<GraphUpdate> => {
      try {
        const invocation = await invoke(gateway, 'HANDOFF_GENERATION', profileForTask('HANDOFF_GENERATION', options.useConfiguredProfiles), groundedPlanMessages(state.agent, 'TRANSFER_HUMAN', registry, options.prompts), (value) => parseGroundedPlan(value, 'TRANSFER_HUMAN'), 'generate_handoff', state.correctionBudget, reliabilityRecords);
        const plan = invocation.value as GroundedResponsePlanOutput;
        validateEvidenceReferences(plan, state.agent.evidence.items, registry, 'TRANSFER_HUMAN');
        const message = renderGroundedResponse(plan, state.agent.evidence.items, registry, 'TRANSFER_HUMAN');
        return { agent: { ...withTask(state.agent, 'TRANSFERRED'), response: { message, isFinal: true }, handoff: { required: true, summary: message }, conversation: { ...state.agent.conversation, lastAssistantMessage: message } }, trace: traceModel(state.trace, 'generate_handoff', 'HANDOFF_GENERATION', 'human handoff generated', options.useConfiguredProfiles) };
      } catch (error) {
        if (error instanceof GroundingValidationError) markNodeFailure(reliabilityRecords, 'generate_handoff', 'grounding_validation');
        const failure = modelFailure(error)
          ? error
          : new ModelStructuredOutputError(
              error instanceof GroundingValidationError
                ? 'grounded handoff plan failed evidence validation'
                : 'grounded handoff plan failed',
              error instanceof GroundingValidationError ? 'grounding_validation' : 'schema_mismatch',
            );
        annotateNodeFailure(failure, state.trace, 'generate_handoff', 'HANDOFF_GENERATION', options.useConfiguredProfiles);
        throw failure;
      }
    }))
    .addNode('runtime_limit', withProgress('runtime_limit', async (state: GraphState): Promise<GraphUpdate> => {
      const agent = setBlocked(state.agent, 'RUNTIME_LIMIT_REACHED');
      return { agent, trace: traceHarness(state.trace, 'runtime_limit', 'ACTION_DECISION', 'blocked', 'RUNTIME_LIMIT_REACHED') };
    }))
    .addNode('close_conversation', withProgress('close_conversation', async (state: GraphState): Promise<GraphUpdate> => ({
      agent: { ...withTask(state.agent, 'CLOSED'), response: { message: null, isFinal: true } },
      trace: traceHarness(state.trace, 'close_conversation', 'ACTION_DECISION', 'completed', 'conversation closed'),
    })))
    .addEdge(START, 'understand_request')
    .addEdge('understand_request', 'decide_action')
    .addConditionalEdges('decide_action', actionRoute, {
      select_tool: 'select_tool',
      generate_clarification: 'generate_clarification',
      generate_response: 'generate_response',
      generate_handoff: 'generate_handoff',
      runtime_limit: 'runtime_limit',
      close_conversation: 'close_conversation',
    })
    .addConditionalEdges('select_tool', selectedToolRoute, { execute_tool: 'execute_tool', generate_handoff: 'generate_handoff' })
    .addConditionalEdges('execute_tool', executeRoute, { review_tool_result: 'review_tool_result', generate_handoff: 'generate_handoff' })
    .addConditionalEdges('review_tool_result', reviewRoute, { decide_action: 'decide_action', runtime_limit: 'runtime_limit', generate_handoff: 'generate_handoff' })
    .addEdge('runtime_limit', 'generate_handoff')
    .addEdge('generate_clarification', END)
    .addEdge('generate_response', END)
    .addEdge('generate_handoff', END)
    .addEdge('close_conversation', END)
    .compile();
  return graph;
}

export async function runAgentWithTrace(state: OpsAgentState, gateway: ModelGateway, suppliedRegistry?: ToolRegistry, options: AgentGraphOptions = {}): Promise<AgentResult & { reliabilityRecords: StructuredNodeInvocationRecord[] }> {
  const canonicalState = canonical(state);
  if (!canonicalState.conversation.currentQuery.trim()) throw new Error('current query must not be blank');
  const reliabilityRecords = options.reliabilityRecords ?? [];
  const graph = buildAgentGraph(gateway, suppliedRegistry, { ...options, reliabilityRecords });
  try {
    const result = await graph.invoke(
      {
        agent: canonicalState,
        trace: [],
        transientResult: null,
        executedSignatures: [],
        correctionBudget: createStructuredCorrectionBudget(),
      },
      { recursionLimit: GRAPH_RECURSION_LIMIT },
    );
    return { state: canonical(result.agent), trace: result.trace as TraceStep[], reliabilityRecords };
  } catch (error) {
    attachStructuredReliabilityRecords(error, reliabilityRecords);
    throw error;
  }
}

export { AgentGraphState };
