import assert from 'node:assert/strict';
import test from 'node:test';

import { renderJsonl, renderMarkdown } from '../../lib/eval/report';
import type { CaseRunResult, SuiteRunResult } from '../../lib/eval/runner';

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
    durationMs: 1,
    errorCode: null,
    troubleshooting: null,
    handoffDocument: null,
    invocations: 1,
    ...overrides,
  };
}

function caseResult(overrides: Partial<CaseRunResult> = {}): CaseRunResult {
  return {
    caseId: 'C-01',
    title: '测试用例',
    origin: null,
    expectedBehavior: null,
    passed: true,
    flaky: false,
    rounds: 1,
    roundResults: [],
    evaluation: { caseId: 'C-01', passed: true, blocking: [], nonBlocking: [] },
    checks: {
      evidenceBindingViolations: [],
      unfoundedClaimFlags: [],
      formatFailures: [],
      clarificationTurns: 0,
    },
    turns: [turn()],
    plans: [],
    usage: null,
    invocations: 1,
    totalDurationMs: 1,
    error: null,
    configIdentity: {},
    ...overrides,
  };
}

function suite(cases: CaseRunResult[]): SuiteRunResult {
  return {
    suiteId: 'opsmind-regression',
    suiteVersion: 'test-1',
    mode: 'selftest',
    rounds: 1,
    startedAt: '2026-09-10T00:00:00.000Z',
    finishedAt: '2026-09-10T00:00:01.000Z',
    durationMs: 1000,
    cases,
  };
}

void test('report failure distribution includes execution and rule-check problems', () => {
  const result = suite([
    caseResult({
      passed: false,
      error: 'persistence failed',
      turns: [turn({ lifecycleStatus: 'FAILED', errorCode: 'MODEL_INVOCATION_FAILED' })],
      checks: {
        evidenceBindingViolations: ['missing field'],
        unfoundedClaimFlags: [],
        formatFailures: ['empty reply'],
        clarificationTurns: 0,
      },
    }),
  ]);
  const markdown = renderMarkdown(result);
  assert.match(markdown, /执行失败：1 个 case/);
  assert.match(markdown, /execution_error \(MODEL_INVOCATION_FAILED\): 1/);
  assert.match(markdown, /evidence_binding_violation: 1/);
  assert.match(markdown, /format_failure: 1/);
  assert.doesNotMatch(markdown, /- 无失败。/);
});

void test('report keeps incomplete usage unknown instead of summing known cases as zero', () => {
  const result = suite([
    caseResult({ usage: { inputTokens: 10, outputTokens: null, totalTokens: null } }),
    caseResult({ caseId: 'C-02', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } }),
  ]);
  const markdown = renderMarkdown(result);
  assert.match(markdown, /合计：未知（provider 未返回完整 usage）/);
  assert.match(markdown, /覆盖率：1\/2 个 case 取得 usage/);
  assert.doesNotMatch(markdown, /合计 3 tokens/);

  const record = JSON.parse(renderJsonl(result).split('\n')[1]);
  assert.equal(record.usage.available, false);
});
