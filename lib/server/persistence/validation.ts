import {
  AGENT_ACTIONS,
  CONVERSATION_STATUSES,
  HANDOFF_DOCUMENT_STATUSES,
  HANDOFF_FACT_SOURCES,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_ITEMS,
  MAX_EVIDENCE_STRING_LENGTH,
  MAX_PRIOR_EVIDENCE_BYTES,
  MAX_PRIOR_EVIDENCE_ITEMS,
  MAX_HANDOFF_FACT_LENGTH,
  MAX_HANDOFF_IMPACT_OBJECTS,
  MAX_HANDOFF_ITEMS,
  MAX_HANDOFF_NEXT_STEPS,
  MAX_HANDOFF_PROBLEM_LENGTH,
  MAX_HANDOFF_SUPPLEMENT_LENGTH,
  MODEL_PROFILES,
  MODEL_TASKS,
  SOP_STEP_OUTCOMES,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  RESOLUTION_STATUSES,
  RUN_LIFECYCLE_STATUSES,
  type ActionDecisionOutput,
  type ConversationRole,
  type ConversationStatus,
  type EvidenceItem,
  type HandoffDocument,
  type HandoffFact,
  type HandoffState,
  type HandoffStepRecord,
  type HandoffUserSupplement,
  type PriorEvidenceRecord,
  type JsonObject,
  type JsonValue,
  type RecentCheckpoint,
  type RequestUnderstandingOutput,
  type RunRecord,
  type RunStepRecord,
  type SafeSourceContext,
  type TraceStep,
} from '@/lib/agent/types';
import {
  MAX_CHECKPOINT_ITEMS,
  MAX_CHECKPOINT_TEXT_LENGTH,
  MAX_CONVERSATION_CONTENT_LENGTH,
  MAX_CONVERSATION_IDENTITY_LENGTH,
  MAX_CONVERSATION_ID_LENGTH,
  MAX_IMPORTANT_ENTITIES,
  MAX_RUN_ERROR_CODE_LENGTH,
  MAX_RUN_PROGRESS_EVENTS_BYTES,
  RUN_PROGRESS_EVENTS_METADATA_KEY,
  MAX_RUNTIME_METADATA_KEYS,
  MAX_RUN_METADATA_VALUE_LENGTH,
  MAX_TRACE_NODE_LENGTH,
  MAX_TRACE_SUMMARY_LENGTH,
  type ConversationThreadRecord,
  type ConversationTurnRecord,
} from './contracts';
import { parseTroubleshootingState } from '@/lib/sop/machine';
import {
  ConversationDataIntegrityError,
  RunDataIntegrityError,
} from './errors';

const MAX_JSON_DEPTH = 5;
const MAX_ENTITY_VALUE_LENGTH = 512;
const MAX_RUNTIME_TIMESTAMP_LENGTH = 64;
const MAX_SOURCE_NAME_LENGTH = 256;
const MAX_HANDOFF_SUMMARY_LENGTH = 2_000;
const MAX_REPLY_LENGTH = 8_000;
const MAX_UNDERSTANDING_SYMPTOM_LENGTH = 2_000;

export type StoredRow = Record<string, unknown>;

function failConversation(message: string): never {
  throw new ConversationDataIntegrityError(message);
}

function failRun(message: string): never {
  throw new RunDataIntegrityError(message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > MAX_JSON_DEPTH) return false;
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return true;
  }
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.every((item) => isFiniteJsonValue(item, depth + 1));
  }
  if (!isObject(value)) return false;
  return Object.keys(value).every(
    (key) => key.length <= 256 && isFiniteJsonValue(value[key], depth + 1),
  );
}

