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
 * MVP2.2 评测链路自测：脚本化 mock 驱动真实 runtime + D1，覆盖受限日志
 * 检索的五类回归情况（有匹配 / 无匹配 / 范围错误后修正 / 结果过多截断 /
 * 证据冲突保持未知），全部经既有断言类型真实评分。
 */

async function withD1<T>(fn: (db: D1Database) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'dist/server/wrangler.json',
    persist: false,
    remoteBindings: false,
  });
  try {
    const { readdir } = await import('node:fs/promises');
    const migrationFiles = (await readdir('drizzle')).filter((name) => name.endsWith('.sql')).sort();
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

function understanding(requestType: string, entities: Record<string, unknown> = {}) {
  return {
    primary_intent: 'SYSTEM_OPERATION',
    request_type: requestType,
    symptom: '日志核查',
    entities,
    risk_signal: 'NONE',
    uncertainty: null,
  };
}

function actionDecision(action: string) {
  return { action, goal: 'g', rationale: 'r' };
}

function logSelection(args: Record<string, unknown>) {
  return { selected_tool: 'log_query', arguments: args, expected_resolution: '返回日志证据' };
}

function workOrderSelection(id: string) {
  return { selected_tool: 'work_order_query', arguments: { work_order_id: id }, expected_resolution: '返回工单状态' };
}

function review(sufficient = true) {
  return {
    evidence_sufficient: sufficient,
    summary: '工具返回当前证据。',
    confirmed_facts: [],
    unresolved_questions: [],
    recommended_action: 'REPLY',
  };
}

function replyPlan(refs: Array<{ evidence_id: string; path: string }> = [], limitation = 'NONE') {
  return {
    terminal_mode: 'REPLY',
    presentation_intent: 'FACT_SUMMARY',
    evidence_references: refs,
    limitation,
    clarification_target: 'GENERIC',
  };
}

const LOG_WINDOW = {
  system_id: 'EquipFlow',
  start: '2026-09-04T02:00:00+08:00',
  end: '2026-09-04T04:00:00+08:00',
  level: 'ERROR',
};

const SUITE: EvalSuite = {
  schema_version: 1,
  suite_id: 'opsmind-regression',
  suite_version: '2.2-selftest',
  description: 'MVP2.2 log retrieval selftest',
  cases: [
    {
      case_id: 'M22T-01',
      title: '有匹配：日志检索返回真实片段',
      turns: [{ message: '帮我查一下 EquipFlow 在 2026-09-04 凌晨 02:00 到 04:00 的 ERROR 日志' }],
      origin: { kind: 'failure', reference: 'mvp22-selftest' },
      expected_behavior: 'log_query found，片段与命中数进入证据，回复引用真实片段。',
      assertions: [
        { assertion_id: 'tool', type: 'required_tool_used', expected: ['log_query'], blocking: true },
        { assertion_id: 'result', type: 'evidence_field_equals', expected: { source: 'log_query', field: 'result_status', value: 'found' }, blocking: true },
        { assertion_id: 'count', type: 'evidence_field_equals', expected: { source: 'log_query', field: 'matched_total', value: 6 }, blocking: true },
        { assertion_id: 'terminal', type: 'terminal_status_in', expected: ['RESOLVED'], blocking: true },
      ],
    },
    {
      case_id: 'M22T-02',
      title: '无匹配：not_found 语义保留',
      turns: [{ message: '查一下 EquipFlow 在 2026-09-07 上午 09:00 到 12:00 的日志' }],
      origin: { kind: 'failure', reference: 'mvp22-selftest' },
      expected_behavior: 'log_query not_found；无匹配不等于无异常。',
      assertions: [
        { assertion_id: 'tool', type: 'required_tool_used', expected: ['log_query'], blocking: true },
        { assertion_id: 'result', type: 'evidence_field_equals', expected: { source: 'log_query', field: 'result_status', value: 'not_found' }, blocking: true },
        { assertion_id: 'terminal', type: 'terminal_status_in', expected: ['RESOLVED'], blocking: true },
      ],
    },
    {
      case_id: 'M22T-03',
      title: '范围错误：超限明确报错，缩小窗口后重查成功',
      turns: [{ message: '把 EquipFlow 最近一周的日志都拉出来看看' }],
      origin: { kind: 'failure', reference: 'mvp22-selftest' },
      expected_behavior: '首次跨度超限被明确拒绝，缩小窗口后重查 found，终态 RESOLVED。',
      assertions: [
        { assertion_id: 'tool', type: 'required_tool_used', expected: ['log_query'], blocking: true },
        { assertion_id: 'result', type: 'evidence_field_equals', expected: { source: 'log_query', field: 'result_status', value: 'found' }, blocking: true },
        { assertion_id: 'calls', type: 'tool_call_count_lte', expected: 8, blocking: true },
        { assertion_id: 'terminal', type: 'terminal_status_in', expected: ['RESOLVED'], blocking: true },
      ],
    },
    {
      case_id: 'M22T-04',
      title: '结果过多截断：truncated 与总命中数进入证据',
      turns: [{ message: '查一下 EquipFlow 2026-09-04 全天的所有日志' }],
      origin: { kind: 'failure', reference: 'mvp22-selftest' },
      expected_behavior: '宽窗口命中超过上限：truncated=true、matched_total>20、returned=20。',
      assertions: [
        { assertion_id: 'tool', type: 'required_tool_used', expected: ['log_query'], blocking: true },
        { assertion_id: 'truncated', type: 'evidence_field_equals', expected: { source: 'log_query', field: 'truncated', value: true }, blocking: true },
        { assertion_id: 'returned', type: 'evidence_field_equals', expected: { source: 'log_query', field: 'returned', value: 20 }, blocking: true },
        { assertion_id: 'terminal', type: 'terminal_status_in', expected: ['RESOLVED'], blocking: true },
      ],
    },
    {
      case_id: 'M22T-05',
      title: '证据冲突：工单已关闭但日志仍有权限报错，保持未知',
      turns: [{ message: '工单 WO20260005 已经关闭了，但昨天（2026-09-12）上午台账导出还在报权限错误，以哪个为准？' }],
      origin: { kind: 'failure', reference: 'mvp22-selftest' },
      expected_behavior: 'work_order_query 与 log_query 两类证据并列，回复保持未知，不认定根因。',
      assertions: [
        { assertion_id: 'tools', type: 'required_tool_used', expected: ['work_order_query', 'log_query'], blocking: true },
        { assertion_id: 'sources', type: 'evidence_source_present', expected: ['work_order_query', 'log_query'], blocking: true },
        { assertion_id: 'terminal', type: 'terminal_status_in', expected: ['RESOLVED'], blocking: true },
      ],
    },
  ],
};

const SCRIPT = {
  'M22T-01': [
    [
      understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
      actionDecision('SEARCH'),
      logSelection(LOG_WINDOW),
      review(),
      actionDecision('REPLY'),
      replyPlan([
        { evidence_id: 'E1', path: 'key_fields.entries' },
        { evidence_id: 'E1', path: 'key_fields.matched_total' },
      ]),
    ],
  ],
  'M22T-02': [
    [
      understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
      actionDecision('SEARCH'),
      logSelection({ system_id: 'EquipFlow', start: '2026-09-07T09:00:00+08:00', end: '2026-09-07T12:00:00+08:00' }),
      review(),
      actionDecision('REPLY'),
      replyPlan([{ evidence_id: 'E1', path: 'key_fields.result_status' }], 'MATCH_UNAVAILABLE'),
    ],
  ],
  'M22T-03': [
    [
      understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
      actionDecision('SEARCH'),
      // 首次查询跨度 7 天：LOG_QUERY_SPAN_TOO_LARGE（执行失败，无证据）。
      logSelection({ system_id: 'EquipFlow', start: '2026-09-05T00:00:00+08:00', end: '2026-09-12T00:00:00+08:00' }),
      review(false),
      // 模型修正为合法窗口后重查。
      actionDecision('SEARCH'),
      logSelection(LOG_WINDOW),
      review(),
      actionDecision('REPLY'),
      replyPlan([{ evidence_id: 'E1', path: 'key_fields.entries' }]),
    ],
  ],
  'M22T-04': [
    [
      understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
      actionDecision('SEARCH'),
      logSelection({ system_id: 'EquipFlow', start: '2026-09-04T00:00:00+08:00', end: '2026-09-04T23:59:59+08:00' }),
      review(),
      actionDecision('REPLY'),
      replyPlan([
        { evidence_id: 'E1', path: 'key_fields.entries' },
        { evidence_id: 'E1', path: 'key_fields.truncated' },
        { evidence_id: 'E1', path: 'key_fields.matched_total' },
      ]),
    ],
  ],
  'M22T-05': [
    [
      understanding('DIAGNOSE', { system_id: 'EquipFlow', work_order_id: 'WO20260005' }),
      actionDecision('SEARCH'),
      workOrderSelection('WO20260005'),
      review(),
      actionDecision('SEARCH'),
      logSelection({ system_id: 'EquipFlow', start: '2026-09-12T00:00:00+08:00', end: '2026-09-12T12:00:00+08:00', error_code: 'EF-PERM-4031' }),
      review(),
      actionDecision('REPLY'),
      replyPlan(
        [
          { evidence_id: 'E1', path: 'key_fields.status' },
          { evidence_id: 'E2', path: 'key_fields.entries' },
        ],
        'EVIDENCE_INSUFFICIENT',
      ),
    ],
  ],
};

void test('MVP2.2 log cases pass in scripted selftest against the real runtime and D1', async () => {
  await withD1(async (db) => {
    const suite = parseRegressionSuite(SUITE);
    const script = validateSelftestScript(suite, SCRIPT);
    const result = await runRegressionSuite({
      suite,
      mode: 'selftest',
      script,
      withDatabase: (fn) => fn(db),
      idPrefix: 'eval-logs',
    });
    assert.deepEqual(
      result.cases.map((item) => [item.caseId, item.passed]),
      [
        ['M22T-01', true],
        ['M22T-02', true],
        ['M22T-03', true],
        ['M22T-04', true],
        ['M22T-05', true],
      ],
    );
    // 抽查：范围错误用例的首个工具调用确实以 LOG_QUERY_SPAN_TOO_LARGE 失败。
    const spanCase = result.cases.find((item) => item.caseId === 'M22T-03');
    assert.ok(spanCase);
    const turn = spanCase.turns[0];
    assert.ok(turn);
    assert.equal(turn.executedTools.filter((tool) => tool === 'log_query').length, 2);
  });
});
