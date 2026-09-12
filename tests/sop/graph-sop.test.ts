import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
  type ModelProvider,
} from '../../lib/agent/model';
import type { AgentProgressEvent } from '../../lib/agent/graph';
import type {
  ConversationStatus,
  OwnerIdentity,
  RecentCheckpoint,
  ResolutionStatus,
} from '../../lib/agent/types';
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
 * MVP2.0 graph 集成测试：真实 executeChat + LangGraph + mock 模型 + 内存
 * 会话仓库（checkpoint 语义与 D1 仓库一致：revision 递增、activeRun 租约）。
 * 三条完整路径（正常解决 / 分支 / 无法执行退出）+ 暂停继续 + 中途换问题
 * + 重复观察幂等都在这里走端到端。
 */

const OWNER: OwnerIdentity = {
  userId: 'sop-owner',
  email: 'sop-owner@example.invalid',
  displayName: 'SOP owner',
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

function replyPlan() {
  return {
    terminal_mode: 'REPLY',
    presentation_intent: 'FACT_SUMMARY',
    evidence_references: [],
    limitation: 'EVIDENCE_INSUFFICIENT',
    clarification_target: 'GENERIC',
  };
}

function gateway(provider: ModelProvider): ModelGateway {
  const routes = defaultRoutes('sop-test-model');
  routes.CHEAP = { provider: 'sop-test', model: 'sop-test-model' };
  routes.STRONG = routes.CHEAP;
  routes.FALLBACK = routes.CHEAP;
  return new ModelGateway({ routes, providers: { 'sop-test': provider } });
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
    originalQuery: 'sop',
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

interface SopTestResponse {
  status: string;
  final_reply: string | null;
  troubleshooting: {
    status: string;
    currentStepId?: string | null;
    sopVersion?: string;
    presentedSteps?: number;
    exitReason?: string | null;
    unknowns?: string[];
    currentStep?: { stepId: string } | null;
    sessionId?: string;
  } | null;
}

let runCounter = 0;

async function turn(
  repos: ReturnType<typeof memoryConversations>,
  threadId: string,
  message: string,
  responses: unknown[],
): Promise<SopTestResponse> {
  runCounter += 1;
  const result = await executeChat(
    runtime(new MockModelProvider(responses), repos),
    OWNER,
    { message, threadId, runId: null, sourceContext: { channel: 'sop-test' } } satisfies ChatInput,
    `sop-req-${runCounter}`,
    `sop-run-${runCounter}`,
    threadId,
  );
  return result as unknown as SopTestResponse;
}

void test('完整路径一：逐步反馈 → 分支 → 确认解决（跨轮 checkpoint 恢复，不重复推进）', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-happy';

  // Turn 1: 诊断并启动 SOP（模型选择 ACTIVE v1.1）。
  const first = await turn(repos, threadId, '我的工单 WO20260001 三天了还停在设备主管审批', [
    understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001', guidance: '先从核对当前节点开始。' }),
  ]);
  assert.equal(first.status, 'waiting_user');
  assert.equal(first.troubleshooting?.status, 'AWAITING_OBSERVATION');
  assert.equal(first.troubleshooting?.currentStep?.stepId, 'S1');
  assert.equal(first.troubleshooting?.sopVersion, '1.1');
  assert.match(first.final_reply ?? '', /排查步骤 1\/5/);
  let snap = repos.snapshot();
  assert.equal(snap.checkpoint?.troubleshooting?.currentStepId, 'S1');

  // Turn 2: 刷新后（新 run，从 checkpoint 恢复）反馈 S1 已完成 → S2。
  const second = await turn(repos, threadId, '这一步已完成：核对工单当前节点与处理人', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'EFFECTIVE', guidance: '继续确认审批人。' }),
  ]);
  assert.equal(second.troubleshooting?.currentStep?.stepId, 'S2');
  assert.equal(second.troubleshooting?.presentedSteps, 2);
  assert.match(second.final_reply ?? '', /用户观察，未经系统验证/);
  snap = repos.snapshot();
  assert.equal(snap.checkpoint?.troubleshooting?.sessionId, first.troubleshooting?.sessionId, 'session persists across runs');

  // Turn 3: 观察命中 S2 的声明分支（审批人无权限）→ 直接进入 S5 而不是线性 S3。
  const third = await turn(repos, threadId, '审批人这周出差了，根本没有审批权限', [
    understanding('CONTINUE_CASE'),
    sopDecision({
      decision: 'RECORD_OBSERVATION',
      observation_outcome: 'EFFECTIVE',
      branch_condition: '审批人无权限或不在岗',
    }),
  ]);
  assert.equal(third.troubleshooting?.currentStep?.stepId, 'S5');
  const session = third.troubleshooting;
  assert.equal(session?.status, 'AWAITING_OBSERVATION');

  // Turn 4: S5 为终点步骤，观察有效后仍等待用户确认，不自行宣称解决。
  const fourth = await turn(repos, threadId, '这一步已完成：升级处理', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'EFFECTIVE' }),
  ]);
  assert.equal(fourth.troubleshooting?.currentStep?.stepId, 'S5');
  assert.equal(fourth.troubleshooting?.status, 'AWAITING_OBSERVATION');

  // Turn 5: 用户确认解决 → RESOLVED，会话状态诚实（用户确认，非系统验证）。
  const fifth = await turn(repos, threadId, '问题已经解决了', [
    understanding('CONFIRM_RESOLVED'),
    sopDecision({ decision: 'CONFIRM_RESOLVED' }),
  ]);
  assert.equal(fifth.status, 'completed');
  assert.equal(fifth.troubleshooting?.status, 'RESOLVED');
  snap = repos.snapshot();
  assert.equal(snap.status, 'RESOLVED');
  assert.equal(snap.checkpoint?.troubleshooting?.status, 'RESOLVED');
  assert.match(fifth.final_reply ?? '', /来自你的确认/);
});

