import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { getPlatformProxy } from 'wrangler';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import {
  ModelInvocationError,
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
} from '../../lib/agent/model';
import {
  D1ConfigRepository,
  D1FeedbackRepository,
  ConfigValidationError,
  ConfigPersistenceError,
  ConfigRevisionConflictError,
  ConfigVersionNotFoundError,
} from '../../lib/server/config';
import { parseConfigPreviewRequest } from '../../lib/server/config/api';
import { canonicalDraftContent } from '../../lib/server/config/validation';
import {
  BUILTIN_CONFIG_VERSION_ID,
  BUILTIN_CONFIG_VERSION_IDS,
  LEGACY_BUILTIN_CONFIG_VERSION_ID,
  builtinSnapshot,
  contentFromSnapshot,
} from '../../lib/server/config/defaults';
import type { ConfigDraftWriteRequest } from '../../lib/config/contracts';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { buildSiteRuntime, executeChat, type SiteEnvironment } from '../../lib/server/runtime';
import type { ChatInput } from '../../lib/server/api';
import type { OwnerIdentity, RunRecord } from '../../lib/agent/types';

async function withD1<T>(fn: (db: D1Database) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'dist/server/wrangler.json',
    persist: false,
    remoteBindings: false,
  });
  try {
    for (const file of ['drizzle/0000_many_cloak.sql', 'drizzle/0001_fair_lilandra.sql', 'drizzle/0002_mushy_omega_flight.sql']) {
      const migration = await readFile(file, 'utf8');
      for (const statement of migration.split('--> statement-breakpoint').map((item) => item.trim()).filter(Boolean)) {
        await proxy.env.DB.prepare(statement).run();
      }
    }
    return await fn(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

function draftInput(expectedRevision: number, change = 'default'): ConfigDraftWriteRequest {
  const content = contentFromSnapshot(builtinSnapshot());
  return {
    expectedRevision,
    knowledgeDocuments: content.knowledgeDocuments.map((document, index) => index === 0
      ? { ...document, content: `${document.content}\n\n${change}` }
      : { ...document }),
    prompts: { ...content.prompts, RESPONSE_GENERATION: `回答规则 ${change}` },
    routes: { ...content.routes },
  };
}

function startedRun(runId: string, ownerUserId: string): RunRecord {
  return {
    runId,
    requestId: `request-${runId}`,
    threadId: `thread-${runId}`,
    ownerUserId,
    lifecycleStatus: 'STARTED',
    agentTerminalStatus: null,
    inputMessage: '测试运行',
    sourceContext: { channel: 'test', userId: ownerUserId, siteId: null },
    understanding: null,
    decision: null,
    finalReply: null,
    handoff: null,
    steps: [],
    evidence: [],
    startedAt: new Date().toISOString(),
    completedAt: null,
    durationMs: null,
    errorCode: null,
    runtimeMetadata: { configuration_version_id: 'builtin-v1' },
  };
}

void test('shared builtin bump keeps builtin-v1 readable and restorable', async () => {
  await withD1(async (db) => {
    const config = new D1ConfigRepository(db);
    const baseline = await config.read('builtin-compatibility-owner');
    assert.equal(baseline.active.versionId, BUILTIN_CONFIG_VERSION_ID);
    assert.deepEqual(
      baseline.versions.slice(0, BUILTIN_CONFIG_VERSION_IDS.length).map((version) => version.versionId),
      [...BUILTIN_CONFIG_VERSION_IDS],
    );

    const legacy = await config.getVersion(
      'builtin-compatibility-owner',
      LEGACY_BUILTIN_CONFIG_VERSION_ID,
    );
    assert.deepEqual(legacy, builtinSnapshot(LEGACY_BUILTIN_CONFIG_VERSION_ID));

    const restored = await config.restore(
      'builtin-compatibility-owner',
      baseline.draft.revision,
      LEGACY_BUILTIN_CONFIG_VERSION_ID,
    );
    assert.equal(restored.active.restoredFromVersionId, LEGACY_BUILTIN_CONFIG_VERSION_ID);
    assert.deepEqual(restored.active.prompts, legacy?.prompts);
  });
});

void test('persisted seven-prompt config records remain readable after SOP prompt evolution', async () => {
  await withD1(async (db) => {
    const owner = 'legacy-prompt-owner';
    const current = builtinSnapshot();
    const legacyPrompts = { ...current.prompts } as Partial<typeof current.prompts>;
    delete legacyPrompts.SOP_STEP_DECISION;
    const legacyContent = {
      knowledgeDocuments: current.knowledgeDocuments,
      prompts: legacyPrompts,
      routes: current.routes,
    };
    assert.throws(() => canonicalDraftContent(legacyContent), ConfigValidationError);
    const timestamp = '2026-09-10T00:00:00.000Z';
    await db.prepare(
      `INSERT INTO config_drafts (owner_user_id, revision, draft_json, updated_at) VALUES (?, ?, ?, ?)`,
    ).bind(owner, 0, JSON.stringify(legacyContent), timestamp).run();

    const legacySnapshot = {
      ...current,
      versionId: 'legacy-version',
      snapshotId: 'legacy-snapshot',
      createdAt: timestamp,
      publishedAt: timestamp,
      prompts: legacyPrompts,
    };
    await db.prepare(
      `INSERT INTO config_versions (version_id, owner_user_id, snapshot_id, schema_version, snapshot_json, created_at, published_at, restored_from_version_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind('legacy-version', owner, 'legacy-snapshot', 1, JSON.stringify(legacySnapshot), timestamp, timestamp, null).run();
    await db.prepare(
      `INSERT INTO config_active (owner_user_id, version_id, updated_at) VALUES (?, ?, ?)`,
    ).bind(owner, 'legacy-version', timestamp).run();

    const legacyPreview = {
      ...legacySnapshot,
      versionId: 'legacy-preview',
      snapshotId: 'legacy-preview',
      createdAt: '2026-09-10T00:01:00.000Z',
    };
    await db.prepare(
      `INSERT INTO config_preview_snapshots (preview_id, owner_user_id, snapshot_id, snapshot_json, draft_revision, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind('legacy-preview', owner, 'legacy-preview', JSON.stringify(legacyPreview), 0, legacyPreview.createdAt).run();

    const config = new D1ConfigRepository(db);
    const result = await config.read(owner);
    assert.equal(result.active.versionId, 'legacy-version');
    assert.equal(result.draft.prompts.SOP_STEP_DECISION, current.prompts.SOP_STEP_DECISION);
    assert.deepEqual(result.draft.prompts, current.prompts);
    assert.deepEqual((await config.getVersion(owner, 'legacy-version'))?.prompts, current.prompts);
    assert.deepEqual((await config.getVersion(owner, 'legacy-preview'))?.prompts, current.prompts);
  });
});

void test('persisted config records with an unknown missing prompt remain rejected', async () => {
  await withD1(async (db) => {
    const owner = 'invalid-prompt-owner';
    const current = builtinSnapshot();
    const invalidPrompts = { ...current.prompts } as Partial<typeof current.prompts>;
    delete invalidPrompts.RESPONSE_GENERATION;
    await db.prepare(
      `INSERT INTO config_drafts (owner_user_id, revision, draft_json, updated_at) VALUES (?, ?, ?, ?)`,
    ).bind(owner, 0, JSON.stringify({
      knowledgeDocuments: current.knowledgeDocuments,
      prompts: invalidPrompts,
      routes: current.routes,
    }), '2026-09-10T00:00:00.000Z').run();

    await assert.rejects(
      new D1ConfigRepository(db).read(owner),
      (error: unknown) => error instanceof ConfigPersistenceError && error.code === 'CONFIG_PERSISTENCE_UNAVAILABLE',
    );
  });
});

void test('active configuration pointer and snapshot are read in one D1 batch', async () => {
  await withD1(async (db) => {
    const owner = 'config-read-batch-owner';
    const config = new D1ConfigRepository(db);
    await config.saveDraft(owner, draftInput(0, 'batch-read'));
    const published = await config.publish(owner, 1);

    let batchCount = 0;
    const originalBatch = db.batch.bind(db);
    const observedDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'batch') {
          return (statements: D1PreparedStatement[]) => {
            batchCount += 1;
            return originalBatch(statements);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    }) as D1Database;

    const active = await new D1ConfigRepository(observedDb).getActiveSnapshot(owner);
    assert.equal(active.versionId, published.active.versionId);
    assert.equal(batchCount, 1);
  });
});

void test('active configuration read stays a valid pointer/snapshot pair across publish interleaving', async () => {
  await withD1(async (db) => {
    const owner = 'config-publish-read-interleave-owner';
    const config = new D1ConfigRepository(db);
    await config.saveDraft(owner, draftInput(0, 'first-publish'));
    const first = await config.publish(owner, 1);
    await config.saveDraft(owner, draftInput(2, 'second-publish'));

    // This is the legacy split-read interleave: capture the pointer, publish
    // a new immutable version, then read the captured version. It returns a
    // valid old snapshot while the active pointer has already advanced.
    const pointerBeforePublish = await db
      .prepare('SELECT version_id FROM config_active WHERE owner_user_id = ?')
      .bind(owner)
      .first<{ version_id: string }>();
    assert.equal(pointerBeforePublish?.version_id, first.active.versionId);
    const second = await config.publish(owner, 3);
    const legacyVersionRead = await db
      .prepare('SELECT version_id, snapshot_json FROM config_versions WHERE owner_user_id = ? AND version_id = ?')
      .bind(owner, pointerBeforePublish?.version_id)
      .first<{ version_id: string; snapshot_json: string }>();
    const currentPointer = await db
      .prepare('SELECT version_id FROM config_active WHERE owner_user_id = ?')
      .bind(owner)
      .first<{ version_id: string }>();
    assert.equal(legacyVersionRead?.version_id, pointerBeforePublish?.version_id);
    assert.notEqual(currentPointer?.version_id, legacyVersionRead?.version_id);

    // The repository's read is one D1 batch containing the pointer and its
    // JOINed version row. After the same interleave it returns the committed
    // current pair, with no pointer/version mismatch.
    const active = await new D1ConfigRepository(db).getActiveSnapshot(owner);
    assert.equal(active.versionId, second.active.versionId);
    assert.equal(active.snapshotId, active.versionId);
    assert.equal(currentPointer?.version_id, active.versionId);
  });
});

void test('owner scoped configuration uses CAS, immutable snapshots, restore, and isolated previews', async () => {
  await withD1(async (db) => {
    const ownerA = new D1ConfigRepository(db);
    const ownerB = new D1ConfigRepository(db);
    const initial = await ownerA.read('config-owner-a');
    assert.equal(initial.active.versionId, BUILTIN_CONFIG_VERSION_ID);
    assert.equal(initial.draft.revision, 0);
    assert.deepEqual(initial.allowedModels, ['deepseek-v4-flash', 'deepseek-v4-pro']);

    const saved = await ownerA.saveDraft('config-owner-a', draftInput(0, 'first'));
    assert.equal(saved.revision, 1);
    assert.match(saved.prompts.RESPONSE_GENERATION, /first/);
    await assert.rejects(ownerA.saveDraft('config-owner-a', draftInput(0, 'stale')), ConfigRevisionConflictError);
    const afterSave = await ownerA.read('config-owner-a');
    assert.equal(afterSave.draft.revision, 1);
    assert.match(afterSave.draft.prompts.RESPONSE_GENERATION, /first/);

    const published = await ownerA.publish('config-owner-a', 1);
    const firstVersionId = published.active.versionId;
    assert.notEqual(firstVersionId, BUILTIN_CONFIG_VERSION_ID);
    assert.equal(published.draft.revision, 2);
    const firstVersion = await ownerA.getVersion('config-owner-a', firstVersionId);
    assert.ok(firstVersion);
    assert.match(firstVersion.prompts.RESPONSE_GENERATION, /first/);

    const secondDraft = await ownerA.saveDraft('config-owner-a', draftInput(2, 'second'));
    assert.equal(secondDraft.revision, 3);
    const race = await Promise.allSettled([
      ownerA.publish('config-owner-a', 3),
      ownerA.publish('config-owner-a', 3),
    ]);
    assert.equal(race.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(race.filter((item) => item.status === 'rejected' && item.reason instanceof ConfigRevisionConflictError).length, 1);
    const finalState = await ownerA.read('config-owner-a');
    assert.equal(finalState.draft.revision, 4);
    assert.equal(finalState.active.versionId, (race.find((item) => item.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof ownerA.publish>>>).value.active.versionId);
    assert.match((await ownerA.getVersion('config-owner-a', firstVersionId))?.prompts.RESPONSE_GENERATION ?? '', /first/);

    const restored = await ownerA.restore('config-owner-a', 4, firstVersionId);
    assert.equal(restored.active.restoredFromVersionId, firstVersionId);
    assert.equal(restored.draft.revision, 5);
    assert.match(restored.active.prompts.RESPONSE_GENERATION, /first/);
    assert.equal(await ownerB.getVersion('config-owner-b', firstVersionId), null);
    await assert.rejects(ownerB.restore('config-owner-b', 0, firstVersionId), ConfigVersionNotFoundError);

    const preview = await ownerA.resolvePreview('config-owner-a', 5);
    assert.equal(preview.draftRevision, 5);
    assert.notEqual(preview.snapshot.versionId, restored.active.versionId);
    const previewEntry = await ownerA.getVersionEntry('config-owner-a', preview.snapshot.versionId);
    assert.ok(previewEntry);
    assert.equal(previewEntry.preview, true);
    assert.equal(previewEntry.draftRevision, 5);
    assert.deepEqual(previewEntry.snapshot, preview.snapshot);
    assert.equal((await ownerA.getVersion('config-owner-b', preview.snapshot.versionId)), null);
    assert.equal((await ownerA.read('config-owner-a')).versions.some((version) => version.versionId === preview.snapshot.versionId), false);
    assert.equal((await ownerA.read('config-owner-a')).active.versionId, restored.active.versionId);
  });
});

void test('preview snapshot remains readable after draft changes and a failed preview run', async () => {
  await withD1(async (db) => {
    const owner: OwnerIdentity = { userId: 'preview-owner', email: 'preview@example.invalid', displayName: 'Preview owner' };
    const config = new D1ConfigRepository(db);
    const preview = await config.resolvePreview(owner.userId, 0);
    const changed = await config.saveDraft(owner.userId, draftInput(preview.draftRevision, 'after-preview'));
    assert.equal(changed.revision, 1);
    const captured = await config.getVersionEntry(owner.userId, preview.snapshot.versionId);
    assert.ok(captured);
    assert.equal(captured.draftRevision, 0);
    assert.deepEqual(captured.snapshot.knowledgeDocuments, preview.snapshot.knowledgeDocuments);
    assert.equal((await config.read(owner.userId)).active.versionId, BUILTIN_CONFIG_VERSION_ID);

    const routes = defaultRoutes('preview-failure-test');
    routes.CHEAP = { provider: 'preview-failure-test', model: 'preview-failure-model' };
    routes.STRONG = routes.CHEAP;
    routes.FALLBACK = routes.CHEAP;
    const provider = {
      name: 'preview-failure-test',
      invokeStructured: async () => {
        throw new ModelInvocationError('provider payload must stay private');
      },
    };
    const repositories = {
      conversations: new D1ConversationRepository(db),
      runs: new D1RunRepository(db),
    };
    const runtime = buildSiteRuntime(
      { DEEPSEEK_API_KEY: 'configured-test-key', OPSMIND_BUILD_SHA: 'preview-build', OPSMIND_APP_VERSION: 'preview-app' } satisfies SiteEnvironment,
      repositories,
      preview.snapshot,
      { preview: true, draftRevision: preview.draftRevision },
    );
    runtime.gateway = new ModelGateway({ routes, providers: { 'preview-failure-test': provider } });
    await assert.rejects(
      executeChat(runtime, owner, { message: '预览失败测试', threadId: 'preview-failure-thread', runId: null, sourceContext: {} }, 'preview-failure-request', 'preview-failure-run', 'preview-failure-thread'),
      (error: unknown) => (error as { code?: string }).code === 'MODEL_INVOCATION_FAILED',
    );
    const failed = await repositories.runs.getRun({ runId: 'preview-failure-run', userId: owner.userId });
    assert.ok(failed);
    assert.equal(failed.lifecycleStatus, 'FAILED');
    assert.equal(failed.runtimeMetadata.configuration_snapshot_id, preview.snapshot.snapshotId);
    assert.equal(failed.runtimeMetadata.configuration_version_id, preview.snapshot.versionId);
    assert.equal(failed.runtimeMetadata.configuration_draft_revision, '0');
    assert.equal(failed.runtimeMetadata.preview, 'true');
    assert.equal(failed.runtimeMetadata.build_sha, 'preview-build');
    assert.equal(failed.runtimeMetadata.app_version, 'preview-app');
    assert.deepEqual((await config.getVersion(owner.userId, preview.snapshot.versionId))?.prompts, preview.snapshot.prompts);
  });
});

void test('preview message validation is a typed client error', async () => {
  await assert.rejects(
    parseConfigPreviewRequest(new Request('https://opsmind.test/api/v1/config/preview', {
      method: 'POST',
      body: JSON.stringify({ message: '   ', sourceContext: {} }),
      headers: { 'content-type': 'application/json' },
    })),
    (error: unknown) => error instanceof ConfigValidationError && error.status === 422 && error.code === 'CONFIG_VALIDATION_FAILED',
  );
});

void test('feedback is bound to an owner run and can be updated as a regression sample', async () => {
  await withD1(async (db) => {
    const runs = new D1RunRepository(db);
    const feedback = new D1FeedbackRepository(db);
    const run = startedRun('feedback-run-a', 'feedback-owner-a');
    await runs.createStarted(run);
    const created = await feedback.create('feedback-owner-a', {
      runId: run.runId,
      classification: 'INCORRECT',
      expectedResult: '应引用工单当前节点',
      note: '回归样本',
    });
    assert.equal(created.runId, run.runId);
    assert.equal(created.classification, 'INCORRECT');
    const updated = await feedback.update('feedback-owner-a', created.feedbackId, {
      classification: 'INCOMPLETE',
      expectedResult: '应补充当前处理人',
    });
    assert.equal(updated.classification, 'INCOMPLETE');
    assert.equal((await feedback.list('feedback-owner-a')).feedback.length, 1);
    assert.equal((await feedback.list('feedback-owner-b')).feedback.length, 0);
    await assert.rejects(feedback.create('feedback-owner-b', {
      runId: run.runId,
      classification: 'OTHER',
      expectedResult: '不应看到其他 owner 的运行',
    }), (error: unknown) => (error as { code?: string }).code === 'RUN_NOT_FOUND');
  });
});

void test('a configured snapshot reaches knowledge tools, business prompts, and run provenance', async () => {
  await withD1(async (db) => {
    const owner: OwnerIdentity = { userId: 'runtime-config-owner', email: 'runtime@example.invalid', displayName: 'Runtime owner' };
    const configRepository = new D1ConfigRepository(db);
    const initial = await configRepository.read(owner.userId);
    const customDocument = {
      documentId: 'CUSTOM-1',
      title: '自定义运行手册',
      systemId: 'CustomSystem',
      documentType: 'FAQ',
      version: '2.0',
      updatedAt: '2026-09-08',
      status: 'ACTIVE' as const,
      content: '# 特殊运行标识\n\nCUSTOM_SNAPSHOT_TOKEN 的处理方式是联系值班人。',
    };
    const saved = await configRepository.saveDraft(owner.userId, {
      expectedRevision: initial.draft.revision,
      knowledgeDocuments: [customDocument],
      prompts: { ...initial.draft.prompts, REQUEST_UNDERSTANDING: 'CUSTOM_BUSINESS_INSTRUCTION' },
      routes: { ...initial.draft.routes },
    });
    const published = await configRepository.publish(owner.userId, saved.revision);
    const provider = new MockModelProvider([
      {
        primary_intent: 'SYSTEM_OPERATION', request_type: 'HOW_TO', symptom: null,
        entities: {}, risk_signal: 'NONE', uncertainty: null,
      },
      { action: 'SEARCH', goal: '查找自定义手册', rationale: '需要来源片段' },
      { selected_tool: 'knowledge_search', arguments: { query: 'CUSTOM_SNAPSHOT_TOKEN', system_id: 'CustomSystem' }, expected_resolution: '找到自定义片段' },
      { evidence_sufficient: true, summary: '找到自定义来源', confirmed_facts: ['来源包含自定义标识'], unresolved_questions: [], recommended_action: 'REPLY' },
      { action: 'REPLY', goal: '回答用户', rationale: '已有来源' },
      { terminal_mode: 'REPLY', presentation_intent: 'FACTS', evidence_references: [{ evidence_id: 'E1', path: 'excerpt' }], limitation: 'NONE', clarification_target: 'GENERIC' },
    ]);
    const routes = defaultRoutes('runtime-config-test');
    routes.CHEAP = { provider: 'runtime-config-test', model: 'cheap' };
    routes.STRONG = routes.CHEAP;
    routes.FALLBACK = routes.CHEAP;
    const repositories = { conversations: new D1ConversationRepository(db), runs: new D1RunRepository(db) };
    const runtime = buildSiteRuntime(
      { DEEPSEEK_API_KEY: 'configured-test-key' } satisfies SiteEnvironment,
      repositories,
      published.active,
    );
    runtime.gateway = new ModelGateway({ routes, providers: { 'runtime-config-test': provider } });
    const input: ChatInput = { message: 'CUSTOM_SNAPSHOT_TOKEN 怎么处理？', threadId: 'runtime-config-thread', runId: null, sourceContext: {} };
    await executeChat(runtime, owner, input, 'runtime-config-request', 'runtime-config-run', 'runtime-config-thread');
    const run = await repositories.runs.getRun({ runId: 'runtime-config-run', userId: owner.userId });
    assert.ok(run);
    assert.equal(run.runtimeMetadata.configuration_version_id, published.active.versionId);
    assert.equal(run.runtimeMetadata.preview, 'false');
    assert.equal(run.evidence[0]?.keyFields.document_id, 'CUSTOM-1');
    assert.match(provider.invocations[0]?.messages[0]?.content ?? '', /CUSTOM_BUSINESS_INSTRUCTION/);
    assert.equal((await configRepository.read(owner.userId)).active.versionId, published.active.versionId);
  });
});
