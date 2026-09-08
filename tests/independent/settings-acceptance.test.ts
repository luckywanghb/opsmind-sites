import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { MarkdownPreview } from '../../components/settings/MarkdownPreview';
import {
  configRefreshBlockReason,
  failCompareRun,
  finishCompareRun,
  isConfigProfileEditable,
  rebaseDraftOntoLatest,
  startCompareRun,
} from '../../components/settings/state';
import {
  CONFIG_MODEL_PROFILES,
  CONFIG_MODEL_TASKS,
  type ConfigDraft,
  type ConfigPreviewResponse,
} from '../../lib/config/contracts';
import {
  DESKTOP_INSPECTOR_BREAKPOINT,
  shouldRenderInspectorSheet,
} from '../../hooks/use-inspector-viewport';

const settingsSourceUrl = new URL(
  '../../components/settings/SettingsWorkspace.tsx',
  import.meta.url,
);

async function settingsSource(): Promise<string> {
  return readFile(settingsSourceUrl, 'utf8');
}

function sourceBlock(
  source: string,
  startMarker: string,
  endMarker?: string,
): string {
  const start = source.indexOf(startMarker);
  if (start < 0) throw new Error(`source marker not found: ${startMarker}`);
  const end = endMarker ? source.indexOf(endMarker, start + 1) : -1;
  return source.slice(start, end < 0 ? source.length : end);
}

function preview(
  runId: string,
  draftRevision: number | null,
): ConfigPreviewResponse {
  return {
    contractVersion: 1,
    preview: true,
    runId,
    threadId: `thread-${runId}`,
    configuration: {
      snapshotId: `snapshot-${runId}`,
      versionId: `version-${runId}`,
      draftRevision,
    },
    result: { status: 'completed', runId },
  };
}

