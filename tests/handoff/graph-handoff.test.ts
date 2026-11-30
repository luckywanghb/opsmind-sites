import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
  type ModelProvider,
} from '../../lib/agent/model';
import { executeChat, type SiteRuntime } from '../../lib/server/runtime';
import type { ChatInput } from '../../lib/server/api';
import type {
  ConversationStatus,
  HandoffDocument,
  OwnerIdentity,
  RecentCheckpoint,
  ResolutionStatus,
  RunRecord,
} from '../../lib/agent/types';
import {
  ConversationConflictError,
  type ConversationLease,
  type ConversationRepository,
  type ConversationThreadDetail,
  type ConversationThreadRecord,
  type RunRepository,
  type RunRecordSummary,
} from '../../lib/server/persistence/contracts';
import { applyHandoffSupplement } from '../../lib/agent/handoff/build';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';

/**
 * MVP2.1 端到端：真实 executeChat + LangGraph + mock 模型 + 内存仓库
 * （checkpoint/租约语义与 D1 一致）。覆盖：排查退出→交接完整链路、
 * 排查中主动转人工、生成后继续对话与补充、刷新可见、无会话时旧
 * TRANSFER_HUMAN 路径不退化。
 */

const OWNER: OwnerIdentity = {
  userId: 'handoff-owner',
  email: 'handoff-owner@example.invalid',
  displayName: 'Handoff owner',
};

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
  return { action, goal: 'bounded test goal', rationale: 'bounded test rationale' };
}

function replyPlan() {
  return {
    terminal_mode: 'REPLY',
    presentation_intent: 'FACT_SUMMARY',
    evidence_references: [],
    limitation: 'EVIDENCE_INSUFFICIENT',
    clarification_target: 'GENERIC',
  };
}

