import assert from 'node:assert/strict';
import test from 'node:test';

import { runConfigPreview, getConfig } from '../../lib/config-client';
import { normalizeRunDetail, UiApiError } from '../../lib/ui-api';

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

void test('config client fails closed when the contract version changes', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    jsonResponse({ contractVersion: 2 })) as typeof fetch;

  try {
    await assert.rejects(
      getConfig(),
      (error: unknown) =>
        error instanceof UiApiError &&
        error.code === 'CONFIG_CONTRACT_UNSUPPORTED',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('preview client rejects a response without the explicit preview marker', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    jsonResponse({
      contractVersion: 1,
      preview: false,
      runId: 'run-preview-invalid',
      threadId: 'thread-preview-invalid',
      configuration: {
        snapshotId: 'snapshot-preview-invalid',
        versionId: 'version-preview-invalid',
        draftRevision: 3,
      },
      result: {},
    })) as typeof fetch;

  try {
    await assert.rejects(
      runConfigPreview({ message: '验证 preview 标记' }),
      (error: unknown) =>
        error instanceof UiApiError && error.code === 'INVALID_RESPONSE',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('preview request keeps the selected draft revision explicit', async () => {
  const originalFetch = globalThis.fetch;
  let requestBody: unknown;
  globalThis.fetch = (async (_input, init) => {
    if (typeof init?.body !== 'string')
      throw new Error('preview request body is not JSON');
    requestBody = JSON.parse(init.body);
    return jsonResponse({
      contractVersion: 1,
      preview: true,
      runId: 'run-preview-valid',
      threadId: 'thread-preview-valid',
      configuration: {
        snapshotId: 'snapshot-preview-valid',
        versionId: 'version-preview-valid',
        draftRevision: 7,
      },
      result: { status: 'completed' },
    });
  }) as typeof fetch;

  try {
    const result = await runConfigPreview({
      message: '验证 revision',
      draftRevision: 7,
    });
    assert.deepEqual(requestBody, {
      message: '验证 revision',
      draftRevision: 7,
    });
    assert.equal(result.preview, true);
    assert.equal(result.configuration.draftRevision, 7);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('run details expose the server-recorded configuration identity', () => {
  const run = normalizeRunDetail({
    run_id: 'run-config-identity',
    input_message: '原始试验输入',
    source_context: { channel: 'web-demo', site_id: 'opsmind' },
    runtime_metadata: {
      configuration_snapshot_id: 'snapshot-config-identity',
      configuration_version_id: 'version-config-identity',
      configuration_draft_revision: '8',
      preview: 'true',
    },
  });

  assert.deepEqual(run.configuration, {
    snapshotId: 'snapshot-config-identity',
    versionId: 'version-config-identity',
    draftRevision: 8,
    preview: true,
  });
  assert.equal(run.inputMessage, '原始试验输入');
  assert.deepEqual(run.sourceContext, {
    channel: 'web-demo',
    site_id: 'opsmind',
  });
});
