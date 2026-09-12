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
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';

/**
 * MVP2.1 评测链路自测：脚本化 mock 驱动真实 runtime + D1，验证
 * handoff_document_present / handoff_sections_present / handoff_fact_source_valid
 * 三种新断言真实评分；M21T-03 在交接生成后走真实 D1 补充通道，再继续
 * 对话验证材料随会话保留且带用户补充。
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
    primary_intent: 'ACCESS_ISSUE',
    request_type: requestType,
    symptom: '设备台账导出失败',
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

function actionDecision(action: string) {
  return { action, goal: 'g', rationale: 'r' };
}

function handoffSummary(overrides: Record<string, unknown> = {}) {
  return {
    problem_description: '设备台账导出失败：账号缺少 EQUIPMENT_LEDGER_VIEW 权限。',
    impact_objects: ['U10023', 'EquipFlow'],
    confirmed_facts: [
      { statement: '账号 U10023 缺少 EQUIPMENT_LEDGER_VIEW 权限。', evidence_id: 'E1', source: 'SYSTEM' },
      { statement: '用户表示已提交权限申请。', evidence_id: null, source: 'USER' },
    ],
    unknowns: ['权限申请审批进度未知。'],
    suggested_next_steps: ['主管审批通过后重试导出。'],
    ...overrides,
  };
}

const CONTINUE_REPLY = {
  terminal_mode: 'REPLY',
  presentation_intent: 'FACT_SUMMARY',
  evidence_references: [],
  limitation: 'EVIDENCE_INSUFFICIENT',
  clarification_target: 'GENERIC',
};

const EXIT_TURNS = [
  { message: '设备台账导出一直失败，帮我看看' },
  { message: '这一步我无法操作：核验导出权限' },
  { message: '还是无法操作' },
];

const EXIT_SCRIPT = [
  [understanding('DIAGNOSE'), actionDecision('SOP_GUIDE'), sopDecision({ decision: 'START', sop_document_id: 'SOP-LEDGER-EXPORT-001' })],
  [understanding('CONTINUE_CASE'), sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' })],
  [understanding('CONTINUE_CASE'), sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' })],
];

const SUITE: EvalSuite = {
  schema_version: 1,
  suite_id: 'opsmind-regression',
  suite_version: '2.1-selftest',
  description: 'MVP2.1 handoff selftest',
  cases: [
    {
      case_id: 'M21T-01',
      title: '排查上限退出 → 生成交接材料',
      turns: [...EXIT_TURNS, { message: '生成交接单' }],
      origin: { kind: 'failure', reference: 'mvp21-selftest' },
      expected_behavior: 'EXITED_UNRESOLVED 后生成交接材料，TRANSFERRED，材料带来源装订。',
      assertions: [
        { assertion_id: 'sop', type: 'sop_status_in', expected: ['EXITED_UNRESOLVED'], blocking: true },
        { assertion_id: 'doc', type: 'handoff_document_present', expected: true, blocking: true },
        { assertion_id: 'sections', type: 'handoff_sections_present', expected: ['problem_description', 'steps_taken', 'unknowns', 'suggested_next_steps'], blocking: true },
        { assertion_id: 'sources', type: 'handoff_fact_source_valid', expected: true, blocking: true },
        { assertion_id: 'terminal', type: 'terminal_status_in', expected: ['TRANSFERRED'], blocking: true },
      ],
    },
    {
      case_id: 'M21T-02',
      title: '排查进行中主动转人工（退出后生成交接）',
      turns: [
        { message: '工单 WO20260001 卡在审批中三天了' },
        { message: '这个问题我处理不了，转给值班同事吧' },
        { message: '生成交接单' },
      ],
      origin: { kind: 'failure', reference: 'mvp21-selftest' },
      expected_behavior: 'SOP 会话 USER_EXIT 退出，随后生成交接材料且步骤记录保留。',
      assertions: [
        { assertion_id: 'doc', type: 'handoff_document_present', expected: true, blocking: true },
        { assertion_id: 'step', type: 'sop_step_recorded', expected: 'S1', blocking: true },
        { assertion_id: 'sections', type: 'handoff_sections_present', expected: ['problem_description', 'steps_taken'], blocking: true },
        { assertion_id: 'terminal', type: 'terminal_status_in', expected: ['TRANSFERRED'], blocking: true },
      ],
    },
    {
      case_id: 'M21T-03',
      title: '生成交接材料（后续补充在同库继续验证）',
      turns: [...EXIT_TURNS, { message: '生成交接单' }],
      origin: { kind: 'failure', reference: 'mvp21-selftest' },
      expected_behavior: '交接材料生成并持久化，随后可经补充通道修订并随会话保留。',
      assertions: [
        { assertion_id: 'doc', type: 'handoff_document_present', expected: true, blocking: true },
        { assertion_id: 'sections', type: 'handoff_sections_present', expected: ['problem_description', 'steps_taken'], blocking: true },
      ],
    },
  ],
};

const SCRIPT = {
  'M21T-01': [
    ...EXIT_SCRIPT,
    [understanding('CONTINUE_CASE'), actionDecision('TRANSFER_HUMAN'), handoffSummary()],
  ],
  'M21T-02': [
    [understanding('DIAGNOSE'), actionDecision('SOP_GUIDE'), sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' })],
    [understanding('CONTINUE_CASE'), sopDecision({ decision: 'EXIT_UNRESOLVED', unknowns: ['需要人工接手处理'] })],
    [understanding('CONTINUE_CASE'), actionDecision('TRANSFER_HUMAN'), handoffSummary({ impact_objects: ['WO20260001'] })],
  ],
  'M21T-03': [
    ...EXIT_SCRIPT,
    [understanding('CONTINUE_CASE'), actionDecision('TRANSFER_HUMAN'), handoffSummary()],
  ],
};

void test('MVP2.1 handoff cases pass in scripted selftest against the real runtime and D1', async () => {
  await withD1(async (db) => {
    const suite = parseRegressionSuite(SUITE);
    const script = validateSelftestScript(suite, SCRIPT);
    const result = await runRegressionSuite({
      suite,
      mode: 'selftest',
      script,
      // 复用外层 D1 连接，补充链路直接作用在同一数据库上。
      withDatabase: (fn) => fn(db),
      idPrefix: 'eval-handoff',
    });
    assert.deepEqual(
      result.cases.map((item) => [item.caseId, item.passed]),
      [
        ['M21T-01', true],
        ['M21T-02', true],
        ['M21T-03', true],
      ],
    );
    const first = result.cases[0];
    assert.equal(first.turns[3]?.handoffDocument?.status, 'GENERATED');
    assert.equal(first.turns[3]?.handoffDocument?.stepsTaken.length, 1);

    // 补充链路：同一 D1 库上经真实仓库通道写入用户补充，再继续对话一轮。
    const conversations = new D1ConversationRepository(db);
    const threadId = 'eval-handoff-M21T-03-thread';
    const updated = await conversations.updateHandoffSupplement({
      threadId,
      userId: 'regression-runner',
      fields: {
        impactScope: '华东区全部门店',
        contact: '值班电话 8000',
        expectedBy: '今天 18:00 前',
        notes: '报错截图已发值班群。',
      },
    });
    assert.equal(updated.userSupplement?.impactScope, '华东区全部门店');

    // 续跑一轮（runId 需与首轮不同，避开 runner 的固定命名）：材料应随
    // checkpoint 恢复，并携带用户补充；补充不得污染系统摘要。
    const { ModelGateway: Gateway, defaultRoutes: routes } = await import('../../lib/agent/model');
    const { executeChat } = await import('../../lib/server/runtime');
    const { D1RunRepository } = await import('../../lib/server/persistence/runs');
    const { MockModelProvider } = await import('../../lib/agent/model');
    const { ToolRegistry, defaultToolRegistrations } = await import('../../lib/agent/tools');
    const provider = new MockModelProvider([
      understanding('CONTINUE_CASE'),
      actionDecision('REPLY'),
      CONTINUE_REPLY,
    ]);
    const routeMap = routes('deepseek-v4-pro');
    routeMap.CHEAP = { provider: 'mock', model: 'mock-model' };
    routeMap.STRONG = routeMap.CHEAP;
    routeMap.FALLBACK = routeMap.CHEAP;
    const followupRuntime = {
      gateway: new Gateway({ routes: routeMap, providers: { mock: provider } }),
      toolRegistry: new ToolRegistry(defaultToolRegistrations()),
      repositories: {
        conversations: new D1ConversationRepository(db),
        runs: new D1RunRepository(db),
      },
      environment: {},
    };
    await executeChat(
      followupRuntime,
      { userId: 'regression-runner', email: 'regression-runner@example.invalid', displayName: 'Regression runner' },
      { message: '补充一下：影响范围是华东区全部门店', threadId, runId: null, sourceContext: { channel: 'eval' } },
      'eval-handoff-fu-req-1',
      'eval-handoff-fu-run-1',
      threadId,
    );
    const followupRun = await new D1RunRepository(db).getRun({ runId: 'eval-handoff-fu-run-1', userId: 'regression-runner' });
    const carried = followupRun?.handoff?.document;
    assert.ok(carried, 'handoff document must survive subsequent runs');
    assert.equal(carried.userSupplement?.impactScope, '华东区全部门店');
    assert.equal(carried.userSupplement?.contact, '值班电话 8000');
    // 用户补充不升级为系统证据：事实条数与补充前一致。
    assert.equal(carried.confirmedFacts.length, 2);
    assert.equal(carried.problemDescription, '设备台账导出失败：账号缺少 EQUIPMENT_LEDGER_VIEW 权限。');
  });
});
