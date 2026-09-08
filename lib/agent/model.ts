import {
  AGENT_ACTIONS,
  CLARIFICATION_TARGETS,
  GROUNDING_LIMITATIONS,
  MODEL_PROFILES,
  PRESENTATION_INTENTS,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  RISK_SIGNALS,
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
  type ToolResultReviewOutput,
  type ToolSelectionOutput,
} from './types';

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
}

export interface ModelInvocation<T> {
  value: T;
  metadata: ModelMetadata;
}

export interface ModelProvider {
  readonly name: string;
  invokeStructured(request: ModelRequest, model: string): Promise<ModelInvocation<unknown>>;
}

export type StructuredFailureCategory =
  | 'invocation_failed'
  | 'empty_output'
  | 'json_decode'
  | 'schema_mismatch'
  | 'response_metadata';

/** Public-safe identity for a failed structured model node. */
export class StructuredNodeFailureDiagnostic {
  constructor(
    readonly node: string,
    readonly expectedSchemaName: string,
    readonly logicalProfile: ModelProfile,
    readonly category: StructuredFailureCategory,
  ) {}
}

export class ModelInvocationError extends Error {
  readonly code = 'MODEL_INVOCATION_FAILED';
  diagnostic?: StructuredNodeFailureDiagnostic;
  safeTraceEvents?: unknown;
}

export class ModelStructuredOutputError extends Error {
  readonly code = 'MODEL_STRUCTURED_OUTPUT_INVALID';
  diagnostic?: StructuredNodeFailureDiagnostic;
  safeTraceEvents?: unknown;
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
  },
): typeof error {
  const category = options.category ?? (error instanceof ModelInvocationError ? 'invocation_failed' : 'schema_mismatch');
  try {
    Object.defineProperty(error, 'diagnostic', {
      configurable: true,
      enumerable: false,
      value: new StructuredNodeFailureDiagnostic(
        options.node,
        MODEL_SCHEMAS[options.task].name,
        options.logicalProfile ?? 'CHEAP',
        category,
      ),
      writable: true,
    });
  } catch {
    // Preserve the typed exception if an embedding runtime freezes errors.
  }
  return error;
}

function strictKeys(value: Record<string, unknown>, allowed: readonly string[], field: string): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) throw new ModelStructuredOutputError(`${field} contains an unknown field`);
  }
}

function parseJsonContent(content: unknown): unknown {
  if (isRecord(content) || Array.isArray(content)) return content;
  if (typeof content !== 'string' || !content.trim()) throw new ModelStructuredOutputError('model output is empty');
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new ModelStructuredOutputError('model output is not valid JSON');
  }
}

function nullableText(value: unknown, field: string, max = 2_000): string | null {
  if (value === null) return null;
  return boundedText(value, max, field);
}

export function parseUnderstanding(value: unknown): RequestUnderstandingOutput {
  if (!isRecord(value)) throw new ModelStructuredOutputError('understanding must be an object');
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
  if (!isRecord(value)) throw new ModelStructuredOutputError('decision must be an object');
  strictKeys(value, ['action', 'goal', 'rationale'], 'decision');
  return {
    action: enumValue(value.action, AGENT_ACTIONS, 'action'),
    goal: boundedText(value.goal, 1_000, 'goal'),
    rationale: boundedText(value.rationale, 2_000, 'rationale'),
  };
}

export function parseToolSelection(value: unknown): ToolSelectionOutput {
  if (!isRecord(value)) throw new ModelStructuredOutputError('tool selection must be an object');
  strictKeys(value, ['selected_tool', 'tool_name', 'arguments', 'expected_resolution', 'goal', 'reason'], 'tool selection');
  const selected = value.selected_tool ?? value.tool_name;
  return {
    selectedTool: boundedText(selected, 128, 'selected_tool'),
    arguments: finiteObject(value.arguments, 'arguments'),
    expectedResolution: boundedText(value.expected_resolution ?? value.goal ?? value.reason, 1_000, 'expected_resolution'),
  };
}

export function parseToolReview(value: unknown): ToolResultReviewOutput {
  if (!isRecord(value)) throw new ModelStructuredOutputError('tool review must be an object');
  strictKeys(value, ['evidence_sufficient', 'summary', 'confirmed_facts', 'unresolved_questions', 'recommended_action'], 'tool review');
  if (typeof value.evidence_sufficient !== 'boolean') throw new ModelStructuredOutputError('evidence_sufficient must be boolean');
  return {
    evidenceSufficient: value.evidence_sufficient,
    summary: boundedText(value.summary, 2_000, 'summary'),
    confirmedFacts: uniqueBoundedStrings(value.confirmed_facts, 20, 512, 'confirmed_facts'),
    unresolvedQuestions: uniqueBoundedStrings(value.unresolved_questions, 20, 512, 'unresolved_questions'),
    recommendedAction: enumValue(value.recommended_action, AGENT_ACTIONS, 'recommended_action'),
  };
}

