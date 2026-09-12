import {
  AGENT_ACTIONS,
  CLARIFICATION_TARGETS,
  GROUNDING_LIMITATIONS,
  MODEL_PROFILES,
  PRESENTATION_INTENTS,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  RISK_SIGNALS,
  SOP_DECISIONS,
  SOP_STEP_OUTCOMES,
  TERMINAL_MODES,
  boundedText,
  enumValue,
  finiteObject,
  isRecord,
  uniqueBoundedStrings,
  type ActionDecisionOutput,
  type EvidenceReference,
  type GroundedResponsePlanOutput,
  type JsonObject,
  type ModelProfile,
  type ModelTask,
  type RequestUnderstandingOutput,
  type SopStepDecisionOutput,
  type StructuredAttemptMetadata,
  type StructuredFailureCategory,
  type ToolResultReviewOutput,
  type ToolSelectionOutput,
} from './types';

// Preserve the model module's existing type export for callers while keeping
// the shared allowlist in the agent types contract.
export type { StructuredFailureCategory } from './types';

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ModelRequest {
  task: ModelTask;
  profile: ModelProfile;
  messages: ModelMessage[];
  schemaName: string;
  schema: JsonObject;
}

export interface ModelMetadata {
  provider: string;
  model: string;
  latencyMs: number | null;
  requestId: string | null;
  /** Token usage reported by the provider, when the API returns it. */
  usage?: ModelUsage | null;
  attempts?: StructuredAttemptMetadata[];
  correctionCount?: number;
  recovered?: boolean;
  failureCategory?: StructuredFailureCategory | null;
}

export interface ModelUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface ModelInvocation<T> {
  value: T;
  metadata: ModelMetadata;
}

export interface ModelProvider {
  readonly name: string;
  invokeStructured(request: ModelRequest, model: string): Promise<ModelInvocation<unknown>>;
}

export interface StructuredInvocationMetadata {
  attempts: StructuredAttemptMetadata[];
  correctionCount: number;
  recovered: boolean;
  failureCategory: StructuredFailureCategory | null;
}

export interface StructuredNodeInvocationRecord extends StructuredInvocationMetadata {
  node: string;
  task: ModelTask;
  profile: ModelProfile;
  status: 'completed' | 'failed';
}

export interface StructuredCorrectionBudget {
  /** Number of extra provider calls consumed by this graph execution. */
  extraCalls: number;
  /** A node/model pair can be corrected at most once in this execution. */
  correctedNodeModels: Set<string>;
  maxExtraCalls: number;
}

export const MAX_STRUCTURED_CORRECTIONS_PER_RUN = 2 as const;

export function createStructuredCorrectionBudget(): StructuredCorrectionBudget {
  return {
    extraCalls: 0,
    correctedNodeModels: new Set<string>(),
    maxExtraCalls: MAX_STRUCTURED_CORRECTIONS_PER_RUN,
  };
}

/** Public-safe identity for a failed structured model node. */
export class StructuredNodeFailureDiagnostic {
  constructor(
    readonly node: string,
    readonly expectedSchemaName: string,
    readonly logicalProfile: ModelProfile,
    readonly category: StructuredFailureCategory,
    readonly metadata: StructuredInvocationMetadata | null = null,
    readonly fieldPaths: string[] = [],
  ) {}
}

export class ModelInvocationError extends Error {
  readonly code = 'MODEL_INVOCATION_FAILED';
  readonly category: StructuredFailureCategory;
  diagnostic?: StructuredNodeFailureDiagnostic;
  safeTraceEvents?: unknown;

  constructor(message: string, category: StructuredFailureCategory = 'invocation_failed') {
    super(message);
    this.name = 'ModelInvocationError';
    this.category = category;
  }
}

export class ModelStructuredOutputError extends Error {
  readonly code = 'MODEL_STRUCTURED_OUTPUT_INVALID';
  readonly category: StructuredFailureCategory;
  readonly fieldPaths: string[];
  diagnostic?: StructuredNodeFailureDiagnostic;
  safeTraceEvents?: unknown;

  constructor(
    message: string,
    category: StructuredFailureCategory = 'schema_mismatch',
    fieldPaths: readonly string[] = [],
  ) {
    super(message);
    this.name = 'ModelStructuredOutputError';
    this.category = category;
    this.fieldPaths = [...fieldPaths].filter((path) => /^\$(?:\.[A-Za-z_][A-Za-z0-9_]{0,63}|\[[0-9]{1,3}\])*$/.test(path)).slice(0, 20);
  }
}

const schema = (properties: JsonObject, required: string[]): JsonObject => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});