function jsonByteLength(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Validates the special runtime metadata value used by live progress writes. */
export function validateProgressEventsJson(value: unknown): void {
  if (typeof value !== 'string' || new TextEncoder().encode(value).byteLength > MAX_RUN_PROGRESS_EVENTS_BYTES) {
    failRun('progress events exceed their size budget');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    failRun('progress events are not valid JSON');
  }
  if (!Array.isArray(parsed) || !isFiniteJsonValue(parsed) || jsonByteLength(parsed) > MAX_RUN_PROGRESS_EVENTS_BYTES) {
    failRun('progress events are not a bounded JSON array');
  }
}

export function parseStoredJson(value: unknown, field: string): unknown {
  if (typeof value !== 'string') {
    failConversation(`${field} is not a JSON snapshot`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    failConversation(`${field} is not valid JSON`);
  }
  // Prior evidence has its own typed count/byte/depth validation in
  // canonicalCheckpoint.  Exclude only that top-level subtree from the
  // generic snapshot depth walk so compact log payloads can retain their
  // legitimate nested entries without weakening validation elsewhere.
  let bounded = parsed;
  if (field === 'checkpoint_json' && isObject(parsed)) {
    const checkpoint = { ...parsed };
    if (Object.hasOwn(checkpoint, 'priorEvidence')) checkpoint.priorEvidence = null;
    bounded = checkpoint;
  }
  if (!isFiniteJsonValue(bounded)) {
    failConversation(`${field} is not a bounded finite JSON value`);
  }
  return parsed;
}

function parseStoredRunJson(value: unknown, field: string): unknown {
  if (typeof value !== 'string') failRun(`${field} is not a JSON snapshot`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    failRun(`${field} is not valid JSON`);
  }
  if (!isFiniteJsonValue(parsed)) {
    failRun(`${field} is not a bounded finite JSON value`);
  }
  return parsed;
}

function requiredString(
  value: unknown,
  field: string,
  max: number,
  options: { trim?: boolean; nonBlank?: boolean } = {},
): string {
  const trim = options.trim ?? false;
  const nonBlank = options.nonBlank ?? true;
  if (typeof value !== 'string' || value.length > max) {
    throw new Error(`${field} is not a bounded string`);
  }
  if (nonBlank && !value.trim()) throw new Error(`${field} is blank`);
  return trim ? value.trim() : value;
}

function nullableString(
  value: unknown,
  field: string,
  max: number,
  options: { trim?: boolean } = {},
): string | null {
  if (value === null || value === undefined) return null;
  return requiredString(value, field, max, { ...options, nonBlank: true });
}

function enumString<T extends string>(
  value: unknown,
  values: readonly T[],
  field: string,
): T {
  if (typeof value !== 'string' || !values.includes(value as T)) {
    throw new Error(`${field} has an unsupported value`);
  }
  return value as T;
}

function finiteObject(value: unknown, field: string): JsonObject {
  if (!isObject(value) || !isFiniteJsonValue(value)) {
    throw new Error(`${field} must be a finite JSON object`);
  }
  return value as JsonObject;
}

function timestamp(value: unknown, field: string): string {
  const raw = requiredString(value, field, MAX_RUNTIME_TIMESTAMP_LENGTH, {
    trim: true,
  });
  if (Number.isNaN(Date.parse(raw)))
    throw new Error(`${field} is not a timestamp`);
  return raw;
}

function positiveInteger(
  value: unknown,
  field: string,
  minimum: number,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < minimum ||
    !Number.isSafeInteger(value)
  ) {
    throw new Error(`${field} is not a bounded integer`);
  }
  return value;
}

function finiteNumber(value: unknown, field: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new Error(`${field} is not a bounded number`);
  }
  return value;
}

function boundedTextList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_CHECKPOINT_ITEMS) {
    throw new Error(`${field} is not a bounded string array`);
  }
  const result: string[] = [];
  for (const item of value) {
    const text = requiredString(
      item,
      `${field}[]`,
      MAX_CHECKPOINT_TEXT_LENGTH,
      {
        trim: true,
      },
    );
    if (!result.includes(text)) result.push(text);
  }
  return result;
}

function scalarEntityMap(
  value: unknown,
  field: string,
): Record<string, string | number | boolean> {
  if (!isObject(value) || Object.keys(value).length > MAX_IMPORTANT_ENTITIES) {
    throw new Error(`${field} is not a bounded entity map`);
  }
  const result: Record<string, string | number | boolean> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!key || key.length > 256)
      throw new Error(`${field} has an invalid key`);
    if (typeof item === 'string') {
      result[key] = requiredString(
        item,
        `${field}.${key}`,
        MAX_ENTITY_VALUE_LENGTH,
        {
          trim: true,
        },
      );
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      result[key] = item;
    } else if (typeof item === 'boolean') {
      result[key] = item;
    } else {
      throw new Error(`${field}.${key} is not a scalar`);
    }
  }
  return result;
}

function canonicalPriorEvidenceRecord(
  value: unknown,
  index: number,
): PriorEvidenceRecord {
  if (!isObject(value)) {
    throw new Error(`checkpoint.priorEvidence[${index}] is not an object`);
  }
  return {
    evidenceId: requiredString(
      value.evidenceId,
      `checkpoint.priorEvidence[${index}].evidenceId`,
      64,
      { trim: true },
    ),
    runId: requiredString(
      value.runId,
      `checkpoint.priorEvidence[${index}].runId`,
      MAX_CONVERSATION_ID_LENGTH,
      { trim: true },
    ),
    source: requiredString(
      value.source,
      `checkpoint.priorEvidence[${index}].source`,
      MAX_SOURCE_NAME_LENGTH,
      { trim: true },
    ),
    summary: requiredString(
      value.summary,
      `checkpoint.priorEvidence[${index}].summary`,
      MAX_EVIDENCE_STRING_LENGTH,
    ),
    keyFields: finiteObject(
      value.keyFields,
      `checkpoint.priorEvidence[${index}].keyFields`,
    ),
    timestamp: timestamp(
      value.timestamp,
      `checkpoint.priorEvidence[${index}].timestamp`,
    ),
  };
}