function draft(revision: number, prompt: string): ConfigDraft {
  return {
    revision,
    updatedAt: `2026-09-08T00:0${revision}:00.000Z`,
    knowledgeDocuments: [],
    prompts: Object.fromEntries(
      CONFIG_MODEL_TASKS.map((task) => [task, prompt]),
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

void test('the real MarkdownPreview SSR keeps Markdown and escapes raw HTML', () => {
  const html = renderToStaticMarkup(
    React.createElement(MarkdownPreview, {
      content: '# 受控标题\n\n- `work_order_id`\n\n<script>alert("x")</script>',
    }),
  );

  assert.match(html, /<h3>受控标题<\/h3>/u);
  assert.match(html, /<li><code>work_order_id<\/code><\/li>/u);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/u);
  assert.doesNotMatch(html, /<script[\s>]/u);
});

void test('configuration loading and write paths close the same UI mutex', async () => {
  const source = await settingsSource();
  assert.match(
    source,
    /const configEditLocked =\s+configWriteBusy \|\| busy === 'recover-config' \|\| configLoading;/u,
  );
  assert.match(source, /disabled=\{configLoading \|\| busy !== null\}/u);

  for (const [handler, nextHandler] of [
    ['saveDraft', 'const applyActionResponse'],
    ['publish', 'const restore'],
    ['restore', 'const recoverConfigConflict'],
  ] as const) {
    const block = sourceBlock(
      source,
      `const ${handler} = useCallback`,
      nextHandler,
    );
    assert.match(block, /if \(configLoading\)/u, `${handler} checks loading`);
    assert.match(
      block,
      /setConfigLoading\(false\)/u,
      `${handler} closes an invalidated GET loading state`,
    );
    assert.match(block, /setBusy\(null\)/u, `${handler} clears its busy state`);
  }

  const load = sourceBlock(
    source,
    'const loadConfig = useCallback',
    'const refreshConfig',
  );
  assert.match(
    load,
    /isCurrentConfigRequest\(requestToken, configRequestToken\.current\)/u,
  );
  assert.match(load, /finally \{[\s\S]*setConfigLoading\(false\)/u);
});

void test('saved responses preserve a newer local draft and keep refresh actionable', async () => {
  const source = await settingsSource();
  const save = sourceBlock(
    source,
    'const saveDraft = useCallback',
    'const applyActionResponse',
  );
  const actionResponse = sourceBlock(
    source,
    'const applyActionResponse = useCallback',
    'const publish = useCallback',
  );
  const refresh = sourceBlock(
    source,
    'const refreshConfig = useCallback',
    'const loadFeedback',
  );

  for (const block of [save, actionResponse]) {
    assert.match(block, /shouldPreserveDraft/u);
    assert.match(block, /rebaseDraftOntoLatest/u);
  }
  assert.match(refresh, /configRefreshBlockReason\(dirty, busy !== null\)/u);
  assert.match(refresh, /未保存修改/u);
  assert.match(save, /当前修改仍保留/u);
  assert.match(actionResponse, /操作期间的新修改仍保留/u);
});

void test('A/B state keeps each submitted identity through failure and retry', () => {
  const leftRunning = startCompareRun(
    'draft',
    '原始比较输入',
    { channel: 'web-demo', site_id: 'opsmind' },
    4,
  );
  const rightRunning = startCompareRun('version:version-b', '原始比较输入', {
    channel: 'web-demo',
    site_id: 'opsmind',
  });
  const left = finishCompareRun(leftRunning, preview('run-a', 4));
  const rightFailed = failCompareRun(rightRunning, 'preview 503');

  assert.equal(left.status, 'succeeded');
  assert.equal(left.result?.runId, 'run-a');
  assert.equal(left.input, '原始比较输入');
  assert.equal(left.draftRevision, 4);
  assert.deepEqual(left.sourceContext, {
    channel: 'web-demo',
    site_id: 'opsmind',
  });
  assert.equal(rightFailed.status, 'failed');
  assert.equal(rightFailed.result, null);
  assert.equal(rightFailed.input, '原始比较输入');

  const retry = startCompareRun(
    rightFailed.source,
    rightFailed.input,
    rightFailed.sourceContext,
    rightFailed.draftRevision,
  );
  assert.equal(retry.source, rightFailed.source);
  assert.equal(retry.input, rightFailed.input);
  assert.equal(retry.draftRevision, rightFailed.draftRevision);
  assert.deepEqual(retry.sourceContext, rightFailed.sourceContext);
});

void test('the frozen compare and feedback handlers retain identity without auto-running', async () => {
  const source = await settingsSource();
  const compare = sourceBlock(
    source,
    'const runCompare = useCallback',
    'const retryCompare',
  );
  const retry = sourceBlock(
    source,
    'const retryCompare = useCallback',
    'const updateFeedbackForm',
  );
  const feedbackPanel = sourceBlock(
    source,
    'function FeedbackPanel',
    'export function SettingsWorkspace',
  );
  const beginEdit = sourceBlock(
    source,
    'const beginEditFeedback = useCallback',
    'const reuseFeedbackForExperiment',
  );
  const reuse = sourceBlock(
    source,
    'const reuseFeedbackForExperiment',
    'const saveFeedbackUpdate',
  );

  assert.match(compare, /startCompareRun\([\s\S]*left\.draftRevision/u);
  assert.match(compare, /startCompareRun\([\s\S]*right\.draftRevision/u);
  assert.match(compare, /setCompareRuns\(\(current\)/u);
  assert.match(retry, /previous\.sourceContext/u);
  assert.match(retry, /previous\.draftRevision/u);
  assert.match(feedbackPanel, /onFormChange\('expectedResult'/u);
  assert.match(feedbackPanel, /onEditFormChange\('expectedResult'/u);
  assert.match(beginEdit, /setEditingFeedback\(/u);
  assert.doesNotMatch(beginEdit, /setFeedbackForm\(/u);
  assert.match(reuse, /getRunDetail\(record\.runId\)/u);
  assert.match(reuse, /setPreviewMessage\(inputMessage\)/u);
  assert.match(reuse, /setCompareMessage\(inputMessage\)/u);
  assert.match(reuse, /请点击试验按钮运行/u);
  assert.doesNotMatch(reuse, /runConfigPreview\(/u);
});

void test('FALLBACK remains reserved and the existing Chrome threshold is exact', async () => {
  const source = await settingsSource();
  const models = sourceBlock(
    source,
    'function ModelsEditor',
    'function VersionHistory',
  );

  assert.equal(isConfigProfileEditable('CHEAP'), true);
  assert.equal(isConfigProfileEditable('STRONG'), true);
  assert.equal(isConfigProfileEditable('FALLBACK'), false);
  assert.match(models, /disabled=\{disabled \|\| fallbackReserved\}/u);
  assert.match(models, /FALLBACK · 预留，当前未启用/u);
  assert.match(models, /运行时自动回退当前未启用/u);

  assert.equal(DESKTOP_INSPECTOR_BREAKPOINT, 1280);
  assert.equal(shouldRenderInspectorSheet(true, false), true);
  assert.equal(shouldRenderInspectorSheet(true, true), false);
});

void test('explicit conflict recovery changes only CAS metadata when rebasing', () => {
  const local = draft(4, '本地内容');
  const latest = draft(5, '服务端内容');
  const rebased = rebaseDraftOntoLatest(local, latest);

  assert.equal(rebased.revision, 5);
  assert.equal(rebased.updatedAt, latest.updatedAt);
  assert.equal(rebased.prompts.REQUEST_UNDERSTANDING, '本地内容');
  assert.equal(configRefreshBlockReason(false, false), null);
  assert.equal(configRefreshBlockReason(true, false), 'dirty');
  assert.equal(configRefreshBlockReason(false, true), 'busy');
});