const stringSchema = { type: 'string' } as JsonObject;
const nullableStringSchema = { type: ['string', 'null'] } as JsonObject;
const enumSchema = (values: readonly string[]): JsonObject => ({ type: 'string', enum: [...values] });
const objectSchema = {
  type: 'object',
  additionalProperties: true,
  maxProperties: 20,
} as JsonObject;
const arraySchema = (items: JsonObject, maxItems = 20): JsonObject => ({ type: 'array', items, maxItems });

export const MODEL_SCHEMAS: Record<ModelTask, { name: string; schema: JsonObject }> = {
  REQUEST_UNDERSTANDING: {
    name: 'RequestUnderstandingOutput',
    schema: schema(
      {
        primary_intent: enumSchema(PRIMARY_INTENTS),
        request_type: enumSchema(REQUEST_TYPES),
        symptom: nullableStringSchema,
        entities: objectSchema,
        risk_signal: enumSchema(RISK_SIGNALS),
        uncertainty: nullableStringSchema,
      },
      ['primary_intent', 'request_type', 'symptom', 'entities', 'risk_signal', 'uncertainty'],
    ),
  },
  ACTION_DECISION: {
    name: 'ActionDecisionOutput',
    schema: schema(
      {
        action: enumSchema(AGENT_ACTIONS),
        goal: stringSchema,
        rationale: stringSchema,
      },
      ['action', 'goal', 'rationale'],
    ),
  },
  TOOL_SELECTION: {
    name: 'ToolSelectionOutput',
    schema: schema(
      {
        selected_tool: stringSchema,
        tool_name: stringSchema,
        arguments: objectSchema,
        expected_resolution: stringSchema,
        goal: stringSchema,
      },
      ['selected_tool', 'arguments', 'expected_resolution'],
    ),
  },
  TOOL_RESULT_REVIEW: {
    name: 'ToolResultReviewOutput',
    schema: schema(
      {
        evidence_sufficient: { type: 'boolean' },
        summary: stringSchema,
        confirmed_facts: arraySchema(stringSchema, 20),
        unresolved_questions: arraySchema(stringSchema, 20),
        recommended_action: enumSchema(AGENT_ACTIONS),
      },
      ['evidence_sufficient', 'summary', 'confirmed_facts', 'unresolved_questions', 'recommended_action'],
    ),
  },
  CLARIFICATION: {
    name: 'GroundedResponsePlanOutput',
    schema: schema(
      {
        terminal_mode: enumSchema(['ASK_USER']),
        presentation_intent: enumSchema(['CLARIFICATION']),
        evidence_references: arraySchema(
          schema({ evidence_id: stringSchema, path: stringSchema }, ['evidence_id', 'path']),
          50,
        ),
        limitation: enumSchema(GROUNDING_LIMITATIONS),
        clarification_target: enumSchema(CLARIFICATION_TARGETS),
      },
      ['terminal_mode', 'presentation_intent', 'evidence_references', 'limitation', 'clarification_target'],
    ),
  },
  RESPONSE_GENERATION: {
    name: 'GroundedResponsePlanOutput',
    schema: schema(
      {
        terminal_mode: enumSchema(['REPLY', 'END_CONVERSATION']),
        presentation_intent: enumSchema(PRESENTATION_INTENTS),
        evidence_references: arraySchema(
          schema({ evidence_id: stringSchema, path: stringSchema }, ['evidence_id', 'path']),
          50,
        ),
        limitation: enumSchema(GROUNDING_LIMITATIONS),
        clarification_target: enumSchema(CLARIFICATION_TARGETS),
      },
      ['terminal_mode', 'presentation_intent', 'evidence_references', 'limitation', 'clarification_target'],
    ),
  },
  HANDOFF_GENERATION: {
    name: 'GroundedResponsePlanOutput',
    schema: schema(
      {
        terminal_mode: enumSchema(['TRANSFER_HUMAN']),
        presentation_intent: enumSchema(['HANDOFF']),
        evidence_references: arraySchema(
          schema({ evidence_id: stringSchema, path: stringSchema }, ['evidence_id', 'path']),
          50,
        ),
        limitation: enumSchema(GROUNDING_LIMITATIONS),
        clarification_target: enumSchema(CLARIFICATION_TARGETS),
      },
      ['terminal_mode', 'presentation_intent', 'evidence_references', 'limitation', 'clarification_target'],
    ),
  },
  SOP_STEP_DECISION: {
    name: 'SopStepDecisionOutput',
    schema: schema(
      {
        decision: enumSchema(SOP_DECISIONS),
        sop_document_id: nullableStringSchema,
        observation_outcome: { anyOf: [enumSchema(SOP_STEP_OUTCOMES), { type: 'null' }] },
        branch_condition: nullableStringSchema,
        unknowns: arraySchema(stringSchema, 20),
        guidance: stringSchema,
      },
      ['decision', 'sop_document_id', 'observation_outcome', 'branch_condition', 'unknowns', 'guidance'],
    ),
  },
};

