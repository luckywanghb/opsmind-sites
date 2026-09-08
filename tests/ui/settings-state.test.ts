import assert from 'node:assert/strict';
import test from 'node:test';

import {
  configRefreshBlockReason,
  failCompareRun,
  finishCompareRun,
  isConfigProfileEditable,
  isConfigRevisionConflict,
  isCurrentConfigRequest,
  rebaseDraftOntoLatest,
  shouldPreserveDraft,
  startCompareRun,
} from '../../components/settings/state';
import {
  CONFIG_MODEL_PROFILES,
  CONFIG_MODEL_TASKS,
  type ConfigDraft,
  type ConfigPreviewResponse,
} from '../../lib/config/contracts';

const previewResult: ConfigPreviewResponse = {
  contractVersion: 1,
  preview: true,
  runId: 'run-a',
  threadId: 'thread-a',
  configuration: {
    snapshotId: 'snapshot-a',
    versionId: 'version-a',
    draftRevision: 4,
  },
  result: { status: 'completed' },
};

void test('stale configuration responses cannot become the current request', () => {
  assert.equal(isCurrentConfigRequest(3, 3), true);
  assert.equal(isCurrentConfigRequest(3, 4), false);
  assert.equal(configRefreshBlockReason(false, false), null);
  assert.equal(configRefreshBlockReason(true, false), 'dirty');
  assert.equal(configRefreshBlockReason(false, true), 'busy');
  assert.equal(shouldPreserveDraft('draft-b', 'draft-a'), true);
  assert.equal(shouldPreserveDraft('draft-a', 'draft-a'), false);
  assert.equal(shouldPreserveDraft(null, 'draft-a'), false);
});

void test('A/B state keeps a successful side when the other side fails', () => {
  const left = finishCompareRun(
    startCompareRun('draft', 'same input', { channel: 'web-demo' }, 4),
    previewResult,
  );
  const right = failCompareRun(
    startCompareRun('version:version-b', 'same input', { channel: 'web-demo' }),
    'revision conflict',
  );

  assert.equal(left.status, 'succeeded');
  assert.equal(left.result?.runId, 'run-a');
  assert.deepEqual(left.sourceContext, { channel: 'web-demo' });
  assert.equal(left.draftRevision, 4);
  assert.equal(right.status, 'failed');
  assert.equal(right.result, null);
  assert.equal(right.error, 'revision conflict');
  assert.equal(right.input, 'same input');
});

void test('A/B retry state keeps the submitted draft revision and conflict recovery rebases explicitly', () => {
  const local = makeDraft(4, 'local content');
  const latest = makeDraft(5, 'server content');
  const rebased = rebaseDraftOntoLatest(local, latest);

  assert.equal(rebased.revision, 5);
  assert.equal(rebased.updatedAt, latest.updatedAt);
  assert.equal(rebased.prompts.REQUEST_UNDERSTANDING, 'local content');
  assert.equal(rebased.routes.CHEAP.model, local.routes.CHEAP.model);
  assert.equal(
    isConfigRevisionConflict({ code: 'CONFIG_REVISION_CONFLICT' }),
    true,
  );
  assert.equal(isConfigRevisionConflict({ code: 'OTHER_ERROR' }), false);
  assert.equal(isConfigProfileEditable('CHEAP'), true);
  assert.equal(isConfigProfileEditable('STRONG'), true);
  assert.equal(isConfigProfileEditable('FALLBACK'), false);
});

function makeDraft(revision: number, content: string): ConfigDraft {
  return {
    revision,
    updatedAt: `2026-09-08T00:0${revision}:00.000Z`,
    knowledgeDocuments: [],
    prompts: Object.fromEntries(
      CONFIG_MODEL_TASKS.map((task) => [task, content]),
    ) as ConfigDraft['prompts'],
    routes: Object.fromEntries(
      CONFIG_MODEL_PROFILES.map((profile) => [
        profile,
        {
          profile,
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
        },
      ]),
    ) as ConfigDraft['routes'],
  };
}