function parseReference(value: unknown): EvidenceReference {
  if (!isRecord(value)) throw new ModelStructuredOutputError('evidence reference must be an object');
  strictKeys(value, ['evidence_id', 'path'], 'evidence reference');
  const evidenceId = boundedText(value.evidence_id, 32, 'evidence_id');
  const path = boundedText(value.path, 200, 'path');
  if (!/^E[1-9][0-9]{0,5}$/.test(evidenceId) || /\s|\.\./.test(path) || path.startsWith('/') || path.endsWith('/')) {
    throw new ModelStructuredOutputError('invalid evidence reference');
  }
  return { evidenceId, path };
}

export function parseGroundedPlan(value: unknown, expectedMode?: GroundedResponsePlanOutput['terminalMode']): GroundedResponsePlanOutput {
  if (!isRecord(value)) throw new ModelStructuredOutputError('grounded response plan must be an object');
  strictKeys(value, ['terminal_mode', 'presentation_intent', 'evidence_references', 'limitation', 'clarification_target'], 'grounded response plan');
  if (!Array.isArray(value.evidence_references) || value.evidence_references.length > 50) {
    throw new ModelStructuredOutputError('evidence_references must be bounded');
  }
  const result: GroundedResponsePlanOutput = {
    terminalMode: enumValue(value.terminal_mode, TERMINAL_MODES, 'terminal_mode'),
    presentationIntent: enumValue(value.presentation_intent, PRESENTATION_INTENTS, 'presentation_intent'),
    evidenceReferences: value.evidence_references.map(parseReference),
    limitation: enumValue(value.limitation, GROUNDING_LIMITATIONS, 'limitation'),
    clarificationTarget: enumValue(value.clarification_target, CLARIFICATION_TARGETS, 'clarification_target'),
  };
  if (expectedMode && result.terminalMode !== expectedMode) throw new ModelStructuredOutputError('terminal mode does not match node');
  const refs = result.evidenceReferences.map((ref) => `${ref.evidenceId}:${ref.path}`);
  if (new Set(refs).size !== refs.length) throw new ModelStructuredOutputError('duplicate evidence reference');
  if (result.terminalMode === 'END_CONVERSATION' && result.evidenceReferences.length) {
    throw new ModelStructuredOutputError('end conversation cannot cite evidence');
  }
  if (result.terminalMode === 'ASK_USER' && result.presentationIntent === 'HANDOFF') {
    throw new ModelStructuredOutputError('ask user cannot use handoff intent');
  }
  if (result.terminalMode === 'TRANSFER_HUMAN' && result.presentationIntent === 'CLARIFICATION') {
    throw new ModelStructuredOutputError('handoff cannot use clarification intent');
  }
  return result;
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
  }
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

  async invokeStructured<T>(request: Omit<ModelRequest, 'schemaName' | 'schema'> & { task: ModelTask }, parser?: (value: unknown) => T): Promise<ModelInvocation<T>> {
    const route = this.routes[request.profile];
    const provider = this.providers[route.provider];
    if (!provider) throw new ModelInvocationError('model provider is unavailable');
    const modelSchema = MODEL_SCHEMAS[request.task];
    try {
      const invocation = await provider.invokeStructured({ ...request, schemaName: modelSchema.name, schema: modelSchema.schema }, route.model);
      const value = parser ? parser(invocation.value) : parseTaskOutput(request.task, parseJsonContent(invocation.value));
      return { value: value as T, metadata: invocation.metadata };
    } catch (error) {
      if (error instanceof ModelInvocationError || error instanceof ModelStructuredOutputError) throw error;
      throw new ModelStructuredOutputError('model structured output could not be validated');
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

function responseContent(response: unknown): string {
  const outputText = responseField(response, 'output_text');
  if (typeof outputText === 'string') return outputText;
  const output = responseField(response, 'output');
  if (!Array.isArray(output)) throw new ModelStructuredOutputError('provider output is malformed');
  const parts: string[] = [];
  for (const item of output) {
    if (!isRecord(item) || item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (isRecord(part) && part.type === 'output_text' && typeof part.text === 'string') parts.push(part.text);
    }
  }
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
      cheapModel: options.cheapModel ?? 'deepseek-v4-flash',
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
        throw new ModelStructuredOutputError('DeepSeek response is not JSON');
      }
      const content = responseContent(payload);
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        throw new ModelStructuredOutputError('DeepSeek structured output is not JSON');
      }
      return {
        value: parsed,
        metadata: {
          provider: this.name,
          model,
          latencyMs: Math.max(0, Date.now() - started),
          requestId: typeof responseField(payload, '_request_id') === 'string' ? responseField(payload, '_request_id') as string : null,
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
    CHEAP: { provider: 'deepseek', model: modelOverride ?? 'deepseek-v4-flash' },
    STRONG: { provider: 'deepseek', model: modelOverride ?? 'deepseek-v4-pro' },
    FALLBACK: { provider: 'deepseek', model: modelOverride ?? 'deepseek-v4-flash' },
  };
}