function canonicalPriorEvidence(value: unknown): PriorEvidenceRecord[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > MAX_PRIOR_EVIDENCE_ITEMS) {
    throw new Error('checkpoint.priorEvidence is not a bounded array');
  }
  if (jsonByteLength(value) > MAX_PRIOR_EVIDENCE_BYTES) {
    throw new Error('checkpoint.priorEvidence exceeds its size budget');
  }
  const records: PriorEvidenceRecord[] = [];
  for (const [index, entry] of value.entries()) {
    records.push(canonicalPriorEvidenceRecord(entry, index));
  }
  if (jsonByteLength(records) > MAX_PRIOR_EVIDENCE_BYTES) {
    throw new Error('checkpoint.priorEvidence exceeds its size budget');
  }
  return records;
}

export function canonicalSourceContext(
  value: unknown,
  ownerUserId: string,
): SafeSourceContext {
  if (!isObject(value)) throw new Error('sourceContext must be an object');
  const source = value;
  const channel = nullableString(
    source.channel,
    'sourceContext.channel',
    MAX_CONVERSATION_IDENTITY_LENGTH,
    {
      trim: true,
    },
  );
  const siteId = nullableString(
    source.siteId ?? source.site_id,
    'sourceContext.siteId',
    MAX_CONVERSATION_IDENTITY_LENGTH,
    {
      trim: true,
    },
  );
  // The server-resolved owner is authoritative.  A client-supplied user_id is
  // intentionally ignored here rather than persisted as an impersonated user.
  return { channel, userId: ownerUserId, siteId };
}

export function canonicalCheckpoint(value: unknown): RecentCheckpoint {
  if (!isObject(value)) throw new Error('checkpoint must be an object');
  const siteId = nullableString(
    value.siteId ?? value.site_id,
    'checkpoint.siteId',
    MAX_CONVERSATION_IDENTITY_LENGTH,
    { trim: true },
  );
  let parsedPriorEvidence: PriorEvidenceRecord[] | undefined;
  try {
    parsedPriorEvidence = canonicalPriorEvidence(value.priorEvidence);
  } catch {
    failConversation('checkpoint.priorEvidence failed typed validation');
  }
  const checkpoint: RecentCheckpoint = {
    threadId: requiredString(
      value.threadId ?? value.thread_id,
      'checkpoint.threadId',
      MAX_CONVERSATION_ID_LENGTH,
      { trim: true },
    ),
    revision: positiveInteger(value.revision, 'checkpoint.revision', 1),
    originalQuery: requiredString(
      value.originalQuery ?? value.original_query,
      'checkpoint.originalQuery',
      MAX_CONVERSATION_CONTENT_LENGTH,
    ),
    previousResolutionStatus: enumString(
      value.previousResolutionStatus ?? value.previous_resolution_status,
      RESOLUTION_STATUSES,
      'checkpoint.previousResolutionStatus',
    ),
    siteId,
    taskObjective: nullableString(
      value.taskObjective ?? value.task_objective,
      'checkpoint.taskObjective',
      MAX_CHECKPOINT_TEXT_LENGTH,
      { trim: true },
    ),
    taskConstraints: boundedTextList(
      value.taskConstraints ?? value.task_constraints ?? [],
      'checkpoint.taskConstraints',
    ),
    confirmedFacts: boundedTextList(
      value.confirmedFacts ?? value.confirmed_facts ?? [],
      'checkpoint.confirmedFacts',
    ),
    unresolvedQuestions: boundedTextList(
      value.unresolvedQuestions ?? value.unresolved_questions ?? [],
      'checkpoint.unresolvedQuestions',
    ),
    understandingSummary: requiredString(
      value.understandingSummary ??
        value.latestUnderstandingSummary ??
        value.latest_understanding_summary ??
        '',
      'checkpoint.understandingSummary',
      MAX_CHECKPOINT_TEXT_LENGTH,
      { nonBlank: false },
    ),
    importantEntities: scalarEntityMap(
      value.importantEntities ?? value.important_entities ?? {},
      'checkpoint.importantEntities',
    ),
    lastAssistantMessage: nullableString(
      value.lastAssistantMessage ?? value.last_assistant_message,
      'checkpoint.lastAssistantMessage',
      MAX_CHECKPOINT_TEXT_LENGTH,
    ),
    latestRunId: nullableString(
      value.latestRunId ?? value.latest_run_id,
      'checkpoint.latestRunId',
      MAX_CONVERSATION_ID_LENGTH,
      { trim: true },
    ),
    ...(Array.isArray(parsedPriorEvidence) ? { priorEvidence: parsedPriorEvidence } : {}),
    troubleshooting: canonicalTroubleshooting(value.troubleshooting),
    handoff: canonicalCheckpointHandoff(value.handoff),
    updatedAt: timestamp(
      value.updatedAt ?? value.updated_at,
      'checkpoint.updatedAt',
    ),
  };
  return checkpoint;
}

/**
 * MVP2.1: the structured handoff document rides inside the checkpoint JSON.
 * Absent is valid (null, e.g. pre-2.1 checkpoints); present-but-malformed is
 * a data integrity error (fail closed), mirroring canonicalTroubleshooting.
 */
function canonicalCheckpointHandoff(value: unknown): RecentCheckpoint['handoff'] {
  if (value === null || value === undefined) return null;
  try {
    return canonicalHandoffDocument(value);
  } catch {
    failConversation('checkpoint.handoff failed typed validation');
  }
}

