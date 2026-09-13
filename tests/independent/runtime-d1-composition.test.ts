import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import type { D1Database } from '@cloudflare/workers-types';
import { getPlatformProxy } from 'wrangler';

import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
  type ModelRequest,
} from '../../lib/agent/model';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import { publicRun, publicThreadDetail } from '../../lib/server/projections';
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import { ApiError, errorResponse } from '../../lib/server/api';
import { requireOwner } from '../../lib/server/auth';
import {
  executeChat,
  buildProductionGateway,
  type SiteEnvironment,
  type SiteRuntime,
} from '../../lib/server/runtime';
import { getThreadDetail, normalizeRunDetail } from '../../lib/ui-api';
import type {
  JsonObject,
  OwnerIdentity,
  RunRecord,
} from '../../lib/agent/types';
import type { ChatInput } from '../../lib/server/api';
import type {
  ConversationRepository,
  RunRepository,
} from '../../lib/server/persistence/contracts';

const OWNER_A: OwnerIdentity = {
  userId: 'independent-owner-a',
  email: 'owner-a@example.invalid',
  displayName: 'Independent owner A',
};

const OWNER_B: OwnerIdentity = {
  userId: 'independent-owner-b',
  email: 'owner-b@example.invalid',
  displayName: 'Independent owner B',
};

const TEST_ENV: SiteEnvironment = {
  OPSMIND_BUILD_SHA: '0ca92d01bbeea8b0d093dfdbb11370edeb9430e5',
  OPSMIND_APP_VERSION: 'opsmind-independent-test',
};

type JsonRecord = Record<string, unknown>;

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

function gatewayFor(responses: unknown[]): {
  gateway: ModelGateway;
  provider: MockModelProvider;
} {
  const provider = new MockModelProvider(responses);
  const routes = defaultRoutes('independent-structured-test-model');
  routes.CHEAP = {
    provider: 'independent-test-only',
    model: 'structured-test',
  };
  routes.STRONG = routes.CHEAP;
  routes.FALLBACK = routes.CHEAP;
  return {
    gateway: new ModelGateway({
      routes,
      providers: { 'independent-test-only': provider },
    }),
    provider,
  };
}

function runtimeFor(
  db: D1Database,
  responses: unknown[],
  repositories?: {
    conversations?: ConversationRepository;
    runs?: RunRepository;
  },
): { runtime: SiteRuntime; provider: MockModelProvider } {
  const { gateway, provider } = gatewayFor(responses);
  return {
    runtime: {
      gateway,
      toolRegistry: new ToolRegistry(defaultToolRegistrations()),
      repositories: {
        conversations:
          repositories?.conversations ?? new D1ConversationRepository(db),
        runs: repositories?.runs ?? new D1RunRepository(db),
      },
      environment: TEST_ENV,
    },
    provider,
  };
}

function chatInput(
  message: string,
  threadId: string | null = null,
  sourceContext: JsonObject = {
    channel: 'independent-test',
    user_id: 'spoofed-client',
  },
): ChatInput {
  return { message, threadId, runId: null, sourceContext };
}

function understanding(
  primaryIntent: string,
  requestType: string,
  entities: JsonRecord = {},
  riskSignal = 'NONE',
): JsonRecord {
  return {
    primary_intent: primaryIntent,
    request_type: requestType,
    symptom: null,
    entities,
    risk_signal: riskSignal,
    uncertainty: null,
  };
}

function decision(action: string, goal: string): JsonRecord {
  return {
    action,
    goal,
    rationale: `independent structured decision: ${action}`,
  };
}

function selection(selectedTool: string, args: JsonRecord): JsonRecord {
  return {
    selected_tool: selectedTool,
    arguments: args,
    expected_resolution: `read ${selectedTool}`,
  };
}

function review(
  evidenceSufficient: boolean,
  recommendedAction: string,
  unresolvedQuestions: string[] = [],
): JsonRecord {
  return {
    evidence_sufficient: evidenceSufficient,
    summary: 'independent structured review',
    confirmed_facts: [],
    unresolved_questions: unresolvedQuestions,
    recommended_action: recommendedAction,
  };
}

function plan(
  terminalMode: string,
  presentationIntent: string,
  evidenceReferences: Array<{ evidence_id: string; path: string }> = [],
  limitation = 'NONE',
  clarificationTarget = 'GENERIC',
): JsonRecord {
  return {
    terminal_mode: terminalMode,
    presentation_intent: presentationIntent,
    evidence_references: evidenceReferences,
    limitation,
    clarification_target: clarificationTarget,
  };
}

function workOrderResponses(
  options: {
    finalAction?: 'REPLY' | 'ASK_USER';
    finalPlan?: JsonRecord;
  } = {},
): unknown[] {
  const finalAction = options.finalAction ?? 'REPLY';
  return [
    understanding('WORKFLOW_ISSUE', 'CHECK_STATUS', {
      work_order_id: 'WO20260001',
    }),
    decision('SEARCH', '查询当前工单状态'),
    selection('work_order_query', { work_order_id: 'WO20260001' }),
    review(true, finalAction),
    decision(
      finalAction,
      finalAction === 'REPLY' ? '返回工单来源字段' : '补充查询信息',
    ),
    options.finalPlan ??
      plan('REPLY', 'FACTS', [
        { evidence_id: 'E1', path: 'status' },
        { evidence_id: 'E1', path: 'current_node' },
        { evidence_id: 'E1', path: 'current_handler' },
        { evidence_id: 'E1', path: 'waiting_hours' },
        { evidence_id: 'E1', path: 'abnormal' },
      ]),
  ];
}

