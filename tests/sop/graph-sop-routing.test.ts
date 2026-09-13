import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
  type ModelProvider,
} from '../../lib/agent/model';
import type { ConversationStatus, OwnerIdentity, RecentCheckpoint, ResolutionStatus } from '../../lib/agent/types';
import { executeChat, type SiteRuntime } from '../../lib/server/runtime';
import type { ChatInput } from '../../lib/server/api';
import {
  ConversationConflictError,
  type ConversationLease,
  type ConversationRepository,
  type ConversationThreadDetail,
  type ConversationThreadRecord,
  type RunRepository,
  type RunRecordSummary,
} from '../../lib/server/persistence/contracts';
import { ToolRegistry } from '../../lib/agent/tools';
import type { RunRecord } from '../../lib/agent/types';

/**
 * MVP2.0 路由修复（P1-1）图集成测试：
 * 1) NOT_SOP 判定在一次运行内粘滞——排查决策已确认无匹配后，ACTION_DECISION
 *    再次选择 SOP_GUIDE 不再回到 sop_decide 空转，而是走澄清节点给用户
 *    非空诚实回复（浏览器复现的 SOP_GUIDE↔NOT_SOP 死循环护栏）。
 * 2) 排查进行中用户要求转人工 → EXIT_UNRESOLVED 收尾 → 「生成交接单」走
 *    TRANSFER_HUMAN 生成结构化交接材料（steps_taken 非空）。
 * 3) END_CONVERSATION 终态也必须有非空收尾回复，不再返回 null。
 */

const OWNER: OwnerIdentity = {
  userId: 'sop-routing-owner',
  email: 'sop-routing@example.invalid',
  displayName: 'SOP routing owner',
};

function understanding(requestType: string, entities: Record<string, unknown> = {}) {
  return {
    primary_intent: 'WORKFLOW_ISSUE',
    request_type: requestType,
    symptom: '工单停留审批中',
    entities,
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
    guidance: '按 SOP 推进。',
    ...overrides,
  };
}

function actionDecision(action: string) {
  return { action, goal: 'bounded test goal', rationale: 'bounded test rationale' };
}

function askPlan() {
  return {
    terminal_mode: 'ASK_USER',
    presentation_intent: 'CLARIFICATION',
    evidence_references: [],
    limitation: 'EVIDENCE_INSUFFICIENT',
    clarification_target: 'GENERIC',
  };
}

/** 结构化交接摘要（HANDOFF_GENERATION 扩展形态输出）。 */
function handoffSummary(overrides: Record<string, unknown> = {}) {
  return {
    problem_description: '工单停留审批中三天，催办与升级路径已尝试。',
    impact_objects: ['WO20260001'],
    confirmed_facts: [{ statement: '用户表示审批人出差且无审批权限。', evidence_id: null, source: 'USER' }],
    unknowns: ['审批人权限状态未知。'],
    suggested_next_steps: ['值班同事联系备用审批人。'],
    ...overrides,
  };
}

function gateway(provider: ModelProvider): ModelGateway {
  const routes = defaultRoutes('sop-routing-test-model');
  routes.CHEAP = { provider: 'sop-routing-test', model: 'sop-routing-test-model' };
  routes.STRONG = routes.CHEAP;
  routes.FALLBACK = routes.CHEAP;
  return new ModelGateway({ routes, providers: { 'sop-routing-test': provider } });
}

/** In-memory conversation repository with D1-equivalent checkpoint semantics. */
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
    get: async () => null,
    getThread: async (): Promise<ConversationThreadDetail | null> => null,
    list: async () => [],
    listThreads: async () => [],
  };
  const runs: RunRepository = {
    createStarted: async () => undefined,
    finalizeSucceeded: async () => undefined,
    finalizeFailed: async () => undefined,
    get: async () => null as RunRecord | null,
    getRun: async () => null as RunRecord | null,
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
    originalQuery: 'sop-routing',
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
    toolRegistry: new ToolRegistry(),
    repositories: { conversations: repos.conversations, runs: repos.runs },
    environment: {},
  };
}

