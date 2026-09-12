import assert from 'node:assert/strict';
import test from 'node:test';

import {
  foldProgressEvents,
  isRunPending,
  normalizeRunDetail,
  reduceProgressEvent,
  sendChat,
  UiApiError,
  watchRunProgress,
  type UiProgressEvent,
  type UiProgressStep,
} from '../../lib/ui-api';

void test('started appends an active step with a Chinese node label', () => {
  const steps = reduceProgressEvent([], {
    node: 'understand_request',
    phase: 'started',
    detail: null,
  });
  assert.deepEqual(steps, [
    {
      key: 'understand_request#1',
      node: 'understand_request',
      label: '意图识别',
      detail: null,
      status: 'active',
    },
  ]);
});

void test('completed resolves the matching active step and labels tool details', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'select_tool',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'select_tool',
    phase: 'completed',
    detail: 'work_order_query',
  });
  assert.equal(steps[0].status, 'done');
  assert.equal(steps[0].detail, '工单查询');
});

void test('decide_action completion shows a friendly action label', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'completed',
    detail: 'SEARCH',
  });
  assert.equal(steps[0].detail, '决定调用工具查询');
});

void test('repeated loop nodes append one entry per round', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'completed',
    detail: 'SEARCH',
  });
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'started',
    detail: null,
  });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].status, 'done');
  assert.equal(steps[1].status, 'active');
  assert.equal(steps[1].key, 'decide_action#2');
});

void test('failed marks the active step as failed', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'generate_response',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'generate_response',
    phase: 'failed',
    detail: null,
  });
  assert.equal(steps[0].status, 'failed');
});

void test('completion without an active step leaves the list unchanged', () => {
  const steps = reduceProgressEvent([], {
    node: 'execute_tool',
    phase: 'completed',
    detail: 'incident_query',
  });
  assert.deepEqual(steps, []);
});

// The poll callback chains promises off each fired interval; one macrotask
// turn drains that microtask chain deterministically under mocked timers.
function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

interface StreamHarness {
  runFetches: string[];
  setProgress: (events: UiProgressEvent[]) => void;
  sendEvent: (event: string, data: unknown) => void;
  close: () => void;
  restore: () => void;
}

