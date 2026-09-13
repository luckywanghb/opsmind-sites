import assert from 'node:assert/strict';
import test from 'node:test';

import {
  compareRuns,
  parseResultJsonl,
  renderCompareMarkdown,
  type LoadedRun,
} from '../../lib/eval/compare';

interface CaseSpec {
  caseId: string;
  passed: boolean;
  blockingFailures?: { assertion_id: string; type: string; detail: string }[];
  nonBlockingFailures?: { assertion_id: string; type: string; detail: string }[];
  clarificationTurns?: number;
  formatFailures?: number;
  bindingViolations?: number;
  totalDurationMs?: number;
  usage?: { input_tokens: number; output_tokens: number; total_tokens: number } | null;
  configIdentity?: Record<string, string>;
}

function caseLine(spec: CaseSpec): string {
  const usage = spec.usage
    ? { ...spec.usage, available: true }
    : { input_tokens: null, output_tokens: null, total_tokens: null, available: false };
  return JSON.stringify({
    record: 'case',
    case_id: spec.caseId,
    title: `用例 ${spec.caseId}`,
    origin: null,
    expected_behavior: null,
    passed: spec.passed,
    error: null,
    blocking_failures: spec.blockingFailures ?? [],
    non_blocking_failures: spec.nonBlockingFailures ?? [],
    checks: {
      evidence_binding_violations: Array.from({ length: spec.bindingViolations ?? 0 }, (_, i) => `v${i}`),
      unfounded_claim_flags: [],
      format_failures: Array.from({ length: spec.formatFailures ?? 0 }, (_, i) => `f${i}`),
      clarification_turns: spec.clarificationTurns ?? 0,
    },
    turns: [],
    usage,
    invocations: 1,
    total_duration_ms: spec.totalDurationMs ?? 100,
    config_identity: spec.configIdentity ?? { configuration_version_id: 'builtin-v2' },
  });
}

function runJsonl(cases: CaseSpec[], header: Record<string, unknown> = {}): string {
  const suite = {
    record: 'suite',
    suite_id: 'opsmind-regression',
    suite_version: 'v1',
    mode: 'selftest',
    started_at: '2026-09-10T00:00:00.000Z',
    finished_at: '2026-09-10T00:00:01.000Z',
    duration_ms: 1000,
    ...header,
  };
  return `${[JSON.stringify(suite), ...cases.map(caseLine)].join('\n')}\n`;
}

function load(cases: CaseSpec[], header: Record<string, unknown> = {}): LoadedRun {
  return parseResultJsonl(runJsonl(cases, header), 'test');
}

void test('case-level flips: improved / regressed / still passing / still failing', () => {
  const a = load([
    { caseId: 'C-IMPROVE', passed: false, blockingFailures: [{ assertion_id: 'a1', type: 'reply_nonempty', detail: 'empty' }] },
    { caseId: 'C-REGRESS', passed: true },
    { caseId: 'C-STAY-PASS', passed: true },
    { caseId: 'C-STAY-FAIL', passed: false, blockingFailures: [{ assertion_id: 'a2', type: 'intent_in', detail: 'wrong' }] },
  ]);
  const b = load([
    { caseId: 'C-IMPROVE', passed: true },
    { caseId: 'C-REGRESS', passed: false, blockingFailures: [{ assertion_id: 'a3', type: 'terminal_status_in', detail: 'x' }] },
    { caseId: 'C-STAY-PASS', passed: true },
    { caseId: 'C-STAY-FAIL', passed: false, blockingFailures: [{ assertion_id: 'a2', type: 'intent_in', detail: 'wrong' }] },
  ]);
  const report = compareRuns(a, b);
  assert.deepEqual(report.counts, {
    improved: 1,
    regressed: 1,
    still_passing: 1,
    still_failing: 1,
    // MVP2.07 重试口径新增的不稳定档（单轮旧工件恒为 0）。
    destabilized: 0,
    stabilized: 0,
    still_flaky: 0,
  });
  const byCase = new Map(report.caseFlips.map((item) => [item.caseId, item.flip]));
  assert.equal(byCase.get('C-IMPROVE'), 'improved');
  assert.equal(byCase.get('C-REGRESS'), 'regressed');
  assert.equal(byCase.get('C-STAY-PASS'), 'still_passing');
  assert.equal(byCase.get('C-STAY-FAIL'), 'still_failing');
  assert.equal(report.a.passed, 2);
  assert.equal(report.b.passed, 2);
});

void test('assertion-level flips cover fixed / new / persistent incl. non-blocking', () => {
  const a = load([
    {
      caseId: 'C-01',
      passed: false,
      blockingFailures: [{ assertion_id: 'blk-1', type: 'reply_nonempty', detail: 'empty reply' }],
      nonBlockingFailures: [{ assertion_id: 'nb-1', type: 'tool_call_count_lte', detail: 'too many' }],
    },
  ]);
  const b = load([
    {
      caseId: 'C-01',
      passed: false,
      blockingFailures: [{ assertion_id: 'blk-2', type: 'intent_in', detail: 'wrong intent' }],
      nonBlockingFailures: [{ assertion_id: 'nb-1', type: 'tool_call_count_lte', detail: 'too many' }],
    },
  ]);
  const report = compareRuns(a, b);
  const byId = new Map(report.assertionFlips.map((flip) => [flip.assertionId, flip]));
  assert.equal(byId.get('blk-1')?.direction, 'fixed');
  assert.equal(byId.get('blk-1')?.blocking, true);
  assert.equal(byId.get('blk-2')?.direction, 'new');
  assert.equal(byId.get('nb-1')?.direction, 'persistent');
  assert.equal(byId.get('nb-1')?.blocking, false);
});

