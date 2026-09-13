import {
  MODEL_PROFILES,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  type ModelProfile,
  type ModelTask,
  type RunStepRecord,
  type StructuredFailureCategory,
  type TraceStep,
} from './types';
import { StructuredNodeFailureDiagnostic } from './model';

/**
 * The graph can only expose these node identities in a persisted failure
 * trace.  Keeping this map at the projection boundary prevents an arbitrary
 * exception property from becoming a durable execution event.
 */
export const SAFE_TRACE_NODE_TASKS = {
  understand_request: 'REQUEST_UNDERSTANDING',
  decide_action: 'ACTION_DECISION',
  select_tool: 'TOOL_SELECTION',
  execute_tool: 'TOOL_SELECTION',
  review_tool_result: 'TOOL_RESULT_REVIEW',
  generate_clarification: 'CLARIFICATION',
  generate_response: 'RESPONSE_GENERATION',
  generate_handoff: 'HANDOFF_GENERATION',
  runtime_limit: 'ACTION_DECISION',
  close_conversation: 'ACTION_DECISION',
} as const satisfies Record<string, ModelTask | 'HARNESS'>;

export type SafeTraceNode = keyof typeof SAFE_TRACE_NODE_TASKS;

const SAFE_TRACE_MAX_EVENTS = 64;
const SAFE_STATUSES = ['completed', 'failed', 'blocked'] as const;
const SAFE_MODEL_PROFILES = new Set<ModelProfile>(MODEL_PROFILES);
const SAFE_PRIMARY_INTENTS = new Set<string>(PRIMARY_INTENTS);
const SAFE_REQUEST_TYPES = new Set<string>(REQUEST_TYPES);
const SAFE_MODEL_NODES = new Set<SafeTraceNode>([
  'understand_request',
  'decide_action',
  'select_tool',
  'review_tool_result',
  'generate_clarification',
  'generate_response',
  'generate_handoff',
]);
const SAFE_HARNESS_NODES = new Set<SafeTraceNode>([
  'execute_tool',
  'runtime_limit',
  'close_conversation',
]);
const SAFE_DIAGNOSTIC_NODES = new Set<SafeTraceNode>([
  'understand_request',
  'decide_action',
  'select_tool',
  'review_tool_result',
  'generate_clarification',
  'generate_response',
  'generate_handoff',
]);
const SAFE_TOOL_NAMES = new Set([
  'work_order_query',
  'permission_query',
  'incident_query',
  'knowledge_search',
  'log_query',
]);
const SAFE_ACTIONS = new Set([
  'SEARCH',
  'ASK_USER',
  'REPLY',
  'TRANSFER_HUMAN',
  'END_CONVERSATION',
]);
const SAFE_TOOL_RESULT_STATUSES = new Set([
  'found',
  'not_found',
  'insufficient_evidence',
]);
const SAFE_ERROR_CODES = new Set([
  'MODEL_INVOCATION_FAILED',
  'MODEL_STRUCTURED_OUTPUT_INVALID',
  'TOOL_SELECTION_REJECTED',
  'TOOL_NOT_SELECTED',
  'DUPLICATE_TOOL_CALL',
  'TOOL_TIMEOUT',
  'TOOL_EXECUTION_FAILED',
  'READ_ONLY_POLICY_BLOCKED',
  'RUNTIME_LIMIT_REACHED',
  'LOG_QUERY_INVALID_TIME',
  'LOG_QUERY_INVALID_RANGE',
  'LOG_QUERY_SPAN_TOO_LARGE',
  'LOG_QUERY_UNSUPPORTED_LEVEL',
]);

export interface SafeNodeFailureDiagnostic {
  node: SafeTraceNode;
  expectedSchemaName: string;
  logicalProfile: ModelProfile;
  category:
    StructuredFailureCategory;
}