/**
 * MVP2.1 结构化交接摘要 schema（HANDOFF_GENERATION 的扩展形态）。同一任务
 * 存在两种结构化契约：排查会话转人工走本 schema；无排查会话的既有
 * TRANSFER_HUMAN 路径保持 GroundedResponsePlanOutput 不变（旧能力不退化）。
 */
export const HANDOFF_SUMMARY_SCHEMA: { name: string; schema: JsonObject } = {
  name: 'HandoffSummaryOutput',
  schema: schema(
    {
      problem_description: stringSchema,
      impact_objects: arraySchema(stringSchema, 10),
      confirmed_facts: arraySchema(
        schema(
          {
            statement: stringSchema,
            evidence_id: nullableStringSchema,
            source: enumSchema(['SYSTEM', 'USER']),
          },
          ['statement', 'source'],
        ),
        20,
      ),
      unknowns: arraySchema(stringSchema, 20),
      suggested_next_steps: arraySchema(stringSchema, 10),
    },
    ['problem_description', 'impact_objects', 'confirmed_facts', 'unknowns', 'suggested_next_steps'],
  ),
};

/**
 * Attach only allowlisted model-node metadata to a typed model error.  The
 * original Error remains available for control flow, while runtime
 * persistence reads this diagnostic and never reads its message.
 */
export function attachStructuredNodeDiagnostic(
  error: ModelInvocationError | ModelStructuredOutputError,
  options: {
    node: string;
    task: ModelTask;
    logicalProfile?: ModelProfile;
    category?: StructuredFailureCategory;
    metadata?: StructuredInvocationMetadata | null;
  },
): typeof error {
  // A provider can attach a more specific safe category (for example
  // response_metadata) before the graph knows the node. Preserve that
  // category when the graph adds the node context; otherwise a response
  // envelope failure would be relabeled as a schema mismatch.
  const category = options.category ?? error.diagnostic?.category ?? error.category;
  const metadata = options.metadata ?? readStructuredInvocationMetadata(error);
  try {
    Object.defineProperty(error, 'diagnostic', {
      configurable: true,
      enumerable: false,
      value: new StructuredNodeFailureDiagnostic(
        options.node,
        MODEL_SCHEMAS[options.task].name,
        options.logicalProfile ?? 'CHEAP',
        category,
        metadata,
        error instanceof ModelStructuredOutputError ? error.fieldPaths : [],
      ),
      writable: true,
    });
  } catch {
    // Preserve the typed exception if an embedding runtime freezes errors.
  }
  return error;
}

/** Attach bounded attempt metadata without making it enumerable or durable by accident. */
export function attachStructuredInvocationMetadata(
  error: ModelInvocationError | ModelStructuredOutputError,
  metadata: StructuredInvocationMetadata,
): void {
  try {
    Object.defineProperty(error, 'structuredInvocationMetadata', {
      configurable: true,
      enumerable: false,
      value: {
        attempts: metadata.attempts.map((attempt) => ({ ...attempt })),
        correctionCount: metadata.correctionCount,
        recovered: metadata.recovered,
        failureCategory: metadata.failureCategory,
      } satisfies StructuredInvocationMetadata,
      writable: true,
    });
  } catch {
    // Preserve the typed exception if an embedding runtime freezes errors.
  }
}

export function readStructuredInvocationMetadata(error: unknown): StructuredInvocationMetadata | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = (error as { structuredInvocationMetadata?: unknown }).structuredInvocationMetadata;
  if (!candidate || typeof candidate !== 'object') return null;
  const value = candidate as Partial<StructuredInvocationMetadata>;
  if (!Array.isArray(value.attempts) || typeof value.correctionCount !== 'number' || typeof value.recovered !== 'boolean') return null;
  return {
    attempts: value.attempts.map((attempt) => ({ ...attempt })),
    correctionCount: Math.max(0, Math.min(2, Math.trunc(value.correctionCount))),
    recovered: value.recovered,
    failureCategory: value.failureCategory ?? null,
  };
}

/** Carry only safe model-attempt summaries across the graph error boundary. */
export function attachStructuredReliabilityRecords(
  error: unknown,
  records: readonly StructuredNodeInvocationRecord[],
): void {
  if (!error || typeof error !== 'object') return;
  try {
    Object.defineProperty(error, 'structuredReliabilityRecords', {
      configurable: true,
      enumerable: false,
      value: records.map((record) => ({
        node: record.node,
        task: record.task,
        profile: record.profile,
        status: record.status,
        attempts: record.attempts.map((attempt) => ({ ...attempt })),
        correctionCount: record.correctionCount,
        recovered: record.recovered,
        failureCategory: record.failureCategory,
      } satisfies StructuredNodeInvocationRecord)),
      writable: true,
    });
  } catch {
    // Preserve the original exception if an embedding runtime freezes it.
  }
}