interface RoutingTestResponse {
  status: string;
  final_reply: string | null;
  final_status?: string;
  handoff?: { document?: { stepsTaken?: unknown[]; status?: string } | null } | null;
  troubleshooting: {
    status: string;
    exitReason?: string | null;
    steps?: unknown[];
  } | null;
}

let runCounter = 0;

async function turn(
  repos: ReturnType<typeof memoryConversations>,
  threadId: string,
  message: string,
  responses: unknown[],
): Promise<RoutingTestResponse> {
  runCounter += 1;
  const result = await executeChat(
    runtime(new MockModelProvider(responses), repos),
    OWNER,
    { message, threadId, runId: null, sourceContext: { channel: 'sop-routing-test' } } satisfies ChatInput,
    `sop-routing-req-${runCounter}`,
    `sop-routing-run-${runCounter}`,
    threadId,
  );
  return result as unknown as RoutingTestResponse;
}

void test('NOT_SOP 粘滞：已确认无匹配后重复 SOP_GUIDE 不再空转，澄清节点给非空回复', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-sticky';
  const provider = new MockModelProvider([
    understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'NOT_SOP' }),
    // 模型无视 sop_hint 再次选择 SOP_GUIDE：粘滞护栏必须拦截，不能回到
    // sop_decide 形成 SOP_GUIDE↔NOT_SOP 振荡直到运行上限。
    actionDecision('SOP_GUIDE'),
    askPlan(),
  ]);
  runCounter += 1;
  const result = await executeChat(
    runtime(provider, repos),
    OWNER,
    { message: '帮我看看这个工单为什么一直不动', threadId, runId: null, sourceContext: { channel: 'sop-routing-test' } } satisfies ChatInput,
    `sop-routing-req-${runCounter}`,
    `sop-routing-run-${runCounter}`,
    threadId,
  );
  const response = result as unknown as RoutingTestResponse;
  assert.equal(response.status, 'waiting_user');
  assert.ok(response.final_reply && response.final_reply.length > 0, 'sticky guard ends with a non-empty user-facing reply');
  assert.equal(response.troubleshooting, null, 'no fabricated troubleshooting session');
  const sopDecideCalls = provider.invocations.filter((item) => item.task === 'SOP_STEP_DECISION').length;
  assert.equal(sopDecideCalls, 1, 'sop_decide is not re-entered after NOT_SOP is sticky');
  const clarificationCalls = provider.invocations.filter((item) => item.task === 'CLARIFICATION').length;
  assert.equal(clarificationCalls, 1, 'repeated SOP_GUIDE falls back to an honest clarification');
});

void test('排查进行中要求转人工：EXIT_UNRESOLVED 收尾，随后生成交接单生成结构化材料', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-mid-transfer';
  await turn(repos, threadId, '工单 WO20260001 卡在审批中三天了', [
    understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
  ]);
  const exited = await turn(repos, threadId, '这个问题我处理不了，转给值班同事吧', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'EXIT_UNRESOLVED', unknowns: ['审批人权限与在岗状态未知。'] }),
  ]);
  assert.equal(exited.troubleshooting?.status, 'EXITED_UNRESOLVED');
  assert.equal(exited.troubleshooting?.exitReason, 'USER_EXIT');
  assert.ok(exited.final_reply && exited.final_reply.length > 0);

  const handed = await turn(repos, threadId, '生成交接单', [
    understanding('CONTINUE_CASE'),
    actionDecision('TRANSFER_HUMAN'),
    handoffSummary(),
  ]);
  assert.equal(handed.final_status, 'TRANSFERRED');
  assert.match(handed.final_reply ?? '', /已生成交接材料/);
  const document = handed.handoff?.document;
  assert.ok(document, 'structured handoff document must be present');
  assert.ok(document.stepsTaken && document.stepsTaken.length >= 1, 'handoff steps_taken is compiled from the session record');
});

void test('END_CONVERSATION 终态必须给用户非空诚实收尾回复', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-close';
  const closed = await turn(repos, threadId, '谢谢，问题都清楚了，结束吧', [
    understanding('CONFIRM_RESOLVED'),
    actionDecision('END_CONVERSATION'),
  ]);
  assert.equal(closed.final_status, 'CLOSED');
  assert.ok(closed.final_reply && closed.final_reply.length > 0, 'closed terminal must not return an empty reply');
});
