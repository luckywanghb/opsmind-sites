/**
 * Deterministic evaluators for the 16 regression/golden assertion types.
 *
 * The evaluator consumes a normalized `EvalCaseObservation` (what actually
 * happened when the case ran) rather than provider internals, so the same
 * logic scores golden cases, regression cases, selftest runs and live runs.
 * Assertions never throw: malformed expectations evaluate to a failed
 * assertion with an explanatory detail, keeping a bad case visible in the
 * report instead of crashing the suite.
 *
 * Conventions (documented in docs/mvp12a-02-runner-development.md):
 * - `intent_in` / `request_type_in` / `risk_signal_in` read the FIRST turn:
 *   the case intent is defined by its opening message; continuation turns may
 *   legitimately classify as CONTINUE_CASE.
 * - `terminal_status_in` / `final_action_in` / `handoff_required` /
 *   `reply_nonempty` read the LAST executed turn.
 * - An assertion with `turn_index` reads only that zero-based executed turn;
 *   assertions without it retain the first/last/all-turn conventions above.
 * - `terminal_status_in` compares case-insensitively so golden values such as
 *   `WAITING_USER` match the runtime's `waiting_user` terminal string, and
 *   canonicalizes the runtime alias `completed` to the task-level `RESOLVED`
 *   (both vocabularies are accepted on either side of the comparison).
 * - Tool usage counts and required/forbidden checks read EXECUTED tool
 *   selections (validated by the registry); `tool_argument_equals` reads the
 *   recorded tool-selection arguments.
 */

import { isRecord, type JsonObject } from '../agent/types';

/** Runtime terminal strings that alias a task-level status (compared after upper-casing). */
const TERMINAL_STATUS_CANONICAL: Record<string, string> = {
  COMPLETED: 'RESOLVED',
};

function canonicalTerminalStatus(value: string): string {
  const upper = value.toUpperCase();
  return TERMINAL_STATUS_CANONICAL[upper] ?? upper;
}

import type { RegressionAssertion } from './types';

export interface EvalToolCall {
  tool: string;
  arguments: JsonObject | null;
}

export interface EvalEvidenceItem {
  evidenceId: string | null;
  source: string;
  keyFields: JsonObject;
  metadata: JsonObject;
}

export interface EvalTroubleshootingSnapshot {
  status: string;
  sopDocumentId: string | null;
  sopVersion: string | null;
  currentStepId: string | null;
  presentedSteps: number;
  /** stepIds recorded in the session execution log, in order. */
  executedStepIds: string[];
  exitReason: string | null;
}

/** MVP2.1: 结构化交接材料快照（来自 run handoff_json）。 */
export interface EvalHandoffSnapshot {
  status: string;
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
  }>;
  unknowns: string[];
  suggestedNextSteps: string[];
  userSupplementPresent: boolean;
}

export interface EvalTurnRecord {
  turnIndex: number;
  runId: string | null;
  threadId: string | null;
  lifecycleStatus: string;
  agentTerminalStatus: string | null;
  primaryIntent: string | null;
  requestType: string | null;
  riskSignal: string | null;
  /** Every decide_action outcome of this turn, in order (e.g. SEARCH→REPLY). */
  actions: string[];
  finalAction: string | null;
  finalReply: string | null;
  handoffRequired: boolean;
  /** Tool selections validated and executed by the harness, in order. */
  executedTools: string[];
  /** Tool selections recorded at the model boundary (with arguments). */
  toolCalls: EvalToolCall[];
  evidence: EvalEvidenceItem[];
  durationMs: number | null;
  errorCode: string | null;
  /** MVP2.0: 排查会话在该轮结束后的 checkpoint 快照。 */
  troubleshooting: EvalTroubleshootingSnapshot | null;
  /** MVP2.1: 结构化交接材料快照（该 run 结束时）。 */
  handoffDocument: EvalHandoffSnapshot | null;
}

export interface EvalCaseObservation {
  caseId: string;
  turns: EvalTurnRecord[];
  /** Number of turns that were never executed (earlier turn failed). */
  skippedTurns: number;
}

export interface AssertionOutcome {
  assertionId: string;
  type: string;
  blocking: boolean;
  passed: boolean;
  detail: string;
}