const SAFE_NODE_SCHEMAS: Record<SafeTraceNode, string> = {
  understand_request: 'RequestUnderstandingOutput',
  decide_action: 'ActionDecisionOutput',
  select_tool: 'ToolSelectionOutput',
  execute_tool: 'ToolSelectionOutput',
  review_tool_result: 'ToolResultReviewOutput',
  generate_clarification: 'GroundedResponsePlanOutput',
  generate_response: 'GroundedResponsePlanOutput',
  generate_handoff: 'GroundedResponsePlanOutput',
  runtime_limit: 'ActionDecisionOutput',
  close_conversation: 'ActionDecisionOutput',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeSummary(node: SafeTraceNode, status: TraceStep['status'], value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  if (Array.from(value).some((character) => {
    const codepoint = character.codePointAt(0) ?? 0;
    return codepoint <= 0x1f || codepoint === 0x7f;
  })) return null;

  if (node === 'understand_request') {
    const separator = value.indexOf(' / ');
    if (separator <= 0) return null;
    const primaryIntent = value.slice(0, separator);
    const requestType = value.slice(separator + 3);
    return SAFE_PRIMARY_INTENTS.has(primaryIntent) && SAFE_REQUEST_TYPES.has(requestType) ? value : null;
  }
  if (node === 'decide_action') {
    return SAFE_ACTIONS.has(value) ? value : null;
  }
  if (node === 'select_tool') {
    if (value === 'TOOL_SELECTION_REJECTED' || value === 'tool selection completed') return value;
    return SAFE_TOOL_NAMES.has(value) ? value : null;
  }
  if (node === 'execute_tool') {
    const separator = value.indexOf(': ');
    if (separator <= 0) return SAFE_ERROR_CODES.has(value) ? value : null;
    const toolName = value.slice(0, separator);
    const result = value.slice(separator + 2);
    if (!SAFE_TOOL_NAMES.has(toolName)) return null;
    return SAFE_TOOL_RESULT_STATUSES.has(result) || SAFE_ERROR_CODES.has(result) ? value : null;
  }
  if (node === 'review_tool_result') return value === 'TOOL_RESULT_REVIEW_COMPLETED' ? value : null;
  if (node === 'generate_clarification') return value === 'clarification generated' ? value : null;
  if (node === 'generate_response') return value === 'final response generated' ? value : null;
  if (node === 'generate_handoff') return value === 'human handoff generated' ? value : null;
  if (node === 'runtime_limit') return value === 'RUNTIME_LIMIT_REACHED' ? value : null;
  if (node === 'close_conversation') return value === 'conversation closed' ? value : null;
  return status === 'failed' && SAFE_ERROR_CODES.has(value) ? value : null;
}

function canonicalTraceEvent(value: unknown): TraceStep | null {
  if (!isRecord(value)) return null;
  const node = value.node;
  if (typeof node !== 'string' || !Object.hasOwn(SAFE_TRACE_NODE_TASKS, node)) return null;
  const safeNode = node as SafeTraceNode;
  const expectedTask = SAFE_TRACE_NODE_TASKS[safeNode];
  if (value.task !== expectedTask) return null;
  if (typeof value.status !== 'string' || !SAFE_STATUSES.includes(value.status as (typeof SAFE_STATUSES)[number])) return null;
  const status = value.status as TraceStep['status'];
  const profile = value.profile;
  if (SAFE_MODEL_NODES.has(safeNode)) {
    if (typeof profile !== 'string' || !SAFE_MODEL_PROFILES.has(profile as ModelProfile)) return null;
  } else if (SAFE_HARNESS_NODES.has(safeNode) && profile !== 'HARNESS') {
    return null;
  }
  const summary = safeSummary(safeNode, status, value.summary);
  if (summary === null) return null;
  return {
    sequence: 0,
    node: safeNode,
    task: expectedTask,
    profile: profile as TraceStep['profile'],
    status,
    summary,
  };
}

/** Return only graph events with a known shape and safe, non-model text. */
export function readSafeTraceEvents(error: unknown): TraceStep[] {
  if (!isRecord(error) || !Array.isArray(error.safeTraceEvents)) return [];
  const result: TraceStep[] = [];
  const failedNodes = new Set<SafeTraceNode>();
  for (const raw of error.safeTraceEvents.slice(0, SAFE_TRACE_MAX_EVENTS)) {
    const event = canonicalTraceEvent(raw);
    if (event) result.push({ ...event, sequence: result.length + 1 });
    if (event?.status === 'failed') {
      const node = event.node as SafeTraceNode;
      if (failedNodes.has(node)) result.pop();
      else failedNodes.add(node);
    }
  }
  return result;
}

/** Attach a bounded request-local trace to an exception without its message. */
export function attachSafeTraceEvents(error: unknown, events: readonly TraceStep[]): void {
  if (!isRecord(error)) return;
  try {
    Object.defineProperty(error, 'safeTraceEvents', {
      configurable: true,
      enumerable: false,
      value: events.slice(0, SAFE_TRACE_MAX_EVENTS).map((event) => ({ ...event })),
      writable: true,
    });
  } catch {
    // A frozen/host exception must not replace the original failure.
  }
}

function readSafeDiagnostic(error: unknown): SafeNodeFailureDiagnostic | null {
  if (!isRecord(error) || !isRecord(error.diagnostic)) return null;
  if (!(error.diagnostic instanceof StructuredNodeFailureDiagnostic)) return null;
  const diagnostic = error.diagnostic;
  const node = diagnostic.node;
  if (typeof node !== 'string' || !Object.hasOwn(SAFE_TRACE_NODE_TASKS, node)) return null;
  const safeNode = node as SafeTraceNode;
  if (!SAFE_DIAGNOSTIC_NODES.has(safeNode)) return null;
  if (diagnostic.expectedSchemaName !== SAFE_NODE_SCHEMAS[safeNode]) return null;
  if (typeof diagnostic.logicalProfile !== 'string' || !SAFE_MODEL_PROFILES.has(diagnostic.logicalProfile as ModelProfile)) return null;
  const categories = ['invocation_failed', 'empty_output', 'json_decode', 'schema_mismatch', 'response_metadata', 'grounding_validation', 'tool_policy'] as const;
  if (typeof diagnostic.category !== 'string' || !categories.includes(diagnostic.category as (typeof categories)[number])) return null;
  return {
    node: safeNode,
    expectedSchemaName: SAFE_NODE_SCHEMAS[safeNode],
    logicalProfile: diagnostic.logicalProfile as ModelProfile,
    category: diagnostic.category as SafeNodeFailureDiagnostic['category'],
  };
}

/**
 * Project a failure into durable steps.  An unknown exception contributes no
 * fabricated node; only an already attached, allowlisted diagnostic can add
 * a failed node after the real events.
 */
export function safeFailureSteps(error: unknown, normalizedErrorCode: string): RunStepRecord[] {
  const events = readSafeTraceEvents(error);
  const steps: RunStepRecord[] = events.map((event, sequence) => ({ ...event, sequence }));
  const diagnostic = readSafeDiagnostic(error);
  if (!diagnostic || !SAFE_ERROR_CODES.has(normalizedErrorCode)) return steps;
  if (steps.some((step) => step.node === diagnostic.node && step.status === 'failed')) return steps;
  steps.push({
    sequence: steps.length,
    node: diagnostic.node,
    task: SAFE_TRACE_NODE_TASKS[diagnostic.node],
    profile: diagnostic.logicalProfile,
    status: 'failed',
    summary: normalizedErrorCode,
  });
  return steps.slice(0, SAFE_TRACE_MAX_EVENTS);
}

export function safeTraceNodeTask(node: string): ModelTask | 'HARNESS' | null {
  if (!Object.hasOwn(SAFE_TRACE_NODE_TASKS, node)) return null;
  return SAFE_TRACE_NODE_TASKS[node as SafeTraceNode];
}

export { SAFE_NODE_SCHEMAS, SAFE_TRACE_MAX_EVENTS };