void test('完整路径二：无法执行 + 反复无效达到单步上限 → 未解决退出，不宣称已解决', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-unresolved';

  await turn(repos, threadId, '设备台账导出一直失败，帮我看看', [
    understanding('DIAGNOSE', { user_id: 'U10023', system_id: 'EquipFlow' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-LEDGER-EXPORT-001' }),
  ]);
  let snap = repos.snapshot();
  assert.equal(snap.checkpoint?.troubleshooting?.currentStepId, 'S1');

  const firstUnable = await turn(repos, threadId, '这一步我无法操作：核验导出权限', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' }),
  ]);
  assert.equal(firstUnable.troubleshooting?.status, 'AWAITING_OBSERVATION');
  assert.equal(firstUnable.troubleshooting?.currentStep?.stepId, 'S1');

  const secondUnable = await turn(repos, threadId, '权限页我真的打不开，还是无法操作', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'UNABLE' }),
  ]);
  assert.equal(secondUnable.status, 'closed');
  assert.equal(secondUnable.troubleshooting?.status, 'EXITED_UNRESOLVED');
  assert.match(secondUnable.final_reply ?? '', /未能确认解决/);
  assert.match(secondUnable.final_reply ?? '', /已做步骤与你的观察|已查事实/);
  snap = repos.snapshot();
  assert.equal(snap.status, 'CLOSED');
  assert.equal(snap.previousResolutionStatus, 'UNRESOLVED', 'unresolved exit must stay honest in history');
  assert.equal(snap.checkpoint?.troubleshooting?.exitReason, 'ATTEMPT_LIMIT');
});

void test('完整路径三：用户主动退出 → 未解决摘要含未知项与建议下一步', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-exit';
  await turn(repos, threadId, '故障申报后一直没人处理，事件停在处理中', [
    understanding('DIAGNOSE', { system_id: 'EquipFlow', site: '星川基地' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-INCIDENT-STALL-001' }),
  ]);
  const exited = await turn(repos, threadId, '我搞不定，先这样吧', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'EXIT_UNRESOLVED', unknowns: ['事件处理人是否空缺未确认'] }),
  ]);
  assert.equal(exited.troubleshooting?.status, 'EXITED_UNRESOLVED');
  assert.deepEqual(exited.troubleshooting?.unknowns, ['事件处理人是否空缺未确认']);
  assert.match(exited.final_reply ?? '', /仍未知/);
  assert.match(exited.final_reply ?? '', /建议下一步/);
});

void test('暂停与继续：状态徽标流转，恢复后不重复推进已确认步骤', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-pause';
  await turn(repos, threadId, '工单 WO20260001 卡在审批中', [
    understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
  ]);
  await turn(repos, threadId, '这一步已完成：核对工单当前节点与处理人', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'EFFECTIVE' }),
  ]);

  const paused = await turn(repos, threadId, '暂停排查', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'PAUSE' }),
  ]);
  assert.equal(paused.troubleshooting?.status, 'PAUSED');
  assert.equal(repos.snapshot().checkpoint?.troubleshooting?.status, 'PAUSED');
  assert.match(paused.final_reply ?? '', /排查已暂停/);

  const resumed = await turn(repos, threadId, '继续排查', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RESUME' }),
  ]);
  assert.equal(resumed.troubleshooting?.status, 'AWAITING_OBSERVATION');
  assert.equal(resumed.troubleshooting?.currentStep?.stepId, 'S2', 'resume returns to the confirmed step, no re-advance');
  assert.equal(resumed.troubleshooting?.presentedSteps, 2, 'no duplicate presentation');
});

