/**
 * Versioned regression suite contract (MVP1.2a).
 *
 * The suite reuses the golden case shape from evals/golden-v0.3.json
 * (case_id / title / turns / source_context / notes / assertions) so a single
 * evaluator covers both the golden fixture and the regression suite. The
 * regression suite adds `origin` (where the sample came from) and
 * `expected_behavior` (the reasonable terminal expectation frozen BEFORE a
 * run, so a justified handoff or necessary clarification is not scored as a
 * failure by accident).
 */

export const REGRESSION_ASSERTION_TYPES = [
  'action_occurred',
  'handoff_document_present',
  'handoff_fact_source_valid',
  'handoff_sections_present',
  'sop_status_in',
  'sop_step_recorded',
  'sop_version_locked',
  'evidence_field_contains',
  'evidence_field_equals',
  'evidence_source_present',
  'final_action_in',
  'forbidden_tool_not_used',
  'handoff_required',
  'intent_in',
  'reply_nonempty',
  'request_type_in',
  'required_tool_used',
  'risk_signal_in',
  'same_thread_across_turns',
  'terminal_status_in',
  'tool_argument_equals',
  'tool_call_count_lte',
] as const;
export type RegressionAssertionType = (typeof REGRESSION_ASSERTION_TYPES)[number];

export interface RegressionAssertion {
  assertion_id: string;
  type: RegressionAssertionType;
  expected?: unknown;
  blocking: boolean;
  /** When present, evaluate this assertion against that zero-based turn. */
  turn_index?: number;
  notes?: string;
}

export interface RegressionTurn {
  message: string;
}

export type RegressionCaseOrigin =
  | { kind: 'scenario'; scenarioId: string }
  | { kind: 'paraphrase'; scenarioId: string }
  | { kind: 'failure'; reference: string }
  | { kind: 'feedback'; feedbackId: string };

export interface RegressionCase {
  case_id: string;
  title: string;
  turns: readonly RegressionTurn[];
  source_context?: Record<string, unknown>;
  origin: RegressionCaseOrigin;
  /** Frozen before any run: what a reasonable terminal behavior looks like. */
  expected_behavior: string;
  assertions: readonly RegressionAssertion[];
  notes?: string;
}

export interface RegressionSuite {
  schema_version: 1;
  suite_id: 'opsmind-regression';
  suite_version: string;
  description: string;
  /**
   * Optional suite-level default for the retry 口径 (MVP2.07): live rounds
   * per case. Omitted = 1 (single-round 1.2a semantics). CLI --rounds
   * overrides this value.
   */
  default_rounds?: number;
  cases: readonly RegressionCase[];
}
