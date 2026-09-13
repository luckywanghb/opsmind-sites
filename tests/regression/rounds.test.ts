/**
 * MVP2.07 重试口径单元测试：聚合逻辑（全过/全败/部分过/单轮兼容）、
 * 报告三档渲染与 compare 对新口径的兼容。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyFlip, compareRuns, parseResultJsonl, renderCompareMarkdown } from '../../lib/eval/compare';
import { renderJsonl, renderMarkdown } from '../../lib/eval/report';
import { aggregateCaseRounds, normalizeRounds } from '../../lib/eval/rounds';
import type { CaseRunResult, SuiteRunResult } from '../../lib/eval/runner';

type SingleRound = Omit<CaseRunResult, 'rounds' | 'flaky' | 'roundResults'>;

function turn(overrides: Partial<CaseRunResult['turns'][number]> = {}): CaseRunResult['turns'][number] {
  return {
    turnIndex: 0,
    runId: 'run-1',
    threadId: 'thread-1',
    lifecycleStatus: 'SUCCEEDED',
    agentTerminalStatus: 'completed',
    primaryIntent: 'SYSTEM_OPERATION',
    requestType: 'CHECK_STATUS',
    riskSignal: 'NONE',
    actions: ['REPLY'],
    finalAction: 'REPLY',
    finalReply: '已完成。',
    handoffRequired: false,
    executedTools: [],
    toolCalls: [],
    evidence: [],
    durationMs: 10,
    errorCode: null,
    troubleshooting: null,
    handoffDocument: null,
    invocations: 1,
    ...overrides,
  };
}

function roundResult(overrides: Partial<SingleRound> = {}, roundIndex = 0): SingleRound {
  return {
    caseId: 'C-01',
    title: '测试用例',
    origin: null,
    expectedBehavior: null,
    passed: true,
    evaluation: { caseId: 'C-01', passed: true, blocking: [], nonBlocking: [] },
    checks: { evidenceBindingViolations: [], unfoundedClaimFlags: [], formatFailures: [], clarificationTurns: 0 },
    turns: [turn({ runId: `run-${roundIndex + 1}`, threadId: `thread-${roundIndex + 1}` })],
    plans: [],
    usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    invocations: 1,
    totalDurationMs: 100,
    error: null,
    configIdentity: {},
    ...overrides,
  };
}

function suiteResult(cases: CaseRunResult[], rounds = 1): SuiteRunResult {
  return {
    suiteId: 'opsmind-regression',
    suiteVersion: 'test-2',
    mode: 'live',
    rounds,
    startedAt: '2026-09-13T00:00:00.000Z',
    finishedAt: '2026-09-13T00:00:09.000Z',
    durationMs: 9000,
    cases,
  };
}

void test('normalizeRounds: defaults to 1 and validates bounds', () => {
  assert.equal(normalizeRounds(undefined), 1);
  assert.equal(normalizeRounds(null), 1);
  assert.equal(normalizeRounds(3), 3);
  assert.throws(() => normalizeRounds(0), /rounds/);
  assert.throws(() => normalizeRounds(1.5), /rounds/);
  assert.throws(() => normalizeRounds(21), /rounds/);
  assert.throws(() => normalizeRounds('3'), /rounds/);
});

void test('aggregate: all rounds pass → pass, not flaky', () => {
  const result = aggregateCaseRounds(
    { case_id: 'C-01', title: 't', origin: undefined, expected_behavior: undefined },
    [roundResult({}, 0), roundResult({}, 1), roundResult({}, 2)],
  );
  assert.equal(result.passed, true);
  assert.equal(result.flaky, false);
  assert.equal(result.rounds, 3);
  assert.equal(result.roundResults.length, 3);
  assert.deepEqual(
    result.roundResults.map((round) => round.passed),
    [true, true, true],
  );
  // usage/durations are summed across rounds.
  assert.deepEqual(result.usage, { inputTokens: 300, outputTokens: 150, totalTokens: 450 });
  assert.equal(result.totalDurationMs, 300);
  // 逐轮可追溯：runIds 保留。
  assert.deepEqual(result.roundResults.map((round) => round.runIds), [['run-1'], ['run-2'], ['run-3']]);
});

void test('aggregate: all rounds fail → fail, not flaky', () => {
  const failing = roundResult({
    passed: false,
    error: 'model exploded',
    turns: [turn({ lifecycleStatus: 'FAILED', errorCode: 'MODEL_INVOCATION_FAILED' })],
  });
  const result = aggregateCaseRounds(
    { case_id: 'C-01', title: 't', origin: undefined, expected_behavior: undefined },
    [failing, { ...failing }, { ...failing }],
  );
  assert.equal(result.passed, false);
  assert.equal(result.flaky, false);
  assert.equal(result.error, 'model exploded');
});

void test('aggregate: partial pass → flaky, not a blocking pass, failure detail traceable', () => {
  const pass = roundResult({}, 0);
  const failEvaluation = {
    caseId: 'C-01',
    passed: false,
    blocking: [
      {
        assertionId: 'A-1',
        type: 'terminal_status_in' as const,
        blocking: true,
        passed: false,
        detail: '期望 RESOLVED，实际 EXITED_UNRESOLVED',
        actual: null,
        turnIndex: null,
      },
    ],
    nonBlocking: [],
  };
  const fail = roundResult({ passed: false, evaluation: failEvaluation }, 1);
  const result = aggregateCaseRounds(
    { case_id: 'C-01', title: 't', origin: undefined, expected_behavior: undefined },
    [pass, fail, { ...pass, turns: [turn({ runId: 'run-3' })], usage: null }],
  );
  assert.equal(result.passed, false);
  assert.equal(result.flaky, true);
  assert.equal(result.rounds, 3);
  // 代表轮为首个失败轮，失败明细可见。
  assert.equal(result.evaluation.passed, false);
  assert.equal(result.evaluation.blocking[0]?.assertionId, 'A-1');
  // usage 任一轮未知 → 合计未知（不把未知估成零）。
  assert.equal(result.usage, null);
  // 逐轮原始记录完整保留。
  assert.deepEqual(
    result.roundResults.map((round) => round.passed),
    [true, false, true],
  );
  assert.equal(result.roundResults[1]?.evaluation.blocking[0]?.detail, '期望 RESOLVED，实际 EXITED_UNRESOLVED');
});

void test('aggregate: single round keeps 1.2a identity semantics', () => {
  const single = roundResult({});
  const result = aggregateCaseRounds(
    { case_id: 'C-01', title: 't', origin: undefined, expected_behavior: undefined },
    [single],
  );
  assert.equal(result.rounds, 1);
  assert.equal(result.flaky, false);
  assert.equal(result.passed, single.passed);
  assert.equal(result.evaluation, single.evaluation);
  assert.equal(result.turns, single.turns);
  assert.deepEqual(result.usage, single.usage);
  assert.equal(result.totalDurationMs, single.totalDurationMs);
  assert.equal(result.roundResults.length, 1);
  assert.equal(result.roundResults[0]?.roundIndex, 0);
});

void test('aggregate: empty rounds is an honest error', () => {
  assert.throws(
    () => aggregateCaseRounds({ case_id: 'C-01', title: 't', origin: undefined, expected_behavior: undefined }, []),
    /no round results/,
  );
});

void test('report jsonl: aggregate line carries outcome/flaky/rounds_detail and per-round records', () => {
  const pass = roundResult({}, 0);
  const fail = roundResult({ passed: false, usage: null }, 1);
  const flakyCase = aggregateCaseRounds(
    { case_id: 'C-FLAKY', title: '漂移用例', origin: undefined, expected_behavior: undefined },
    [pass, fail],
  );
  const okCase = aggregateCaseRounds(
    { case_id: 'C-OK', title: '稳定用例', origin: undefined, expected_behavior: undefined },
    [roundResult({}, 0), roundResult({}, 1)],
  );
  const jsonl = renderJsonl(suiteResult([okCase, flakyCase], 2));
  const lines = jsonl.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);

  const header = lines[0] as Record<string, unknown>;
  assert.equal(header.record, 'suite');
  assert.equal(header.rounds, 2);

  const caseLines = lines.filter((line) => line.record === 'case');
  assert.equal(caseLines.length, 2);
  const flakyLine = caseLines.find((line) => line.case_id === 'C-FLAKY') as Record<string, unknown>;
  assert.equal(flakyLine.outcome, 'flaky');
  assert.equal(flakyLine.flaky, true);
  assert.equal(flakyLine.passed, false);
  const detail = flakyLine.rounds_detail as { passed: boolean; run_ids: (string | null)[] }[];
  assert.equal(detail.length, 2);
  assert.deepEqual(
    detail.map((item) => item.passed),
    [true, false],
  );
  assert.deepEqual(detail[1]?.run_ids, ['run-2']);
  const okLine = caseLines.find((line) => line.case_id === 'C-OK') as Record<string, unknown>;
  assert.equal(okLine.outcome, 'pass');
  assert.equal(okLine.flaky, false);

  // 逐轮原始记录：case_round 行携带完整 turn 明细。
  const roundLines = lines.filter((line) => line.record === 'case_round');
  assert.equal(roundLines.length, 4);
  const failingRound = roundLines.find((line) => line.case_id === 'C-FLAKY' && line.round_index === 1) as {
    passed: boolean;
    turns: { run_id: string }[];
  };
  assert.equal(failingRound.passed, false);
  assert.equal(failingRound.turns[0]?.run_id, 'run-2');

  // 单轮（默认口径）不输出 case_round 行，保持 1.2a 工件形状。
  const singleCaseResult = aggregateCaseRounds(
    { case_id: 'C-SINGLE', title: '单轮用例', origin: undefined, expected_behavior: undefined },
    [roundResult({}, 0)],
  );
  const singleJsonl = renderJsonl(suiteResult([singleCaseResult], 1));
  const singleLines = singleJsonl.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.equal(singleLines.length, 2);
  assert.equal(singleLines.filter((line) => line.record === 'case_round').length, 0);
  const singleCase = singleLines[1] as Record<string, unknown>;
  assert.equal(singleCase.rounds, 1);
  assert.equal(singleCase.flaky, false);
  assert.equal((singleCase.rounds_detail as unknown[]).length, 1);
});

void test('report markdown: three tiers with flaky section, never silent', () => {
  const flakyCase = aggregateCaseRounds(
    { case_id: 'M22-LOG-03', title: '日志稳定性', origin: undefined, expected_behavior: undefined },
    [roundResult({}, 0), roundResult({ passed: false }, 1), roundResult({}, 2)],
  );
  const failCase = aggregateCaseRounds(
    { case_id: 'C-FAIL', title: '全败用例', origin: undefined, expected_behavior: undefined },
    [roundResult({ passed: false }), roundResult({ passed: false })],
  );
  const markdown = renderMarkdown(suiteResult([flakyCase, failCase], 3));
  assert.match(markdown, /不稳定（flaky，部分轮通过，不计入 blocking fail）：1 个 case（M22-LOG-03）/);
  assert.match(markdown, /blocking 失败（全败）：1 个 case/);
  assert.match(markdown, /## 不稳定用例（flaky，显式列出，不计入 blocking fail）/);
  assert.match(markdown, /M22-LOG-03 日志稳定性：2\/3 轮通过/);
  assert.match(markdown, /✓✗✓/);
});

/* ------------------------------------------------------------- compare */

