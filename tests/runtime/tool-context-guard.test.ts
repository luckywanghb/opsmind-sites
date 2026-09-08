import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ModelGateway,
  type ModelInvocation,
  type ModelProvider,
  type ModelRequest,
} from '../../lib/agent/model';
import { runAgentWithTrace } from '../../lib/agent/graph';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import { createInitialState, type OwnerIdentity } from '../../lib/agent/types';

const OWNER: OwnerIdentity = {
  userId: 'tool-context-guard-owner',
  email: 'tool-context-guard@example.invalid',
  displayName: 'Tool context guard owner',
};

function handoffPlan(): Record<string, unknown> {
  return {
    terminal_mode: 'TRANSFER_HUMAN',
    presentation_intent: 'HANDOFF',
    evidence_references: [],
    limitation: 'REMEDIATION_UNAVAILABLE',
    clarification_target: 'GENERIC',
  };
}

class GuardProvider implements ModelProvider {
  readonly name = 'tool-context-guard';
  readonly invocations: ModelRequest[] = [];
  private actionDecisions = 0;

  constructor(
    private readonly selectedArguments: Record<string, unknown>,
    private readonly understandingEntities: Record<string, unknown> = {
      system_id: 'EquipFlow',
      site: '星川基地',
    },
    private readonly requestType:
      | 'CHECK_STATUS'
      | 'CONTINUE_CASE' = 'CHECK_STATUS',
    private readonly selectedTool = 'incident_query',
  ) {}

  async invokeStructured(
    request: ModelRequest,
    _model: string,
  ): Promise<ModelInvocation<unknown>> {
    this.invocations.push(request);
    const value = (() => {
      switch (request.task) {
        case 'REQUEST_UNDERSTANDING':
          return {
            primary_intent: 'SYSTEM_OPERATION',
            request_type: this.requestType,
            symptom: null,
            entities: this.understandingEntities,
            risk_signal: 'NONE',
            uncertainty: null,
          };
        case 'ACTION_DECISION':
          this.actionDecisions += 1;
          return {
            action: this.actionDecisions === 1 ? 'SEARCH' : 'REPLY',
            goal:
              this.actionDecisions === 1
                ? '核实当前事件状态'
                : '返回当前事件证据',
            rationale:
              this.actionDecisions === 1
                ? '需要当前事件证据'
                : '已有当前事件证据',
          };
        case 'TOOL_SELECTION':
          return {
            selected_tool: this.selectedTool,
            arguments: this.selectedArguments,
            expected_resolution: '读取当前事件状态',
          };
        case 'HANDOFF_GENERATION':
          return handoffPlan();
        case 'TOOL_RESULT_REVIEW':
          return {
            evidence_sufficient: true,
            summary: '当前事件结果',
            confirmed_facts: [],
            unresolved_questions: [],
            recommended_action: 'REPLY',
          };
        case 'RESPONSE_GENERATION':
          return {
            terminal_mode: 'REPLY',
            presentation_intent: 'FACTS',
            evidence_references: [
              {
                evidence_id: 'E1',
                path:
                  this.selectedTool === 'work_order_query'
                    ? 'key_fields.work_order_id'
                    : 'key_fields.system_id',
              },
            ],
            limitation: 'NONE',
            clarification_target: 'GENERIC',
          };
        default:
          throw new Error(`unexpected task ${request.task}`);
      }
    })();
    return {
      value,
      metadata: {
        provider: this.name,
        model: 'deepseek-v4-pro',
        latencyMs: 0,
        requestId: `guard-${this.invocations.length}`,
      },
    };
  }
}