/**
 * MVP2.0: the troubleshooting session rides inside the checkpoint JSON.
 * Absent is valid (null); present-but-malformed is a data integrity error so
 * a corrupt session can never be silently replayed as fresh progress.
 */
function canonicalTroubleshooting(value: unknown): RecentCheckpoint['troubleshooting'] {
  if (value === undefined || value === null) return null;
  const parsed = parseTroubleshootingState(value);
  if (!parsed) {
    failConversation('checkpoint.troubleshooting failed typed validation');
  }
  return parsed;
}

export function canonicalConversationThread(
  value: unknown,
): ConversationThreadRecord {
  if (!isObject(value))
    failConversation('conversation thread is not an object');
  try {
    return {
      threadId: requiredString(
        value.threadId ?? value.thread_id,
        'threadId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      ownerUserId: requiredString(
        value.ownerUserId ??
          value.owner_user_id ??
          value.userId ??
          value.user_id,
        'ownerUserId',
        MAX_CONVERSATION_IDENTITY_LENGTH,
        { trim: true },
      ),
      createdAt: timestamp(value.createdAt ?? value.created_at, 'createdAt'),
      updatedAt: timestamp(value.updatedAt ?? value.updated_at, 'updatedAt'),
      status: enumString(
        value.status,
        CONVERSATION_STATUSES,
        'status',
      ) as ConversationStatus,
      originalQuery: requiredString(
        value.originalQuery ?? value.original_query,
        'originalQuery',
        MAX_CONVERSATION_CONTENT_LENGTH,
      ),
      previousResolutionStatus: enumString(
        value.previousResolutionStatus ?? value.previous_resolution_status,
        RESOLUTION_STATUSES,
        'previousResolutionStatus',
      ),
      latestRunId: requiredString(
        value.latestRunId ?? value.latest_run_id,
        'latestRunId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      turnCount: positiveInteger(
        value.turnCount ?? value.turn_count,
        'turnCount',
        0,
      ),
      revision: positiveInteger(value.revision, 'revision', 0),
      activeRunId: nullableString(
        value.activeRunId ?? value.active_run_id,
        'activeRunId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
    };
  } catch (error) {
    if (error instanceof ConversationDataIntegrityError) throw error;
    failConversation('conversation thread failed typed validation');
  }
}

export function canonicalConversationTurn(
  value: unknown,
): ConversationTurnRecord {
  if (!isObject(value)) failConversation('conversation turn is not an object');
  try {
    return {
      turnId: requiredString(
        value.turnId ?? value.turn_id,
        'turnId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      threadId: requiredString(
        value.threadId ?? value.thread_id,
        'turn.threadId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      sequence: positiveInteger(value.sequence, 'turn.sequence', 1),
      role: enumString(
        value.role,
        ['USER', 'ASSISTANT'] as const,
        'turn.role',
      ) as ConversationRole,
      content: requiredString(
        value.content,
        'turn.content',
        MAX_CONVERSATION_CONTENT_LENGTH,
      ),
      requestId: requiredString(
        value.requestId ?? value.request_id,
        'turn.requestId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      runId: requiredString(
        value.runId ?? value.run_id,
        'turn.runId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      createdAt: timestamp(
        value.createdAt ?? value.created_at,
        'turn.createdAt',
      ),
    };
  } catch (error) {
    if (error instanceof ConversationDataIntegrityError) throw error;
    failConversation('conversation turn failed typed validation');
  }
}

function canonicalUnderstanding(value: unknown): RequestUnderstandingOutput {
  if (!isObject(value)) throw new Error('understanding is not an object');
  return {
    primaryIntent: enumString(
      value.primaryIntent ?? value.primary_intent,
      PRIMARY_INTENTS,
      'understanding.primaryIntent',
    ),
    requestType: enumString(
      value.requestType ?? value.request_type,
      REQUEST_TYPES,
      'understanding.requestType',
    ),
    symptom: nullableString(
      value.symptom,
      'understanding.symptom',
      MAX_UNDERSTANDING_SYMPTOM_LENGTH,
    ),
    entities: finiteObject(value.entities ?? {}, 'understanding.entities'),
    riskSignal: enumString(
      value.riskSignal ?? value.risk_signal,
      [
        'NONE',
        'PRIVILEGED_CHANGE',
        'BROAD_OUTAGE',
        'SECURITY_SUSPECTED',
        'DESTRUCTIVE_OPERATION',
      ] as const,
      'understanding.riskSignal',
    ),
    uncertainty: nullableString(
      value.uncertainty,
      'understanding.uncertainty',
      MAX_CHECKPOINT_TEXT_LENGTH,
    ),
  };
}

function canonicalDecision(value: unknown): ActionDecisionOutput {
  if (!isObject(value)) throw new Error('decision is not an object');
  return {
    action: enumString(value.action, AGENT_ACTIONS, 'decision.action'),
    goal: requiredString(
      value.goal,
      'decision.goal',
      MAX_CHECKPOINT_TEXT_LENGTH,
    ),
    rationale: requiredString(
      value.rationale,
      'decision.rationale',
      MAX_CHECKPOINT_TEXT_LENGTH,
    ),
  };
}

function boundedHandoffTextList(value: unknown, field: string, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) throw new Error(`${field} is not an array`);
  if (value.length > maxItems) throw new Error(`${field} exceeds its size budget`);
  return value.map((entry, index) => {
    if (typeof entry !== 'string' || entry.length > maxLength) {
      throw new Error(`${field}[${index}] is not a bounded string`);
    }
    return entry;
  });
}

function canonicalHandoffFact(value: unknown, index: number): HandoffFact {
  if (!isObject(value)) throw new Error(`handoff.confirmedFacts[${index}] is not an object`);
  return {
    statement: (() => {
      const text = value.statement;
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_HANDOFF_FACT_LENGTH) {
        throw new Error(`handoff.confirmedFacts[${index}].statement is not a bounded string`);
      }
      return text;
    })(),
    source: enumString(value.source, HANDOFF_FACT_SOURCES, `handoff.confirmedFacts[${index}].source`),
    evidenceId: nullableString(value.evidenceId ?? value.evidence_id, `handoff.confirmedFacts[${index}].evidenceId`, 64, { trim: true }),
    runId: nullableString(value.runId ?? value.run_id, `handoff.confirmedFacts[${index}].runId`, MAX_CONVERSATION_ID_LENGTH, { trim: true }),
    stepIndex: (() => {
      const raw = value.stepIndex ?? value.step_index;
      if (raw === null || raw === undefined) return null;
      return positiveInteger(raw, `handoff.confirmedFacts[${index}].stepIndex`, 0);
    })(),
  };
}