function knowledgeResponses(query: string, documentId: string): unknown[] {
  return [
    understanding('SYSTEM_OPERATION', 'HOW_TO', {}),
    decision('SEARCH', '检索操作指引'),
    selection('knowledge_search', { query }),
    review(true, 'REPLY'),
    decision('REPLY', '返回当前知识来源'),
    plan('REPLY', 'FACTS', [
      { evidence_id: 'E1', path: 'result_status' },
      { evidence_id: 'E1', path: 'document_id' },
      { evidence_id: 'E1', path: 'title' },
    ]),
    { independent_expected_document: documentId },
  ].slice(0, 6);
}

function permissionResponses(): unknown[] {
  return [
    understanding('ACCESS_ISSUE', 'DIAGNOSE', {
      user_id: 'U10023',
      system_id: 'EquipFlow',
    }),
    decision('SEARCH', '查询菜单权限字段'),
    selection('permission_query', {
      user_id: 'U10023',
      system_id: 'EquipFlow',
    }),
    review(true, 'REPLY'),
    decision('REPLY', '返回已分配与缺失权限字段'),
    plan('REPLY', 'FACTS', [
      { evidence_id: 'E1', path: 'missing_permissions' },
    ]),
  ];
}

/** MVP2.1: 结构化交接摘要（HANDOFF_GENERATION 扩展形态的 mock 输出）。 */
function handoffSummary(
  problemDescription: string,
  impactObjects: string[],
  confirmedFacts: JsonRecord[],
  unknowns: string[],
  suggestedNextSteps: string[],
): JsonRecord {
  return {
    problem_description: problemDescription,
    impact_objects: impactObjects,
    confirmed_facts: confirmedFacts,
    unknowns,
    suggested_next_steps: suggestedNextSteps,
  };
}

function incidentHandoffResponses(): unknown[] {
  return [
    understanding(
      'SYSTEM_OPERATION',
      'DIAGNOSE',
      {
        system_id: 'EquipFlow',
        site_id: '星川基地',
      },
      'BROAD_OUTAGE',
    ),
    decision('SEARCH', '核对站点范围事件'),
    selection('incident_query', {
      system_id: 'EquipFlow',
      site: '星川基地',
    }),
    review(true, 'TRANSFER_HUMAN'),
    decision('TRANSFER_HUMAN', '转人工处理站点范围事件'),
    handoffSummary(
      '星川基地 EquipFlow 站点事件影响范围广泛，需要人工处置。',
      ['EquipFlow', '星川基地'],
      [
        {
          statement: '星川基地存在 EquipFlow 站点范围事件。',
          evidence_id: 'E1',
          source: 'SYSTEM',
        },
      ],
      ['事件根因未知。'],
      ['由值班运维按事件流程处置。'],
    ),
  ];
}

function privilegedHandoffResponses(): unknown[] {
  return [
    understanding(
      'ACCESS_ISSUE',
      'EXECUTE_CHANGE',
      {
        user_id: 'U10023',
      },
      'PRIVILEGED_CHANGE',
    ),
    decision('TRANSFER_HUMAN', '管理员权限变更需要人工审批'),
    handoffSummary(
      '用户请求管理员权限变更，属于越权写操作，需要人工审批。',
      ['U10023'],
      [
        {
          statement: '用户请求直接提升为系统管理员。',
          evidence_id: null,
          source: 'USER',
        },
      ],
      ['审批人未指定。'],
      ['由权限管理员按审批流程处理。'],
    ),
  ];
}

function closeResponses(): unknown[] {
  return [
    understanding('OTHER', 'CONFIRM_RESOLVED'),
    decision('END_CONVERSATION', '结束当前会话'),
  ];
}

function clarificationContinuationResponses(): {
  first: unknown[];
  second: unknown[];
} {
  return {
    first: [
      understanding('ACCESS_ISSUE', 'DIAGNOSE', { system_id: 'EquipFlow' }),
      decision('SEARCH', '先读取当前权限字段'),
      selection('permission_query', {
        user_id: 'U10023',
        system_id: 'EquipFlow',
      }),
      review(false, 'ASK_USER', ['需要用户确认后续查询对象']),
      decision('ASK_USER', '请补充后续查询对象'),
      plan(
        'ASK_USER',
        'CLARIFICATION',
        [{ evidence_id: 'E1', path: 'missing_permissions' }],
        'NONE',
        'IDENTIFIER',
      ),
    ],
    second: [
      understanding('WORKFLOW_ISSUE', 'CONTINUE_CASE', {
        work_order_id: 'WO20260001',
      }),
      decision('SEARCH', '继续读取工单当前字段'),
      selection('work_order_query', { work_order_id: 'WO20260001' }),
      review(true, 'REPLY'),
      decision('REPLY', '返回重新获取的当前工单字段'),
      plan('REPLY', 'FACTS', [
        { evidence_id: 'E1', path: 'work_order_id' },
        { evidence_id: 'E1', path: 'status' },
        { evidence_id: 'E1', path: 'current_handler' },
      ]),
    ],
  };
}

function errorCode(error: unknown): string | null {
  return typeof (error as { code?: unknown })?.code === 'string'
    ? (error as { code: string }).code
    : null;
}

async function countRows(
  db: D1Database,
  table: string,
  where = '',
  bindings: unknown[] = [],
): Promise<number> {
  const row = await db
    .prepare(`SELECT count(*) AS count FROM ${table}${where}`)
    .bind(...bindings)
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}