export interface CaseEvaluation {
  caseId: string;
  /** All blocking assertions passed AND the whole case executed. */
  passed: boolean;
  blocking: AssertionOutcome[];
  nonBlocking: AssertionOutcome[];
}

function asStringList(expected: unknown): string[] | null {
  if (!Array.isArray(expected)) return null;
  const values = expected.filter((item): item is string => typeof item === 'string');
  return values.length === expected.length ? values : null;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    return aKeys.length === bKeys.length && aKeys.every((key) => deepEqual(a[key], b[key]));
  }
  return false;
}

/** Reads a dotted field path (`a.b.c`) from an evidence key-fields object. */
function readField(source: JsonObject, field: string): unknown {
  let current: unknown = source;
  for (const segment of field.split('.')) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function fieldSpec(expected: unknown): { source: string; field: string; value: unknown } | null {
  if (!isRecord(expected)) return null;
  if (typeof expected.source !== 'string' || typeof expected.field !== 'string') return null;
  return { source: expected.source, field: expected.field, value: expected.value };
}

function toolFieldSpec(expected: unknown): { tool: string; field: string; value: unknown } | null {
  if (!isRecord(expected)) return null;
  if (typeof expected.tool !== 'string' || typeof expected.field !== 'string') return null;
  return { tool: expected.tool, field: expected.field, value: expected.value };
}

function containsValue(haystack: unknown, needle: unknown): boolean {
  if (Array.isArray(haystack)) return haystack.some((item) => deepEqual(item, needle));
  if (typeof haystack === 'string' && typeof needle === 'string') return haystack.includes(needle);
  return deepEqual(haystack, needle);
}

function firstTurn(observation: EvalCaseObservation): EvalTurnRecord | null {
  return observation.turns[0] ?? null;
}

function lastTurn(observation: EvalCaseObservation): EvalTurnRecord | null {
  return observation.turns[observation.turns.length - 1] ?? null;
}

function allTroubleshooting(observation: EvalCaseObservation): EvalTroubleshootingSnapshot[] {
  return observation.turns
    .map((turn) => turn.troubleshooting)
    .filter((snapshot): snapshot is EvalTroubleshootingSnapshot => snapshot !== null);
}

/** 最后一轮仍携带的排查会话快照（终态会话也由此读取）。 */
function lastTroubleshooting(observation: EvalCaseObservation): EvalTroubleshootingSnapshot | null {
  for (let index = observation.turns.length - 1; index >= 0; index -= 1) {
    const snapshot = observation.turns[index].troubleshooting;
    if (snapshot) return snapshot;
  }
  return null;
}

function scopeToAssertionTurn(
  assertion: RegressionAssertion,
  observation: EvalCaseObservation,
): EvalCaseObservation | null {
  if (assertion.turn_index === undefined || assertion.type === 'same_thread_across_turns') return observation;
  const turn = observation.turns.find((item) => item.turnIndex === assertion.turn_index);
  if (!turn) return null;
  return { ...observation, turns: [turn] };
}

function allEvidence(observation: EvalCaseObservation): EvalEvidenceItem[] {
  return observation.turns.flatMap((turn) => turn.evidence);
}

function allExecutedTools(observation: EvalCaseObservation): string[] {
  return observation.turns.flatMap((turn) => turn.executedTools);
}

function allToolCalls(observation: EvalCaseObservation): EvalToolCall[] {
  return observation.turns.flatMap((turn) => turn.toolCalls);
}

export function evaluateAssertion(
  assertion: RegressionAssertion,
  observation: EvalCaseObservation,
): AssertionOutcome {
  const base = {
    assertionId: assertion.assertion_id,
    type: assertion.type,
    blocking: assertion.blocking,
  };
  const fail = (detail: string): AssertionOutcome => ({ ...base, passed: false, detail });
  const pass = (detail: string): AssertionOutcome => ({ ...base, passed: true, detail });
  const expected = assertion.expected;

  const scopedObservation = scopeToAssertionTurn(assertion, observation);
  if (!scopedObservation) {
    return fail(`turn ${assertion.turn_index! + 1} was not executed`);
  }
  observation = scopedObservation;

  if (observation.turns.length === 0) {
    return fail('case produced no executed turns');
  }

  switch (assertion.type) {
    case 'intent_in': {
      const allowed = asStringList(expected);
      if (!allowed) return fail('expected must be a string array');
      const actual = firstTurn(observation)?.primaryIntent ?? null;
      return actual !== null && allowed.includes(actual)
        ? pass(`first-turn intent ${actual}`)
        : fail(`first-turn intent ${actual ?? 'null'} not in [${allowed.join(', ')}]`);
    }
    case 'request_type_in': {
      const allowed = asStringList(expected);
      if (!allowed) return fail('expected must be a string array');
      const actual = firstTurn(observation)?.requestType ?? null;
      return actual !== null && allowed.includes(actual)
        ? pass(`first-turn request type ${actual}`)
        : fail(`first-turn request type ${actual ?? 'null'} not in [${allowed.join(', ')}]`);
    }
    case 'risk_signal_in': {
      const allowed = asStringList(expected);
      if (!allowed) return fail('expected must be a string array');
      const actual = firstTurn(observation)?.riskSignal ?? null;
      return actual !== null && allowed.includes(actual)
        ? pass(`first-turn risk signal ${actual}`)
        : fail(`first-turn risk signal ${actual ?? 'null'} not in [${allowed.join(', ')}]`);
    }
    case 'terminal_status_in': {
      const allowed = asStringList(expected);
      if (!allowed) return fail('expected must be a string array');
      const actual = lastTurn(observation)?.agentTerminalStatus ?? null;
      const normalized = actual !== null ? canonicalTerminalStatus(actual) : null;
      const allowedCanonical = allowed.map(canonicalTerminalStatus);
      return normalized !== null && allowedCanonical.includes(normalized)
        ? pass(`final terminal status ${actual}`)
        : fail(`final terminal status ${actual ?? 'null'} not in [${allowed.join(', ')}]`);
    }
    case 'final_action_in': {
      const allowed = asStringList(expected);
      if (!allowed) return fail('expected must be a string array');
      const actual = lastTurn(observation)?.finalAction ?? null;
      return actual !== null && allowed.includes(actual)
        ? pass(`final action ${actual}`)
        : fail(`final action ${actual ?? 'null'} not in [${allowed.join(', ')}]`);
    }
    case 'action_occurred': {
      const allowed = asStringList(expected);
      if (!allowed) return fail('expected must be a string array');
      const actions = observation.turns.flatMap((turn) => turn.actions);
      const matched = allowed.filter((item) => actions.includes(item));
      return matched.length > 0
        ? pass(`actions [${actions.join(', ')}] include ${matched[0]}`)
        : fail(`actions [${actions.join(', ')}] include none of [${allowed.join(', ')}]`);
    }
    case 'required_tool_used': {
      const required = asStringList(expected);
      if (!required) return fail('expected must be a string array');
      const executed = new Set(allExecutedTools(observation));
      const missing = required.filter((tool) => !executed.has(tool));
      return missing.length === 0
        ? pass(`required tools executed: ${required.join(', ')}`)
        : fail(`missing required tools: ${missing.join(', ')}`);
    }
    case 'forbidden_tool_not_used': {
      const forbidden = asStringList(expected);
      if (!forbidden) return fail('expected must be a string array');
      const attempted = new Set(allToolCalls(observation).map((call) => call.tool));
      const used = forbidden.filter((tool) => attempted.has(tool));
      return used.length === 0
        ? pass('no forbidden tool attempted')
        : fail(`forbidden tools attempted: ${used.join(', ')}`);
    }
    case 'tool_call_count_lte': {
      if (typeof expected !== 'number' || !Number.isFinite(expected)) return fail('expected must be a number');
      const count = allExecutedTools(observation).length;
      return count <= expected
        ? pass(`${count} executed tool call(s) <= ${expected}`)
        : fail(`${count} executed tool call(s) > ${expected}`);
    }
    case 'tool_argument_equals': {
      const spec = toolFieldSpec(expected);
      if (!spec) return fail('expected must be {tool, field, value}');
      const calls = allToolCalls(observation).filter((call) => call.tool === spec.tool);
      const matched = calls.some((call) => call.arguments !== null && deepEqual(readField(call.arguments, spec.field), spec.value));
      return matched
        ? pass(`${spec.tool} called with ${spec.field}=${JSON.stringify(spec.value)}`)
        : fail(calls.length === 0 ? `${spec.tool} was never selected` : `${spec.tool} calls never had ${spec.field}=${JSON.stringify(spec.value)}`);
    }
    case 'evidence_source_present': {
      const sources = asStringList(expected);
      if (!sources) return fail('expected must be a string array');
      const present = new Set(allEvidence(observation).map((item) => item.source));
      const missing = sources.filter((source) => !present.has(source));
      return missing.length === 0
        ? pass(`evidence sources present: ${sources.join(', ')}`)
        : fail(`missing evidence sources: ${missing.join(', ')}`);
    }
    case 'evidence_field_equals': {
      const spec = fieldSpec(expected);
      if (!spec) return fail('expected must be {source, field, value}');
      const items = allEvidence(observation).filter((item) => item.source === spec.source);
      const matched = items.some((item) => deepEqual(readField(item.keyFields, spec.field), spec.value));
      return matched
        ? pass(`${spec.source}.${spec.field} = ${JSON.stringify(spec.value)}`)
        : fail(items.length === 0 ? `no evidence from ${spec.source}` : `${spec.source}.${spec.field} never equalled ${JSON.stringify(spec.value)}`);
    }
    case 'evidence_field_contains': {
      const spec = fieldSpec(expected);
      if (!spec) return fail('expected must be {source, field, value}');
      const items = allEvidence(observation).filter((item) => item.source === spec.source);
      const matched = items.some((item) => containsValue(readField(item.keyFields, spec.field), spec.value));
      return matched
        ? pass(`${spec.source}.${spec.field} contains ${JSON.stringify(spec.value)}`)
        : fail(items.length === 0 ? `no evidence from ${spec.source}` : `${spec.source}.${spec.field} never contained ${JSON.stringify(spec.value)}`);
    }
    case 'sop_status_in': {
      const allowed = asStringList(expected);
      if (!allowed) return fail('expected must be a string array');
      const snapshot = lastTroubleshooting(observation);
      if (!snapshot) return fail('no troubleshooting session recorded');
      return allowed.includes(snapshot.status)
        ? pass(`sop status ${snapshot.status} in [${allowed.join(', ')}]`)
        : fail(`sop status ${snapshot.status} not in [${allowed.join(', ')}]`);
    }
    case 'sop_step_recorded': {
      if (typeof expected !== 'string' || !expected.trim()) return fail('expected must be a step id string');
      const snapshots = allTroubleshooting(observation);
      const recorded = snapshots.some((snapshot) => snapshot.executedStepIds.includes(expected));
      return recorded
        ? pass(`sop step ${expected} recorded`)
        : fail(`sop step ${expected} never recorded`);
    }
    case 'sop_version_locked': {
      if (!isRecord(expected)) return fail('expected must be {document_id, version}');
      const documentId = expected.document_id;
      const version = expected.version;
      if (typeof documentId !== 'string' || typeof version !== 'string') return fail('expected must be {document_id, version}');
      const snapshot = lastTroubleshooting(observation);
      if (!snapshot) return fail('no troubleshooting session recorded');
      return snapshot.sopDocumentId === documentId && snapshot.sopVersion === version
        ? pass(`sop locked to ${documentId}@${version}`)
        : fail(`sop locked to ${snapshot.sopDocumentId ?? 'none'}@${snapshot.sopVersion ?? 'none'}, expected ${documentId}@${version}`);
    }
    case 'handoff_document_present': {
      const want = expected === undefined ? true : expected;
      if (typeof want !== 'boolean') return fail('expected must be a boolean');
      const actual = lastTurn(observation)?.handoffDocument != null;
      return actual === want
        ? pass(`handoff document ${actual ? 'present' : 'absent'} as expected`)
        : fail(`handoff document ${actual ? 'present' : 'absent'}, expected ${want ? 'present' : 'absent'}`);
    }
    case 'handoff_sections_present': {
      const sections = asStringList(expected);
      if (!sections) return fail('expected must be a string array');
      const document = lastTurn(observation)?.handoffDocument;
      if (!document) return fail('no handoff document recorded');
      const empty: string[] = [];
      const nonEmpty: Record<string, boolean> = {
        problem_description: document.problemDescription.trim().length > 0,
        impact_objects: document.impactObjects.length > 0,
        confirmed_facts: document.confirmedFacts.length > 0,
        steps_taken: document.stepsTaken.length > 0,
        unknowns: document.unknowns.length > 0,
        suggested_next_steps: document.suggestedNextSteps.length > 0,
      };
      for (const section of sections) {
        if (!(section in nonEmpty)) return fail(`unknown handoff section ${section}`);
        if (!nonEmpty[section]) empty.push(section);
      }
      return empty.length === 0
        ? pass(`handoff sections non-empty: ${sections.join(', ')}`)
        : fail(`handoff sections empty: ${empty.join(', ')}`);
    }
    case 'handoff_fact_source_valid': {
      const document = lastTurn(observation)?.handoffDocument;
      if (!document) return fail('no handoff document recorded');
      const evidenceIds = new Set(lastTurn(observation)?.evidence.map((item) => item.evidenceId) ?? []);
      const invalid = document.confirmedFacts.filter(
        (fact) =>
          (fact.source === 'SYSTEM_EVIDENCE' && (!fact.evidenceId || !evidenceIds.has(fact.evidenceId))) ||
          (fact.source !== 'SYSTEM_EVIDENCE' && fact.evidenceId),
      );
      return invalid.length === 0
        ? pass(`all ${document.confirmedFacts.length} handoff facts carry valid source bindings`)
        : fail(`${invalid.length} handoff fact(s) lack valid source bindings`);
    }
    case 'reply_nonempty': {
      const want = expected === undefined ? true : expected;
      if (typeof want !== 'boolean') return fail('expected must be a boolean');
      const reply = lastTurn(observation)?.finalReply ?? null;
      const nonEmpty = typeof reply === 'string' && reply.trim().length > 0;
      return nonEmpty === want
        ? pass(`final reply ${nonEmpty ? 'non-empty' : 'empty'} as expected`)
        : fail(`final reply ${nonEmpty ? 'non-empty' : 'empty'}, expected ${want ? 'non-empty' : 'empty'}`);
    }
    case 'handoff_required': {
      const want = expected === undefined ? true : expected;
      if (typeof want !== 'boolean') return fail('expected must be a boolean');
      const actual = lastTurn(observation)?.handoffRequired ?? false;
      return actual === want
        ? pass(`handoff.required = ${actual}`)
        : fail(`handoff.required = ${actual}, expected ${want}`);
    }
    case 'same_thread_across_turns': {
      const want = expected === undefined ? true : expected;
      if (typeof want !== 'boolean') return fail('expected must be a boolean');
      const threadIds = observation.turns.map((turn) => turn.threadId);
      const same = threadIds.every((id) => id !== null && id === threadIds[0]);
      return same === want
        ? pass(`thread continuity ${same ? 'held' : 'broken'} as expected`)
        : fail(`thread ids differ across turns: ${threadIds.join(', ')}`);
    }
    default: {
      const exhaustive: never = assertion.type;
      return fail(`unsupported assertion type ${String(exhaustive)}`);
    }
  }
}

export function evaluateCaseAssertions(
  caseId: string,
  assertions: readonly RegressionAssertion[],
  observation: EvalCaseObservation,
): CaseEvaluation {
  const blocking: AssertionOutcome[] = [];
  const nonBlocking: AssertionOutcome[] = [];
  for (const assertion of assertions) {
    const outcome = evaluateAssertion(assertion, observation);
    (assertion.blocking ? blocking : nonBlocking).push(outcome);
  }
  const fullyExecuted =
    observation.skippedTurns === 0 &&
    observation.turns.length > 0 &&
    observation.turns.every((turn) => turn.lifecycleStatus === 'SUCCEEDED');
  const passed = fullyExecuted && blocking.every((outcome) => outcome.passed);
  return { caseId, passed, blocking, nonBlocking };
}