function canonicalHandoffStep(value: unknown, index: number): HandoffStepRecord {
  if (!isObject(value)) throw new Error(`handoff.stepsTaken[${index}] is not an object`);
  const outcome = value.observationOutcome ?? value.observation_outcome;
  const resolution = value.resolution;
  return {
    stepIndex: positiveInteger(value.stepIndex ?? value.step_index, `handoff.stepsTaken[${index}].stepIndex`, 0),
    stepId: (() => {
      const text = value.stepId ?? value.step_id;
      if (typeof text !== 'string' || !text.trim() || text.length > 128) {
        throw new Error(`handoff.stepsTaken[${index}].stepId is not a bounded string`);
      }
      return text;
    })(),
    title: (() => {
      const text = value.title;
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_CHECKPOINT_TEXT_LENGTH) {
        throw new Error(`handoff.stepsTaken[${index}].title is not a bounded string`);
      }
      return text;
    })(),
    observationOutcome: outcome === null || outcome === undefined
      ? null
      : enumString(outcome, SOP_STEP_OUTCOMES, `handoff.stepsTaken[${index}].observationOutcome`),
    observationText: nullableString(value.observationText ?? value.observation_text, `handoff.stepsTaken[${index}].observationText`, MAX_HANDOFF_FACT_LENGTH),
    resolution: resolution === null || resolution === undefined
      ? null
      : enumString(resolution, ['ADVANCED', 'BRANCHED'] as const, `handoff.stepsTaken[${index}].resolution`),
  };
}

function canonicalHandoffSupplement(value: unknown): HandoffUserSupplement {
  if (!isObject(value)) throw new Error('handoff.userSupplement is not an object');
  return {
    impactScope: nullableString(value.impactScope ?? value.impact_scope, 'handoff.userSupplement.impactScope', MAX_HANDOFF_SUPPLEMENT_LENGTH, { trim: true }),
    contact: nullableString(value.contact, 'handoff.userSupplement.contact', MAX_HANDOFF_SUPPLEMENT_LENGTH, { trim: true }),
    expectedBy: nullableString(value.expectedBy ?? value.expected_by, 'handoff.userSupplement.expectedBy', MAX_HANDOFF_SUPPLEMENT_LENGTH, { trim: true }),
    notes: nullableString(value.notes, 'handoff.userSupplement.notes', MAX_HANDOFF_SUPPLEMENT_LENGTH * 2, { trim: true }),
    updatedAt: timestamp(value.updatedAt ?? value.updated_at, 'handoff.userSupplement.updatedAt'),
  };
}

/**
 * MVP2.1 结构化交接材料强校验（checkpoint 与 run handoff_json 共用）。
 * 来源字段是装订进去的：SYSTEM_EVIDENCE 事实必须带 evidenceId 与 runId。
 */