async function runGuardCase(
  selectedArguments: Record<string, unknown>,
  options: {
    understandingEntities?: Record<string, unknown>;
    requestType?: 'CHECK_STATUS' | 'CONTINUE_CASE';
    carriedSystemId?: string;
    carriedWorkOrderId?: string;
    recentTurns?: Array<{ role: 'USER' | 'ASSISTANT'; content: string }>;
    selectedTool?: string;
    message?: string;
  } = {},
): Promise<{
  provider: GuardProvider;
  result: Awaited<ReturnType<typeof runAgentWithTrace>>;
}> {
  const provider = new GuardProvider(
    selectedArguments,
    options.understandingEntities,
    options.requestType,
    options.selectedTool,
  );
  const gateway = new ModelGateway({
    routes: {
      CHEAP: { provider: provider.name, model: 'deepseek-v4-pro' },
      STRONG: { provider: provider.name, model: 'deepseek-v4-pro' },
      FALLBACK: { provider: provider.name, model: 'deepseek-v4-pro' },
    },
    providers: { [provider.name]: provider },
  });
  const state = createInitialState({
    threadId: 'tool-context-guard-thread',
    message: options.message ?? '请核实 EquipFlow 星川基地当前是否有故障。',
    identity: {
      userId: OWNER.userId,
      siteId: null,
      department: null,
      roles: [],
      sourceContext: { channel: 'tool-context-guard-test' },
    },
    context: {
      threadId: 'tool-context-guard-thread',
      checkpoint: null,
      recentTurns: options.recentTurns ?? [],
    },
  });
  if (options.carriedSystemId) {
    state.conversation.importantEntities.system_id = options.carriedSystemId;
  }
  if (options.carriedWorkOrderId) {
    state.conversation.importantEntities.work_order_id =
      options.carriedWorkOrderId;
    state.conversation.recentTurns.push({
      role: 'USER',
      content: `工单编号是 ${options.carriedWorkOrderId}，请继续查询。`,
    });
  }
  const result = await runAgentWithTrace(
    state,
    gateway,
    new ToolRegistry(defaultToolRegistrations()),
    { useConfiguredProfiles: true },
  );
  return { provider, result };
}

void test('known system_id omission is rejected before incident execution', async () => {
  const { provider, result } = await runGuardCase({ site: '星川基地' });

  assert.equal(result.state.task.status, 'TRANSFERRED');
  assert.equal(result.state.safety.blockedReason, 'TOOL_SELECTION_REJECTED');
  assert.equal(result.state.tool.selectedTool, null);
  assert.deepEqual(
    provider.invocations.map((request) => request.task),
    [
      'REQUEST_UNDERSTANDING',
      'ACTION_DECISION',
      'TOOL_SELECTION',
      'HANDOFF_GENERATION',
    ],
  );
  assert.equal(
    provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
    false,
  );
  assert.ok(
    result.reliabilityRecords.some(
      (record) =>
        record.node === 'select_tool' &&
        record.status === 'failed' &&
        record.failureCategory === 'tool_policy',
    ),
  );
  assert.ok(
    result.trace.some(
      (step) =>
        step.node === 'select_tool' &&
        step.status === 'blocked' &&
        step.summary === 'TOOL_SELECTION_REJECTED',
    ),
  );
});

void test('known system_id rewrite is rejected before incident execution', async () => {
  const { provider, result } = await runGuardCase({
    system_id: 'QualityHub',
    site: '星川基地',
  });

  assert.equal(result.state.task.status, 'TRANSFERRED');
  assert.equal(result.state.safety.blockedReason, 'TOOL_SELECTION_REJECTED');
  assert.deepEqual(
    provider.invocations.map((request) => request.task),
    [
      'REQUEST_UNDERSTANDING',
      'ACTION_DECISION',
      'TOOL_SELECTION',
      'HANDOFF_GENERATION',
    ],
  );
});

void test('CONTINUE_CASE may carry a prior system, while a fresh request does not inherit it', async () => {
  const continued = await runGuardCase(
    { site: '星川基地' },
    {
      understandingEntities: {},
      requestType: 'CONTINUE_CASE',
      carriedSystemId: 'EquipFlow',
    },
  );
  assert.equal(continued.result.state.task.status, 'TRANSFERRED');
  assert.equal(
    continued.result.state.safety.blockedReason,
    'TOOL_SELECTION_REJECTED',
  );
  assert.equal(
    continued.provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
    false,
  );

  const fresh = await runGuardCase(
    { site: '赤湾基地' },
    {
      understandingEntities: {},
      requestType: 'CHECK_STATUS',
      carriedSystemId: 'EquipFlow',
    },
  );
  assert.equal(fresh.result.state.task.status, 'RESOLVED');
  assert.ok(
    fresh.provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
  );
});