export function readStructuredReliabilityRecords(error: unknown): StructuredNodeInvocationRecord[] {
  if (!error || typeof error !== 'object') return [];
  const value = (error as { structuredReliabilityRecords?: unknown }).structuredReliabilityRecords;
  if (!Array.isArray(value)) return [];
  return value.filter((record): record is StructuredNodeInvocationRecord => {
    if (!record || typeof record !== 'object') return false;
    const candidate = record as Partial<StructuredNodeInvocationRecord>;
    return typeof candidate.node === 'string'
      && typeof candidate.task === 'string'
      && typeof candidate.profile === 'string'
      && (candidate.status === 'completed' || candidate.status === 'failed')
      && Array.isArray(candidate.attempts)
      && typeof candidate.correctionCount === 'number'
      && typeof candidate.recovered === 'boolean';
  }).map((record) => ({
    node: record.node,
    task: record.task,
    profile: record.profile,
    status: record.status,
    attempts: record.attempts.map((attempt) => ({ ...attempt })),
    correctionCount: Math.max(0, Math.min(2, Math.trunc(record.correctionCount))),
    recovered: record.recovered,
    failureCategory: record.failureCategory ?? null,
  }));
}

function safeFieldPath(field: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(field) ? `$.${field}` : '$';
}

function schemaFailure(message: string, fieldPaths: readonly string[] = []): ModelStructuredOutputError {
  return new ModelStructuredOutputError(message, 'schema_mismatch', fieldPaths);
}

function strictKeys(value: Record<string, unknown>, allowed: readonly string[], field: string): void {
  const allowedSet = new Set(allowed);
  const unknown = Object.keys(value).filter((key) => !allowedSet.has(key));
  if (unknown.length) throw schemaFailure(`${field} contains an unknown field`, unknown.map(safeFieldPath));
}

function parseJsonContent(content: unknown): unknown {
  if (isRecord(content) || Array.isArray(content)) return content;
  if (typeof content !== 'string' || !content.trim()) throw new ModelStructuredOutputError('model output is empty', 'empty_output');
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new ModelStructuredOutputError('model output is not valid JSON', 'json_decode');
  }
}

function nullableText(value: unknown, field: string, max = 2_000): string | null {
  if (value === null) return null;
  return boundedText(value, max, field);
}

export function parseUnderstanding(value: unknown): RequestUnderstandingOutput {
  if (!isRecord(value)) throw schemaFailure('understanding must be an object', ['$']);
  strictKeys(value, ['primary_intent', 'request_type', 'symptom', 'entities', 'risk_signal', 'uncertainty'], 'understanding');
  return {
    primaryIntent: enumValue(value.primary_intent, PRIMARY_INTENTS, 'primary_intent'),
    requestType: enumValue(value.request_type, REQUEST_TYPES, 'request_type'),
    symptom: nullableText(value.symptom, 'symptom'),
    entities: finiteObject(value.entities, 'entities'),
    riskSignal: enumValue(value.risk_signal, RISK_SIGNALS, 'risk_signal'),
    uncertainty: nullableText(value.uncertainty, 'uncertainty'),
  };
}

export function parseActionDecision(value: unknown): ActionDecisionOutput {
  if (!isRecord(value)) throw schemaFailure('decision must be an object', ['$']);
  strictKeys(value, ['action', 'goal', 'rationale'], 'decision');
  if (!Object.hasOwn(value, 'action')) throw schemaFailure('decision is missing action', ['$.action']);
  if (!Object.hasOwn(value, 'goal')) throw schemaFailure('decision is missing goal', ['$.goal']);
  if (!Object.hasOwn(value, 'rationale')) throw schemaFailure('decision is missing rationale', ['$.rationale']);
  return {
    action: (() => {
      try { return enumValue(value.action, AGENT_ACTIONS, 'action'); }
      catch { throw schemaFailure('action has an unsupported value', ['$.action']); }
    })(),
    goal: (() => {
      try { return boundedText(value.goal, 1_000, 'goal'); }
      catch { throw schemaFailure('goal is invalid', ['$.goal']); }
    })(),
    rationale: (() => {
      try { return boundedText(value.rationale, 2_000, 'rationale'); }
      catch { throw schemaFailure('rationale is invalid', ['$.rationale']); }
    })(),
  };
}

export function parseToolSelection(value: unknown): ToolSelectionOutput {
  if (!isRecord(value)) throw schemaFailure('tool selection must be an object', ['$']);
  strictKeys(value, ['selected_tool', 'tool_name', 'arguments', 'expected_resolution', 'goal', 'reason'], 'tool selection');
  const selected = value.selected_tool ?? value.tool_name;
  return {
    selectedTool: boundedText(selected, 128, 'selected_tool'),
    arguments: finiteObject(value.arguments, 'arguments'),
    expectedResolution: boundedText(value.expected_resolution ?? value.goal ?? value.reason, 1_000, 'expected_resolution'),
  };
}