export function canonicalHandoffDocument(value: unknown): HandoffDocument {
  if (!isObject(value)) throw new Error('handoff.document is not an object');
  const document: HandoffDocument = {
    handoffId: (() => {
      const text = value.handoffId ?? value.handoff_id;
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_CONVERSATION_ID_LENGTH) {
        throw new Error('handoff.document.handoffId is not a bounded string');
      }
      return text;
    })(),
    threadId: nullableString(value.threadId ?? value.thread_id, 'handoff.document.threadId', MAX_CONVERSATION_ID_LENGTH, { trim: true }),
    runId: (() => {
      const text = value.runId ?? value.run_id;
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_CONVERSATION_ID_LENGTH) {
        throw new Error('handoff.document.runId is not a bounded string');
      }
      return text;
    })(),
    status: enumString(value.status, HANDOFF_DOCUMENT_STATUSES, 'handoff.document.status'),
    createdAt: timestamp(value.createdAt ?? value.created_at, 'handoff.document.createdAt'),
    problemDescription: (() => {
      const text = value.problemDescription ?? value.problem_description;
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_HANDOFF_PROBLEM_LENGTH) {
        throw new Error('handoff.document.problemDescription is not a bounded string');
      }
      return text;
    })(),
    impactObjects: boundedHandoffTextList(value.impactObjects ?? value.impact_objects, 'handoff.document.impactObjects', MAX_HANDOFF_IMPACT_OBJECTS, 200),
    confirmedFacts: (() => {
      const facts = value.confirmedFacts ?? value.confirmed_facts;
      if (!Array.isArray(facts) || facts.length > MAX_HANDOFF_ITEMS) {
        throw new Error('handoff.document.confirmedFacts exceeds its size budget');
      }
      return facts.map((entry, index) => canonicalHandoffFact(entry, index));
    })(),
    stepsTaken: (() => {
      const steps = value.stepsTaken ?? value.steps_taken;
      if (!Array.isArray(steps) || steps.length > MAX_HANDOFF_ITEMS) {
        throw new Error('handoff.document.stepsTaken exceeds its size budget');
      }
      return steps.map((entry, index) => canonicalHandoffStep(entry, index));
    })(),
    unknowns: boundedHandoffTextList(value.unknowns, 'handoff.document.unknowns', MAX_HANDOFF_ITEMS, MAX_HANDOFF_FACT_LENGTH),
    suggestedNextSteps: boundedHandoffTextList(value.suggestedNextSteps ?? value.suggested_next_steps, 'handoff.document.suggestedNextSteps', MAX_HANDOFF_NEXT_STEPS, MAX_HANDOFF_FACT_LENGTH),
    userSupplement: value.userSupplement === null || value.userSupplement === undefined
      ? null
      : canonicalHandoffSupplement(value.userSupplement),
  };
  for (const fact of document.confirmedFacts) {
    if (fact.source === 'SYSTEM_EVIDENCE' && (!fact.evidenceId || !fact.runId)) {
      throw new Error('handoff SYSTEM_EVIDENCE fact is missing its source binding');
    }
    if (fact.source !== 'SYSTEM_EVIDENCE' && fact.evidenceId) {
      throw new Error('handoff fact has an evidenceId without SYSTEM_EVIDENCE source');
    }
  }
  return document;
}

function canonicalHandoff(value: unknown): HandoffState {
  if (!isObject(value) || typeof value.required !== 'boolean') {
    throw new Error('handoff is not an object');
  }
  return {
    required: value.required,
    summary: nullableString(
      value.summary,
      'handoff.summary',
      MAX_HANDOFF_SUMMARY_LENGTH,
    ),
    // MVP2.1: 旧记录无 document 字段，读取为 null（向后兼容）。
    document: value.document === null || value.document === undefined
      ? null
      : canonicalHandoffDocument(value.document),
  };
}

function nullableTextAllowEmpty(
  value: unknown,
  field: string,
  max: number,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > max) {
    throw new Error(`${field} is not a bounded string`);
  }
  return value;
}

function canonicalStep(value: unknown, sequence: number): RunStepRecord {
  if (!isObject(value)) throw new Error('run step is not an object');
  const actualSequence = positiveInteger(value.sequence, 'step.sequence', 0);
  if (actualSequence !== sequence)
    throw new Error('run steps are not contiguous');
  return {
    sequence,
    node: requiredString(value.node, 'step.node', MAX_TRACE_NODE_LENGTH),
    task: enumString(
      value.task,
      [...MODEL_TASKS, 'HARNESS'] as const,
      'step.task',
    ),
    profile: enumString(
      value.profile,
      [...MODEL_PROFILES, 'HARNESS'] as const,
      'step.profile',
    ),
    status: enumString(
      value.status,
      ['completed', 'failed', 'blocked'] as const,
      'step.status',
    ),
    summary: requiredString(
      value.summary,
      'step.summary',
      MAX_TRACE_SUMMARY_LENGTH,
      { nonBlank: false },
    ),
  };
}

function canonicalEvidence(value: unknown): EvidenceItem {
  if (!isObject(value)) throw new Error('evidence item is not an object');
  const evidenceId = requiredString(
    value.evidenceId ?? value.evidence_id,
    'evidence.evidenceId',
    MAX_CONVERSATION_ID_LENGTH,
    { trim: true },
  );
  return {
    evidenceId,
    source: requiredString(
      value.source,
      'evidence.source',
      MAX_SOURCE_NAME_LENGTH,
      { trim: true },
    ),
    summary: requiredString(
      value.summary,
      'evidence.summary',
      MAX_EVIDENCE_STRING_LENGTH,
    ),
    keyFields: finiteObject(
      value.keyFields ?? value.key_fields ?? {},
      'evidence.keyFields',
    ),
    metadata: finiteObject(value.metadata ?? {}, 'evidence.metadata'),
    artifactRef: nullableString(
      value.artifactRef ?? value.artifact_ref,
      'evidence.artifactRef',
      MAX_EVIDENCE_STRING_LENGTH,
    ),
    timestamp: timestamp(value.timestamp, 'evidence.timestamp'),
  };
}

