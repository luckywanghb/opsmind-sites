/**
 * Rule-based checks layered on top of assertion evaluation.
 *
 * These checks answer "did the run behave structurally sanely" rather than
 * "did the run match the frozen expectation":
 * - evidence binding: every evidence reference in a captured generation plan
 *   must resolve against the evidence actually recorded for that run. The
 *   graph already validates this at runtime; re-checking here proves the
 *   property end-to-end on the persisted record.
 * - unfounded-claim spot flags: identifiers in the reply that never appear in
 *   the run's evidence are FLAGGED for human review, never auto-failed.
 * - format failures: empty replies where a reply was due, or raw structured
 *   output (JSON) leaking into the user-facing message.
 * - clarification rounds: how many turns ended asking the user.
 */

import type { EvalCaseObservation, EvalTurnRecord } from './assertions';

export interface CapturedPlanReference {
  evidenceId: string;
  path: string;
}

export interface CapturedGenerationPlan {
  turnIndex: number;
  task: string;
  terminalMode: string | null;
  evidenceReferences: CapturedPlanReference[];
}

export interface RuleCheckResult {
  evidenceBindingViolations: string[];
  unfoundedClaimFlags: string[];
  formatFailures: string[];
  clarificationTurns: number;
}

/** Tokens that legitimately appear in rendered text and are not identifiers. */
const IDENTIFIER_STOPLIST = new Set([
  'NONE', 'JSON', 'CSV', 'SOP', 'FAQ', 'SLA', 'TODO', 'NULL', 'TRUE', 'FALSE',
]);

const IDENTIFIER_PATTERNS: readonly { label: string; pattern: RegExp }[] = [
  { label: 'work-order', pattern: /\bWO\d{4,}\b/g },
  { label: 'incident', pattern: /\bINC\d{4,}\b/g },
  { label: 'user', pattern: /\bU\d{4,}\b/g },
  { label: 'document', pattern: /\bK\d{3,}\b/g },
  { label: 'constant', pattern: /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g },
];

function extractIdentifiers(reply: string): string[] {
  const found = new Set<string>();
  for (const { pattern } of IDENTIFIER_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of reply.matchAll(pattern)) {
      const token = match[0];
      if (!IDENTIFIER_STOPLIST.has(token)) found.add(token);
    }
  }
  return [...found];
}

function evidenceHaystack(turn: EvalTurnRecord): string {
  return JSON.stringify(turn.evidence.map((item) => ({ keyFields: item.keyFields, metadata: item.metadata })));
}

type EvidencePath = { root: 'keyFields' | 'metadata'; segments: string[] };

/** Mirrors grounding.ts path normalization for the persisted-plan recheck. */
function normalizeEvidencePath(value: string): EvidencePath | null {
  if (!value.trim() || /\s|\.\./.test(value) || value.startsWith('/') || value.endsWith('/')) return null;
  const parts = value.split('.');
  if (parts.some((part) => part.length === 0)) return null;
  if (parts[0] === 'key_fields' || parts[0] === 'metadata') {
    if (parts.length < 2) return null;
    return { root: parts[0] === 'metadata' ? 'metadata' : 'keyFields', segments: parts.slice(1) };
  }
  return { root: 'keyFields', segments: parts };
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/** Returns whether the complete path resolves to a non-null JSON value. */
function resolvesEvidencePath(item: EvalTurnRecord['evidence'][number], rawPath: string): boolean {
  const path = normalizeEvidencePath(rawPath);
  if (!path) return false;
  // Runtime grounding only exposes this compact metadata field.
  if (path.root === 'metadata' && (path.segments.length !== 1 || path.segments[0] !== 'result_status')) return false;

  let current: unknown = path.root === 'metadata' ? item.metadata : item.keyFields;
  for (const segment of path.segments) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) return false;
      const index = Number(segment);
      if (!Number.isSafeInteger(index) || !hasOwn(current, segment)) return false;
      current = current[index];
    } else if (typeof current === 'object' && current !== null && hasOwn(current, segment)) {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return false;
    }
  }
  return current !== null && current !== undefined;
}

function looksLikeJsonLeak(reply: string): boolean {
  const trimmed = reply.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return true;
  if (/```(?:json)?/i.test(trimmed)) return true;
  return /"(terminal_mode|presentation_intent|evidence_references|primary_intent|selected_tool)"\s*:/.test(trimmed);
}

/**
 * Checks one case. `plans` are the generation plans captured at the model
 * boundary for this case (empty when a turn failed before generation).
 */
export function runRuleChecks(
  observation: EvalCaseObservation,
  plans: readonly CapturedGenerationPlan[],
): RuleCheckResult {
  const evidenceBindingViolations: string[] = [];
  const unfoundedClaimFlags: string[] = [];
  const formatFailures: string[] = [];

  const turnsByIndex = new Map(observation.turns.map((turn) => [turn.turnIndex, turn]));

  for (const plan of plans) {
    const turn = turnsByIndex.get(plan.turnIndex);
    if (!turn) {
      evidenceBindingViolations.push(`turn ${plan.turnIndex + 1}: plan ${plan.task} has no matching executed turn`);
      continue;
    }
    const evidenceById = new Map(turn.evidence.map((item) => [item.evidenceId, item]));
    for (const reference of plan.evidenceReferences) {
      const item = evidenceById.get(reference.evidenceId);
      if (!item) {
        evidenceBindingViolations.push(
          `turn ${plan.turnIndex + 1}: plan ${plan.task} references ${reference.evidenceId} which is absent from run evidence`,
        );
        continue;
      }
      if (!resolvesEvidencePath(item, reference.path)) {
        evidenceBindingViolations.push(
          `turn ${plan.turnIndex + 1}: plan ${plan.task} references ${reference.evidenceId}.${reference.path} but the evidence has no such field`,
        );
      }
    }
  }

  for (const turn of observation.turns) {
    const reply = turn.finalReply;
    const expectsReply =
      turn.finalAction === 'REPLY' ||
      turn.finalAction === 'ASK_USER' ||
      turn.finalAction === 'TRANSFER_HUMAN';
    if (turn.lifecycleStatus === 'SUCCEEDED' && expectsReply && (reply === null || !reply.trim())) {
      formatFailures.push(`turn ${turn.turnIndex + 1}: ${turn.finalAction} produced an empty reply`);
    }
    if (typeof reply === 'string' && reply.trim() && looksLikeJsonLeak(reply)) {
      formatFailures.push(`turn ${turn.turnIndex + 1}: reply looks like raw structured output`);
    }
    if (typeof reply === 'string' && reply.trim() && turn.lifecycleStatus === 'SUCCEEDED') {
      const haystack = evidenceHaystack(turn);
      for (const identifier of extractIdentifiers(reply)) {
        if (!haystack.includes(identifier)) {
          unfoundedClaimFlags.push(`turn ${turn.turnIndex + 1}: identifier ${identifier} not found in run evidence`);
        }
      }
    }
  }

  const clarificationTurns = observation.turns.filter(
    (turn) => turn.finalAction === 'ASK_USER' || turn.agentTerminalStatus === 'waiting_user',
  ).length;

  return { evidenceBindingViolations, unfoundedClaimFlags, formatFailures, clarificationTurns };
}