/** 结构化交接摘要（HANDOFF_GENERATION 扩展形态输出）。 */
function handoffSummary(overrides: Record<string, unknown> = {}) {
  return {
    problem_description: '设备台账导出失败：账号缺少 EQUIPMENT_LEDGER_VIEW 权限，按流程申请后仍未恢复。',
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

function gateway(provider: ModelProvider): ModelGateway {
  const routes = defaultRoutes('handoff-test-model');
  routes.CHEAP = { provider: 'handoff-test', model: 'handoff-test-model' };
  routes.STRONG = routes.CHEAP;
  routes.FALLBACK = routes.CHEAP;
  return new ModelGateway({ routes, providers: { 'handoff-test': provider } });
}

/** In-memory conversation repository with D1-equivalent checkpoint semantics + supplement updates. */
function memoryConversations() {
  const state: {
    checkpoint: RecentCheckpoint | null;
    revision: number;
    activeRunId: string | null;
    status: ConversationStatus;
    previousResolutionStatus: ResolutionStatus;
    turns: number;
  } = {
    checkpoint: null,
    revision: 0,
    activeRunId: null,
    status: 'ACTIVE',
    previousResolutionStatus: 'UNKNOWN',
    turns: 0,
  };
  const storedRuns = new Map<string, RunRecord>();
  const conversations: ConversationRepository = {
    beginRun: async (input) => {
      if (state.activeRunId) throw new ConversationConflictError('thread busy');
      state.activeRunId = input.runId;
      state.turns += 1;
      return {
        threadId: input.threadId,
        ownerUserId: input.userId,
        requestId: input.requestId,
        runId: input.runId,
        revision: state.revision,
        userTurnSequence: state.turns,
        context: {
          threadId: input.threadId,
          checkpoint: state.checkpoint,
          recentTurns: [],
        },
      } satisfies ConversationLease;
    },
    completeRun: async (lease, input) => {
      state.revision = lease.revision + 1;
      state.activeRunId = null;
      state.status = input.status;
      state.previousResolutionStatus = input.previousResolutionStatus;
      state.checkpoint = input.checkpoint;
      return threadRecord(lease.threadId, input.status);
    },
    failRun: async (lease) => {
      state.activeRunId = null;
      return threadRecord(lease.threadId, state.status);
    },
    updateHandoffSupplement: async ({ fields }) => {
      if (state.activeRunId) throw new ConversationConflictError('thread busy');
      if (!state.checkpoint?.handoff) {
        throw new Error('handoff material has not been generated');
      }
      const updated = applyHandoffSupplement(state.checkpoint.handoff, fields, new Date().toISOString());
      state.checkpoint = {
        ...state.checkpoint,
        handoff: JSON.parse(JSON.stringify(updated)) as HandoffDocument,
      };
      return updated;
    },
    get: async () => null,
    getThread: async (): Promise<ConversationThreadDetail | null> => null,
    list: async () => [],
    listThreads: async () => [],
  };
  const runs: RunRepository = {
    createStarted: async () => undefined,
    finalizeSucceeded: async ({ run }) => {
      storedRuns.set(run.runId, JSON.parse(JSON.stringify(run)) as RunRecord);
    },
    finalizeFailed: async ({ run }) => {
      storedRuns.set(run.runId, JSON.parse(JSON.stringify(run)) as RunRecord);
    },
    get: async ({ runId }) => storedRuns.get(runId) ?? null,
    getRun: async ({ runId }) => storedRuns.get(runId) ?? null,
    list: async (): Promise<RunRecordSummary[]> => [],
    listRuns: async (): Promise<RunRecordSummary[]> => [],
  };
  return {
    conversations,
    runs,
    snapshot: () => ({
      checkpoint: state.checkpoint,
      status: state.status,
      previousResolutionStatus: state.previousResolutionStatus,
    }),
  };
}

function threadRecord(threadId: string, status: ConversationStatus): ConversationThreadRecord {
  return {
    threadId,
    ownerUserId: OWNER.userId,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    status,
    originalQuery: 'handoff',
    previousResolutionStatus: 'UNKNOWN',
    latestRunId: 'run',
    turnCount: 1,
    revision: 1,
    activeRunId: null,
  };
}

function runtime(provider: ModelProvider, repos: ReturnType<typeof memoryConversations>): SiteRuntime {
  return {
    gateway: gateway(provider),
    toolRegistry: new ToolRegistry(defaultToolRegistrations()),
    repositories: { conversations: repos.conversations, runs: repos.runs },
    environment: {},
  };
}

interface HandoffTestResponse {
  status: string;
  final_status: string | null;
  final_reply: string | null;
  handoff: {
    required: boolean;
    summary: string | null;
    document: HandoffDocument | null;
  } | null;
  troubleshooting: { status: string; exitReason?: string | null } | null;
}

let runCounter = 0;

async function turn(
  repos: ReturnType<typeof memoryConversations>,
  threadId: string,
  message: string,
  responses: unknown[],
  runIdOverride?: string,
): Promise<HandoffTestResponse> {
  runCounter += 1;
  const result = await executeChat(
    runtime(new MockModelProvider(responses), repos),
    OWNER,
    { message, threadId, runId: null, sourceContext: { channel: 'handoff-test' } } satisfies ChatInput,
    `handoff-req-${runCounter}`,
    runIdOverride ?? `handoff-run-${runCounter}`,
    threadId,
  );
  return result as unknown as HandoffTestResponse;
}

/** 走到 LEDGER-EXPORT SOP 的 ATTEMPT_LIMIT 退出（两次 UNABLE）。 */
async function exitTroubleshooting(repos: ReturnType<typeof memoryConversations>, threadId: string) {
  const first = await turn(repos, threadId, '设备台账导出一直失败，帮我看看', [
    understanding('DIAGNOSE'),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-LEDGER-EXPORT-001' }),
  ]);
  assert.equal(first.troubleshooting?.status, 'AWAITING_OBSERVATION');

  const second = await turn(repos, threadId, '这一步我无法操作：核验导出权限', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' }),
  ]);
  assert.equal(second.troubleshooting?.status, 'AWAITING_OBSERVATION');

  const third = await turn(repos, threadId, '还是无法操作', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' }),
  ]);
  assert.equal(third.troubleshooting?.status, 'EXITED_UNRESOLVED');
  assert.equal(third.troubleshooting?.exitReason, 'ATTEMPT_LIMIT');
  assert.equal(third.status, 'closed');
  assert.match(third.final_reply ?? '', /生成交接单/);
  return third;
}

