import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import type { D1Database } from '@cloudflare/workers-types';
import { getPlatformProxy } from 'wrangler';

import { renderJsonl, renderMarkdown } from '../../lib/eval/report';
import {
  parseRegressionSuite,
  runRegressionSuite,
  type EvalSuite,
} from '../../lib/eval/runner';

async function withD1<T>(fn: (db: D1Database) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'dist/server/wrangler.json',
    persist: false,
    remoteBindings: false,
  });
  try {
    const migration = await readFile('drizzle/0000_many_cloak.sql', 'utf8');
    for (const statement of migration
      .split('--> statement-breakpoint')
      .map((item) => item.trim())
      .filter(Boolean)) {
      await proxy.env.DB.prepare(statement).run();
    }
    return await fn(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

async function loadFixture(name: string): Promise<unknown> {
  const url = new URL(`../../scripts/regression/fixtures/${name}`, import.meta.url);
  return JSON.parse(await readFile(url, 'utf8'));
}

async function loadSuite(): Promise<EvalSuite> {
  return parseRegressionSuite(await loadFixture('selftest-suite.json'));
}

async function runFixture(suite?: EvalSuite) {
  return runRegressionSuite({
    suite: suite ?? (await loadSuite()),
    mode: 'selftest',
    script: (await loadFixture('selftest-script.json')) as never,
    withDatabase: withD1,
  });
}

void test('selftest end-to-end: scripted suite passes deterministically on the real runtime', async () => {
  const result = await runFixture();
  assert.equal(result.mode, 'selftest');
  assert.equal(result.cases.length, 3);
  assert.deepEqual(
    result.cases.map((item) => [item.caseId, item.passed]),
    [
      ['ST-01', true],
      ['ST-02', true],
      ['ST-03', true],
    ],
  );

  // Thread continuity: both turns of ST-02 ran on the same thread.
  const st02 = result.cases[1];
  assert.equal(st02.turns.length, 2);
  assert.ok(st02.turns[0].threadId);
  assert.equal(st02.turns[0].threadId, st02.turns[1].threadId);
  assert.equal(st02.turns[0].agentTerminalStatus, 'waiting_user');
  assert.equal(st02.turns[1].agentTerminalStatus, 'completed');
  assert.equal(st02.checks.clarificationTurns, 1);

  // Every case recorded run ids, config identity and real durations.
  for (const item of result.cases) {
    assert.ok(item.turns.every((turn) => turn.runId && turn.lifecycleStatus === 'SUCCEEDED'));
    assert.equal(item.error, null);
    assert.ok(item.configIdentity.configuration_version_id);
    assert.equal(item.usage, null); // mock provider reports no usage → 未知
    assert.ok(item.invocations > 0);
  }

  // Evidence binding held end to end; no format failures; no spot flags.
  for (const item of result.cases) {
    assert.deepEqual(item.checks.evidenceBindingViolations, []);
    assert.deepEqual(item.checks.formatFailures, []);
    assert.deepEqual(item.checks.unfoundedClaimFlags, []);
  }
});

void test('selftest end-to-end is deterministic across two runs', async () => {
  const [first, second] = [await runFixture(), await runFixture()];
  const vector = (result: typeof first) =>
    result.cases.map((item) => ({
      caseId: item.caseId,
      passed: item.passed,
      blocking: item.evaluation.blocking.map((outcome) => outcome.passed),
      terminal: item.turns.map((turn) => turn.agentTerminalStatus),
    }));
  assert.deepEqual(vector(first), vector(second));
});

void test('a frozen expectation mismatch fails the case honestly', async () => {
  const suite = await loadSuite();
  const broken: EvalSuite = {
    ...suite,
    cases: suite.cases.map((testCase) =>
      testCase.case_id === 'ST-01'
        ? {
            ...testCase,
            assertions: testCase.assertions.map((assertion) =>
              assertion.assertion_id === 'result'
                ? { ...assertion, expected: { source: 'knowledge_search', field: 'result_status', value: 'not_found' } }
                : assertion,
            ),
          }
        : testCase,
    ),
  };
  const result = await runFixture(broken);
  const byId = new Map(result.cases.map((item) => [item.caseId, item]));
  assert.equal(byId.get('ST-01')?.passed, false);
  assert.equal(byId.get('ST-02')?.passed, true);
  assert.equal(byId.get('ST-03')?.passed, true);
  const failure = byId.get('ST-01')?.evaluation.blocking.find((outcome) => !outcome.passed);
  assert.equal(failure?.type, 'evidence_field_equals');
});

void test('live mode without DEEPSEEK_API_KEY refuses to run (NO SILENT FALLBACK)', async () => {
  let databaseTouched = false;
  await assert.rejects(
    runRegressionSuite({
      suite: await loadSuite(),
      mode: 'live',
      environment: {},
      withDatabase: async () => {
        databaseTouched = true;
        throw new Error('must not be called');
      },
    }),
    /DEEPSEEK_API_KEY.*NO SILENT FALLBACK/,
  );
  assert.equal(databaseTouched, false);
});

void test('report rendering covers all required sections', async () => {
  const result = await runFixture();
  const markdown = renderMarkdown(result);
  for (const section of ['通过率', '证据绑定校验', '无根据断言抽查标记', '格式失败率', '追问轮数', '失败原因分布', 'Usage / 成本']) {
    assert.ok(markdown.includes(section), `missing section ${section}`);
  }
  assert.ok(markdown.includes('未知'), 'usage must be reported as 未知 for mock runs');
  assert.ok(markdown.includes('ST-01'));

  const lines = renderJsonl(result).trim().split('\n');
  assert.equal(lines.length, result.cases.length + 1);
  const header = JSON.parse(lines[0]);
  assert.equal(header.record, 'suite');
  assert.equal(header.mode, 'selftest');
  for (const line of lines.slice(1)) {
    const record = JSON.parse(line);
    assert.equal(record.record, 'case');
    assert.ok(record.case_id);
    assert.ok(Array.isArray(record.turns));
    assert.ok(record.config_identity.configuration_version_id);
  }
});

void test('suite parsing rejects unsupported assertion types honestly', async () => {
  const suite = await loadSuite();
  assert.throws(
    () =>
      parseRegressionSuite({
        ...suite,
        cases: [
          {
            ...suite.cases[0],
            assertions: [{ assertion_id: 'x', type: 'llm_judge', blocking: true }],
          },
        ],
      }),
    /unsupported type llm_judge/,
  );
});
