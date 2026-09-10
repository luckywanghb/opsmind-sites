import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
  type ModelProvider,
} from '../../lib/agent/model';
import type { AgentProgressEvent } from '../../lib/agent/graph';
import { executeChat, type SiteRuntime } from '../../lib/server/runtime';
import { ToolRegistry } from '../../lib/agent/tools';
import type {
  ConversationLease,
  ConversationRepository,
  RunRepository,
  RunRecordSummary,
} from '../../lib/server/persistence/contracts';
import type {
  ConversationStatus,
  OwnerIdentity,
  RunRecord,
} from '../../lib/agent/types';
import type { ChatInput } from '../../lib/server/api';

const OWNER: OwnerIdentity = {
  userId: 'progress-events-owner',
  email: 'owner@example.invalid',
  displayName: 'Progress events owner',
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
  return {
    action,
    goal: 'bounded test goal',
    rationale: 'bounded test rationale',
  };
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

interface PersistenceCapture {
  progressSnapshots: AgentProgressEvent[][];
  finalized: RunRecord[];
}

function capture(): PersistenceCapture {
  return { progressSnapshots: [], finalized: [] };
}

function persistedProgress(run: RunRecord): AgentProgressEvent[] {
  return JSON.parse(
    run.runtimeMetadata.progress_events ?? '[]',
  ) as AgentProgressEvent[];
}

function repositories(captured?: PersistenceCapture): {
  conversations: ConversationRepository;
  runs: RunRepository;
} {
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
    context: {
      threadId: 'thread-runtime-test',
      checkpoint: null,
      recentTurns: [],
    },
  };
  const runs: RunRepository = {
    createStarted: async () => undefined,
    updateProgress: async (input) => {
      captured?.progressSnapshots.push(
        JSON.parse(input.eventsJson) as AgentProgressEvent[],
      );
    },
    finalizeSucceeded: async (input) => {
      captured?.finalized.push(input.run);
    },
    finalizeFailed: async (input) => {
      captured?.finalized.push(input.run);
    },
    get: async () => null as RunRecord | null,
    getRun: async () => null as RunRecord | null,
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
  return { conversations, runs };
}

function runtime(
  provider: ModelProvider,
  captured?: PersistenceCapture,
): SiteRuntime {
  return {
    gateway: gateway(provider),
    toolRegistry: new ToolRegistry(),
    repositories: repositories(captured),
    environment: {},
  };
}

void test('executeChat emits ordered live node progress with tool and action details', async () => {
  const provider = new MockModelProvider([
    understanding(),
    decision('SEARCH'),
    selection(),
    review(),
    decision('REPLY'),
    // Force a terminal structured-output failure at generate_response; the
    // second invalid payload covers the bounded correction attempt.
    {},
    {},
  ]);
  const events: AgentProgressEvent[] = [];
  await assert.rejects(() =>
    executeChat(
      runtime(provider),
      OWNER,
      INPUT,
      'request-runtime-test',
      'run-runtime-test',
      'thread-runtime-test',
      {
        onProgress: (event) => {
          events.push(event);
        },
      },
    ),
  );

  assert.deepEqual(
    events.map((event) => [event.node, event.phase, event.detail]),
    [
      ['understand_request', 'started', null],
      ['understand_request', 'completed', 'WORKFLOW_ISSUE'],
      ['decide_action', 'started', null],
      ['decide_action', 'completed', 'SEARCH'],
      ['select_tool', 'started', null],
      ['select_tool', 'completed', 'work_order_query'],
      ['execute_tool', 'started', null],
      ['execute_tool', 'completed', 'work_order_query'],
      ['review_tool_result', 'started', null],
      ['review_tool_result', 'completed', null],
      ['decide_action', 'started', null],
      ['decide_action', 'completed', 'REPLY'],
      ['generate_response', 'started', null],
      ['generate_response', 'failed', null],
    ],
  );
});

void test('progress hook is optional and omitted hooks keep behavior unchanged', async () => {
  const provider: ModelProvider = {
    name: 'runtime-test',
    invokeStructured: async () => {
      throw new Error('unexpected provider reach');
    },
  };
  // No onProgress passed: the graph must still run (and fail normally).
  await assert.rejects(() =>
    executeChat(
      runtime(provider),
      OWNER,
      INPUT,
      'request-runtime-test',
      'run-runtime-test',
      'thread-runtime-test',
    ),
  );
});

void test('node progress is persisted cumulatively and survives the failed terminal write', async () => {
  const provider = new MockModelProvider([
    understanding(),
    decision('SEARCH'),
    selection(),
    review(),
    decision('REPLY'),
    // Terminal structured-output failure at generate_response.
    {},
    {},
  ]);
  const captured = capture();
  await assert.rejects(() =>
    executeChat(
      runtime(provider, captured),
      OWNER,
      INPUT,
      'request-runtime-test',
      'run-runtime-test',
      'thread-runtime-test',
    ),
  );

  // Every node start/complete/fail was persisted the moment it happened, as a
  // cumulative snapshot of the events seen so far.
  assert.equal(captured.progressSnapshots.length, 14);
  for (const [index, snapshot] of captured.progressSnapshots.entries()) {
    assert.equal(snapshot.length, index + 1);
  }
  const last = captured.progressSnapshots.at(-1);
  assert.deepEqual(last?.at(-1), {
    node: 'generate_response',
    phase: 'failed',
    detail: null,
  });

  // The terminal finalize rewrites runtime_metadata wholesale; the persisted
  // progress history must still be there afterwards (refresh recovery).
  assert.equal(captured.finalized.length, 1);
  const [failed] = captured.finalized;
  assert.equal(failed.lifecycleStatus, 'FAILED');
  assert.deepEqual(persistedProgress(failed), last);
});

void test('node progress is persisted on the success path and kept on the terminal record', async () => {
  const provider = new MockModelProvider([
    understanding(),
    {
      action: 'END_CONVERSATION',
      goal: 'bounded test goal',
      rationale: 'bounded test rationale',
    },
  ]);
  const captured = capture();
  await executeChat(
    runtime(provider, captured),
    OWNER,
    INPUT,
    'request-runtime-test',
    'run-runtime-test',
    'thread-runtime-test',
  );

  assert.deepEqual(
    captured.progressSnapshots.at(-1)?.map((event) => [event.node, event.phase]),
    [
      ['understand_request', 'started'],
      ['understand_request', 'completed'],
      ['decide_action', 'started'],
      ['decide_action', 'completed'],
      ['close_conversation', 'started'],
      ['close_conversation', 'completed'],
    ],
  );
  assert.equal(captured.finalized.length, 1);
  const [succeeded] = captured.finalized;
  assert.equal(succeeded.lifecycleStatus, 'SUCCEEDED');
  assert.deepEqual(persistedProgress(succeeded), captured.progressSnapshots.at(-1));
});