export function parseToolReview(value: unknown): ToolResultReviewOutput {
  if (!isRecord(value)) throw schemaFailure('tool review must be an object', ['$']);
  strictKeys(value, ['evidence_sufficient', 'summary', 'confirmed_facts', 'unresolved_questions', 'recommended_action'], 'tool review');
  if (typeof value.evidence_sufficient !== 'boolean') throw schemaFailure('evidence_sufficient must be boolean', ['$.evidence_sufficient']);
  return {
    evidenceSufficient: value.evidence_sufficient,
    summary: boundedText(value.summary, 2_000, 'summary'),
    confirmedFacts: uniqueBoundedStrings(value.confirmed_facts, 20, 512, 'confirmed_facts'),
    unresolvedQuestions: uniqueBoundedStrings(value.unresolved_questions, 20, 512, 'unresolved_questions'),
    recommendedAction: enumValue(value.recommended_action, AGENT_ACTIONS, 'recommended_action'),
  };
}

function parseReference(value: unknown): EvidenceReference {
  if (!isRecord(value)) throw schemaFailure('evidence reference must be an object', ['$']);
  strictKeys(value, ['evidence_id', 'path'], 'evidence reference');
  const evidenceId = boundedText(value.evidence_id, 32, 'evidence_id');
  const path = boundedText(value.path, 200, 'path');
  if (!/^E[1-9][0-9]{0,5}$/.test(evidenceId) || /\s|\.\./.test(path) || path.startsWith('/') || path.endsWith('/')) {
    throw schemaFailure('invalid evidence reference', ['$.evidence_id', '$.path']);
  }
  return { evidenceId, path };
}

export function parseGroundedPlan(value: unknown, expectedMode?: GroundedResponsePlanOutput['terminalMode']): GroundedResponsePlanOutput {
  if (!isRecord(value)) throw schemaFailure('grounded response plan must be an object', ['$']);
  strictKeys(value, ['terminal_mode', 'presentation_intent', 'evidence_references', 'limitation', 'clarification_target'], 'grounded response plan');
  if (!Array.isArray(value.evidence_references) || value.evidence_references.length > 50) {
    throw schemaFailure('evidence_references must be bounded', ['$.evidence_references']);
  }
  const result: GroundedResponsePlanOutput = {
    terminalMode: enumValue(value.terminal_mode, TERMINAL_MODES, 'terminal_mode'),
    presentationIntent: enumValue(value.presentation_intent, PRESENTATION_INTENTS, 'presentation_intent'),
    evidenceReferences: value.evidence_references.map(parseReference),
    limitation: enumValue(value.limitation, GROUNDING_LIMITATIONS, 'limitation'),
    clarificationTarget: enumValue(value.clarification_target, CLARIFICATION_TARGETS, 'clarification_target'),
  };
  if (expectedMode && result.terminalMode !== expectedMode) throw schemaFailure('terminal mode does not match node', ['$.terminal_mode']);
  const refs = result.evidenceReferences.map((ref) => `${ref.evidenceId}:${ref.path}`);
  if (new Set(refs).size !== refs.length) throw schemaFailure('duplicate evidence reference', ['$.evidence_references']);
  if (result.terminalMode === 'END_CONVERSATION' && result.evidenceReferences.length) {
    throw schemaFailure('end conversation cannot cite evidence', ['$.evidence_references']);
  }
  if (result.terminalMode === 'ASK_USER' && result.presentationIntent === 'HANDOFF') {
    throw schemaFailure('ask user cannot use handoff intent', ['$.presentation_intent']);
  }
  if (result.terminalMode === 'TRANSFER_HUMAN' && result.presentationIntent === 'CLARIFICATION') {
    throw schemaFailure('handoff cannot use clarification intent', ['$.presentation_intent']);
  }
  return result;
}