void test('work_order_query rejects identifiers absent from trusted sources', async () => {
  const { provider, result } = await runGuardCase(
    { work_order_id: 'WO20260904001' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: { work_order_id: 'WO20260904001' },
      requestType: 'CONTINUE_CASE',
      message: '请核实 EquipFlow 星川基地当前是否有故障。',
    },
  );

  assert.equal(result.state.task.status, 'TRANSFERRED');
  assert.equal(result.state.safety.blockedReason, 'TOOL_SELECTION_REJECTED');
  assert.equal(result.state.tool.selectedTool, null);
  assert.equal(result.state.loop.toolCallCount, 0);
  assert.equal(
    provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
    false,
  );
});

void test('work_order_query accepts an exact identifier in the current user query', async () => {
  const { provider, result } = await runGuardCase(
    { work_order_id: 'WO20260001' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: {},
      message: '请查询工单 WO20260001 当前状态。',
    },
  );

  assert.equal(result.state.task.status, 'RESOLVED');
  assert.ok(
    provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
  );
});

void test('CONTINUE_CASE may carry an exact prior work-order identifier', async () => {
  const { provider, result } = await runGuardCase(
    { work_order_id: 'WO20260001' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: {},
      requestType: 'CONTINUE_CASE',
      carriedWorkOrderId: 'WO20260001',
    },
  );

  assert.equal(result.state.task.status, 'RESOLVED');
  assert.ok(
    provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
  );
});

void test('a current work-order identifier takes precedence over a carried one and prefix matches fail', async () => {
  const carriedCase = await runGuardCase(
    { work_order_id: 'WO20260001' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: {},
      requestType: 'CONTINUE_CASE',
      carriedWorkOrderId: 'WO20260001',
      message: '继续查询工单 WO20260002 当前状态。',
    },
  );
  assert.equal(carriedCase.result.state.task.status, 'TRANSFERRED');
  assert.equal(
    carriedCase.result.state.safety.blockedReason,
    'TOOL_SELECTION_REJECTED',
  );

  const prefixCase = await runGuardCase(
    { work_order_id: 'WO-UNSEEN' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: {},
      message: '请查询工单 WO-UNSEEN-X 当前状态。',
    },
  );
  assert.equal(prefixCase.result.state.task.status, 'TRANSFERRED');
  assert.equal(
    prefixCase.result.state.safety.blockedReason,
    'TOOL_SELECTION_REJECTED',
  );
});

void test('CONTINUE_CASE rejects a work-order identifier introduced only by model understanding', async () => {
  const { provider, result } = await runGuardCase(
    { work_order_id: 'WO20260904001' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: { work_order_id: 'WO20260904001' },
      requestType: 'CONTINUE_CASE',
      message: '请核实 EquipFlow 星川基地当前是否有故障。',
    },
  );

  assert.equal(result.state.task.status, 'TRANSFERRED');
  assert.equal(result.state.safety.blockedReason, 'TOOL_SELECTION_REJECTED');
  assert.equal(result.state.tool.selectedTool, null);
  assert.equal(result.state.loop.toolCallCount, 0);
  assert.equal(
    provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
    false,
  );
});

void test('work_order_query rejects stale user history when the current query names another identifier', async () => {
  const { provider, result } = await runGuardCase(
    { work_order_id: 'WO-A' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: {},
      requestType: 'CONTINUE_CASE',
      message: '请查询工单 WO-B 当前状态。',
      recentTurns: [{ role: 'USER', content: '之前查询工单 WO-A。' }],
    },
  );

  assert.equal(result.state.task.status, 'TRANSFERRED');
  assert.equal(result.state.safety.blockedReason, 'TOOL_SELECTION_REJECTED');
  assert.equal(result.state.tool.selectedTool, null);
  assert.equal(result.state.loop.toolCallCount, 0);
  assert.equal(
    provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
    false,
  );
});

void test('work_order_query rejects a substring when the user supplied only a longer hyphenated identifier', async () => {
  const { provider, result } = await runGuardCase(
    { work_order_id: 'WO-UNSEEN' },
    {
      selectedTool: 'work_order_query',
      understandingEntities: {},
      message: '用户提供的工单是 WO-UNSEEN-X，请查询它。',
    },
  );

  assert.equal(result.state.task.status, 'TRANSFERRED');
  assert.equal(result.state.safety.blockedReason, 'TOOL_SELECTION_REJECTED');
  assert.equal(result.state.tool.selectedTool, null);
  assert.equal(result.state.loop.toolCallCount, 0);
  assert.equal(
    provider.invocations.some(
      (request) => request.task === 'TOOL_RESULT_REVIEW',
    ),
    false,
  );
});