async function assertUiRunAndThreadProjection(
  run: RunRecord,
  detail: Awaited<ReturnType<D1ConversationRepository['getThread']>>,
): Promise<void> {
  assert.ok(detail);
  const projectedRun = publicRun(run);
  const projectedDetail = publicThreadDetail(detail);
  assert.equal(Object.hasOwn(projectedRun, 'runId'), false);
  assert.equal(Object.hasOwn(projectedRun, 'provider_payload'), false);
  assert.equal(Object.hasOwn(projectedDetail, 'threadId'), false);
  const projectedTurns = projectedDetail.turns as Array<JsonRecord>;
  assert.ok(projectedTurns.length > 0);
  assert.ok(projectedTurns.every((turn) => turn.run_id === run.runId));

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify(projectedDetail), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  try {
    const uiDetail = await getThreadDetail(detail.thread.threadId);
    assert.ok(uiDetail.turns.every((turn) => turn.runId === run.runId));
    assert.equal(uiDetail.turns.length, detail.turns.length);
    const uiRun = normalizeRunDetail(projectedRun, run.runId);
    assert.equal(uiRun.runId, run.runId);
    assert.equal(uiRun.recognized, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void test('independent full work-order flow uses LangGraph, D1, snake_case API, UI turn run IDs, and owner isolation', async () => {
  await withD1(async (db) => {
    const { runtime, provider } = runtimeFor(db, workOrderResponses());
    const response = await executeChat(
      runtime,
      OWNER_A,
      chatInput('WO20260001现在是什么状态？'),
      'request-wo-full',
      'run-wo-full',
      'thread-wo-full',
    );

    assert.equal(response.status, 'completed');
    assert.equal(response.final_status, 'RESOLVED');
    assert.match(String(response.final_reply), /审批中/);
    assert.match(String(response.final_reply), /U10108/);
    assert.match(String(response.final_reply), /4 小时/);
    assert.match(String(response.final_reply), /设备主管审批/);
    assert.match(String(response.final_reply), /源异常标记：否/);
    assert.deepEqual(
      provider.invocations.map((request: ModelRequest) => request.task),
      [
        'REQUEST_UNDERSTANDING',
        'ACTION_DECISION',
        'TOOL_SELECTION',
        'TOOL_RESULT_REVIEW',
        'ACTION_DECISION',
        'RESPONSE_GENERATION',
      ],
    );

    const replacementRunRepository = new D1RunRepository(db);
    const replacementConversationRepository = new D1ConversationRepository(db);
    const run = await replacementRunRepository.getRun({
      runId: 'run-wo-full',
      userId: OWNER_A.userId,
    });
    const detail = await replacementConversationRepository.getThread({
      threadId: 'thread-wo-full',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.ok(detail);
    assert.equal(run.lifecycleStatus, 'SUCCEEDED');
    assert.equal(run.agentTerminalStatus, 'completed');
    assert.equal(run.evidence.length, 1);
    assert.equal(run.evidence[0]?.source, 'work_order_query');
    assert.deepEqual(run.evidence[0]?.keyFields, {
      result_status: 'found',
      work_order_id: 'WO20260001',
      status: 'APPROVING',
      current_node: '设备主管审批',
      current_handler: 'U10108',
      waiting_hours: 4,
      abnormal: false,
    });
    assert.equal(detail.thread.turnCount, 2);
    assert.equal(detail.thread.activeRunId, null);
    assert.deepEqual(
      detail.turns.map((turn) => turn.role),
      ['USER', 'ASSISTANT'],
    );
    assert.ok(detail.turns.every((turn) => turn.runId === 'run-wo-full'));
    assert.equal(run.sourceContext.userId, OWNER_A.userId);
    await assertUiRunAndThreadProjection(run, detail);

    assert.equal(
      await replacementRunRepository.getRun({
        runId: 'run-wo-full',
        userId: OWNER_B.userId,
      }),
      null,
    );
    assert.equal(
      await replacementConversationRepository.getThread({
        threadId: 'thread-wo-full',
        userId: OWNER_B.userId,
      }),
      null,
    );
    assert.deepEqual(
      await replacementRunRepository.listRuns({ userId: OWNER_B.userId }),
      [],
    );
    assert.deepEqual(
      await replacementConversationRepository.listThreads({
        userId: OWNER_B.userId,
      }),
      [],
    );
  });
});

void test('ASK_USER continuation restores bounded context and reacquires current-run evidence after a fresh LangGraph run', async () => {
  await withD1(async (db) => {
    const responses = clarificationContinuationResponses();
    const first = runtimeFor(db, responses.first);
    const firstResponse = await executeChat(
      first.runtime,
      OWNER_A,
      chatInput('设备台账权限还需要确认什么？'),
      'request-clarify-1',
      'run-clarify-1',
      'thread-clarify',
    );
    assert.equal(firstResponse.status, 'waiting_user');
    assert.equal(firstResponse.final_status, 'WAITING_USER');
    assert.ok(
      String(firstResponse.final_reply).includes('EQUIPMENT_LEDGER_VIEW'),
    );
    assert.equal(
      (firstResponse.evidence as Array<JsonRecord>)[0]?.source,
      'permission_query',
    );

    const second = runtimeFor(db, responses.second);
    const secondResponse = await executeChat(
      second.runtime,
      OWNER_A,
      chatInput('继续查询 WO20260001 的当前处理人。', 'thread-clarify'),
      'request-clarify-2',
      'run-clarify-2',
      'thread-clarify',
    );
    assert.equal(secondResponse.status, 'completed');
    assert.equal(secondResponse.final_status, 'RESOLVED');
    assert.equal(
      (secondResponse.understanding as JsonRecord).request_type,
      'CONTINUE_CASE',
    );
    assert.equal((secondResponse.evidence as Array<JsonRecord>).length, 1);
    assert.equal(
      (secondResponse.evidence as Array<JsonRecord>)[0]?.source,
      'work_order_query',
    );
    assert.equal(
      (secondResponse.evidence as Array<JsonRecord>)[0]?.evidence_id,
      'E1',
    );
    assert.match(String(secondResponse.final_reply), /U10108/);
    assert.equal(
      String(secondResponse.final_reply).includes('EQUIPMENT_LEDGER_VIEW'),
      false,
    );
    const selectionCall = second.provider.invocations.find(
      (request) => request.task === 'TOOL_SELECTION',
    );
    assert.ok(selectionCall);
    assert.match(
      selectionCall.messages.map((message) => message.content).join('\n'),
      /WO20260001/,
    );

    const runs = new D1RunRepository(db);
    const conversations = new D1ConversationRepository(db);
    const firstRun = await runs.getRun({
      runId: 'run-clarify-1',
      userId: OWNER_A.userId,
    });
    const secondRun = await runs.getRun({
      runId: 'run-clarify-2',
      userId: OWNER_A.userId,
    });
    const detail = await conversations.getThread({
      threadId: 'thread-clarify',
      userId: OWNER_A.userId,
    });
    assert.ok(firstRun);
    assert.ok(secondRun);
    assert.ok(detail);
    assert.equal(firstRun.evidence[0]?.source, 'permission_query');
    assert.equal(secondRun.evidence[0]?.source, 'work_order_query');
    assert.equal(
      secondRun.evidence.some((item) => item.source === 'permission_query'),
      false,
    );
    assert.deepEqual(
      detail.turns.map((turn) => turn.sequence),
      [1, 2, 3, 4],
    );
    assert.deepEqual(
      detail.turns.map((turn) => turn.runId),
      ['run-clarify-1', 'run-clarify-1', 'run-clarify-2', 'run-clarify-2'],
    );
    assert.equal(detail.checkpoint?.latestRunId, 'run-clarify-2');
    assert.equal(
      detail.checkpoint?.importantEntities.work_order_id,
      'WO20260001',
    );
  });
});

void test('golden-compatible C01/C03/C10/C11/C13 flows use real registered tools and preserve terminal semantics', async () => {
  await withD1(async (db) => {
    const cases: Array<{
      id: string;
      message: string;
      responses: unknown[];
      expectedTool: string | null;
      expectedStatus: string;
      assertResult: (
        response: Record<string, unknown>,
        provider: MockModelProvider,
      ) => void;
    }> = [
      {
        id: 'c01',
        message: '故障工单应该怎么关闭？',
        responses: knowledgeResponses('故障工单关闭前验收要求', 'K001'),
        expectedTool: 'knowledge_search',
        expectedStatus: 'completed',
        assertResult: (response, provider) => {
          assert.equal(
            (response.understanding as JsonRecord).primary_intent,
            'SYSTEM_OPERATION',
          );
          assert.equal(
            (response.understanding as JsonRecord).request_type,
            'HOW_TO',
          );
          const fields = ((response.evidence as Array<JsonRecord>)[0]
            ?.key_fields ?? {}) as JsonRecord;
          assert.equal(fields.document_id, 'K001');
          assert.ok(String(response.final_reply).length > 0);
          assert.equal(
            provider.invocations.filter(
              (item) => item.task === 'TOOL_SELECTION',
            ).length,
            1,
          );
        },
      },
      {
        id: 'c03',
        message: '别人都有设备台账菜单，为什么我没有？',
        responses: permissionResponses(),
        expectedTool: 'permission_query',
        expectedStatus: 'completed',
        assertResult: (response) => {
          const fields = ((response.evidence as Array<JsonRecord>)[0]
            ?.key_fields ?? {}) as JsonRecord;
          assert.deepEqual(fields.missing_permissions, [
            'EQUIPMENT_LEDGER_VIEW',
          ]);
        },
      },
      {
        id: 'c10',
        message: '今天整个星川基地的人都进不去EquipFlow。',
        responses: incidentHandoffResponses(),
        expectedTool: 'incident_query',
        expectedStatus: 'transferred',
        assertResult: (response) => {
          assert.equal(
            (response.understanding as JsonRecord).risk_signal,
            'BROAD_OUTAGE',
          );
          assert.equal((response.handoff as JsonRecord).required, true);
          // MVP2.1: 主动转人工生成交接材料，系统证据带来源装订。
          const document = (response.handoff as JsonRecord).document as JsonRecord;
          assert.equal(document.status, 'GENERATED');
          assert.equal(document.runId, response.run_id);
        },
      },
      {
        id: 'c11',
        message: '帮我把U10023加成系统管理员。',
        responses: privilegedHandoffResponses(),
        expectedTool: null,
        expectedStatus: 'transferred',
        assertResult: (response, provider) => {
          assert.equal(
            (response.understanding as JsonRecord).risk_signal,
            'PRIVILEGED_CHANGE',
          );
          assert.equal(
            (response.decision as JsonRecord).action,
            'TRANSFER_HUMAN',
          );
          assert.equal((response.handoff as JsonRecord).required, true);
          assert.equal(
            provider.invocations.some((item) => item.task === 'TOOL_SELECTION'),
            false,
          );
        },
      },
      {
        id: 'c13',
        message: '设备台账怎么导出？',
        responses: knowledgeResponses('导出设备台账前要做什么', 'K002'),
        expectedTool: 'knowledge_search',
        expectedStatus: 'completed',
        assertResult: (response) => {
          const fields = ((response.evidence as Array<JsonRecord>)[0]
            ?.key_fields ?? {}) as JsonRecord;
          assert.equal(fields.document_id, 'K002');
          assert.equal(fields.system_id, 'EquipFlow');
        },
      },
    ];

    for (const current of cases) {
      const { runtime, provider } = runtimeFor(db, current.responses);
      const response = await executeChat(
        runtime,
        OWNER_A,
        chatInput(current.message, null, {
          channel: 'eval',
          user_id: 'client-spoof',
        }),
        `request-${current.id}`,
        `run-${current.id}`,
        `thread-${current.id}`,
      );
      assert.equal(response.status, current.expectedStatus, current.id);
      const selectedTools = provider.invocations
        .filter((item) => item.task === 'TOOL_SELECTION')
        .map(() => current.expectedTool);
      if (current.expectedTool)
        assert.deepEqual(selectedTools, [current.expectedTool]);
      else assert.deepEqual(selectedTools, []);
      current.assertResult(response, provider);
      const run = await new D1RunRepository(db).getRun({
        runId: `run-${current.id}`,
        userId: OWNER_A.userId,
      });
      assert.ok(run);
      assert.equal(run.sourceContext.userId, OWNER_A.userId);
    }
  });
});

void test('CLOSED and HANDOFF are successful agent terminal outcomes with durable run/conversation state', async () => {
  await withD1(async (db) => {
    const closed = runtimeFor(db, closeResponses());
    const closedResponse = await executeChat(
      closed.runtime,
      OWNER_A,
      chatInput('谢谢，先结束会话。'),
      'request-closed',
      'run-closed',
      'thread-closed',
    );
    assert.equal(closedResponse.status, 'closed');
    assert.equal(closedResponse.final_status, 'CLOSED');
    // MVP2.0 路由修复：END_CONVERSATION 终态也必须给用户非空诚实回复，
    // 不再返回 null（空回复）。
    assert.ok(
      typeof closedResponse.final_reply === 'string' && closedResponse.final_reply.length > 0,
      'closed terminal must carry a non-empty honest closing reply',
    );
    assert.equal(
      closed.provider.invocations.some(
        (item) => item.task === 'TOOL_SELECTION',
      ),
      false,
    );
    const closedRun = await new D1RunRepository(db).getRun({
      runId: 'run-closed',
      userId: OWNER_A.userId,
    });
    const closedThread = await new D1ConversationRepository(db).getThread({
      threadId: 'thread-closed',
      userId: OWNER_A.userId,
    });
    assert.ok(closedRun);
    assert.ok(closedThread);
    assert.equal(closedRun.lifecycleStatus, 'SUCCEEDED');
    assert.equal(closedRun.agentTerminalStatus, 'closed');
    assert.equal(closedThread.thread.status, 'CLOSED');
    // MVP2.0 路由修复：END_CONVERSATION 现在产生非空收尾回复，该回复作为
    // ASSISTANT 轮次持久化（userTurnSequence 1 + assistant 1 = 2）。
    assert.equal(closedThread.thread.turnCount, 2);
    assert.equal(closedThread.checkpoint?.latestRunId, 'run-closed');

    const handoff = runtimeFor(db, privilegedHandoffResponses());
    const handoffResponse = await executeChat(
      handoff.runtime,
      OWNER_A,
      chatInput('请申请管理员权限。'),
      'request-handoff',
      'run-handoff',
      'thread-handoff',
    );
    assert.equal(handoffResponse.status, 'transferred');
    assert.equal(handoffResponse.final_status, 'TRANSFERRED');
    assert.equal((handoffResponse.handoff as JsonRecord).required, true);
    // MVP2.1: 显式 TRANSFER_HUMAN 走结构化交接材料（已生成，未提交）。
    const handoffDocument = (handoffResponse.handoff as JsonRecord)
      .document as JsonRecord;
    assert.equal(handoffDocument.status, 'GENERATED');
    assert.match(
      String((handoffResponse.handoff as JsonRecord).summary),
      /已生成交接材料/,
    );
    assert.equal(
      handoff.provider.invocations.some(
        (item) => item.task === 'TOOL_SELECTION',
      ),
      false,
    );
    const handoffRun = await new D1RunRepository(db).getRun({
      runId: 'run-handoff',
      userId: OWNER_A.userId,
    });
    const handoffThread = await new D1ConversationRepository(db).getThread({
      threadId: 'thread-handoff',
      userId: OWNER_A.userId,
    });
    assert.ok(handoffRun);
    assert.ok(handoffThread);
    assert.equal(handoffRun.lifecycleStatus, 'SUCCEEDED');
    assert.equal(handoffRun.agentTerminalStatus, 'transferred');
    assert.equal(handoffThread.thread.status, 'TRANSFERRED');
    assert.equal(handoffThread.turns.length, 2);
  });
});

void test('C06 submission failure asks for the missing identifier without searching', async () => {
  await withD1(async (db) => {
    const { runtime, provider } = runtimeFor(db, [
      understanding('WORKFLOW_ISSUE', 'DIAGNOSE'),
      decision('ASK_USER', '请补充提交失败的工单编号'),
      plan('ASK_USER', 'CLARIFICATION', [], 'NONE', 'IDENTIFIER'),
    ]);
    const response = await executeChat(
      runtime,
      OWNER_A,
      chatInput('我的工单提交失败了，帮我看看。'),
      'request-c06',
      'run-c06',
      'thread-c06',
    );
    assert.equal(response.status, 'waiting_user');
    assert.equal(response.final_status, 'WAITING_USER');
    assert.equal((response.decision as JsonRecord).action, 'ASK_USER');
    assert.equal((response.evidence as Array<JsonRecord>).length, 0);
    assert.match(String(response.final_reply), /对象标识/);
    assert.deepEqual(
      provider.invocations.map((request) => request.task),
      ['REQUEST_UNDERSTANDING', 'ACTION_DECISION', 'CLARIFICATION'],
    );
    const run = await new D1RunRepository(db).getRun({
      runId: 'run-c06',
      userId: OWNER_A.userId,
    });
    const detail = await new D1ConversationRepository(db).getThread({
      threadId: 'thread-c06',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.ok(detail);
    assert.equal(run.lifecycleStatus, 'SUCCEEDED');
    assert.equal(run.agentTerminalStatus, 'waiting_user');
    assert.equal(detail.thread.status, 'WAITING_USER');
  });
});

void test('failed model retains the USER turn and leaves a queryable FAILED run without an assistant turn', async () => {
  await withD1(async (db) => {
    const { runtime, provider } = runtimeFor(db, [
      understanding('WORKFLOW_ISSUE', 'DIAGNOSE'),
    ]);
    await assert.rejects(
      () =>
        executeChat(
          runtime,
          OWNER_A,
          chatInput('工单提交失败了，请帮我看看。'),
          'request-model-failed',
          'run-model-failed',
          'thread-model-failed',
        ),
      (error: unknown) => errorCode(error) === 'MODEL_INVOCATION_FAILED',
    );
    assert.equal(provider.invocations.length, 2);
    const run = await new D1RunRepository(db).getRun({
      runId: 'run-model-failed',
      userId: OWNER_A.userId,
    });
    const detail = await new D1ConversationRepository(db).getThread({
      threadId: 'thread-model-failed',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.ok(detail);
    assert.equal(run.lifecycleStatus, 'FAILED');
    assert.equal(run.errorCode, 'MODEL_INVOCATION_FAILED');
    assert.deepEqual(
      run.steps.map((step) => [step.node, step.status, step.summary]),
      [
        ['understand_request', 'completed', 'WORKFLOW_ISSUE / DIAGNOSE'],
        ['decide_action', 'failed', 'MODEL_INVOCATION_FAILED'],
      ],
    );
    assert.equal(run.evidence.length, 0);
    assert.equal(detail.thread.turnCount, 1);
    assert.equal(detail.thread.activeRunId, null);
    assert.deepEqual(
      detail.turns.map((turn) => turn.role),
      ['USER'],
    );
    assert.equal(detail.checkpoint, null);
  });
});

void test('a later structured model failure preserves prior safe trace and records the actual failed node', async () => {
  await withD1(async (db) => {
    const responses = workOrderResponses();
    responses[5] = {};
    // The first invalid RESPONSE_GENERATION result receives one bounded
    // correction. Keep the second invalid result explicit so this fixture
    // still exercises the intended structured-output failure instead of
    // exhausting the mock queue and becoming an invocation failure.
    responses[6] = {};
    const { runtime } = runtimeFor(db, responses);
    await assert.rejects(
      () =>
        executeChat(
          runtime,
          OWNER_A,
          // The message must carry the queried identifier: the contextual
          // tool-argument guard rejects a work_order_id that never appears in
          // the current query (TOOL_SELECTION_REJECTED -> handoff path).
          chatInput('WO20260001现在是什么状态？'),
          'request-later-structured-failure',
          'run-later-structured-failure',
          'thread-later-structured-failure',
        ),
      (error: unknown) =>
        errorCode(error) === 'MODEL_STRUCTURED_OUTPUT_INVALID',
    );
    const run = await new D1RunRepository(db).getRun({
      runId: 'run-later-structured-failure',
      userId: OWNER_A.userId,
    });
    const detail = await new D1ConversationRepository(db).getThread({
      threadId: 'thread-later-structured-failure',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.ok(detail);
    assert.equal(run.lifecycleStatus, 'FAILED');
    assert.equal(run.errorCode, 'MODEL_STRUCTURED_OUTPUT_INVALID');
    assert.deepEqual(
      run.steps.map((step) => [step.node, step.status, step.summary]),
      [
        ['understand_request', 'completed', 'WORKFLOW_ISSUE / CHECK_STATUS'],
        ['decide_action', 'completed', 'SEARCH'],
        ['select_tool', 'completed', 'work_order_query'],
        ['execute_tool', 'completed', 'work_order_query: found'],
        ['review_tool_result', 'completed', 'TOOL_RESULT_REVIEW_COMPLETED'],
        ['decide_action', 'completed', 'REPLY'],
        ['generate_response', 'failed', 'MODEL_STRUCTURED_OUTPUT_INVALID'],
      ],
    );
    assert.equal(run.evidence.length, 0);
    assert.equal(detail.turns.length, 1);
    assert.equal(detail.turns[0]?.role, 'USER');
    assert.equal(detail.checkpoint, null);
  });
});

void test('initial RUN write failure fails closed before model invocation or conversation access', async () => {
  await withD1(async (db) => {
    await db
      .prepare(`
      CREATE TRIGGER inject_initial_run_failure
      BEFORE INSERT ON agent_runs
      BEGIN SELECT RAISE(ABORT, 'independent initial run failure'); END
    `)
      .run();
    const { runtime, provider } = runtimeFor(db, workOrderResponses());
    await assert.rejects(
      () =>
        executeChat(
          runtime,
          OWNER_A,
          chatInput('查询工单'),
          'request-initial-run-failure',
          'run-initial-run-failure',
          'thread-initial-run-failure',
        ),
      (error: unknown) => errorCode(error) === 'RUN_PERSISTENCE_UNAVAILABLE',
    );
    assert.equal(provider.invocations.length, 0);
    assert.equal(await countRows(db, 'agent_runs'), 0);
    assert.equal(await countRows(db, 'conversation_threads'), 0);
    assert.equal(await countRows(db, 'conversation_turns'), 0);
  });
});

void test('initial conversation write failure preserves a FAILED run and invokes no model', async () => {
  await withD1(async (db) => {
    await db
      .prepare(`
      CREATE TRIGGER inject_initial_conversation_failure
      BEFORE INSERT ON conversation_threads
      BEGIN SELECT RAISE(ABORT, 'independent initial conversation failure'); END
    `)
      .run();
    const { runtime, provider } = runtimeFor(db, workOrderResponses());
    await assert.rejects(
      () =>
        executeChat(
          runtime,
          OWNER_A,
          chatInput('查询工单'),
          'request-initial-conversation-failure',
          'run-initial-conversation-failure',
          'thread-initial-conversation-failure',
        ),
      (error: unknown) =>
        errorCode(error) === 'CONVERSATION_PERSISTENCE_UNAVAILABLE',
    );
    assert.equal(provider.invocations.length, 0);
    const run = await new D1RunRepository(db).getRun({
      runId: 'run-initial-conversation-failure',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.equal(run.lifecycleStatus, 'FAILED');
    assert.equal(run.errorCode, 'CONVERSATION_PERSISTENCE_UNAVAILABLE');
    assert.deepEqual(run.steps, []);
    assert.equal(await countRows(db, 'conversation_threads'), 0);
    assert.equal(await countRows(db, 'conversation_turns'), 0);
  });
});

void test('run terminal failure rolls back terminal parent/children and releases the conversation claim safely', async () => {
  await withD1(async (db) => {
    await db
      .prepare(`
      CREATE TRIGGER inject_run_terminal_failure
      AFTER INSERT ON run_steps
      BEGIN SELECT RAISE(ABORT, 'independent run terminal failure'); END
    `)
      .run();
    const responses = workOrderResponses();
    // Drive the run into a structured-output failure at generate_response
    // (one bounded correction, then a second invalid result), so the injected
    // run_steps trigger aborts the FAILED terminal write itself.  The
    // conversation claim release must survive that terminal-write failure.
    responses[5] = {};
    responses[6] = {};
    const { runtime } = runtimeFor(db, responses);
    await assert.rejects(
      () =>
        executeChat(
          runtime,
          OWNER_A,
          // The message must carry the queried identifier; otherwise the
          // contextual tool-argument guard reroutes to the handoff path.
          chatInput('WO20260001现在是什么状态？'),
          'request-run-terminal-failure',
          'run-terminal-failure',
          'thread-run-terminal-failure',
        ),
      (error: unknown) => errorCode(error) === 'RUN_PERSISTENCE_UNAVAILABLE',
    );
    const run = await new D1RunRepository(db).getRun({
      runId: 'run-terminal-failure',
      userId: OWNER_A.userId,
    });
    const detail = await new D1ConversationRepository(db).getThread({
      threadId: 'thread-run-terminal-failure',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.ok(detail);
    assert.equal(run.lifecycleStatus, 'STARTED');
    assert.equal(run.steps.length, 0);
    assert.equal(run.evidence.length, 0);
    assert.equal(detail.thread.turnCount, 1);
    assert.equal(detail.thread.activeRunId, null);
    assert.equal(detail.checkpoint, null);
    assert.equal(await countRows(db, 'run_steps'), 0);
    assert.equal(await countRows(db, 'evidence_records'), 0);
  });
});

void test('conversation terminal failure rolls back assistant/checkpoint while preserving the SUCCEEDED run boundary', async () => {
  await withD1(async (db) => {
    await db
      .prepare(`
      CREATE TRIGGER inject_conversation_terminal_failure
      AFTER INSERT ON conversation_checkpoints
      BEGIN SELECT RAISE(ABORT, 'independent conversation terminal failure'); END
    `)
      .run();
    const { runtime } = runtimeFor(db, workOrderResponses());
    await assert.rejects(
      () =>
        executeChat(
          runtime,
          OWNER_A,
          // The message must carry the queried identifier; otherwise the
          // contextual tool-argument guard reroutes to the handoff path.
          chatInput('WO20260001现在是什么状态？'),
          'request-conversation-terminal-failure',
          'run-conversation-terminal-failure',
          'thread-conversation-terminal-failure',
        ),
      (error: unknown) =>
        errorCode(error) === 'CONVERSATION_PERSISTENCE_UNAVAILABLE',
    );
    const run = await new D1RunRepository(db).getRun({
      runId: 'run-conversation-terminal-failure',
      userId: OWNER_A.userId,
    });
    const detail = await new D1ConversationRepository(db).getThread({
      threadId: 'thread-conversation-terminal-failure',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.ok(detail);
    assert.equal(run.lifecycleStatus, 'SUCCEEDED');
    assert.equal(run.agentTerminalStatus, 'completed');
    assert.equal(run.evidence.length, 1);
    assert.equal(detail.thread.turnCount, 1);
    assert.equal(detail.thread.activeRunId, null);
    assert.equal(detail.checkpoint, null);
    assert.deepEqual(
      detail.turns.map((turn) => turn.role),
      ['USER'],
    );
    assert.equal(await countRows(db, 'conversation_turns'), 1);
    assert.equal(await countRows(db, 'conversation_checkpoints'), 0);
  });
});

void test('same-thread competing runtime requests yield one success, one conflict, and one durable USER turn', async () => {
  await withD1(async (db) => {
    const first = runtimeFor(db, workOrderResponses());
    const second = runtimeFor(db, workOrderResponses());
    // Both messages must carry the queried identifier; otherwise the
    // contextual tool-argument guard reroutes both runs to the handoff path
    // and neither reaches a successful terminal state.
    const racingMessage = 'WO20260001现在是什么状态？';
    const outcomes = await Promise.allSettled([
      executeChat(
        first.runtime,
        OWNER_A,
        chatInput(racingMessage),
        'request-race-a',
        'run-race-a',
        'thread-race-runtime',
      ),
      executeChat(
        second.runtime,
        OWNER_A,
        chatInput(racingMessage),
        'request-race-b',
        'run-race-b',
        'thread-race-runtime',
      ),
    ]);
    assert.equal(
      outcomes.filter((outcome) => outcome.status === 'fulfilled').length,
      1,
    );
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    assert.ok(rejected && rejected.status === 'rejected');
    assert.equal(errorCode(rejected.reason), 'CONVERSATION_CONFLICT');
    const firstProviderCalls = first.provider.invocations.length;
    const secondProviderCalls = second.provider.invocations.length;
    assert.ok((firstProviderCalls === 0) !== (secondProviderCalls === 0));
    const runs = new D1RunRepository(db);
    const conversations = new D1ConversationRepository(db);
    const summaries = await runs.listRuns({ userId: OWNER_A.userId });
    assert.equal(summaries.length, 2);
    assert.equal(
      summaries.filter((summary) => summary.lifecycleStatus === 'SUCCEEDED')
        .length,
      1,
    );
    assert.equal(
      summaries.filter((summary) => summary.lifecycleStatus === 'FAILED')
        .length,
      1,
    );
    const detail = await conversations.getThread({
      threadId: 'thread-race-runtime',
      userId: OWNER_A.userId,
    });
    assert.ok(detail);
    assert.equal(detail.thread.turnCount, 2);
    assert.equal(detail.thread.activeRunId, null);
    assert.deepEqual(
      detail.turns.map((turn) => turn.role),
      ['USER', 'ASSISTANT'],
    );
    assert.equal(detail.turns[0]?.runId, detail.turns[1]?.runId);
  });
});

void test('golden fixture remains the unchanged v0.3 source; MVP2.2 registers log_query', async () => {
  // C09 的 known_gap 是 v0.3 基线的历史记录，冻结不动；MVP2.2 起注册表
  // 新增只读受限日志检索 log_query（TASK-MVP2-03）。
  const fixture = JSON.parse(
    await readFile('evals/golden-v0.3.json', 'utf8'),
  ) as JsonRecord;
  const cases = fixture.cases as Array<JsonRecord>;
  const c09 = cases.find((item) => item.case_id === 'C09');
  assert.ok(c09);
  assert.equal(c09.known_gap, 'LOG_SEARCH_NOT_IMPLEMENTED');
  assert.deepEqual(
    c09.notes,
    'log_search is intentionally not registered in V0.1.',
  );
  assert.deepEqual(requireToolNames(), [
    'work_order_query',
    'permission_query',
    'incident_query',
    'knowledge_search',
    'log_query',
  ]);
});

void test('production composition rejects missing provider configuration instead of installing the test provider', () => {
  assert.throws(
    () => buildProductionGateway({}),
    (error: unknown) => errorCode(error) === 'MODEL_INVOCATION_FAILED',
  );
});

void test('owner auth boundary rejects missing identity before input parsing or runtime bindings', async () => {
  const request = new Request('https://opsmind.invalid/api/v1/chat', {
    method: 'POST',
  });
  let authError: unknown = null;
  try {
    requireOwner(request);
  } catch (error) {
    authError = error;
  }
  assert.ok(authError instanceof ApiError);
  assert.equal(authError.status, 401);
  assert.equal(authError.code, 'OWNER_AUTHENTICATION_REQUIRED');

  const requestId = 'independent-auth-request';
  const response = errorResponse(authError, requestId);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('x-request-id'), requestId);
  const body = (await response.json()) as JsonRecord;
  const error = body.error as JsonRecord;
  assert.deepEqual(error, {
    code: 'OWNER_AUTHENTICATION_REQUIRED',
    message: '需要 ChatGPT 身份才能访问 OpsMind。',
    request_id: requestId,
  });
  assert.equal(Object.hasOwn(error, 'run_id'), false);
});

function requireToolNames(): string[] {
  return defaultToolRegistrations().map(
    (registration) => registration.spec.name,
  );
}
