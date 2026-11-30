import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import type { D1Database } from '@cloudflare/workers-types';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';

import { HandoffPanel } from '../../components/opsmind/HandoffPanel';
import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
} from '../../lib/agent/model';
import {
  isRecord,
  type HandoffDocument,
  type OwnerIdentity,
} from '../../lib/agent/types';
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import {
  D1SimulatedWorkOrderRepository,
  SimulatedWorkOrderTransitionError,
} from '../../lib/server/persistence/work-orders';
import { publicSimulatedWorkOrder } from '../../lib/server/projections';
import {
  buildSiteRuntime,
  executeChat,
  type SiteRepositories,
} from '../../lib/server/runtime';
import {
  normalizeSimulatedWorkOrder,
  SIMULATED_WORK_ORDER_STATUS_LABELS,
} from '../../lib/ui-api';

const bindings = vi.hoisted(() => ({
  DB: undefined as D1Database | undefined,
}));
vi.mock('cloudflare:workers', () => ({ env: bindings }));

const OWNER_A: OwnerIdentity = {
  userId: 'work-order-owner-a',
  email: 'owner-a@example.invalid',
  displayName: 'Owner A',
};
const OWNER_B: OwnerIdentity = {
  userId: 'work-order-owner-b',
  email: 'owner-b@example.invalid',
  displayName: 'Owner B',
};
const THREAD_ID = 'thread-work-order';
const HANDOFF: HandoffDocument = {
  handoffId: 'handoff-work-order',
  threadId: THREAD_ID,
  runId: 'run-handoff',
  status: 'GENERATED',
  createdAt: '2026-11-30T01:00:00.000Z',
  problemDescription: '设备台账导出失败。',
  impactObjects: ['U10023', 'EquipFlow'],
  confirmedFacts: [],
  stepsTaken: [],
  unknowns: [],
  suggestedNextSteps: [],
  userSupplement: null,
};
const CREATE_INPUT = {
  ownerUserId: OWNER_A.userId,
  threadId: THREAD_ID,
  handoff: HANDOFF,
  clientRequestId: `wo-${HANDOFF.handoffId}`,
};

// Run the generated migration and real repository SQL without a worker listener.
class SQLiteStatement {
  constructor(
    private readonly sqlite: DatabaseSync,
    private readonly sql: string,
    private readonly values: SQLInputValue[] = [],
  ) {}

  bind(...values: SQLInputValue[]): SQLiteStatement {
    return new SQLiteStatement(this.sqlite, this.sql, values);
  }

  async first() {
    return this.sqlite.prepare(this.sql).get(...this.values) ?? null;
  }

  async all() {
    return {
      success: true,
      results: this.sqlite.prepare(this.sql).all(...this.values),
    };
  }

  async run() {
    const { changes } = this.sqlite.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes } };
  }

  batchResult() {
    const results = this.sqlite.prepare(this.sql).all(...this.values);
    const meta = this.sqlite.prepare('SELECT changes() AS changes').get();
    return { success: true, results, meta };
  }
}

type TestRepositories = SiteRepositories & {
  workOrders: D1SimulatedWorkOrderRepository;
};