void test('suite_id mismatch is rejected with an explanation', () => {
  const a = load([{ caseId: 'C-01', passed: true }]);
  const b = load([{ caseId: 'C-01', passed: true }], { suite_id: 'other-suite' });
  assert.throws(() => compareRuns(a, b), /拒绝对比[\s\S]*suite_id 不同/);
});

void test('suite_version mismatch is rejected', () => {
  const a = load([{ caseId: 'C-01', passed: true }]);
  const b = load([{ caseId: 'C-01', passed: true }], { suite_version: 'v2' });
  assert.throws(() => compareRuns(a, b), /suite_version 不同/);
});

void test('mode mismatch is rejected', () => {
  const a = load([{ caseId: 'C-01', passed: true }]);
  const b = load([{ caseId: 'C-01', passed: true }], { mode: 'live' });
  assert.throws(() => compareRuns(a, b), /mode 不同/);
});

void test('missing usage is reported as 未知 with coverage', () => {
  const a = load([
    { caseId: 'C-01', passed: true, usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 } },
    { caseId: 'C-02', passed: true, usage: null },
  ]);
  const b = load([
    { caseId: 'C-01', passed: true, usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 } },
    { caseId: 'C-02', passed: true, usage: { input_tokens: 4, output_tokens: 5, total_tokens: 9 } },
  ]);
  const report = compareRuns(a, b);
  assert.equal(report.a.usage, null);
  assert.equal(report.a.usageKnownCases, 1);
  assert.deepEqual(report.b.usage, { inputTokens: 5, outputTokens: 7, totalTokens: 12 });
  const markdown = renderCompareMarkdown(report);
  assert.match(markdown, /未知（1\/2 个 case 取得 usage）/);
  assert.match(markdown, /合计 12 tokens/);
});

void test('empty regression section is explicit; small-sample disclaimer present', () => {
  const a = load([{ caseId: 'C-01', passed: true }]);
  const b = load([{ caseId: 'C-01', passed: true }]);
  const markdown = renderCompareMarkdown(compareRuns(a, b));
  assert.match(markdown, /## 退化\n\n- 无退化。/);
  assert.match(markdown, /小样本结果仅代表该测试集，不宣称总体准确率。/);
});

void test('unmatched cases are excluded from flips and listed', () => {
  const a = load([
    { caseId: 'C-01', passed: true },
    { caseId: 'C-ONLY-A', passed: false, blockingFailures: [{ assertion_id: 'a-only', type: 'intent_in', detail: 'not run in B' }] },
  ]);
  const b = load([
    { caseId: 'C-01', passed: false, blockingFailures: [{ assertion_id: 'x', type: 'reply_nonempty', detail: 'd' }] },
    { caseId: 'C-ONLY-B', passed: false, blockingFailures: [{ assertion_id: 'b-only', type: 'intent_in', detail: 'not run in A' }] },
  ]);
  const report = compareRuns(a, b);
  assert.equal(report.caseFlips.length, 1);
  assert.deepEqual(report.unmatched, { onlyA: ['C-ONLY-A'], onlyB: ['C-ONLY-B'] });
  assert.deepEqual(report.assertionFlips.map((item) => item.assertionId), ['x']);
  const markdown = renderCompareMarkdown(report);
  assert.match(markdown, /仅 A 存在：C-ONLY-A/);
  assert.match(markdown, /仅 B 存在：C-ONLY-B/);
});

void test('summary metrics: binding violations, format failures, clarification, durations, identity', () => {
  const a = load([
    { caseId: 'C-01', passed: false, bindingViolations: 2, formatFailures: 1, clarificationTurns: 2, totalDurationMs: 100 },
    { caseId: 'C-02', passed: true, formatFailures: 1, clarificationTurns: 0, totalDurationMs: 300 },
  ]);
  const b = load([
    { caseId: 'C-01', passed: true },
    { caseId: 'C-02', passed: true, clarificationTurns: 2, totalDurationMs: 200 },
  ]);
  const report = compareRuns(a, b);
  assert.equal(report.a.evidenceBindingViolations, 2);
  assert.equal(report.b.evidenceBindingViolations, 0);
  assert.equal(report.a.formatFailures, 2);
  assert.equal(report.b.formatFailures, 0);
  assert.equal(report.a.clarificationTurnsAvg, 1);
  assert.equal(report.b.clarificationTurnsAvg, 1);
  assert.equal(report.a.totalDurationMs, 400);
  assert.equal(report.b.avgDurationMs, 150);
  assert.equal(report.a.configIdentity.configuration_version_id, 'builtin-v2');
});

void test('parseResultJsonl rejects malformed input honestly', () => {
  assert.throws(() => parseResultJsonl('', 'x'), /empty/);
  assert.throws(() => parseResultJsonl('{"record":"case"}\n', 'x'), /record="suite"/);
  assert.throws(
    () => parseResultJsonl(runJsonl([{ caseId: 'C-01', passed: true }]) + runJsonl([{ caseId: 'C-01', passed: true }]).split('\n')[1] + '\n', 'x'),
    /duplicate case_id/,
  );
});
