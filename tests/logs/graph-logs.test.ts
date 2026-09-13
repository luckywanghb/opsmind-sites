import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
  type ModelProvider,
} from '../../lib/agent/model';
import { runAgentWithTrace } from '../../lib/agent/graph';
import { createInitialState } from '../../lib/agent/types';
import { startSopSession } from '../../lib/sop/machine';
import type {
  ConversationStatus,
  HandoffDocument,
  OwnerIdentity,
  RecentCheckpoint,
  ResolutionStatus,
  RunRecord,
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
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';

/**
 * MVP2.2 受限日志检索 graph 集成测试：真实 executeChat + LangGraph +
 * mock 模型 + 内存仓库。覆盖：常规日志查询、排查中的 QUERY_LOGS 集成、
 * 查询预算降级、挂起日志检索时选错工具的策略拒绝、同一 run 日志证据
 * 装订进交接材料。
 */

const OWNER: OwnerIdentity = {
  userId: 'logs-owner',
  email: 'logs-owner@example.invalid',
  displayName: 'Logs owner',
};

function understanding(requestType: string, entities: Record<string, unknown> = {}) {
  return {
    primary_intent: 'SYSTEM_OPERATION',
    request_type: requestType,
    symptom: '异常排查',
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

function toolSelection(tool: string, args: Record<string, unknown>) {
  return {
    selected_tool: tool,
    arguments: args,
    expected_resolution: '返回当前证据',
  };
}

function review(sufficient = true) {
  return {
    evidence_sufficient: sufficient,
    summary: '日志检索返回当前证据。',
    confirmed_facts: ['日志检索在确认时间范围内返回了匹配片段。'],
    unresolved_questions: [],
    recommended_action: 'REPLY',
  };
}

function replyPlan(refs: Array<{ evidence_id: string; path: string }> = []) {
  return {
    terminal_mode: 'REPLY',
    presentation_intent: 'FACT_SUMMARY',
    evidence_references: refs,
    limitation: 'NONE',
    clarification_target: 'GENERIC',
  };
}

function handoffSummary(overrides: Record<string, unknown> = {}) {
  return {
    problem_description: 'EquipFlow 在 2026-09-04 凌晨出现异常，日志与事件已核查。',
    impact_objects: ['EquipFlow'],
    confirmed_facts: [
      {
        statement:
          '日志检索（EquipFlow，2026-09-04T02:00 至 04:00+08:00）返回 EF-AUTH-5001 认证超时片段，与事件时间重叠（仅说明相关）。',
        evidence_id: 'E1',
        source: 'SYSTEM',
      },
    ],
    unknowns: ['根因未确认。'],
    suggested_next_steps: ['值班运维核对认证中心链路。'],
    ...overrides,
  };
}

const LOG_ARGS = {
  system_id: 'EquipFlow',
  start: '2026-09-04T02:00:00+08:00',
  end: '2026-09-04T04:00:00+08:00',
  level: 'ERROR',
};

function gateway(provider: ModelProvider): ModelGateway {
  const routes = defaultRoutes('logs-test-model');
  routes.CHEAP = { provider: 'logs-test', model: 'logs-test-model' };
  routes.STRONG = routes.CHEAP;
  routes.FALLBACK = routes.CHEAP;
  return new ModelGateway({ routes, providers: { 'logs-test': provider } });
}

function memoryConversations() {
  const state: {
    checkpoint: RecentCheckpoint | null;
    revision: number;
    activeRunId: string | null;
    status: ConversationStatus;
    previousResolutionStatus: ResolutionStatus;
    turns: number;
    lastRunId: string | null;
  } = {
    checkpoint: null,
    revision: 0,
    activeRunId: null,
    status: 'ACTIVE',
    previousResolutionStatus: 'UNKNOWN',
    turns: 0,
    lastRunId: null,
  };
  const storedRuns = new Map<string, RunRecord>();
  const conversations: ConversationRepository = {
    beginRun: async (input) => {
      if (state.activeRunId) throw new ConversationConflictError('thread busy');
      state.activeRunId = input.runId;
      state.lastRunId = input.runId;
      state.turns += 1;
      return {
        threadId: input.threadId,
        ownerUserId: input.userId,
        requestId: input.requestId,
        runId: input.runId,
        revision: state.revision,
        userTurnSequence: state.turns,
        context: { threadId: input.threadId, checkpoint: state.checkpoint, recentTurns: [] },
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
    lastRunId: () => state.lastRunId,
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
    originalQuery: 'logs',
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

interface LogsTestResponse {
  status: string;
  final_status: string | null;
  final_reply: string | null;
  handoff: { required: boolean; document: HandoffDocument | null } | null;
  troubleshooting: {
    status: string;
    currentStep?: { stepId: string } | null;
    presentedSteps?: number;
  } | null;
}

let runCounter = 0;

async function turn(
  repos: ReturnType<typeof memoryConversations>,
  threadId: string,
  message: string,
  responses: unknown[],
): Promise<LogsTestResponse> {
  runCounter += 1;
  const result = await executeChat(
    runtime(new MockModelProvider(responses), repos),
    OWNER,
    { message, threadId, runId: null, sourceContext: { channel: 'logs-test' } } satisfies ChatInput,
    `logs-req-${runCounter}`,
    `logs-run-${runCounter}`,
    threadId,
  );
  return result as unknown as LogsTestResponse;
}

void test('常规路径：日志检索返回真实片段，回答经证据装订呈现', async () => {
  const repos = memoryConversations();
  const result = await turn(repos, 'thread-logs-plain', '帮我查一下 EquipFlow 在 2026-09-04 凌晨 2 点到 4 点的 ERROR 日志', [
    understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
    actionDecision('SEARCH'),
    toolSelection('log_query', LOG_ARGS),
    review(),
    actionDecision('REPLY'),
    replyPlan([
      { evidence_id: 'E1', path: 'key_fields.entries' },
      { evidence_id: 'E1', path: 'key_fields.matched_total' },
    ]),
  ]);
  assert.equal(result.status, 'completed');
  assert.match(result.final_reply ?? '', /日志检索结果/);
  assert.match(result.final_reply ?? '', /EF-AUTH-5001/);
  assert.match(result.final_reply ?? '', /总命中数/);

  const run = await repos.runs.getRun({ runId: repos.lastRunId()!, userId: OWNER.userId });
  assert.ok(run);
  const logEvidence = run.evidence.find((item) => item.source === 'log_query');
  assert.ok(logEvidence, 'log_query evidence recorded');
  assert.equal(logEvidence.metadata.result_status, 'found');
  assert.equal(logEvidence.keyFields.matched_total, 6);
  assert.equal(logEvidence.keyFields.truncated, false);
  assert.ok(Array.isArray(logEvidence.keyFields.entries));
  assert.equal(logEvidence.keyFields.system_id, 'EquipFlow');
  assert.equal(logEvidence.keyFields.start, LOG_ARGS.start);
  // 与事件时间重叠但无因果的报表任务记录也在窗口内，保持 incident_id 为 null。
  const entries = logEvidence.keyFields.entries as Array<{ incident_id: string | null; error_code: string | null }>;
  const batch = entries.find((entry) => entry.error_code === 'EF-REPORT-9010');
  assert.ok(batch);
  assert.equal(batch.incident_id, null);
});

void test('排查集成：QUERY_LOGS 执行受限日志检索并带回证据，不推进步骤', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-logs-sop';

  const first = await turn(repos, threadId, '故障申报后一直没人处理，事件停在处理中', [
    understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-INCIDENT-STALL-001', guidance: '先核对事件状态。' }),
  ]);
  assert.equal(first.troubleshooting?.currentStep?.stepId, 'S1');

  const second = await turn(repos, threadId, '这一步已完成：核验事件当前状态', [
    understanding('CONTINUE_CASE', { system_id: 'EquipFlow' }),
    sopDecision({ decision: 'RECORD_OBSERVATION', observation_outcome: 'EFFECTIVE', guidance: '继续确认处理人。' }),
  ]);
  assert.equal(second.troubleshooting?.currentStep?.stepId, 'S2');

  // Turn 3: 模型选择 QUERY_LOGS → 受限 log_query → 审阅 → 回到排查决策呈现。
  const third = await turn(repos, threadId, '先帮我查一下 9 月 4 日凌晨 2 点到 4 点的错误日志', [
    understanding('CONTINUE_CASE', { system_id: 'EquipFlow' }),
    sopDecision({ decision: 'QUERY_LOGS', guidance: '先检索该时段日志。' }),
    toolSelection('log_query', LOG_ARGS),
    review(),
    sopDecision({
      decision: 'PRESENT_STEP',
      guidance: '该时段日志出现 EF-AUTH-5001 认证超时，与事件时间重叠（仅说明相关，不能认定根因）。',
    }),
  ]);
  assert.equal(third.status, 'waiting_user');
  assert.match(third.final_reply ?? '', /仅说明相关/);
  assert.match(third.final_reply ?? '', /排查步骤 2\/5/);
  // 不推进步骤：仍停留在 S2，呈现数不变。
  assert.equal(third.troubleshooting?.currentStep?.stepId, 'S2');
  assert.equal(third.troubleshooting?.presentedSteps, 2);

  const run = await repos.runs.getRun({ runId: repos.lastRunId()!, userId: OWNER.userId });
  assert.ok(run);
  const logEvidence = run.evidence.find((item) => item.source === 'log_query');
  assert.ok(logEvidence, 'log evidence recorded inside the troubleshooting run');
  const nodeSequence = run.steps.map((step) => step.node);
  const sopIndices = nodeSequence.reduce<number[]>(
    (acc, node, index) => (node === 'sop_decide' ? [...acc, index] : acc),
    [],
  );
  assert.equal(sopIndices.length, 2, 'sop_decide runs before and after the log query');
  const toolIndex = nodeSequence.indexOf('execute_tool');
  assert.ok(sopIndices[0] < toolIndex && toolIndex < sopIndices[1]);

  // 会话状态完整持久化，刷新后可继续。
  const snap = repos.snapshot();
  assert.equal(snap.checkpoint?.troubleshooting?.currentStepId, 'S2');
  assert.equal(snap.checkpoint?.troubleshooting?.status, 'AWAITING_OBSERVATION');
});

void test('同一 run 的日志证据可装订进交接材料（来源+查询条件）', async () => {
  const repos = memoryConversations();
  const result = await turn(repos, 'thread-logs-handoff', '查完 9 月 4 日凌晨的日志后给我生成交接单', [
    understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
    actionDecision('SEARCH'),
    toolSelection('log_query', LOG_ARGS),
    review(),
    actionDecision('TRANSFER_HUMAN'),
    handoffSummary(),
  ]);
  assert.equal(result.status, 'transferred');
  const document = result.handoff?.document;
  assert.ok(document);
  const fact = document.confirmedFacts.find((item) => item.statement.includes('EF-AUTH-5001'));
  assert.ok(fact);
  assert.equal(fact.source, 'SYSTEM_EVIDENCE');
  assert.equal(fact.evidenceId, 'E1');
  assert.equal(fact.runId, document.runId);
  assert.ok(fact.runId && fact.runId.startsWith('logs-run-'));
  // 语句内带查询条件（系统与时间范围），接手人可复现。
  assert.match(fact.statement, /EquipFlow/);
  assert.match(fact.statement, /2026-09-04/);
});

void test('排查中挂起日志检索时选错工具被策略拒绝并安全转人工', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-logs-policy';
  await turn(repos, threadId, '故障申报后一直没人处理，事件停在处理中', [
    understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-INCIDENT-STALL-001' }),
  ]);

  const result = await turn(repos, threadId, '先查一下日志', [
    understanding('CONTINUE_CASE', { system_id: 'EquipFlow' }),
    sopDecision({ decision: 'QUERY_LOGS', guidance: '先检索日志。' }),
    // 挂起日志检索期间选择了其他工具：策略拒绝。
    toolSelection('incident_query', { system_id: 'EquipFlow' }),
    handoffSummary({ confirmed_facts: [] }),
  ]);
  assert.equal(result.status, 'transferred');
  assert.ok(result.handoff?.document, 'structured handoff generated as the safe fallback');
  // 会话不被破坏，仍等待观察。
  assert.equal(repos.snapshot().checkpoint?.troubleshooting?.status, 'AWAITING_OBSERVATION');
});

void test('查询预算用尽时 QUERY_LOGS 降级为重新呈现且如实提示', async () => {
  const now = new Date().toISOString();
  const { session } = startSopSession({
    threadId: 'thread-budget',
    sopDocumentId: 'SOP-INCIDENT-STALL-001',
    now,
  });
  const state = createInitialState({
    threadId: 'thread-budget',
    message: '先查一下日志',
    identity: {
      userId: OWNER.userId,
      siteId: null,
      department: null,
      roles: [],
      sourceContext: {},
    },
  });
  const withSession = {
    ...state,
    troubleshooting: session,
    loop: { ...state.loop, toolCallCount: state.loop.maxToolCalls },
  };
  const provider = new MockModelProvider([
    understanding('CONTINUE_CASE', { system_id: 'EquipFlow' }),
    sopDecision({ decision: 'QUERY_LOGS', guidance: '先检索日志。' }),
  ]);
  const result = await runAgentWithTrace(withSession, gateway(provider));
  assert.match(result.state.response.message ?? '', /未能执行日志检索/);
  // 没有执行任何工具调用，会话保持原步骤。
  const toolNodes = result.trace.filter((step) => step.node === 'execute_tool');
  assert.equal(toolNodes.length, 0);
  assert.equal(result.state.troubleshooting?.currentStepId, 'S1');
});

void test('暂停中的会话拒绝 QUERY_LOGS 并安全回退常规路径', async () => {
  const repos = memoryConversations();
  const threadId = 'thread-logs-paused';
  await turn(repos, threadId, '故障申报后一直没人处理，事件停在处理中', [
    understanding('DIAGNOSE', { system_id: 'EquipFlow' }),
    actionDecision('SOP_GUIDE'),
    sopDecision({ decision: 'START', sop_document_id: 'SOP-INCIDENT-STALL-001' }),
  ]);
  const paused = await turn(repos, threadId, '暂停排查', [
    understanding('CONTINUE_CASE'),
    sopDecision({ decision: 'PAUSE', guidance: '已暂停。' }),
  ]);
  assert.equal(paused.troubleshooting?.status, 'PAUSED');

  // 暂停中模型（错误地）选择 QUERY_LOGS：状态机拒绝 → 回退常规路径。
  const result = await turn(repos, threadId, '现在帮我查一下日志', [
    understanding('CONTINUE_CASE', { system_id: 'EquipFlow' }),
    sopDecision({ decision: 'QUERY_LOGS', guidance: '先检索日志。' }),
    actionDecision('SEARCH'),
    toolSelection('log_query', LOG_ARGS),
    review(),
    actionDecision('REPLY'),
    replyPlan([{ evidence_id: 'E1', path: 'key_fields.entries' }]),
  ]);
  assert.equal(result.status, 'completed');
  assert.match(result.final_reply ?? '', /日志检索结果/);
  // 会话保持 PAUSED，不被日志查询改动。
  assert.equal(repos.snapshot().checkpoint?.troubleshooting?.status, 'PAUSED');
});