void test('路径一：排查上限退出 → 生成交接单 → 结构化材料持久化', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-handoff-exit';
  await exitTroubleshooting(repos, threadId);
  assert.equal(repos.snapshot().previousResolutionStatus, 'UNRESOLVED');

  // 用户请求生成交接单：TRANSFER_HUMAN → 结构化 HANDOFF_GENERATION。
  const fourth = await turn(repos, threadId, '生成交接单', [
    understanding('CONTINUE_CASE'),
    actionDecision('TRANSFER_HUMAN'),
    handoffSummary(),
  ]);
  assert.equal(fourth.status, 'transferred');
  assert.equal(fourth.final_status, 'TRANSFERRED');
  assert.match(fourth.final_reply ?? '', /已生成交接材料/);
  assert.doesNotMatch(fourth.final_reply ?? '', /已转派成功/);

  const document = fourth.handoff?.document;
  assert.ok(document, 'structured handoff document must be present');
  assert.equal(document.status, 'GENERATED');
  assert.equal(document.runId.startsWith('handoff-run-'), true);
  assert.match(document.problemDescription, /EQUIPMENT_LEDGER_VIEW/);
  assert.deepEqual(document.impactObjects, ['U10023', 'EquipFlow']);
  const systemFact = document.confirmedFacts.find((fact) => fact.statement.includes('缺少'));
  // 该 run 没有证据查询，模型引用的 E1 不在当次证据清单 → 诚实降级未验证。
  assert.equal(systemFact?.source, 'UNVERIFIED');
  assert.equal(systemFact?.evidenceId, null);
  assert.equal(systemFact?.runId, null);
  const userFact = document.confirmedFacts.find((fact) => fact.statement.includes('用户表示'));
  assert.equal(userFact?.source, 'USER_OBSERVATION');
  // 两次 UNABLE 未推进步骤：只有 S1 的呈现与观察记录。
  assert.equal(document.stepsTaken.length, 1);
  assert.equal(document.stepsTaken[0].stepIndex, 1);
  assert.equal(document.stepsTaken[0].title, '核验导出权限');
  assert.equal(document.stepsTaken[0].observationOutcome, 'UNABLE');
  assert.match(document.stepsTaken[0].observationText ?? '', /无法操作/);
  assert.equal(document.unknowns.includes('权限申请审批进度未知。'), true);
  assert.equal(document.suggestedNextSteps.length, 1);

  // 持久化：checkpoint 与 run handoff_json 都带材料，刷新后可见。
  const checkpointDocument = repos.snapshot().checkpoint?.handoff;
  assert.equal(checkpointDocument?.handoffId, document.handoffId);
  const storedRun = await repos.runs.getRun({ runId: document.runId, userId: OWNER.userId });
  assert.equal(storedRun?.handoff?.document?.handoffId, document.handoffId);
  assert.equal(storedRun?.agentTerminalStatus, 'transferred');
  assert.equal(repos.snapshot().status, 'TRANSFERRED');
});

void test('来源装订：当次 Run 证据清单内的 SYSTEM 事实保留 evidenceId 与 runId', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-handoff-evidence';
  // 单 run 内先查询权限（E1 进入当次证据清单），再决定转人工生成交接。
  const first = await turn(repos, threadId, '帮我查一下账号 U10023 的权限，这个问题我处理不了，生成交接单', [
    understanding('EXECUTE_CHANGE'),
    actionDecision('SEARCH'),
    {
      selected_tool: 'permission_query',
      tool_name: 'permission_query',
      arguments: { user_id: 'U10023', system_id: 'EquipFlow' },
      expected_resolution: '读取权限缺失列表',
      goal: 'g',
    },
    {
      evidence_sufficient: true,
      summary: 'U10023 缺少 EQUIPMENT_LEDGER_VIEW',
      confirmed_facts: ['U10023 缺少 EQUIPMENT_LEDGER_VIEW'],
      unresolved_questions: [],
      recommended_action: 'TRANSFER_HUMAN',
    },
    actionDecision('TRANSFER_HUMAN'),
    handoffSummary(),
  ]);
  assert.equal(first.status, 'transferred');
  const document = first.handoff?.document;
  assert.ok(document);
  const systemFact = document.confirmedFacts.find((fact) => fact.statement.includes('缺少'));
  assert.equal(systemFact?.source, 'SYSTEM_EVIDENCE');
  assert.equal(systemFact?.evidenceId, 'E1');
  assert.equal(systemFact?.runId, document.runId);
  // 证据也随 run 持久化，接手人可追溯。
  const storedRun = await repos.runs.getRun({ runId: document.runId, userId: OWNER.userId });
  assert.equal(storedRun?.evidence.some((item) => item.evidenceId === 'E1'), true);
});