function runJsonl(caseLines: string[], rounds?: number): string {
  const header: Record<string, unknown> = {
    record: 'suite',
    suite_id: 'opsmind-regression',
    suite_version: '2.2',
    mode: 'live',
    started_at: '2026-09-13T00:00:00.000Z',
    finished_at: '2026-09-13T00:00:09.000Z',
    duration_ms: 9000,
  };
  if (rounds !== undefined) header.rounds = rounds;
  return [JSON.stringify(header), ...caseLines].join('\n') + '\n';
}

function caseLine(caseId: string, extra: Record<string, unknown>): string {
  return JSON.stringify({
    record: 'case',
    case_id: caseId,
    title: `用例 ${caseId}`,
    origin: null,
    expected_behavior: null,
    error: null,
    blocking_failures: [],
    non_blocking_failures: [],
    checks: {
      evidence_binding_violations: [],
      unfounded_claim_flags: [],
      format_failures: [],
      clarification_turns: 0,
    },
    turns: [],
    usage: { input_tokens: null, output_tokens: null, total_tokens: null, available: false },
    invocations: 1,
    total_duration_ms: 100,
    config_identity: {},
    ...extra,
  });
}

void test('compare: legacy single-round artifacts stay compatible (no outcome/rounds fields)', () => {
  const runA = parseResultJsonl(runJsonl([caseLine('C-01', { passed: true }), caseLine('C-02', { passed: false })]), 'A');
  const runB = parseResultJsonl(runJsonl([caseLine('C-01', { passed: true }), caseLine('C-02', { passed: true })]), 'B');
  assert.equal(runA.rounds, 1);
  const report = compareRuns(runA, runB);
  assert.equal(report.counts.still_passing, 1);
  assert.equal(report.counts.improved, 1);
  assert.equal(report.counts.regressed, 0);
  assert.equal(report.a.flaky, 0);
  assert.equal(report.a.rounds, 1);
});

