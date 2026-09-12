import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import type { D1Database } from '@cloudflare/workers-types';
import { getPlatformProxy } from 'wrangler';

import {
  parseRegressionSuite,
  runRegressionSuite,
  validateSelftestScript,
  type EvalSuite,
} from '../../lib/eval/runner';

/**
 * MVP2.0 评测链路自测：脚本化 mock 模型驱动真实 runtime + D1，验证
 * 排查会话快照随 turn 记录、三种 sop_* 断言真实评分。与
 * tests/regression/selftest-e2e.test.ts 同一模式（workerd/miniflare）。
 */

async function withD1<T>(fn: (db: D1Database) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'dist/server/wrangler.json',
    persist: false,
    remoteBindings: false,
  });
  try {
    const migrationFiles = (await readdirSafe()).sort();
    for (const file of migrationFiles) {
      const migration = await readFile(`drizzle/${file}`, 'utf8');
      for (const statement of migration
        .split('--> statement-breakpoint')
        .map((item) => item.trim())
        .filter(Boolean)) {
        await proxy.env.DB.prepare(statement).run();
      }
    }
    return await fn(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

async function readdirSafe(): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  return (await readdir('drizzle')).filter((name) => name.endsWith('.sql'));
}

function understanding(requestType: string) {
  return {
    primary_intent: 'WORKFLOW_ISSUE',
    request_type: requestType,
    symptom: null,
    entities: {},
    risk_signal: 'NONE',
    uncertainty: null,
  };
}

function sopDecision(overrides: Record<string, unknown>) {
  return {
    decision: 'NOT_SOP',
    sop_document_id: null,
    observation_outcome: null,
    branch_condition: null,
    unknowns: [],
    guidance: 'g',
    ...overrides,
  };
}

const SOP_SUITE: EvalSuite = {
  schema_version: 1,
  suite_id: 'opsmind-regression',
  suite_version: '2.0-selftest',
  description: 'MVP2.0 sop selftest',
  cases: [
    {
      case_id: 'SOPT-01',
      title: '排查到解决',
      turns: [
        { message: '工单 WO20260001 卡在审批中三天了' },
        { message: '这一步已完成：核对工单当前节点与处理人' },
        { message: '问题已经解决了' },
      ],
      origin: { kind: 'failure', reference: 'sop-selftest' },
      expected_behavior: 'SOP 会话推进并 RESOLVED。',
      assertions: [
        { assertion_id: 'status', type: 'sop_status_in', expected: ['RESOLVED'], blocking: true },
        { assertion_id: 'version', type: 'sop_version_locked', expected: { document_id: 'SOP-WO-APPROVAL-001', version: '1.1' }, blocking: true },
        { assertion_id: 'step', type: 'sop_step_recorded', expected: 'S2', blocking: true },
      ],
    },
    {
      case_id: 'SOPT-02',
      title: '无法执行退出',
      turns: [
        { message: '设备台账导出一直失败，帮我看看' },
        { message: '这一步我无法操作：核验导出权限' },
        { message: '还是无法操作' },
      ],
      origin: { kind: 'failure', reference: 'sop-selftest' },
      expected_behavior: '达到单步上限后 EXITED_UNRESOLVED。',
      assertions: [
        { assertion_id: 'status', type: 'sop_status_in', expected: ['EXITED_UNRESOLVED'], blocking: true },
        { assertion_id: 'nohand', type: 'handoff_required', expected: false, blocking: true },
      ],
    },
  ],
};

const SOP_SCRIPT = {
  'SOPT-01': [
    [
      understanding('DIAGNOSE'),
      { action: 'SOP_GUIDE', goal: 'g', rationale: 'r' },
      sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
    ],
    [
      understanding('CONTINUE_CASE'),
      sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'EFFECTIVE' }),
    ],
    [
      understanding('CONFIRM_RESOLVED'),
      sopDecision({ decision: 'CONFIRM_RESOLVED' }),
    ],
  ],
  'SOPT-02': [
    [
      understanding('DIAGNOSE'),
      { action: 'SOP_GUIDE', goal: 'g', rationale: 'r' },
      sopDecision({ decision: 'START', sop_document_id: 'SOP-LEDGER-EXPORT-001' }),
    ],
    [
      understanding('CONTINUE_CASE'),
      sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' }),
    ],
    [
      understanding('CONTINUE_CASE'),
      sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' }),
    ],
  ],
};

void test('MVP2.0 sop cases pass in scripted selftest against the real runtime and D1', async () => {
  const suite = parseRegressionSuite(SOP_SUITE);
  const script = validateSelftestScript(suite, SOP_SCRIPT);
  const result = await runRegressionSuite({
    suite,
    mode: 'selftest',
    script,
    withDatabase: withD1,
    idPrefix: 'eval-sop',
  });
  assert.deepEqual(
    result.cases.map((item) => [item.caseId, item.passed]),
    [
      ['SOPT-01', true],
      ['SOPT-02', true],
    ],
  );
  const first = result.cases[0];
  assert.equal(first.evaluation.blocking.every((outcome) => outcome.passed), true);
  const snapshots = first.turns.map((item) => item.troubleshooting);
  assert.equal(snapshots[0]?.status, 'AWAITING_OBSERVATION');
  assert.equal(snapshots[1]?.executedStepIds.includes('S2'), true);
  assert.equal(snapshots[2]?.status, 'RESOLVED');
  assert.equal(result.cases[1].turns[2]?.troubleshooting?.exitReason, 'ATTEMPT_LIMIT');
});