function streamHarness(runId: string): StreamHarness {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let progress: UiProgressEvent[] = [];
  const runFetches: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes('/api/v1/chat')) {
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          controller = streamController;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    if (url.includes('/api/v1/runs/')) {
      runFetches.push(url);
      return new Response(
        JSON.stringify({
          run_id: runId,
          thread_id: 'thread-live',
          lifecycle_status: 'STARTED',
          progress,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  return {
    runFetches,
    setProgress: (events) => {
      progress = events;
    },
    sendEvent: (event, data) => {
      assert.ok(controller, 'chat stream must be open');
      controller.enqueue(
        encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
      );
    },
    close: () => {
      assert.ok(controller, 'chat stream must be open');
      controller.close();
    },
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

void test('polls persisted progress of the same run while the answer streams and stops at the terminal state', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'], now: 0 });
  const harness = streamHarness('run-live');
  try {
    const events: UiProgressEvent[] = [];
    const pending = sendChat('查询 WO20260001', undefined, {
      runId: 'run-live',
      onProgress: (event) => {
        events.push(event);
      },
    });

    // The intermediate node becomes visible from the persisted record while
    // the chat stream has not delivered any result yet.
    harness.setProgress([
      { node: 'understand_request', phase: 'started', detail: null },
    ]);
    t.mock.timers.tick(400);
    await flushMicrotasks();
    assert.deepEqual(events, [
      { node: 'understand_request', phase: 'started', detail: null },
    ]);

    // Later polls only forward newly persisted events of the same run.
    harness.setProgress([
      { node: 'understand_request', phase: 'started', detail: null },
      {
        node: 'understand_request',
        phase: 'completed',
        detail: 'WORKFLOW_ISSUE',
      },
    ]);
    t.mock.timers.tick(400);
    await flushMicrotasks();
    assert.equal(events.length, 2);
    assert.equal(events[1].phase, 'completed');
    assert.ok(harness.runFetches.length >= 2);
    assert.ok(
      harness.runFetches.every((url) => url.endsWith('/api/v1/runs/run-live')),
    );

    // Terminal state: the answer arrives and polling stops for good.
    harness.sendEvent('result', {
      request_id: 'req-live',
      run_id: 'run-live',
      thread_id: 'thread-live',
      status: 'completed',
      final_reply: 'WO20260001 当前由张三处理。',
    });
    harness.close();
    const response = await pending;
    assert.equal(response.runId, 'run-live');
    assert.equal(response.finalReply, 'WO20260001 当前由张三处理。');
    const pollsAtTerminal = harness.runFetches.length;
    t.mock.timers.tick(1400);
    await flushMicrotasks();
    assert.equal(harness.runFetches.length, pollsAtTerminal);
  } finally {
    harness.restore();
  }
});

void test('a failed run surfaces the error and stops polling instead of loading forever', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'], now: 0 });
  const harness = streamHarness('run-fail');
  try {
    const events: UiProgressEvent[] = [];
    const pending = sendChat('会失败的提问', undefined, {
      runId: 'run-fail',
      onProgress: (event) => {
        events.push(event);
      },
    });
    harness.setProgress([
      { node: 'generate_response', phase: 'started', detail: null },
    ]);
    t.mock.timers.tick(400);
    await flushMicrotasks();
    assert.equal(events.length, 1);

    harness.sendEvent('error', {
      error: {
        code: 'MODEL_INVOCATION_FAILED',
        message: '模型调用失败。',
        request_id: 'req-fail',
        run_id: 'run-fail',
      },
    });
    harness.close();
    await assert.rejects(
      pending,
      (error: unknown) =>
        error instanceof UiApiError &&
        error.code === 'MODEL_INVOCATION_FAILED' &&
        error.runId === 'run-fail',
    );
    const pollsAtFailure = harness.runFetches.length;
    t.mock.timers.tick(1400);
    await flushMicrotasks();
    assert.equal(harness.runFetches.length, pollsAtFailure);
  } finally {
    harness.restore();
  }
});

void test('run detail restores persisted progress and the final state after a refresh', () => {
  const detail = normalizeRunDetail({
    run_id: 'run-refresh',
    thread_id: 'thread-refresh',
    request_id: 'req-refresh',
    lifecycle_status: 'FAILED',
    agent_terminal_status: 'failed',
    duration_ms: 1200,
    input_message: '查询 WO20260001',
    final_reply: null,
    error_code: 'MODEL_INVOCATION_FAILED',
    progress: [
      { node: 'understand_request', phase: 'started', detail: null },
      {
        node: 'understand_request',
        phase: 'completed',
        detail: 'WORKFLOW_ISSUE',
      },
      { node: 'generate_response', phase: 'started', detail: null },
      { node: 'generate_response', phase: 'failed', detail: null },
    ],
  });
  assert.equal(detail.lifecycleStatus, 'FAILED');
  assert.equal(detail.errorCode, 'MODEL_INVOCATION_FAILED');
  assert.equal(detail.progressEvents.length, 4);
  const steps = detail.progressEvents.reduce<UiProgressStep[]>(
    (current, event) => reduceProgressEvent(current, event),
    [],
  );
  assert.deepEqual(
    steps.map((step) => [step.node, step.status]),
    [
      ['understand_request', 'done'],
      ['generate_response', 'failed'],
    ],
  );
});

void test('run detail of a different run is rejected so progress never crosses runs', () => {
  assert.throws(
    () => normalizeRunDetail({ run_id: 'run-other', progress: [] }, 'run-expected'),
    (error: unknown) =>
      error instanceof UiApiError && error.code === 'INVALID_RESPONSE',
  );
});

void test('isRunPending only treats a persisted STARTED lifecycle as in progress', () => {
  assert.equal(isRunPending({ lifecycleStatus: 'STARTED' }), true);
  assert.equal(isRunPending({ lifecycleStatus: 'started' }), true);
  assert.equal(isRunPending({ lifecycleStatus: 'SUCCEEDED' }), false);
  assert.equal(isRunPending({ lifecycleStatus: 'FAILED' }), false);
  assert.equal(isRunPending({ lifecycleStatus: null }), false);
});

void test('foldProgressEvents replays persisted events into visible steps', () => {
  const steps = foldProgressEvents([
    { node: 'understand_request', phase: 'started', detail: null },
    {
      node: 'understand_request',
      phase: 'completed',
      detail: 'WORKFLOW_ISSUE',
    },
    { node: 'execute_tool', phase: 'started', detail: null },
  ]);
  assert.deepEqual(
    steps.map((step) => [step.node, step.status]),
    [
      ['understand_request', 'done'],
      ['execute_tool', 'active'],
    ],
  );
});

void test('watchRunProgress replays increments and stops after the terminal poll', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'], now: 0 });
  const originalFetch = globalThis.fetch;
  const runFetches: string[] = [];
  let lifecycle = 'STARTED';
  let progress: UiProgressEvent[] = [
    { node: 'understand_request', phase: 'started', detail: null },
  ];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes('/api/v1/runs/run-resume')) {
      runFetches.push(url);
      return new Response(
        JSON.stringify({
          run_id: 'run-resume',
          thread_id: 'thread-resume',
          lifecycle_status: lifecycle,
          progress,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    const events: UiProgressEvent[] = [];
    const updates: string[] = [];
    let terminal: string | null = null;
    const watcher = watchRunProgress('run-resume', {
      initialProgressCount: 1,
      onProgress: (event) => {
        events.push(event);
      },
      onUpdate: (detail) => {
        updates.push(detail.lifecycleStatus ?? 'unknown');
      },
      onTerminal: (detail) => {
        terminal = detail.lifecycleStatus;
      },
    });
    progress = [
      { node: 'understand_request', phase: 'started', detail: null },
      {
        node: 'understand_request',
        phase: 'completed',
        detail: 'WORKFLOW_ISSUE',
      },
      { node: 'generate_response', phase: 'started', detail: null },
    ];
    t.mock.timers.tick(1200);
    await flushMicrotasks();
    // Only the events after the restored count are replayed.
    assert.equal(events.length, 2);
    assert.deepEqual(updates, ['STARTED']);

    progress = [
      ...progress,
      { node: 'generate_response', phase: 'completed', detail: null },
    ];
    lifecycle = 'SUCCEEDED';
    t.mock.timers.tick(1200);
    await flushMicrotasks();
    assert.equal(terminal, 'SUCCEEDED');
    assert.deepEqual(updates, ['STARTED', 'SUCCEEDED']);

    const pollsAtTerminal = runFetches.length;
    t.mock.timers.tick(6000);
    await flushMicrotasks();
    assert.equal(runFetches.length, pollsAtTerminal);
    watcher.stop();
  } finally {
    globalThis.fetch = originalFetch;
    t.mock.timers.reset();
  }
});

void test('watchRunProgress stops polling when its abort signal fires', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'], now: 0 });
  const originalFetch = globalThis.fetch;
  const runFetches: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes('/api/v1/runs/run-abort')) {
      runFetches.push(url);
      return new Response(
        JSON.stringify({
          run_id: 'run-abort',
          lifecycle_status: 'STARTED',
          progress: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    const controller = new AbortController();
    watchRunProgress('run-abort', { signal: controller.signal });
    t.mock.timers.tick(1200);
    await flushMicrotasks();
    assert.equal(runFetches.length, 1);
    controller.abort();
    t.mock.timers.tick(6000);
    await flushMicrotasks();
    assert.equal(runFetches.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    t.mock.timers.reset();
  }
});
