import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MockModelProvider,
  ModelGateway,
  ModelInvocationError,
  defaultRoutes,
  type ModelProvider,
  type ModelRequest,
  type ModelInvocation,
} from '../../lib/agent/model';
import { executeChat, safeSteps, type SiteRuntime } from '../../lib/server/runtime';
import { ToolRegistry } from '../../lib/agent/tools';
import type {
  ConversationLease,
  ConversationRepository,
  RunRepository,
} from '../../lib/server/persistence/contracts';
import type {
  ConversationStatus,
  OwnerIdentity,
  RunRecord,
} from '../../lib/agent/types';
import type { RunRecordSummary } from '../../lib/server/persistence/contracts';
import type { ChatInput } from '../../lib/server/api';

const OWNER: OwnerIdentity = {
  userId: 'failure-trace-owner',
  email: 'owner@example.invalid',
  displayName: 'Failure trace owner',
};

const INPUT: ChatInput = {
  message: '查询 WO20260001',
  threadId: null,
  runId: null,
  sourceContext: { channel: 'runtime-test' },
};

function understanding() {
  return {
    primary_intent: 'WORKFLOW_ISSUE',
    request_type: 'CHECK_STATUS',
    symptom: null,
    entities: { work_order_id: 'WO20260001' },
    risk_signal: 'NONE',
    uncertainty: null,
  };
}

function decision(action: 'SEARCH' | 'REPLY') {
  return { action, goal: 'bounded test goal', rationale: 'bounded test rationale' };
}

function selection() {
  return {
    selected_tool: 'work_order_query',
    arguments: { work_order_id: 'WO20260001' },
    expected_resolution: 'read current status',
  };
}

function review() {
  return {
    evidence_sufficient: true,
    summary: 'bounded test review',
    confirmed_facts: [],
    unresolved_questions: [],
    recommended_action: 'REPLY',
  };
}

function gateway(provider: ModelProvider): ModelGateway {
  const routes = defaultRoutes('runtime-test-model');
  routes.CHEAP = { provider: 'runtime-test', model: 'runtime-test-model' };
  routes.STRONG = routes.CHEAP;
  routes.FALLBACK = routes.CHEAP;
  return new ModelGateway({ routes, providers: { 'runtime-test': provider } });
}

function repositories(): {
  repositories: { conversations: ConversationRepository; runs: RunRepository };
  getFailedRun: () => RunRecord | null;
} {
  let failedRun: RunRecord | null = null;
  let succeededRun: RunRecord | null = null;
  const thread = {
    threadId: 'thread-runtime-test',
    ownerUserId: OWNER.userId,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    status: 'ACTIVE' as ConversationStatus,
    originalQuery: INPUT.message,
    previousResolutionStatus: 'UNKNOWN' as const,
    latestRunId: 'run-runtime-test',
    turnCount: 1,
    revision: 1,
    activeRunId: null,
  };
  const lease: ConversationLease = {
    threadId: 'thread-runtime-test',
    ownerUserId: OWNER.userId,
    requestId: 'request-runtime-test',
    runId: 'run-runtime-test',
    revision: 0,
    userTurnSequence: 1,
    context: { threadId: 'thread-runtime-test', checkpoint: null, recentTurns: [] },
  };
  const runs: RunRepository = {
    createStarted: async () => undefined,
    finalizeSucceeded: async ({ run }) => {
      succeededRun = run;
    },
    finalizeFailed: async ({ run }) => {
      failedRun = run;
    },
    get: async () => succeededRun ?? failedRun,
    getRun: async () => succeededRun ?? failedRun,
    list: async (): Promise<RunRecordSummary[]> => [],
    listRuns: async (): Promise<RunRecordSummary[]> => [],
  };
  const conversations: ConversationRepository = {
    beginRun: async () => lease,
    completeRun: async () => thread,
    failRun: async () => thread,
    get: async () => null,
    getThread: async () => null,
    list: async () => [],
    listThreads: async () => [],
  };
  return { repositories: { conversations, runs }, getFailedRun: () => failedRun };
}

function runtime(provider: ModelProvider, repositorySet: ReturnType<typeof repositories>): SiteRuntime {
  return {
    gateway: gateway(provider),
    toolRegistry: new ToolRegistry(),
    repositories: repositorySet.repositories,
    environment: {},
  };
}

