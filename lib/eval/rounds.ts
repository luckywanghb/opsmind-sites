/**
 * Retry-round aggregation for the regression runner (MVP2.07 工具链).
 *
 * Live model decisions drift non-deterministically between identical runs
 * (e.g. M22-LOG-03 稳定性 1/3, see docs/TASK-MVP2-06-ACCEPTANCE.md R1). A
 * single-round live failure set changes every run, so raw pass/fail flips
 * cannot distinguish "product regression" from "decision drift". The retry
 * 口径 executes each case a configurable number of rounds and aggregates:
 *
 * - 全过 (every round passed)            → pass   (blocking pass)
 * - 全败 (no round passed)               → fail   (blocking fail)
 * - 部分过 (some rounds passed)          → flaky  (不稳定: explicitly listed,
 *   never counted as a blocking fail, never silently swallowed)
 *
 * Default behavior is unchanged: rounds = 1 is the exact 1.2a single-round
 * 口径 (flaky is impossible, aggregation is an identity mapping). Rounds are
 * opt-in (--rounds on the CLI or default_rounds on the suite document).
 *
 * Traceability: every aggregate keeps the full per-round raw records
 * (`roundResults`), so any verdict can be traced back to the individual
 * rounds, their runIds and their assertion-level failures.
 */

import type { ModelUsage } from '../agent/model';
import type { CaseEvaluation } from './assertions';
import type { CapturedGenerationPlan, RuleCheckResult } from './checks';
import type { CaseRunResult, EvalSuiteCase, TurnRunResult } from './runner';

/** One full raw round of a case execution (聚合前的原始轮次记录). */
export interface CaseRoundRecord {
  /** Zero-based round index. */
  roundIndex: number;
  /** 该轮单轮口径判定（blocking 断言全过且全案执行完毕）。 */
  passed: boolean;
  error: string | null;
  evaluation: CaseEvaluation;
  checks: RuleCheckResult;
  turns: TurnRunResult[];
  plans: CapturedGenerationPlan[];
  /** 该轮 token 合计；provider 未返回时为 null（未知，不估零）。 */
  usage: ModelUsage | null;
  invocations: number;
  totalDurationMs: number;
  /** 该轮各 turn 的 runId，逐轮可追溯。 */
  runIds: (string | null)[];
  /** 该轮涉及的 threadId（去重）。 */
  threadIds: (string | null)[];
}

export type CaseOutcome = 'pass' | 'fail' | 'flaky';

export const CASE_OUTCOME_LABELS: Record<CaseOutcome, string> = {
  pass: '通过',
  fail: '失败',
  flaky: '不稳定',
};

/** Validates a round count; throws an honest setup error otherwise. */
export function normalizeRounds(value: unknown): number {
  if (value === undefined || value === null) return 1;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 20) {
    throw new Error(`rounds must be an integer between 1 and 20, got ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * Aggregates the per-round results of one case into the case-level verdict.
 * The representative round (whose evaluation/checks/turns surface on the top
 * level so existing reports stay readable) is the first failing round when
 * any round failed, otherwise round 0. Usage/durations/invocations are summed
 * across rounds (null usage when any round's usage is unknown, matching the
 * runner's honesty rule of never turning unknown token counts into zero).
 */
export function aggregateCaseRounds(
  testCase: Pick<EvalSuiteCase, 'case_id' | 'title' | 'origin' | 'expected_behavior'>,
  rounds: readonly Omit<CaseRunResult, 'rounds' | 'flaky' | 'roundResults'>[],
): CaseRunResult {
  if (rounds.length === 0) throw new Error(`case ${testCase.case_id} has no round results to aggregate`);
  const passCount = rounds.filter((round) => round.passed).length;
  const allPassed = passCount === rounds.length;
  const somePassed = passCount > 0;
  const flaky = rounds.length > 1 && !allPassed && somePassed;
  const representative = rounds.find((round) => !round.passed) ?? rounds[0];

  const roundResults: CaseRoundRecord[] = rounds.map((round, roundIndex) => ({
    roundIndex,
    passed: round.passed,
    error: round.error,
    evaluation: round.evaluation,
    checks: round.checks,
    turns: round.turns,
    plans: round.plans,
    usage: round.usage,
    invocations: round.invocations,
    totalDurationMs: round.totalDurationMs,
    runIds: round.turns.map((turn) => turn.runId),
    threadIds: [...new Set(round.turns.map((turn) => turn.threadId))],
  }));

  return {
    caseId: testCase.case_id,
    title: testCase.title,
    origin: testCase.origin ?? null,
    expectedBehavior: testCase.expected_behavior ?? null,
    // 全过 = pass；全败或部分过都不把 passed 置 true。flaky 与 fail 的
    // 区分靠 flaky 标志与 outcome，blocking fail 集合 = passed=false 且
    // flaky=false 的 case。
    passed: allPassed,
    flaky,
    rounds: rounds.length,
    roundResults,
    evaluation: representative.evaluation,
    checks: representative.checks,
    turns: representative.turns,
    plans: representative.plans,
    usage: sumRoundUsage(rounds),
    invocations: rounds.reduce((sum, round) => sum + round.invocations, 0),
    totalDurationMs: rounds.reduce((sum, round) => sum + round.totalDurationMs, 0),
    error: representative.error,
    configIdentity: representative.configIdentity,
  };
}

function hasCompleteUsage(usage: ModelUsage | null): usage is { inputTokens: number; outputTokens: number; totalTokens: number } {
  return (
    usage !== null &&
    typeof usage.inputTokens === 'number' &&
    Number.isFinite(usage.inputTokens) &&
    typeof usage.outputTokens === 'number' &&
    Number.isFinite(usage.outputTokens) &&
    typeof usage.totalTokens === 'number' &&
    Number.isFinite(usage.totalTokens)
  );
}

function sumRoundUsage(rounds: readonly { usage: ModelUsage | null }[]): ModelUsage | null {
  if (rounds.length === 0) return null;
  if (rounds.some((round) => !hasCompleteUsage(round.usage))) return null;
  const total: ModelUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  for (const round of rounds) {
    const usage = round.usage;
    if (!hasCompleteUsage(usage)) continue;
    total.inputTokens = (total.inputTokens ?? 0) + usage.inputTokens;
    total.outputTokens = (total.outputTokens ?? 0) + usage.outputTokens;
    total.totalTokens = (total.totalTokens ?? 0) + usage.totalTokens;
  }
  return total;
}

