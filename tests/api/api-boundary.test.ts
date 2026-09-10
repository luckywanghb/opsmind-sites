import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ApiError,
  errorResponse,
  parseChatInput,
  parseLimit,
} from '../../lib/server/api';

const ownerHeaders = {
  'oai-authenticated-user-id': 'user-api-test',
  'oai-authenticated-user-email': 'api-test@example.invalid',
};

void test('chat input accepts the public snake_case contract and preserves finite context', async () => {
  const request = new Request('https://opsmind.invalid/api/v1/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...ownerHeaders },
    body: JSON.stringify({
      message: '  设备工单现在是什么状态？  ',
      thread_id: 'thread-api-test',
      source_context: { channel: 'api-test', user_id: 'untrusted-client-id' },
    }),
  });

  assert.deepEqual(await parseChatInput(request), {
    message: '  设备工单现在是什么状态？  ',
    threadId: 'thread-api-test',
    runId: null,
    sourceContext: {
      channel: 'api-test',
      user_id: 'untrusted-client-id',
    },
  });
});

void test('invalid chat input is rejected before a run identifier exists', async () => {
  const cases: Array<{ payload: unknown; expected: string }> = [
    { payload: { message: '   ' }, expected: 'REQUEST_VALIDATION_FAILED' },
    {
      payload: { message: '\u200b\u200c' },
      expected: 'REQUEST_VALIDATION_FAILED',
    },
    {
      payload: { message: 'help', thread_id: '   ' },
      expected: 'REQUEST_VALIDATION_FAILED',
    },
    {
      payload: { message: 'help', unsupported: true },
      expected: 'REQUEST_VALIDATION_FAILED',
    },
    {
      payload: { message: 'help', source_context: ['array-not-object'] },
      expected: 'REQUEST_VALIDATION_FAILED',
    },
  ];

  for (const current of cases) {
    const request = new Request('https://opsmind.invalid/api/v1/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(current.payload),
    });
    await assert.rejects(
      () => parseChatInput(request),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === current.expected &&
        error.runId === null,
    );
  }
});

void test('list limits default to 50 and reject values outside the public cap', () => {
  assert.equal(
    parseLimit(new Request('https://opsmind.invalid/api/v1/runs')),
    50,
  );
  assert.equal(
    parseLimit(new Request('https://opsmind.invalid/api/v1/runs?limit=100')),
    100,
  );
  for (const value of ['0', '101', '1.5', 'abc']) {
    assert.throws(
      () =>
        parseLimit(
          new Request(`https://opsmind.invalid/api/v1/runs?limit=${value}`),
        ),
      (error: unknown) =>
        error instanceof ApiError && error.code === 'REQUEST_VALIDATION_FAILED',
    );
  }
});

void test('error responses are sanitized and request correlated', async () => {
  const requestId = 'request-api-test';
  const response = errorResponse(
    Object.assign(new Error('provider secret must not escape'), {
      status: 502,
      code: 'MODEL_INVOCATION_FAILED',
      runId: 'run-api-test',
    }),
    requestId,
  );

  assert.equal(response.status, 502);
  assert.equal(response.headers.get('x-request-id'), requestId);
  const body = (await response.json()) as {
    error: {
      code: string;
      message: string;
      request_id: string;
      run_id?: string;
    };
  };
  assert.deepEqual(body, {
    error: {
      code: 'MODEL_INVOCATION_FAILED',
      message: '模型服务暂不可用。',
      request_id: requestId,
      run_id: 'run-api-test',
    },
  });
  assert.equal(JSON.stringify(body).includes('provider secret'), false);
});

void test('the process health route does not require identity or provider bindings', async () => {
  const { GET } = await import('../../app/api/v1/health/route');
  const response = await GET();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.ok(response.headers.get('x-request-id'));
  assert.deepEqual(await response.json(), { status: 'ok', service: 'opsmind' });
});