export function canonicalRun(
  value: unknown,
  expectedLifecycle?: (typeof RUN_LIFECYCLE_STATUSES)[number],
): RunRecord {
  if (!isObject(value)) failRun('run is not an object');
  try {
    const lifecycleStatus = enumString(
      value.lifecycleStatus ?? value.lifecycle_status,
      RUN_LIFECYCLE_STATUSES,
      'lifecycleStatus',
    );
    if (expectedLifecycle && lifecycleStatus !== expectedLifecycle) {
      throw new Error(`run lifecycle must be ${expectedLifecycle}`);
    }
    const ownerUserId = requiredString(
      value.ownerUserId ?? value.owner_user_id,
      'ownerUserId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
      { trim: true },
    );
    const stepsValue = value.steps ?? value.trace ?? [];
    if (!Array.isArray(stepsValue) || stepsValue.length > 100)
      throw new Error('run steps are not bounded');
    const steps = stepsValue.map((step, index) => canonicalStep(step, index));
    const evidenceValue = value.evidence ?? [];
    if (
      !Array.isArray(evidenceValue) ||
      evidenceValue.length > MAX_EVIDENCE_ITEMS
    )
      throw new Error('run evidence is not bounded');
    const evidence = evidenceValue.map(canonicalEvidence);
    const evidenceIds = evidence.map((item) => item.evidenceId);
    if (new Set(evidenceIds).size !== evidenceIds.length)
      throw new Error('run evidence IDs are not unique');
    if (jsonByteLength(evidence) > MAX_EVIDENCE_BYTES)
      throw new Error('run evidence exceeds its size budget');
    const sourceContext = canonicalSourceContext(
      value.sourceContext ?? value.source_context,
      ownerUserId,
    );
    const runtimeRaw = value.runtimeMetadata ?? value.runtime_metadata ?? {};
    if (
      !isObject(runtimeRaw) ||
      Object.keys(runtimeRaw).length > MAX_RUNTIME_METADATA_KEYS
    )
      throw new Error('runtime metadata is not bounded');
    const runtimeMetadata: Record<string, string> = {};
    for (const [key, item] of Object.entries(runtimeRaw)) {
      if (
        !key ||
        key.length > 128 ||
        typeof item !== 'string'
      ) {
        throw new Error('runtime metadata contains an invalid value');
      }
      if (key === RUN_PROGRESS_EVENTS_METADATA_KEY) {
        validateProgressEventsJson(item);
      } else if (item.length > MAX_RUN_METADATA_VALUE_LENGTH) {
        throw new Error('runtime metadata contains an invalid value');
      }
      runtimeMetadata[key] = item;
    }
    const terminalStatus =
      value.agentTerminalStatus ?? value.agent_terminal_status;
    const agentTerminalStatus =
      terminalStatus === null || terminalStatus === undefined
        ? null
        : enumString(
            terminalStatus,
            [
              'decision_ready',
              'completed',
              'waiting_user',
              'transferred',
              'closed',
            ] as const,
            'agentTerminalStatus',
          );
    const understandingValue = value.understanding;
    const decisionValue = value.decision;
    const finalReply = nullableTextAllowEmpty(
      value.finalReply ?? value.final_reply,
      'finalReply',
      MAX_REPLY_LENGTH,
    );
    const handoffValue = value.handoff;
    const errorCode = nullableString(
      value.errorCode ?? value.error_code,
      'errorCode',
      MAX_RUN_ERROR_CODE_LENGTH,
      { trim: true },
    );
    if (errorCode && !/^[A-Z][A-Z0-9_]{0,127}$/.test(errorCode))
      throw new Error('errorCode is not normalized');
    const completedAt = value.completedAt ?? value.completed_at;
    const durationMs = value.durationMs ?? value.duration_ms;
    const run: RunRecord = {
      runId: requiredString(
        value.runId ?? value.run_id,
        'runId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      requestId: requiredString(
        value.requestId ?? value.request_id,
        'requestId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      threadId: nullableString(
        value.threadId ?? value.thread_id,
        'threadId',
        MAX_CONVERSATION_ID_LENGTH,
        { trim: true },
      ),
      ownerUserId,
      lifecycleStatus,
      agentTerminalStatus,
      inputMessage: requiredString(
        value.inputMessage ?? value.input_message,
        'inputMessage',
        MAX_CONVERSATION_CONTENT_LENGTH,
      ),
      sourceContext,
      understanding:
        understandingValue === null || understandingValue === undefined
          ? null
          : canonicalUnderstanding(understandingValue),
      decision:
        decisionValue === null || decisionValue === undefined
          ? null
          : canonicalDecision(decisionValue),
      finalReply,
      handoff:
        handoffValue === null || handoffValue === undefined
          ? null
          : canonicalHandoff(handoffValue),
      steps,
      evidence,
      startedAt: timestamp(value.startedAt ?? value.started_at, 'startedAt'),
      completedAt:
        completedAt === null || completedAt === undefined
          ? null
          : timestamp(completedAt, 'completedAt'),
      durationMs:
        durationMs === null || durationMs === undefined
          ? null
          : finiteNumber(durationMs, 'durationMs'),
      errorCode,
      runtimeMetadata,
    };
    if (lifecycleStatus === 'STARTED') {
      if (
        agentTerminalStatus ||
        run.understanding ||
        run.decision ||
        run.finalReply ||
        run.handoff ||
        run.completedAt ||
        run.durationMs !== null ||
        run.errorCode ||
        run.steps.length ||
        run.evidence.length
      ) {
        throw new Error('STARTED run contains terminal data');
      }
    } else if (!run.completedAt || run.durationMs === null) {
      throw new Error('terminal run lacks completion timing');
    } else if (lifecycleStatus === 'SUCCEEDED') {
      if (
        !agentTerminalStatus ||
        !run.understanding ||
        !run.decision ||
        run.errorCode
      ) {
        throw new Error('successful run has an invalid terminal projection');
      }
    } else if (
      agentTerminalStatus ||
      run.understanding ||
      run.decision ||
      run.finalReply ||
      run.handoff ||
      run.evidence.length ||
      !run.errorCode
    ) {
      throw new Error('failed run has an invalid terminal projection');
    }
    return run;
  } catch (error) {
    if (error instanceof RunDataIntegrityError) throw error;
    failRun('run failed typed validation');
  }
}