void test('路径二：排查进行中主动转人工 → 退出后经一步生成交接，材料与会话记录并存', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-handoff-active';
  const first = await turn(repos, threadId, '工单 WO20260001 卡在审批中三天了', [
    understanding('DIAGNOSE'),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
  ]);
  assert.equal(first.troubleshooting?.status, 'AWAITING_OBSERVATION');

  // 进行中的排查会话由 SOP 决策节点处理退出（MVP2.0 路由契约不变）。
  const second = await turn(repos, threadId, '这个问题我处理不了，转给值班同事吧', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'EXIT_UNRESOLVED', unknowns: ['需要人工接手处理'] }),
  ]);
  assert.equal(second.troubleshooting?.status, 'EXITED_UNRESOLVED');
  assert.match(second.final_reply ?? '', /生成交接单/);

  const third = await turn(repos, threadId, '生成交接单', [
    understanding('CONTINUE_CASE'),
    actionDecision('TRANSFER_HUMAN'),
    handoffSummary({ impact_objects: ['WO20260001'] }),
  ]);
  assert.equal(third.status, 'transferred');
  const document = third.handoff?.document;
  assert.ok(document);
  assert.deepEqual(document.impactObjects, ['WO20260001']);
  assert.equal(document.stepsTaken.length, 1);
  assert.equal(document.stepsTaken[0].title, '核对工单当前节点与处理人');
  // 排查会话仍在 checkpoint 中（未被交接覆盖）。
  assert.equal(repos.snapshot().checkpoint?.troubleshooting?.status, 'EXITED_UNRESOLVED');
  assert.equal(repos.snapshot().checkpoint?.troubleshooting?.steps.length, 1);
});

void test('路径三：生成后继续对话，材料随会话保留；用户补充与系统摘要分离', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-handoff-continue';
  await exitTroubleshooting(repos, threadId);
  const fourth = await turn(repos, threadId, '生成交接单', [
    understanding('CONTINUE_CASE'),
    actionDecision('TRANSFER_HUMAN'),
    handoffSummary(),
  ]);
  const document = fourth.handoff?.document;
  assert.ok(document);

  // 用户补充（走仓库更新通道，等价于 PATCH API 的服务端路径）。
  const updated = await repos.conversations.updateHandoffSupplement!({
    threadId,
    userId: OWNER.userId,
    fields: {
      impactScope: '华东区全部门店',
      contact: '值班电话 8000',
      expectedBy: '今天 18:00 前',
      notes: '报错截图已发值班群。',
    },
  });
  assert.equal(updated.userSupplement?.impactScope, '华东区全部门店');
  assert.equal(repos.snapshot().checkpoint?.handoff?.userSupplement?.contact, '值班电话 8000');

  // 继续对话：材料随 checkpoint 恢复到新 run 并可再补充。
  const fifth = await turn(repos, threadId, '补充一下：影响范围是华东区全部门店', [
    understanding('CONTINUE_CASE'),
    actionDecision('REPLY'),
    replyPlan(),
  ]);
  const carried = fifth.handoff?.document;
  assert.ok(carried, 'handoff document must survive subsequent runs');
  assert.equal(carried.userSupplement?.impactScope, '华东区全部门店');
  // 系统摘要未被用户补充污染。
  assert.equal(carried.problemDescription, document.problemDescription);
  assert.equal(carried.confirmedFacts.length, document.confirmedFacts.length);

  // 未生成交接的线程拒绝补充。
  const other = memoryConversations();
  await assert.rejects(
    other.conversations.updateHandoffSupplement!({
      threadId: 'thread-nope',
      userId: OWNER.userId,
      fields: { impactScope: 'x', contact: null, expectedBy: null, notes: null },
    }),
    /has not been generated/,
  );
});