void test('compare: case_round records are tolerated and skipped for alignment', () => {
  const text = runJsonl(
    [
      caseLine('C-01', { passed: true, outcome: 'pass', rounds: 2 }),
      JSON.stringify({ record: 'case_round', case_id: 'C-01', round_index: 0 }),
      JSON.stringify({ record: 'case_round', case_id: 'C-01', round_index: 1 }),
    ],
    2,
  );
  const run = parseResultJsonl(text, 'A');
  assert.equal(run.cases.length, 1);
  assert.equal(run.cases[0]?.rounds, 2);
});

void test('compare: flaky verdict matrix keeps drift out of blocking regressions', () => {
  assert.equal(classifyFlip('pass', 'pass'), 'still_passing');
  assert.equal(classifyFlip('pass', 'flaky'), 'destabilized');
  assert.equal(classifyFlip('pass', 'fail'), 'regressed');
  assert.equal(classifyFlip('flaky', 'pass'), 'stabilized');
  assert.equal(classifyFlip('flaky', 'flaky'), 'still_flaky');
  assert.equal(classifyFlip('flaky', 'fail'), 'regressed');
  assert.equal(classifyFlip('fail', 'pass'), 'improved');
  assert.equal(classifyFlip('fail', 'flaky'), 'improved');
  assert.equal(classifyFlip('fail', 'fail'), 'still_failing');

  const runA = parseResultJsonl(
    runJsonl(
      [
        caseLine('C-DRIFT', { passed: true, outcome: 'pass', rounds: 3 }),
        caseLine('C-SOLID', { passed: true, outcome: 'pass', rounds: 3 }),
        caseLine('C-HARD', { passed: false, outcome: 'flaky', rounds: 3 }),
      ],
      3,
    ),
    'A',
  );
  const runB = parseResultJsonl(
    runJsonl(
      [
        caseLine('C-DRIFT', { passed: false, outcome: 'flaky', rounds: 3 }),
        caseLine('C-SOLID', { passed: false, outcome: 'fail', rounds: 3 }),
        caseLine('C-HARD', { passed: false, outcome: 'fail', rounds: 3 }),
      ],
      3,
    ),
    'B',
  );
  const report = compareRuns(runA, runB);
  // 决策漂移（pass→flaky）不判退化；持续通过→全败才是真正的回归。
  assert.equal(report.counts.destabilized, 1);
  assert.equal(report.counts.regressed, 2); // C-SOLID + C-HARD（不稳定固化）
  assert.equal(report.counts.still_passing, 0);
  const markdown = renderCompareMarkdown(report);
  assert.match(markdown, /转不稳定 1/);
  assert.match(markdown, /C-DRIFT 用例 C-DRIFT：转不稳定（提示）（A 通过 → B 不稳定）/);
  assert.match(markdown, /C-HARD 用例 C-HARD：A 不稳定 → B 失败（A 不稳定，固化为持续失败）/);
});