export function canonicalStoredRun(
  row: StoredRow,
  steps: unknown[],
  evidence: unknown[],
): RunRecord {
  const sourceContext = parseStoredRunJson(
    row.source_context_json,
    'source_context_json',
  );
  const runtimeMetadata = parseStoredRunJson(
    row.runtime_metadata_json,
    'runtime_metadata_json',
  );
  const understanding =
    row.understanding_json === null || row.understanding_json === undefined
      ? null
      : parseStoredRunJson(row.understanding_json, 'understanding_json');
  const decision =
    row.decision_json === null || row.decision_json === undefined
      ? null
      : parseStoredRunJson(row.decision_json, 'decision_json');
  const handoff =
    row.handoff_json === null || row.handoff_json === undefined
      ? null
      : parseStoredRunJson(row.handoff_json, 'handoff_json');
  const value: Record<string, unknown> = {
    runId: row.run_id,
    requestId: row.request_id,
    threadId: row.thread_id,
    ownerUserId: row.owner_user_id,
    lifecycleStatus: row.lifecycle_status,
    agentTerminalStatus: row.agent_terminal_status,
    inputMessage: row.input_message,
    sourceContext,
    understanding,
    decision,
    finalReply: row.final_reply,
    handoff,
    steps,
    evidence,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    errorCode: row.error_code,
    runtimeMetadata,
  };
  return canonicalRun(value);
}

export function canonicalStoredStep(row: StoredRow): TraceStep {
  try {
    return canonicalStep(
      {
        sequence: row.sequence,
        node: row.node,
        task: row.task,
        profile: row.profile,
        status: row.status,
        summary: row.summary,
      },
      positiveInteger(row.sequence, 'step.sequence', 0),
    ) as TraceStep;
  } catch {
    failRun('stored run step failed typed validation');
  }
}

export function canonicalStoredEvidence(row: StoredRow): EvidenceItem {
  const parsed = parseStoredRunJson(row.evidence_json, 'evidence_json');
  try {
    const item = canonicalEvidence(parsed);
    if (item.evidenceId !== row.evidence_id)
      throw new Error('evidence ID does not match index');
    return item;
  } catch {
    failRun('stored evidence failed typed validation');
  }
}

export function checkpointToJson(checkpoint: RecentCheckpoint): string {
  return JSON.stringify(canonicalCheckpoint(checkpoint));
}

export function runJson(
  value: unknown,
  expectedLifecycle?: (typeof RUN_LIFECYCLE_STATUSES)[number],
): {
  run: RunRecord;
  sourceContextJson: string;
  understandingJson: string | null;
  decisionJson: string | null;
  handoffJson: string | null;
  runtimeMetadataJson: string;
} {
  const run = canonicalRun(value, expectedLifecycle);
  return {
    run,
    sourceContextJson: JSON.stringify(run.sourceContext),
    understandingJson: run.understanding
      ? JSON.stringify(run.understanding)
      : null,
    decisionJson: run.decision ? JSON.stringify(run.decision) : null,
    handoffJson: run.handoff ? JSON.stringify(run.handoff) : null,
    runtimeMetadataJson: JSON.stringify(run.runtimeMetadata),
  };
}