export function parseSopStepDecision(value: unknown): SopStepDecisionOutput {
  if (!isRecord(value)) throw schemaFailure('sop step decision must be an object', ['$']);
  strictKeys(value, ['decision', 'sop_document_id', 'observation_outcome', 'branch_condition', 'unknowns', 'guidance'], 'sop step decision');
  if (!Object.hasOwn(value, 'decision')) throw schemaFailure('sop step decision is missing decision', ['$.decision']);
  return {
    decision: (() => {
      try { return enumValue(value.decision, SOP_DECISIONS, 'decision'); }
      catch { throw schemaFailure('decision has an unsupported value', ['$.decision']); }
    })(),
    sopDocumentId: nullableText(value.sop_document_id, 'sop_document_id', 128),
    observationOutcome: (() => {
      if (value.observation_outcome === null || value.observation_outcome === undefined) return null;
      try { return enumValue(value.observation_outcome, SOP_STEP_OUTCOMES, 'observation_outcome'); }
      catch { throw schemaFailure('observation_outcome has an unsupported value', ['$.observation_outcome']); }
    })(),
    branchCondition: nullableText(value.branch_condition, 'branch_condition', 500),
    unknowns: uniqueBoundedStrings(value.unknowns ?? [], 20, 500, 'unknowns'),
    guidance: (() => {
      try { return boundedText(value.guidance ?? '', 1_000, 'guidance'); }
      catch { throw schemaFailure('guidance is invalid', ['$.guidance']); }
    })(),
  };
}

export function parseTaskOutput(task: ModelTask, value: unknown): unknown {
  switch (task) {
    case 'REQUEST_UNDERSTANDING':
      return parseUnderstanding(value);
    case 'ACTION_DECISION':
      return parseActionDecision(value);
    case 'TOOL_SELECTION':
      return parseToolSelection(value);
    case 'TOOL_RESULT_REVIEW':
      return parseToolReview(value);
    case 'CLARIFICATION':
      return parseGroundedPlan(value, 'ASK_USER');
    case 'RESPONSE_GENERATION':
      return parseGroundedPlan(value);
    case 'HANDOFF_GENERATION':
      return parseGroundedPlan(value, 'TRANSFER_HUMAN');
    case 'SOP_STEP_DECISION':
      return parseSopStepDecision(value);
  }
}

export interface StructuredInvokeOptions {
  /** Graph node identity used to enforce one correction per node/model pair. */
  node?: string;
  /** A fresh budget owned by one graph execution. */
  correctionBudget?: StructuredCorrectionBudget;
  /** MVP2.1: per-call schema override for tasks with multiple structured contracts. */
  schema?: { name: string; schema: JsonObject };
}

function failureCategory(error: unknown): StructuredFailureCategory {
  if (error instanceof ModelInvocationError || error instanceof ModelStructuredOutputError) {
    const diagnosticCategory = error.diagnostic?.category;
    if (diagnosticCategory) return diagnosticCategory;
    return error.category;
  }
  return 'schema_mismatch';
}

function canCorrect(category: StructuredFailureCategory): boolean {
  return category === 'empty_output' || category === 'json_decode' || category === 'schema_mismatch';
}

function boundedLatency(value: unknown, measured: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, 86_400_000) : Math.max(0, measured);
}

function correctionMessage(error: unknown): ModelMessage {
  const category = failureCategory(error);
  const fields = error instanceof ModelStructuredOutputError ? error.fieldPaths : [];
  const fieldText = fields.length ? fields.join(', ') : 'none reported';
  return {
    role: 'system',
    content: `Structured output correction. The previous response failed ${category} validation. Invalid field paths: ${fieldText}. Return exactly one direct JSON instance matching the original schema and task. Keep the original input, profile, model, and schema contract unchanged. Do not return JSON Schema metadata, extra fields, aliases, prose, or reasoning.`,
  };
}

export class ModelGateway {
  private readonly routes: Record<ModelProfile, { provider: string; model: string }>;
  private readonly providers: Record<string, ModelProvider>;

  constructor(options: {
    routes: Record<ModelProfile, { provider: string; model: string }>;
    providers: Record<string, ModelProvider>;
  }) {
    this.routes = options.routes;
    this.providers = options.providers;
    for (const profile of MODEL_PROFILES) {
      if (!this.routes[profile]) throw new Error(`missing route for ${profile}`);
    }
  }