async function withRepositories(
  run: (repositories: TestRepositories, database: D1Database) => Promise<void>,
) {
  const sqlite = new DatabaseSync(':memory:');
  try {
    const directory = new URL('../../drizzle/', import.meta.url);
    const migrations = readdirSync(directory)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    assert.equal(
      migrations.filter((file) => file.startsWith('0003_')).length,
      1,
    );
    for (const file of migrations) {
      sqlite.exec(readFileSync(new URL(file, directory), 'utf8'));
    }
    const database = {
      prepare: (sql: string) => new SQLiteStatement(sqlite, sql),
      batch: async (statements: SQLiteStatement[]) => {
        sqlite.exec('BEGIN');
        try {
          const results = statements.map((statement) =>
            statement.batchResult(),
          );
          sqlite.exec('COMMIT');
          return results;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    } as unknown as D1Database;
    await run(
      {
        conversations: new D1ConversationRepository(database),
        runs: new D1RunRepository(database),
        workOrders: new D1SimulatedWorkOrderRepository(database),
      },
      database,
    );
  } finally {
    sqlite.close();
  }
}

void test('simulated work order creation is owner-scoped and idempotent across retries', async () => {
  await withRepositories(async ({ workOrders }) => {
    const first = await workOrders.createFromHandoff(CREATE_INPUT);
    const duplicate = await workOrders.createFromHandoff({
      ...CREATE_INPUT,
      clientRequestId: 'retry',
    });
    assert.equal(first.created, true);
    assert.deepEqual(duplicate, { workOrder: first.workOrder, created: false });
    assert.match(first.workOrder.workOrderId, /^WO-SIM-[A-Z0-9]+$/);
    assert.deepEqual(
      await workOrders.getByThreadId(CREATE_INPUT),
      first.workOrder,
    );

    const ownerB = { ownerUserId: OWNER_B.userId, threadId: THREAD_ID };
    const foreignOrder = {
      ...ownerB,
      workOrderId: first.workOrder.workOrderId,
    };
    assert.equal(await workOrders.getById(foreignOrder), null);
    assert.equal(await workOrders.getByThreadId(ownerB), null);
    assert.equal(
      await workOrders.transitionStatus({
        ...foreignOrder,
        nextStatus: 'IN_PROGRESS',
      }),
      null,
    );

    const results = await Promise.all([
      workOrders.createFromHandoff({ ...CREATE_INPUT, ...ownerB }),
      workOrders.createFromHandoff({
        ...CREATE_INPUT,
        ...ownerB,
        clientRequestId: null,
      }),
    ]);
    assert.equal(results.filter((result) => result.created).length, 1);
    assert.equal(
      results[0].workOrder.workOrderId,
      results[1].workOrder.workOrderId,
    );
    assert.notEqual(
      results[0].workOrder.workOrderId,
      first.workOrder.workOrderId,
    );

    const { workOrder: newer } = await workOrders.createFromHandoff({
      ...CREATE_INPUT,
      handoff: { ...HANDOFF, handoffId: 'handoff-new' },
    });
    assert.deepEqual(await workOrders.getByThreadId(CREATE_INPUT), newer);
  });
});

void test('work order routes require owner authorization and restore the updated order through thread detail', async () => {
  const [{ GET }, { POST }, { PATCH }] = await Promise.all([
    import('../../app/api/v1/threads/[threadId]/route'),
    import('../../app/api/v1/threads/[threadId]/work-order/route'),
    import('../../app/api/v1/work-orders/[workOrderId]/route'),
  ]);
  await withRepositories(async ({ conversations }, database) => {
    bindings.DB = database;
    try {
      const thread = `/api/v1/threads/${THREAD_ID}`;
      const context = { params: Promise.resolve({ threadId: THREAD_ID }) };

      const post = (body: object, owner: OwnerIdentity | null = OWNER_A) =>
        POST(
          workOrderRequest(`${thread}/work-order`, 'POST', owner, body),
          context,
        );
      assert.equal((await post({}, null)).status, 401);
      assert.equal((await post({ owner_user_id: OWNER_B.userId })).status, 422);
      assert.equal((await post({})).status, 404);

      const lease = await conversations.beginRun({
        threadId: THREAD_ID,
        userId: OWNER_A.userId,
        siteId: null,
        message: HANDOFF.problemDescription,
        requestId: 'request-handoff',
        runId: HANDOFF.runId,
      });
      assert.equal((await post({})).status, 409);
      await conversations.completeRun(lease, {
        assistantContent: null,
        status: 'TRANSFERRED',
        previousResolutionStatus: 'PARTIALLY_RESOLVED',
        checkpoint: {
          threadId: THREAD_ID,
          revision: lease.revision + 1,
          originalQuery: HANDOFF.problemDescription,
          previousResolutionStatus: 'PARTIALLY_RESOLVED',
          siteId: null,
          taskObjective: null,
          taskConstraints: [],
          confirmedFacts: [],
          unresolvedQuestions: [],
          understandingSummary: '',
          importantEntities: {},
          lastAssistantMessage: null,
          latestRunId: HANDOFF.runId,
          troubleshooting: null,
          handoff: HANDOFF,
          updatedAt: HANDOFF.createdAt,
        },
      });

      const detail = (owner = OWNER_A) =>
        GET(workOrderRequest(thread, 'GET', owner), context);
      assert.equal((await responseBody(await detail())).work_order, null);
      const create = await post({
        client_request_id: CREATE_INPUT.clientRequestId,
      });
      assert.equal(create.status, 200);
      assert.equal(create.headers.get('cache-control'), 'no-store');
      const created = await responseBody(create);
      assert.equal(created.created, true);
      const createdOrder = normalizeSimulatedWorkOrder(created.work_order);
      assert.ok(createdOrder);
      const { workOrderId } = createdOrder;
      assert.deepEqual(await (await post({ client_request_id: null })).json(), {
        ...created,
        created: false,
      });
      assert.equal((await detail(OWNER_B)).status, 404);

      const patch = (body: object, owner = OWNER_A) =>
        PATCH(
          workOrderRequest(
            `/api/v1/work-orders/${workOrderId}`,
            'PATCH',
            owner,
            body,
          ),
          { params: Promise.resolve({ workOrderId }) },
        );
      assert.equal(
        (await patch({ status: 'IN_PROGRESS', current_handler: 'spoofed' }))
          .status,
        422,
      );
      assert.equal((await patch({ status: 'PENDING' })).status, 422);
      assert.equal((await patch({ status: 'CLOSED' })).status, 409);
      assert.equal(
        (await patch({ status: 'IN_PROGRESS' }, OWNER_B)).status,
        404,
      );
      const update = await patch({ status: 'IN_PROGRESS' });
      assert.equal(update.status, 200);
      assert.equal(update.headers.get('cache-control'), 'no-store');
      const { work_order: updated } = await responseBody(update);
      assert.equal(normalizeSimulatedWorkOrder(updated)?.status, 'IN_PROGRESS');
      assert.deepEqual(
        (await responseBody(await detail())).work_order,
        updated,
      );
    } finally {
      bindings.DB = undefined;
    }
  });
});

async function responseBody(response: Response) {
  const body = await response.json();
  assert.ok(isRecord(body));
  return body;
}

function workOrderRequest(
  path: string,
  method: string,
  owner: OwnerIdentity | null,
  body?: object,
) {
  return new Request(`https://opsmind.invalid${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(owner && {
        'oai-authenticated-user-id': owner.userId,
        'oai-authenticated-user-email': owner.email,
      }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

void test('simulated work order transitions preserve the work order and permitted node assignments', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(HANDOFF.createdAt) });
  await withRepositories(async ({ workOrders }) => {
    const { workOrder } = await workOrders.createFromHandoff(CREATE_INPUT);
    const lookup = {
      ownerUserId: OWNER_A.userId,
      workOrderId: workOrder.workOrderId,
    };
    assert.deepEqual(
      [workOrder.status, workOrder.currentNode, workOrder.currentHandler],
      ['PENDING', '值班台待分派', 'U-ONCALL-01'],
    );
    await assert.rejects(
      workOrders.transitionStatus({ ...lookup, nextStatus: 'CLOSED' }),
      SimulatedWorkOrderTransitionError,
    );
    assert.deepEqual(await workOrders.getById(lookup), workOrder);

    const transitions = [
      ['IN_PROGRESS', '二线运维处理中'],
      ['PENDING_ACCEPTANCE', '待用户确认验收'],
      ['IN_PROGRESS', '二线运维继续处理'],
      ['PENDING_ACCEPTANCE', '待用户确认验收'],
      ['CLOSED', '已关闭'],
    ] as const;
    for (const [nextStatus, currentNode] of transitions) {
      t.mock.timers.tick(1_000);
      const updated = await workOrders.transitionStatus({
        ...lookup,
        nextStatus,
      });
      assert.deepEqual(updated, {
        ...workOrder,
        status: nextStatus,
        currentNode,
        currentHandler: 'U-OPS-02',
        updatedAt: new Date().toISOString(),
      });
      assert.deepEqual(await workOrders.getById(lookup), updated);
    }
    await assert.rejects(
      workOrders.transitionStatus({ ...lookup, nextStatus: 'IN_PROGRESS' }),
      SimulatedWorkOrderTransitionError,
    );
    assert.equal((await workOrders.getById(lookup))?.status, 'CLOSED');
  });
});

function workOrderResponses(workOrderId: string, found: boolean): unknown[] {
  return [
    {
      primary_intent: 'WORKFLOW_ISSUE',
      request_type: 'CHECK_STATUS',
      symptom: null,
      entities: { work_order_id: workOrderId },
      risk_signal: 'NONE',
      uncertainty: null,
    },
    { action: 'SEARCH', goal: '查询工单', rationale: '用户询问当前状态' },
    {
      selected_tool: 'work_order_query',
      arguments: { work_order_id: workOrderId },
      expected_resolution: '读取当前工单状态',
    },
    {
      evidence_sufficient: true,
      summary: '已执行当前工单查询',
      confirmed_facts: [],
      unresolved_questions: [],
      recommended_action: 'REPLY',
    },
    { action: 'REPLY', goal: '返回查询结果', rationale: '以当次查询为依据' },
    {
      terminal_mode: 'REPLY',
      presentation_intent: found ? 'FACTS' : 'NOT_FOUND',
      evidence_references: [
        {
          evidence_id: 'E1',
          path: found ? 'status' : 'metadata.result_status',
        },
      ],
      limitation: 'NONE',
      clarification_target: 'GENERIC',
    },
  ];
}

async function queryInChat(
  repositories: TestRepositories,
  owner: OwnerIdentity,
  workOrderId: string,
  runId: string,
  found = true,
) {
  const runtime = buildSiteRuntime(
    { DEEPSEEK_API_KEY: 'unused-test-value' },
    repositories,
    undefined,
    { ownerUserId: owner.userId },
  );
  runtime.gateway = new ModelGateway({
    routes: defaultRoutes('mock-work-order'),
    providers: {
      deepseek: new MockModelProvider(workOrderResponses(workOrderId, found)),
    },
  });
  assert.deepEqual(runtime.toolRegistry.names(), [
    'work_order_query',
    'permission_query',
    'incident_query',
    'knowledge_search',
    'log_query',
  ]);
  assert.ok(
    runtime.toolRegistry.describe().every((tool) => tool.mode === 'READ_ONLY'),
  );

  const threadId = owner === OWNER_A ? THREAD_ID : 'thread-work-order-owner-b';
  const response = await executeChat(
    runtime,
    owner,
    {
      message: `查询工单 ${workOrderId} 当前是什么状态？`,
      threadId,
      runId: null,
      sourceContext: { user_id: OWNER_A.userId },
    },
    `request-${runId}`,
    runId,
    threadId,
  );
  assert.equal(response.run_id, runId);
  const run = await repositories.runs.getRun({ userId: owner.userId, runId });
  assert.ok(run);
  assert.equal(run.lifecycleStatus, 'SUCCEEDED');
  assert.equal(run.evidence.length, 1);
  assert.equal(run.evidence[0].source, 'work_order_query');
  assert.equal(run.evidence[0].keyFields.work_order_id, workOrderId);
  assert.equal(run.finalReply, response.final_reply);
  return run;
}

void test('executeChat acquires fresh simulated work order evidence and isolates a different owner', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(HANDOFF.createdAt) });
  await withRepositories(async (repositories) => {
    const { workOrders } = repositories;
    const {
      workOrder: { workOrderId },
    } = await workOrders.createFromHandoff(CREATE_INPUT);
    t.mock.timers.tick(2.5 * 60 * 60 * 1_000);
    const firstRun = await queryInChat(
      repositories,
      OWNER_A,
      workOrderId,
      'run-work-order-first',
    );
    assert.deepEqual(firstRun.evidence[0].keyFields, {
      result_status: 'found',
      work_order_id: workOrderId,
      status: 'PENDING',
      current_node: '值班台待分派',
      current_handler: 'U-ONCALL-01',
      waiting_hours: 2,
      abnormal: false,
    });
    assert.match(firstRun.finalReply ?? '', /状态：待受理/);

    await workOrders.transitionStatus({
      ownerUserId: OWNER_A.userId,
      workOrderId,
      nextStatus: 'IN_PROGRESS',
    });
    t.mock.timers.tick(1_000);
    const nextRun = await queryInChat(
      repositories,
      OWNER_A,
      workOrderId,
      'run-work-order-next',
    );
    assert.notEqual(nextRun.runId, firstRun.runId);
    assert.equal(nextRun.threadId, firstRun.threadId);
    assert.equal(nextRun.evidence[0].keyFields.result_status, 'found');
    assert.equal(nextRun.evidence[0].keyFields.status, 'IN_PROGRESS');
    assert.equal(nextRun.evidence[0].keyFields.current_handler, 'U-OPS-02');
    assert.ok(nextRun.evidence[0].timestamp > firstRun.evidence[0].timestamp);
    assert.match(nextRun.finalReply ?? '', /状态：处理中/);

    const foreignRun = await queryInChat(
      repositories,
      OWNER_B,
      workOrderId,
      'run-work-order-foreign',
      false,
    );
    assert.deepEqual(foreignRun.evidence[0].keyFields, {
      result_status: 'not_found',
      work_order_id: workOrderId,
      status: null,
      current_node: null,
      current_handler: null,
      waiting_hours: null,
      abnormal: null,
    });
    assert.match(foreignRun.finalReply ?? '', /未找到匹配记录/);
  });
});

void test('public work order projection round-trips through the existing UI contract', async () => {
  await withRepositories(async ({ workOrders }) => {
    const { workOrder } = await workOrders.createFromHandoff(CREATE_INPUT);
    const projected = publicSimulatedWorkOrder(workOrder);
    assert.deepEqual(projected, {
      work_order_id: workOrder.workOrderId,
      thread_id: THREAD_ID,
      handoff_id: HANDOFF.handoffId,
      status: 'PENDING',
      current_node: '值班台待分派',
      current_handler: 'U-ONCALL-01',
      problem_summary: HANDOFF.problemDescription,
      impact_objects: HANDOFF.impactObjects,
      created_at: workOrder.createdAt,
      updated_at: workOrder.updatedAt,
    });
    const normalized = normalizeSimulatedWorkOrder(projected);
    assert.deepEqual(normalized, {
      workOrderId: workOrder.workOrderId,
      threadId: THREAD_ID,
      handoffId: HANDOFF.handoffId,
      status: 'PENDING',
      currentNode: '值班台待分派',
      currentHandler: 'U-ONCALL-01',
      problemSummary: HANDOFF.problemDescription,
      impactObjects: HANDOFF.impactObjects,
      createdAt: workOrder.createdAt,
      updatedAt: workOrder.updatedAt,
    });
    assert.ok(normalized);
    assert.equal(
      SIMULATED_WORK_ORDER_STATUS_LABELS[normalized.status],
      '待受理',
    );
    const matching = renderToStaticMarkup(
      createElement(HandoffPanel, { handoff: HANDOFF, workOrder: normalized }),
    );
    assert.ok(matching.includes(normalized.workOrderId));
    assert.doesNotMatch(matching, /创建模拟工单/u);
    const stale = renderToStaticMarkup(
      createElement(HandoffPanel, {
        handoff: { ...HANDOFF, handoffId: 'handoff-new' },
        workOrder: normalized,
      }),
    );
    assert.match(stale, /创建模拟工单/u);
    assert.ok(!stale.includes(normalized.workOrderId));
    for (const [nextStatus, label] of [
      ['IN_PROGRESS', '处理中'],
      ['PENDING_ACCEPTANCE', '待验收确认'],
      ['CLOSED', '已关闭'],
    ] as const) {
      const updated = await workOrders.transitionStatus({
        ownerUserId: OWNER_A.userId,
        workOrderId: workOrder.workOrderId,
        nextStatus,
      });
      assert.ok(updated);
      const normalizedUpdate = normalizeSimulatedWorkOrder(
        publicSimulatedWorkOrder(updated),
      );
      assert.equal(normalizedUpdate?.status, nextStatus);
      assert.equal(SIMULATED_WORK_ORDER_STATUS_LABELS[nextStatus], label);
    }
  });
});