async function assertFailedRun(provider: ModelProvider): Promise<RunRecord> {
  const repositorySet = repositories();
  await assert.rejects(
    () => executeChat(runtime(provider, repositorySet), OWNER, INPUT, 'request-runtime-test', 'run-runtime-test', 'thread-runtime-test'),
    (error: unknown) => (error as { code?: unknown }).code === 'MODEL_STRUCTURED_OUTPUT_INVALID' || (error as { code?: unknown }).code === 'MODEL_INVOCATION_FAILED',
  );
  const run = repositorySet.getFailedRun();
  assert.ok(run);
  return run;
}

void test('later response failure preserves real tool/review trace and appends one failed node', async () => {
  const provider = new MockModelProvider([
    understanding(),
    decision('SEARCH'),
    selection(),
    review(),
    decision('REPLY'),
    {},
    // The bounded correction is a second provider call; keep it invalid so
    // this test remains a structured-output failure rather than queue
    // exhaustion being reported as an invocation failure.
    {},
  ]);
  const run = await assertFailedRun(provider);

  assert.deepEqual(
    run.steps.map((step) => [step.sequence, step.node, step.task, step.profile, step.status, step.summary]),
    [
      [0, 'understand_request', 'REQUEST_UNDERSTANDING', 'CHEAP', 'completed', 'WORKFLOW_ISSUE / CHECK_STATUS'],
      [1, 'decide_action', 'ACTION_DECISION', 'CHEAP', 'completed', 'SEARCH'],
      [2, 'select_tool', 'TOOL_SELECTION', 'CHEAP', 'completed', 'work_order_query'],
      [3, 'execute_tool', 'TOOL_SELECTION', 'HARNESS', 'completed', 'work_order_query: found'],
      [4, 'review_tool_result', 'TOOL_RESULT_REVIEW', 'CHEAP', 'completed', 'TOOL_RESULT_REVIEW_COMPLETED'],
      [5, 'decide_action', 'ACTION_DECISION', 'CHEAP', 'completed', 'REPLY'],
      [6, 'generate_response', 'RESPONSE_GENERATION', 'CHEAP', 'failed', 'MODEL_STRUCTURED_OUTPUT_INVALID'],
    ],
  );
  assert.equal(run.steps.filter((step) => step.status === 'failed').length, 1);
  assert.equal(run.lifecycleStatus, 'FAILED');
  assert.equal(run.errorCode, 'MODEL_STRUCTURED_OUTPUT_INVALID');
});

void test('understanding failure records the known first node without a fabricated ACTION_DECISION harness step', async () => {
  const provider: ModelProvider = {
    name: 'runtime-test',
    invokeStructured: async (): Promise<ModelInvocation<unknown>> => {
      throw new ModelInvocationError('raw provider body');
    },
  };
  const run = await assertFailedRun(provider);

  assert.deepEqual(run.steps, [
    {
      sequence: 0,
      node: 'understand_request',
      task: 'REQUEST_UNDERSTANDING',
      profile: 'CHEAP',
      status: 'failed',
      summary: 'MODEL_INVOCATION_FAILED',
    },
  ]);
});

void test('raw provider payload and exception text never enter the failed run projection', async () => {
  const inner = new MockModelProvider([
    understanding(),
    decision('SEARCH'),
    selection(),
    review(),
    decision('REPLY'),
  ]);
  const rawSecret = 'RAW_PROVIDER_BODY_SECRET_9f7a';
  const provider: ModelProvider = {
    name: 'runtime-test',
    invokeStructured: async (request: ModelRequest, model: string): Promise<ModelInvocation<unknown>> => {
      if (request.task === 'RESPONSE_GENERATION') throw new ModelInvocationError(rawSecret);
      return inner.invokeStructured(request, model);
    },
  };
  const run = await assertFailedRun(provider);
  assert.equal(JSON.stringify(run).includes(rawSecret), false);
  assert.equal(run.steps.some((step) => step.summary.includes(rawSecret)), false);
});

void test('unknown internal failure does not fabricate an ACTION_DECISION trace step', () => {
  const error = Object.assign(new Error('RAW_INTERNAL_SECRET'), { code: 'INTERNAL_SERVER_ERROR' });
  assert.deepEqual(safeSteps(error), []);
});