void test('旧能力不退化：harness 强制转人工（工具策略拒绝）保持 MVP1 grounded plan 路径', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-handoff-legacy';
  // 模型选择了不存在的写工具 → 工具策略拒绝 → 安全转人工（无显式
  // TRANSFER_HUMAN 决策、无排查会话）→ 旧 grounded plan 路径。
  const first = await turn(repos, threadId, '帮我直接改一下权限', [
    understanding('EXECUTE_CHANGE'),
    actionDecision('SEARCH'),
    {
      selected_tool: 'permission_mutation',
      tool_name: 'permission_mutation',
      arguments: { user_id: 'U10023' },
      expected_resolution: '直接授权',
      goal: 'g',
    },
    {
      terminal_mode: 'TRANSFER_HUMAN',
      presentation_intent: 'HANDOFF',
      evidence_references: [],
      limitation: 'REMEDIATION_UNAVAILABLE',
      clarification_target: 'GENERIC',
    },
  ]);
  assert.equal(first.status, 'transferred');
  assert.equal(first.handoff?.document, null);
  assert.equal(first.handoff?.required, true);
  assert.ok(first.handoff?.summary);
  // checkpoint 无交接材料。
  assert.equal(repos.snapshot().checkpoint?.handoff, null);
});;

void test('跨 Run 交接：首轮查询证据经 checkpoint 传入后续排查退出与无工具 handoff', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-handoff-prior-run';

  const lookup = await turn(repos, threadId, '请查询账号 U10023 在 EquipFlow 的权限', [
    understanding('CHECK_STATUS'),
    actionDecision('SEARCH'),
    {
      selected_tool: 'permission_query',
      tool_name: 'permission_query',
      arguments: { user_id: 'U10023', system_id: 'EquipFlow' },
      expected_resolution: '读取当前权限状态',
      goal: 'g',
    },
    {
      evidence_sufficient: true,
      summary: 'U10023 缺少 EQUIPMENT_LEDGER_VIEW',
      confirmed_facts: ['U10023 缺少 EQUIPMENT_LEDGER_VIEW'],
      unresolved_questions: [],
      recommended_action: 'REPLY',
    },
    actionDecision('REPLY'),
    replyPlan(),
  ], 'run-1');
  assert.equal(lookup.status, 'completed');
  const firstCheckpoint = repos.snapshot().checkpoint;
  assert.equal(firstCheckpoint?.priorEvidence?.length, 1);
  assert.equal(firstCheckpoint?.priorEvidence?.[0].evidenceId, 'E1');
  const lookupRunId = firstCheckpoint?.priorEvidence?.[0].runId;
  assert.ok(lookupRunId);

  await exitTroubleshooting(repos, threadId);

  const handoff = await turn(repos, threadId, '生成交接单', [
    understanding('CONTINUE_CASE'),
    actionDecision('TRANSFER_HUMAN'),
    handoffSummary({
      confirmed_facts: [
        { statement: '上一轮查询确认账号缺少权限。', evidence_id: 'P1', source: 'SYSTEM' },
      ],
    }),
  ], 'run-N');
  assert.equal(handoff.status, 'transferred');
  const document = handoff.handoff?.document;
  assert.ok(document);
  assert.equal(lookupRunId, 'run-1');
  assert.equal(document.runId, 'run-N');
  const fact = document.confirmedFacts[0];
  assert.deepEqual([fact.source, fact.evidenceId, fact.runId], ['SYSTEM_EVIDENCE', 'E1', lookupRunId]);

  // The final handoff run used only the structured summary; its evidence
  // collection is empty while the prior binding remains traceable.
  const storedRun = await repos.runs.getRun({ runId: document.runId, userId: OWNER.userId });
  assert.deepEqual(storedRun?.evidence, []);
  assert.equal(repos.snapshot().checkpoint?.priorEvidence?.[0].runId, lookupRunId);
});