  async invokeStructured<T>(
    request: Omit<ModelRequest, 'schemaName' | 'schema'> & { task: ModelTask },
    parser?: (value: unknown) => T,
    options: StructuredInvokeOptions = {},
  ): Promise<ModelInvocation<T>> {
    const route = this.routes[request.profile];
    const provider = this.providers[route.provider];
    if (!provider) throw new ModelInvocationError('model provider is unavailable', 'invocation_failed');
    const modelSchema = options.schema ?? MODEL_SCHEMAS[request.task];
    const baseRequest = { ...request, schemaName: modelSchema.name, schema: modelSchema.schema };
    const budget = options.correctionBudget;
    const correctionKey = `${options.node ?? request.task}:${route.model}`;
    const attempts: StructuredAttemptMetadata[] = [];
    let messages = request.messages;

    while (true) {
      const attempt = attempts.length + 1;
      const correction = attempt > 1;
      const started = Date.now();
      let invocation: ModelInvocation<unknown>;
      try {
        invocation = await provider.invokeStructured({ ...baseRequest, messages }, route.model);
      } catch (error) {
        // A provider/network exception is never reclassified as a format
        // error. Providers may still report a typed content error (for
        // example DeepSeek's JSON decode result), which keeps its category.
        const typed = error instanceof ModelInvocationError || error instanceof ModelStructuredOutputError
          ? error
          : new ModelInvocationError('model provider invocation failed', 'invocation_failed');
        const category = failureCategory(typed);
        attempts.push({ attempt, correction, model: route.model, category, latencyMs: boundedLatency(null, Date.now() - started) });
        const metadata: StructuredInvocationMetadata = {
          attempts: attempts.map((item) => ({ ...item })),
          correctionCount: attempts.filter((item) => item.correction).length,
          recovered: false,
          failureCategory: category,
        };
        attachStructuredInvocationMetadata(typed, metadata);
        const canUseCorrection = canCorrect(category)
          && !correction
          && Boolean(budget)
          && budget!.extraCalls < budget!.maxExtraCalls
          && !budget!.correctedNodeModels.has(correctionKey);
        if (!canUseCorrection) throw typed;
        budget!.extraCalls += 1;
        budget!.correctedNodeModels.add(correctionKey);
        messages = [...request.messages, correctionMessage(typed)];
        continue;
      }

      try {
        const parsed = parseJsonContent(invocation.value);
        const value = parser ? parser(parsed) : parseTaskOutput(request.task, parsed);
        const latencyMs = boundedLatency(invocation.metadata?.latencyMs, Date.now() - started);
        attempts.push({ attempt, correction, model: route.model, category: null, latencyMs });
        return {
          value: value as T,
          metadata: {
            ...invocation.metadata,
            model: route.model,
            latencyMs,
            attempts: attempts.map((item) => ({ ...item })),
            correctionCount: attempts.filter((item) => item.correction).length,
            recovered: correction,
            failureCategory: null,
          },
        };
      } catch (error) {
        const typed = error instanceof ModelInvocationError || error instanceof ModelStructuredOutputError
          ? error
          : new ModelStructuredOutputError('model structured output could not be validated', 'schema_mismatch');
        const category = failureCategory(typed);
        attempts.push({ attempt, correction, model: route.model, category, latencyMs: boundedLatency(null, Date.now() - started) });
        const correctionCount = attempts.filter((item) => item.correction).length;
        const metadata: StructuredInvocationMetadata = {
          attempts: attempts.map((item) => ({ ...item })),
          correctionCount,
          recovered: false,
          failureCategory: category,
        };
        attachStructuredInvocationMetadata(typed, metadata);
        const canUseCorrection = canCorrect(category)
          && !correction
          && Boolean(budget)
          && budget!.extraCalls < budget!.maxExtraCalls
          && !budget!.correctedNodeModels.has(correctionKey);
        if (!canUseCorrection) throw typed;
        budget!.extraCalls += 1;
        budget!.correctedNodeModels.add(correctionKey);
        messages = [...request.messages, correctionMessage(typed)];
      }
    }
  }
}

export interface DeepSeekProviderOptions {
  apiKey: string;
  baseUrl?: string;
  cheapModel?: string;
  strongModel?: string;
  reasoningEffort?: string;
  timeoutSeconds?: number;
  fetchFn?: typeof fetch;
}

function responseField(value: unknown, name: string): unknown {
  return isRecord(value) ? value[name] : undefined;
}

function usageNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Reads the token usage block from a DeepSeek Responses payload. Returns null
 * when the provider omits usage entirely; callers must treat cost as unknown
 * rather than zero in that case.
 */
function responseUsage(payload: unknown): ModelUsage | null {
  const usage = responseField(payload, 'usage');
  if (!isRecord(usage)) return null;
  const inputTokens = usageNumber(usage.input_tokens ?? usage.prompt_tokens);
  const outputTokens = usageNumber(usage.output_tokens ?? usage.completion_tokens);
  const totalTokens = usageNumber(usage.total_tokens);
  if (inputTokens === null && outputTokens === null && totalTokens === null) return null;
  return { inputTokens, outputTokens, totalTokens };
}