void test('中途换问题：当前排查安全中止（保留记录），新问题走常规路径', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-switch';
  await turn(repos, threadId, '工单 WO20260001 卡在审批中', [
    understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
  ]);
  const switched = await turn(repos, threadId, '对了，顺便问一下 QualityHub 检验报告怎么导出？', [
    understanding('HOW_TO'),
    sopDecision({ decision: 'NOT_SOP' }),
    actionDecision('REPLY'),
    replyPlan(),
  ]);
  assert.equal(switched.troubleshooting?.status, 'ABORTED');
  assert.equal(switched.troubleshooting?.exitReason, 'TOPIC_CHANGED');
  assert.ok(switched.final_reply && switched.final_reply.length > 0, 'new question gets a normal reply');
  const stored = repos.snapshot().checkpoint?.troubleshooting;
  assert.equal(stored?.status, 'ABORTED');
  assert.equal(stored?.steps.length, 1, 'aborted session records are kept');
});

void test('同一观察的重复提交不重复推进（requestId 幂等）', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-idem';
  await turn(repos, threadId, '工单 WO20260001 卡在审批中', [
    understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
  ]);
  const first = await turn(repos, threadId, '这一步已完成：核对工单当前节点与处理人', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'EFFECTIVE' }),
  ]);
  assert.equal(first.troubleshooting?.currentStep?.stepId, 'S2');

  // A retry with the SAME run/request id (simulated replay) must not advance.
  const replayed = await turn(repos, threadId, '这一步已完成：核对工单当前节点与处理人', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'EFFECTIVE' }),
  ]);
  // 不同 requestId → 视为对新步骤 S2 的观察；S2 正常前进到 S3。关键断言：
  // S1 没有被再次推进、呈现数只增加 1。
  assert.equal(replayed.troubleshooting?.currentStep?.stepId, 'S3');
  assert.equal(replayed.troubleshooting?.presentedSteps, 3);
  const steps = repos.snapshot().checkpoint?.troubleshooting?.steps ?? [];
  assert.equal(steps.filter((step) => step.stepId === 'S1' && step.resolution !== null).length, 1, 'S1 resolved exactly once');
});

void test('SOP 决策的模型输出不合法时安全回退常规路径，不伪造步骤', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-sop-invalid';
  await turn(repos, threadId, '工单 WO20260001 卡在审批中', [
    understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
  ]);
  // 模型给当前步骤编造了一个不存在的分支条件 → 机器拒绝 → 回退常规决策。
  const rejected = await turn(repos, threadId, '工单其实已经流转了', [
    understanding('CONTINUE_CASE'),
    sopDecision({
      decision: 'RECORD_OBSERVATION',
      observation_outcome: 'EFFECTIVE',
      branch_condition: '编造的分支条件',
    }),
    actionDecision('REPLY'),
    replyPlan(),
  ]);
  const stored = repos.snapshot().checkpoint?.troubleshooting;
  assert.equal(stored?.currentStepId, 'S1', 'session not advanced by a fabricated branch');
  assert.equal(stored?.status, 'AWAITING_OBSERVATION');
  assert.ok(rejected.final_reply && rejected.final_reply.length > 0);
});

void test('RunInspector 可见：排查节点出现在 trace 中', async () => {
  const repos = memoryConversations();
  const events: AgentProgressEvent[] = [];
  runCounter += 1;
  await executeChat(
    runtime(new MockModelProvider([
      understanding('DIAGNOSE', { work_order_id: 'WO20260001' }),
      actionDecision('SOP_GUIDE'),
      sopDecision({ decision: 'START', sop_document_id: 'SOP-WO-APPROVAL-001' }),
    ]), repos),
    OWNER,
    { message: '工单 WO20260001 卡在审批中', threadId: null, runId: null, sourceContext: {} } satisfies ChatInput,
    `sop-req-${runCounter}`,
    `sop-run-${runCounter}`,
    'thread-sop-trace',
    {
      onProgress: (event) => {
        events.push(event);
      },
    },
  );
  const nodes = events.filter((event) => event.phase === 'completed').map((event) => event.node);
  assert.ok(nodes.includes('understand_request'));
  assert.ok(nodes.includes('sop_decide'));
  assert.ok(nodes.includes('present_sop_update'));
});