function responseContent(response: unknown): string {
  const outputText = responseField(response, 'output_text');
  if (typeof outputText === 'string') return outputText;
  const output = responseField(response, 'output');
  if (!Array.isArray(output) || output.length === 0) {
    throw new ModelStructuredOutputError('provider output is malformed', 'response_metadata');
  }
  const parts: string[] = [];
  let sawMessage = false;
  let sawOutputText = false;
  for (const item of output) {
    if (!isRecord(item)) throw new ModelStructuredOutputError('provider output item is malformed', 'response_metadata');
    // Responses may contain reasoning items alongside the final message. Any
    // other item type is an invalid envelope; silently skipping it could turn
    // a malformed response into an empty, retryable content failure.
    if (item.type === 'reasoning') continue;
    if (item.type !== 'message') throw new ModelStructuredOutputError('provider output item is malformed', 'response_metadata');
    sawMessage = true;
    if (!Array.isArray(item.content)) throw new ModelStructuredOutputError('provider message content is malformed', 'response_metadata');
    for (const part of item.content) {
      if (!isRecord(part)) throw new ModelStructuredOutputError('provider message content item is malformed', 'response_metadata');
      if (part.type === 'output_text') {
        if (typeof part.text !== 'string') throw new ModelStructuredOutputError('provider output text is malformed', 'response_metadata');
        sawOutputText = true;
        parts.push(part.text);
      }
    }
  }
  if (!sawMessage || !sawOutputText) throw new ModelStructuredOutputError('provider output is missing message text', 'response_metadata');
  return parts.join('');
}

export class DeepSeekProvider implements ModelProvider {
  readonly name = 'deepseek';
  private readonly options: Required<Omit<DeepSeekProviderOptions, 'fetchFn'>> & { fetchFn: typeof fetch };

  constructor(options: DeepSeekProviderOptions) {
    if (!options.apiKey?.trim()) throw new ModelInvocationError('DeepSeek API key is not configured');
    this.options = {
      apiKey: options.apiKey.trim(),
      baseUrl: (options.baseUrl ?? 'https://api.deepseek.com').replace(/\/$/, ''),
      cheapModel: options.cheapModel ?? 'deepseek-v4-pro',
      strongModel: options.strongModel ?? 'deepseek-v4-pro',
      reasoningEffort: options.reasoningEffort ?? 'none',
      timeoutSeconds: options.timeoutSeconds ?? 60,
      fetchFn: options.fetchFn ?? fetch,
    };
    if (!Number.isFinite(this.options.timeoutSeconds) || this.options.timeoutSeconds <= 0) {
      throw new ModelInvocationError('DeepSeek timeout is invalid');
    }
  }

  async invokeStructured(request: ModelRequest, model: string): Promise<ModelInvocation<unknown>> {
    const started = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutSeconds * 1_000);
    const fetchFn = this.options.fetchFn;
    const input = request.messages.map((message) => ({
      type: 'message',
      role: message.role,
      content: message.content,
    }));
    try {
      const response = await fetchFn(`${this.options.baseUrl}/responses`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model,
          input,
          reasoning: { effort: this.options.reasoningEffort },
          text: {
            format: {
              type: 'json_schema',
              name: request.schemaName,
              schema: request.schema,
            },
          },
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new ModelInvocationError('DeepSeek model invocation failed');
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new ModelStructuredOutputError('DeepSeek response is not JSON', 'response_metadata');
      }
      const content = responseContent(payload);
      if (!content.trim()) throw new ModelStructuredOutputError('DeepSeek structured output is empty', 'empty_output');
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        throw new ModelStructuredOutputError('DeepSeek structured output is not JSON', 'json_decode');
      }
      return {
        value: parsed,
        metadata: {
          provider: this.name,
          model,
          latencyMs: Math.max(0, Date.now() - started),
          requestId: typeof responseField(payload, '_request_id') === 'string' ? responseField(payload, '_request_id') as string : null,
          usage: responseUsage(payload),
        },
      };
    } catch (error) {
      if (error instanceof ModelInvocationError || error instanceof ModelStructuredOutputError) throw error;
      throw new ModelInvocationError('DeepSeek model invocation failed');
    } finally {
      clearTimeout(timeout);
    }
  }
}

/** A deterministic provider for unit tests only. Never compose it in production. */
export class MockModelProvider implements ModelProvider {
  readonly name = 'mock';
  private readonly responses: unknown[];
  private index = 0;
  readonly invocations: ModelRequest[] = [];

  constructor(responses: unknown[]) {
    this.responses = [...responses];
  }

  async invokeStructured(request: ModelRequest, model: string): Promise<ModelInvocation<unknown>> {
    this.invocations.push(request);
    if (this.index >= this.responses.length) throw new ModelInvocationError('mock response queue exhausted');
    const value = this.responses[this.index++];
    return {
      value,
      metadata: { provider: this.name, model, latencyMs: 0, requestId: `mock-${this.index}` },
    };
  }
}

export function defaultRoutes(modelOverride?: string): Record<ModelProfile, { provider: string; model: string }> {
  return {
    CHEAP: { provider: 'deepseek', model: modelOverride ?? 'deepseek-v4-pro' },
    STRONG: { provider: 'deepseek', model: modelOverride ?? 'deepseek-v4-pro' },
    FALLBACK: { provider: 'deepseek', model: modelOverride ?? 'deepseek-v4-pro' },
  };
}
