import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import type { D1Database } from '@cloudflare/workers-types';
import { getPlatformProxy } from 'wrangler';

import {
  ModelGateway,
  ModelInvocationError,
  type ModelInvocation,
  type ModelProvider,
  type ModelRequest,
} from '../../lib/agent/model';
import {
  type ConfigDraftContent,
  type ConfigDraftWriteRequest,
  type ConfigModelRoutes,
  type ConfigSnapshot,
} from '../../lib/config/contracts';
import type {
  JsonObject,
  OwnerIdentity,
  RecentCheckpoint,
  RunRecord,
} from '../../lib/agent/types';
import {
  ConfigRevisionConflictError,
  ConfigValidationError,
  ConfigVersionNotFoundError,
  D1ConfigRepository,
  D1FeedbackRepository,
  FeedbackNotFoundError,
  FeedbackRunNotFoundError,
} from '../../lib/server/config';
import {
  BUILTIN_CONFIG_VERSION_ID,
  BUILTIN_CONFIG_VERSION_IDS,
  contentFromSnapshot,
} from '../../lib/server/config/defaults';
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import {
  buildSiteRuntime,
  executeChat,
  type SiteEnvironment,
  type SiteRepositories,
} from '../../lib/server/runtime';

const OWNER_A: OwnerIdentity = {
  userId: 'independent-config-owner-a',
  email: 'config-owner-a@example.invalid',
  displayName: 'Independent config owner A',
};

const OWNER_B: OwnerIdentity = {
  userId: 'independent-config-owner-b',
  email: 'config-owner-b@example.invalid',
  displayName: 'Independent config owner B',
};

const TEST_ENV: SiteEnvironment = {
  DEEPSEEK_API_KEY: 'controlled-test-key',
  OPSMIND_BUILD_SHA: 'independent-config-test-build',
  OPSMIND_APP_VERSION: 'independent-config-test',
};

type JsonRecord = Record<string, unknown>;

async function applyMigration(db: D1Database, path: string): Promise<void> {
  const migration = await readFile(path, 'utf8');
  for (const statement of migration
    .split('--> statement-breakpoint')
    .map((item) => item.trim())
    .filter(Boolean)) {
    await db.prepare(statement).run();
  }
}

async function applyOptionalMigration(
  db: D1Database,
  path: string,
): Promise<void> {
  try {
    await applyMigration(db, path);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return;
    throw error;
  }
}

async function withD1<T>(
  fn: (db: D1Database) => Promise<T>,
  options: { migrate?: boolean } = {},
): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'dist/server/wrangler.json',
    persist: false,
    remoteBindings: false,
  });
  try {
    await applyMigration(proxy.env.DB, 'drizzle/0000_many_cloak.sql');
    if (options.migrate !== false) {
      await applyMigration(proxy.env.DB, 'drizzle/0001_fair_lilandra.sql');
      // Preview persistence is an additive follow-up migration in the
      // currently settling backend. Keep the test runnable against the
      // frozen 0001-only tree as well as the follow-up migration.
      await applyOptionalMigration(
        proxy.env.DB,
        'drizzle/0002_mushy_omega_flight.sql',
      );
    }
    return await fn(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

function cloneRoutes(routes: ConfigModelRoutes): ConfigModelRoutes {
  return Object.fromEntries(
    Object.entries(routes).map(([profile, route]) => [profile, { ...route }]),
  ) as ConfigModelRoutes;
}

function draftInput(
  source: ConfigSnapshot | ConfigDraftContent,
  expectedRevision: number,
  change: string,
): ConfigDraftWriteRequest {
  const content =
    'routes' in source && 'prompts' in source
      ? source
      : contentFromSnapshot(source);
  const knowledgeDocuments = content.knowledgeDocuments.map(
    (document, index) =>
      index === 0
        ? { ...document, content: `${document.content}\n\n${change}` }
        : { ...document },
  );
  return {
    expectedRevision,
    knowledgeDocuments,
    prompts: {
      ...content.prompts,
      RESPONSE_GENERATION: `Independent response instruction ${change}`,
    },
    routes: cloneRoutes(content.routes),
  };
}

function startedRun(
  runId: string,
  ownerUserId: string,
  threadId = `thread-${runId}`,
  runtimeMetadata: Record<string, string> = {
    configuration_version_id: 'builtin-v1',
    configuration_snapshot_id: 'builtin-v1',
    preview: 'false',
  },
): RunRecord {
  return {
    runId,
    requestId: `request-${runId}`,
    threadId,
    ownerUserId,
    lifecycleStatus: 'STARTED',
    agentTerminalStatus: null,
    inputMessage: '独立后端验收运行',
    sourceContext: {
      channel: 'independent-config-test',
      userId: ownerUserId,
      siteId: null,
    },
    understanding: null,
    decision: null,
    finalReply: null,
    handoff: null,
    steps: [],
    evidence: [],
    startedAt: '2026-09-08T00:00:00.000Z',
    completedAt: null,
    durationMs: null,
    errorCode: null,
    runtimeMetadata,
  };
}

function completedLegacyRun(run: RunRecord): RunRecord {
  return {
    ...run,
    lifecycleStatus: 'SUCCEEDED',
    agentTerminalStatus: 'completed',
    understanding: {
      primaryIntent: 'WORKFLOW_ISSUE',
      requestType: 'CHECK_STATUS',
      symptom: null,
      entities: { work_order_id: 'WO20260001' },
      riskSignal: 'NONE',
      uncertainty: null,
    },
    decision: {
      action: 'REPLY',
      goal: '保留旧运行来源',
      rationale: 'migration fixture',
    },
    finalReply: '旧运行仍可读取。',
    handoff: null,
    steps: [
      {
        sequence: 0,
        node: 'understand_request',
        task: 'REQUEST_UNDERSTANDING',
        profile: 'CHEAP',
        status: 'completed',
        summary: 'legacy run',
      },
    ],
    evidence: [
      {
        evidenceId: 'E1',
        source: 'work_order_query',
        summary: 'work_order_query: found',
        keyFields: {
          result_status: 'found',
          work_order_id: 'WO20260001',
          status: 'APPROVING',
        },
        metadata: { migrated: true },
        artifactRef: null,
        timestamp: '2026-09-08T00:00:00.000Z',
      },
    ],
    completedAt: '2026-09-08T00:00:00.010Z',
    durationMs: 10,
    errorCode: null,
  };
}

function legacyCheckpoint(runId: string, threadId: string): RecentCheckpoint {
  return {
    threadId,
    revision: 2,
    originalQuery: '旧会话问题',
    previousResolutionStatus: 'RESOLVED',
    siteId: 'LegacySite',
    taskObjective: '读取旧会话',
    taskConstraints: ['只读'],
    confirmedFacts: ['旧事实'],
    unresolvedQuestions: [],
    understandingSummary: '旧会话摘要',
    importantEntities: { work_order_id: 'WO20260001' },
    lastAssistantMessage: '旧回答',
    latestRunId: runId,
        troubleshooting: null,
    handoff: null,
        updatedAt: '2026-09-08T00:00:00.010Z',
  };
}

function understanding(
  primaryIntent: 'SYSTEM_OPERATION' | 'WORKFLOW_ISSUE',
  requestType: 'HOW_TO' | 'CHECK_STATUS',
  entities: JsonObject = {},
): JsonRecord {
  return {
    primary_intent: primaryIntent,
    request_type: requestType,
    symptom: null,
    entities,
    risk_signal: 'NONE',
    uncertainty: null,
  };
}

function decision(action: string, goal: string): JsonRecord {
  return { action, goal, rationale: `controlled decision: ${action}` };
}

function selection(tool: string, args: JsonRecord): JsonRecord {
  return {
    selected_tool: tool,
    arguments: args,
    expected_resolution: `controlled ${tool}`,
  };
}

function review(): JsonRecord {
  return {
    evidence_sufficient: true,
    summary: 'controlled review',
    confirmed_facts: ['controlled source fact'],
    unresolved_questions: [],
    recommended_action: 'REPLY',
  };
}

function responsePlan(path = 'document_id'): JsonRecord {
  return {
    terminal_mode: 'REPLY',
    presentation_intent: 'FACTS',
    evidence_references: [{ evidence_id: 'E1', path }],
    limitation: 'NONE',
    clarification_target: 'GENERIC',
  };
}

function knowledgeResponses(): unknown[] {
  return [
    understanding('SYSTEM_OPERATION', 'HOW_TO'),
    decision('SEARCH', '查找自定义知识'),
    selection('knowledge_search', {
      query: 'CUSTOM_SNAPSHOT_TOKEN',
      system_id: 'CustomSystem',
    }),
    review(),
    decision('REPLY', '回答自定义知识'),
    responsePlan(),
  ];
}

class ControlledProvider implements ModelProvider {
  readonly name = 'independent-controlled-provider';
  readonly calls: Array<{ request: ModelRequest; model: string }> = [];
  private index = 0;

  constructor(private readonly responses: unknown[]) {}

  async invokeStructured(
    request: ModelRequest,
    model: string,
  ): Promise<ModelInvocation<unknown>> {
    this.calls.push({ request, model });
    if (this.index >= this.responses.length) {
      throw new ModelInvocationError(
        'controlled provider response queue exhausted',
      );
    }
    const value = this.responses[this.index];
    this.index += 1;
    return {
      value,
      metadata: {
        provider: this.name,
        model,
        latencyMs: 0,
        requestId: `controlled-${this.index}`,
      },
    };
  }
}

function configuredGateway(
  snapshot: ConfigSnapshot,
  responses: unknown[],
): { gateway: ModelGateway; provider: ControlledProvider } {
  const provider = new ControlledProvider(responses);
  const routes = {
    CHEAP: { provider: provider.name, model: snapshot.routes.CHEAP.model },
    STRONG: { provider: provider.name, model: snapshot.routes.STRONG.model },
    FALLBACK: {
      provider: provider.name,
      model: snapshot.routes.FALLBACK.model,
    },
  };
  return {
    gateway: new ModelGateway({
      routes,
      providers: { [provider.name]: provider },
    }),
    provider,
  };
}

function repositories(
  db: D1Database,
  config?: D1ConfigRepository,
): SiteRepositories {
  return {
    conversations: new D1ConversationRepository(db),
    runs: new D1RunRepository(db),
    ...(config ? { config } : {}),
    feedback: new D1FeedbackRepository(db),
  };
}

function customContent(
  base: ConfigDraftContent,
  includeRetired = false,
): ConfigDraftContent {
  const customDocument = {
    documentId: 'CUSTOM-1',
    title: '自定义运行手册',
    systemId: 'CustomSystem',
    documentType: 'FAQ',
    version: '2.0',
    updatedAt: '2026-09-08',
    status: 'ACTIVE' as const,
    content:
      '# 自定义运行标识\n\nCUSTOM_SNAPSHOT_TOKEN 的处理方式是联系值班人。',
  };
  const retiredDocument = {
    documentId: 'RETIRED-1',
    title: '已退役手册',
    systemId: 'CustomSystem',
    documentType: 'FAQ',
    version: '0.1',
    updatedAt: '2026-09-08',
    status: 'RETIRED' as const,
    content: 'RETIRED_PREVIEW_TOKEN 不应被检索。',
  };
  return {
    knowledgeDocuments: includeRetired
      ? [customDocument, retiredDocument]
      : [customDocument],
    prompts: {
      ...base.prompts,
      REQUEST_UNDERSTANDING: 'CUSTOM_UNDERSTANDING_PROMPT',
      RESPONSE_GENERATION: 'CUSTOM_RESPONSE_PROMPT',
    },
    routes: {
      CHEAP: {
        profile: 'CHEAP',
        provider: 'deepseek',
        model: 'deepseek-v4-pro',
      },
      STRONG: {
        profile: 'STRONG',
        provider: 'deepseek',
        model: 'deepseek-v4-flash',
      },
      FALLBACK: {
        profile: 'FALLBACK',
        provider: 'deepseek',
        model: 'deepseek-v4-pro',
      },
    },
  };
}

async function configuredRepository(
  db: D1Database,
  ownerUserId: string,
  includeRetired = false,
): Promise<{
  repository: D1ConfigRepository;
  snapshot: ConfigSnapshot;
  draftRevision: number;
}> {
  const repository = new D1ConfigRepository(db);
  const initial = await repository.read(ownerUserId);
  const content = customContent(
    {
      knowledgeDocuments: initial.draft.knowledgeDocuments,
      prompts: initial.draft.prompts,
      routes: initial.draft.routes,
    },
    includeRetired,
  );
  const saved = await repository.saveDraft(ownerUserId, {
    expectedRevision: initial.draft.revision,
    ...content,
  });
  const published = await repository.publish(ownerUserId, saved.revision);
  return {
    repository,
    snapshot: published.active,
    draftRevision: published.draft.revision,
  };
}

void test('0000 populated D1 data survives additive 0001 migration and remains readable', async () => {
  await withD1(
    async (db) => {
      const runs = new D1RunRepository(db);
      const conversations = new D1ConversationRepository(db);
      const legacyRun = startedRun(
        'legacy-migration-run',
        'legacy-owner',
        'legacy-migration-thread',
      );
      await runs.createStarted(legacyRun);
      await runs.finalizeSucceeded({ run: completedLegacyRun(legacyRun) });

      const lease = await conversations.beginRun({
        threadId: 'legacy-migration-thread',
        userId: 'legacy-owner',
        siteId: 'LegacySite',
        message: '旧会话问题',
        requestId: 'legacy-conversation-request',
        runId: 'legacy-migration-run',
        recentTurnLimit: 6,
      });
      await conversations.completeRun(lease, {
        assistantContent: '旧回答',
        checkpoint: legacyCheckpoint(
          'legacy-migration-run',
          'legacy-migration-thread',
        ),
        status: 'RESOLVED',
        previousResolutionStatus: 'RESOLVED',
      });

      await applyMigration(db, 'drizzle/0001_fair_lilandra.sql');

      const restoredRun = await runs.getRun({
        runId: 'legacy-migration-run',
        userId: 'legacy-owner',
      });
      const restoredThread = await conversations.getThread({
        threadId: 'legacy-migration-thread',
        userId: 'legacy-owner',
      });
      assert.ok(restoredRun);
      assert.equal(restoredRun.lifecycleStatus, 'SUCCEEDED');
      assert.equal(restoredRun.finalReply, '旧运行仍可读取。');
      assert.equal(restoredRun.steps.length, 1);
      assert.equal(
        restoredRun.evidence[0]?.keyFields.work_order_id,
        'WO20260001',
      );
      assert.ok(restoredThread);
      assert.equal(restoredThread.thread.turnCount, 2);
      assert.deepEqual(
        restoredThread.turns.map((turn) => turn.role),
        ['USER', 'ASSISTANT'],
      );
      assert.equal(restoredThread.checkpoint?.revision, 2);
      assert.equal(
        restoredThread.checkpoint?.latestRunId,
        'legacy-migration-run',
      );

      const config = new D1ConfigRepository(db);
      const baseline = await config.read('legacy-owner');
      assert.equal(baseline.active.versionId, BUILTIN_CONFIG_VERSION_ID);
      assert.equal(baseline.draft.revision, 0);
      assert.equal(baseline.versions.length, BUILTIN_CONFIG_VERSION_IDS.length);
    },
    { migrate: false },
  );
});

void test('owner isolation and draft/publish CAS preserve accepted content and immutable history', async () => {
  await withD1(async (db) => {
    const config = new D1ConfigRepository(db);
    const initialA = await config.read(OWNER_A.userId);
    const initialB = await config.read(OWNER_B.userId);
    assert.equal(initialA.active.versionId, BUILTIN_CONFIG_VERSION_ID);
    assert.equal(initialB.active.versionId, BUILTIN_CONFIG_VERSION_ID);

    const saveRace = await Promise.allSettled([
      config.saveDraft(
        OWNER_A.userId,
        draftInput(initialA.active, 0, 'race-one'),
      ),
      config.saveDraft(
        OWNER_A.userId,
        draftInput(initialA.active, 0, 'race-two'),
      ),
    ]);
    const saved = saveRace.filter(
      (
        item,
      ): item is PromiseFulfilledResult<
        Awaited<ReturnType<D1ConfigRepository['saveDraft']>>
      > => item.status === 'fulfilled',
    );
    const saveErrors = saveRace.filter(
      (item): item is PromiseRejectedResult => item.status === 'rejected',
    );
    assert.equal(saved.length, 1);
    assert.equal(saveErrors.length, 1);
    assert.ok(saveErrors[0]?.reason instanceof ConfigRevisionConflictError);
    const afterSave = await config.read(OWNER_A.userId);
    assert.equal(afterSave.draft.revision, 1);
    const acceptedDraftContent = saved[0]?.value.prompts.RESPONSE_GENERATION;
    assert.equal(
      afterSave.draft.prompts.RESPONSE_GENERATION,
      acceptedDraftContent,
    );
    assert.equal((await config.read(OWNER_B.userId)).draft.revision, 0);

    const publishRace = await Promise.allSettled([
      config.publish(OWNER_A.userId, 1),
      config.publish(OWNER_A.userId, 1),
    ]);
    const published = publishRace.filter(
      (
        item,
      ): item is PromiseFulfilledResult<
        Awaited<ReturnType<D1ConfigRepository['publish']>>
      > => item.status === 'fulfilled',
    );
    const publishErrors = publishRace.filter(
      (item): item is PromiseRejectedResult => item.status === 'rejected',
    );
    assert.equal(published.length, 1);
    assert.equal(publishErrors.length, 1);
    assert.ok(publishErrors[0]?.reason instanceof ConfigRevisionConflictError);
    const acceptedPublication = published[0]?.value;
    assert.ok(acceptedPublication);
    const firstVersionId = acceptedPublication.active.versionId;
    assert.notEqual(firstVersionId, BUILTIN_CONFIG_VERSION_ID);
    assert.equal(acceptedPublication.draft.revision, 2);
    assert.equal(
      acceptedPublication.active.prompts.RESPONSE_GENERATION,
      acceptedDraftContent,
    );

    const postPublishSave = await config.saveDraft(
      OWNER_A.userId,
      draftInput(acceptedPublication.draft, 2, 'after-publish'),
    );
    assert.equal(postPublishSave.revision, 3);
    // The action response is a stable acknowledgement of the accepted batch,
    // even after a subsequent draft write.
    assert.equal(acceptedPublication.active.versionId, firstVersionId);
    assert.equal(
      acceptedPublication.active.prompts.RESPONSE_GENERATION,
      acceptedDraftContent,
    );

    const secondPublication = await config.publish(
      OWNER_A.userId,
      postPublishSave.revision,
    );
    assert.notEqual(secondPublication.active.versionId, firstVersionId);
    const oldVersion = await config.getVersion(OWNER_A.userId, firstVersionId);
    assert.ok(oldVersion);
    assert.equal(oldVersion.prompts.RESPONSE_GENERATION, acceptedDraftContent);

    const restored = await config.restore(
      OWNER_A.userId,
      secondPublication.draft.revision,
      firstVersionId,
    );
    assert.equal(restored.draft.revision, secondPublication.draft.revision + 1);
    assert.equal(restored.active.restoredFromVersionId, firstVersionId);
    assert.equal(
      restored.active.prompts.RESPONSE_GENERATION,
      acceptedDraftContent,
    );
    assert.equal(await config.getVersion(OWNER_B.userId, firstVersionId), null);
    await assert.rejects(
      config.restore(OWNER_B.userId, 0, firstVersionId),
      ConfigVersionNotFoundError,
    );
    assert.equal(
      (await config.read(OWNER_B.userId)).active.versionId,
      BUILTIN_CONFIG_VERSION_ID,
    );
  });
});

void test('preview snapshots are readable for reuse after a draft changes and stay out of active history', async () => {
  await withD1(async (db) => {
    const config = new D1ConfigRepository(db);
    const initial = await config.read(OWNER_A.userId);
    const previewDraft = await config.saveDraft(
      OWNER_A.userId,
      draftInput(initial.active, initial.draft.revision, 'preview-reuse'),
    );
    const preview = await config.resolvePreview(
      OWNER_A.userId,
      previewDraft.revision,
    );
    const reread = await config.getVersion(
      OWNER_A.userId,
      preview.snapshot.versionId,
    );
    // This is the minimum reproduction for the currently observed gap: the
    // API returns cfg-preview-* as an identity but the repository does not
    // currently persist that identity for a later version read.
    assert.ok(
      reread,
      `preview ${preview.snapshot.versionId} should be reusable`,
    );
    assert.deepEqual(reread, preview.snapshot);
    const state = await config.read(OWNER_A.userId);
    assert.equal(state.active.versionId, BUILTIN_CONFIG_VERSION_ID);
    assert.equal(
      state.versions.some(
        (version) => version.versionId === preview.snapshot.versionId,
      ),
      false,
    );
  });
});

void test('configured preview uses draft knowledge, business prompts, allowlisted model routes, and isolated provenance', async () => {
  await withD1(async (db) => {
    const config = new D1ConfigRepository(db);
    const initial = await config.read(OWNER_A.userId);
    const content = customContent(
      {
        knowledgeDocuments: initial.draft.knowledgeDocuments,
        prompts: initial.draft.prompts,
        routes: initial.draft.routes,
      },
      true,
    );
    const saved = await config.saveDraft(OWNER_A.userId, {
      expectedRevision: initial.draft.revision,
      ...content,
    });
    const published = await config.publish(OWNER_A.userId, saved.revision);
    const changedDraft = await config.saveDraft(OWNER_A.userId, {
      expectedRevision: published.draft.revision,
      ...customContent(published.draft, true),
    });
    const preview = await config.resolvePreview(
      OWNER_A.userId,
      changedDraft.revision,
    );
    const runtimeRepositories = repositories(db, config);
    const runtime = buildSiteRuntime(
      TEST_ENV,
      runtimeRepositories,
      preview.snapshot,
      { preview: true, draftRevision: preview.draftRevision },
    );
    const controlled = configuredGateway(
      preview.snapshot,
      knowledgeResponses(),
    );
    runtime.gateway = controlled.gateway;

    const customSearch = await runtime.toolRegistry.execute(
      'knowledge_search',
      {
        query: 'CUSTOM_SNAPSHOT_TOKEN',
        system_id: 'CustomSystem',
      },
    );
    const retiredSearch = await runtime.toolRegistry.execute(
      'knowledge_search',
      {
        query: 'RETIRED_PREVIEW_TOKEN',
        system_id: 'CustomSystem',
      },
    );
    assert.equal(customSearch.output?.result_status, 'found');
    assert.equal(customSearch.output?.document_id, 'CUSTOM-1');
    assert.equal(retiredSearch.output?.result_status, 'not_found');

    const response = await executeChat(
      runtime,
      OWNER_A,
      {
        message: 'CUSTOM_SNAPSHOT_TOKEN 怎么处理？',
        threadId: 'independent-preview-thread',
        runId: null,
        sourceContext: { channel: 'preview', site_id: 'PreviewSite' },
      },
      'independent-preview-request',
      'independent-preview-run',
      'independent-preview-thread',
    );
    assert.equal(response.final_status, 'RESOLVED');
    assert.equal(
      (await config.read(OWNER_A.userId)).active.versionId,
      published.active.versionId,
    );

    const run = await new D1RunRepository(db).getRun({
      runId: 'independent-preview-run',
      userId: OWNER_A.userId,
    });
    const detail = await new D1ConversationRepository(db).getThread({
      threadId: 'independent-preview-thread',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.ok(detail);
    assert.equal(
      run.runtimeMetadata.configuration_snapshot_id,
      preview.snapshot.snapshotId,
    );
    assert.equal(
      run.runtimeMetadata.configuration_version_id,
      preview.snapshot.versionId,
    );
    assert.equal(
      run.runtimeMetadata.configuration_draft_revision,
      String(preview.draftRevision),
    );
    assert.equal(run.runtimeMetadata.preview, 'true');
    assert.equal(run.evidence[0]?.keyFields.document_id, 'CUSTOM-1');
    assert.equal(detail.thread.turnCount, 2);
    assert.equal(detail.turns[0]?.role, 'USER');
    assert.equal(detail.turns[1]?.role, 'ASSISTANT');
    assert.equal(
      JSON.stringify(run.runtimeMetadata).includes('CUSTOM_'),
      false,
      'run metadata must carry identity only, not configured content',
    );

    assert.deepEqual(
      controlled.provider.calls.map((call) => [call.request.task, call.model]),
      [
        ['REQUEST_UNDERSTANDING', 'deepseek-v4-pro'],
        ['ACTION_DECISION', 'deepseek-v4-pro'],
        ['TOOL_SELECTION', 'deepseek-v4-pro'],
        ['TOOL_RESULT_REVIEW', 'deepseek-v4-pro'],
        ['ACTION_DECISION', 'deepseek-v4-pro'],
        ['RESPONSE_GENERATION', 'deepseek-v4-flash'],
      ],
    );
    const understandingCall = controlled.provider.calls.find(
      (call) => call.request.task === 'REQUEST_UNDERSTANDING',
    );
    const responseCall = controlled.provider.calls.find(
      (call) => call.request.task === 'RESPONSE_GENERATION',
    );
    assert.match(
      understandingCall?.request.messages[0]?.content ?? '',
      /CUSTOM_UNDERSTANDING_PROMPT/,
    );
    assert.match(
      responseCall?.request.messages[0]?.content ?? '',
      /CUSTOM_RESPONSE_PROMPT/,
    );
  });
});

void test('allowlist and explicit empty knowledge configuration are enforced without a fallback model', async () => {
  await withD1(async (db) => {
    const config = new D1ConfigRepository(db);
    const initial = await config.read(OWNER_A.userId);
    const content = contentFromSnapshot(initial.active);
    const invalidRoutes = {
      ...cloneRoutes(content.routes),
      CHEAP: {
        ...content.routes.CHEAP,
        model: 'arbitrary-provider-model',
      },
    } as unknown as ConfigModelRoutes;
    await assert.rejects(
      config.saveDraft(OWNER_A.userId, {
        expectedRevision: initial.draft.revision,
        knowledgeDocuments: [],
        prompts: { ...content.prompts },
        routes: invalidRoutes,
      }),
      ConfigValidationError,
    );

    const saved = await config.saveDraft(OWNER_A.userId, {
      expectedRevision: initial.draft.revision,
      knowledgeDocuments: [],
      prompts: { ...content.prompts },
      routes: cloneRoutes(content.routes),
    });
    assert.equal(saved.knowledgeDocuments.length, 0);
    const published = await config.publish(OWNER_A.userId, saved.revision);
    const runtime = buildSiteRuntime(
      TEST_ENV,
      repositories(db, config),
      published.active,
    );
    const search = await runtime.toolRegistry.execute('knowledge_search', {
      query: 'EquipFlow',
      system_id: 'EquipFlow',
    });
    assert.equal(search.output?.result_status, 'not_found');
    assert.deepEqual((await config.read(OWNER_A.userId)).allowedModels, [
      'deepseek-v4-flash',
      'deepseek-v4-pro',
    ]);
  });
});

void test('configured production chat failure keeps version provenance and a queryable FAILED run', async () => {
  await withD1(async (db) => {
    const configured = await configuredRepository(db, OWNER_A.userId);
    const runtimeRepositories = repositories(db, configured.repository);
    const runtime = buildSiteRuntime(
      TEST_ENV,
      runtimeRepositories,
      configured.snapshot,
      { preview: false },
    );
    const controlled = configuredGateway(configured.snapshot, [
      understanding('SYSTEM_OPERATION', 'HOW_TO'),
    ]);
    runtime.gateway = controlled.gateway;

    await assert.rejects(
      executeChat(
        runtime,
        OWNER_A,
        {
          message: '自定义配置失败路径',
          threadId: 'configured-failure-thread',
          runId: null,
          sourceContext: { channel: 'independent-failure' },
        },
        'configured-failure-request',
        'configured-failure-run',
        'configured-failure-thread',
      ),
      (error: unknown) =>
        (error as { code?: unknown }).code === 'MODEL_INVOCATION_FAILED',
    );
    assert.equal(controlled.provider.calls.length, 2);
    const run = await new D1RunRepository(db).getRun({
      runId: 'configured-failure-run',
      userId: OWNER_A.userId,
    });
    const detail = await new D1ConversationRepository(db).getThread({
      threadId: 'configured-failure-thread',
      userId: OWNER_A.userId,
    });
    assert.ok(run);
    assert.equal(run.lifecycleStatus, 'FAILED');
    assert.equal(run.errorCode, 'MODEL_INVOCATION_FAILED');
    assert.equal(
      run.runtimeMetadata.configuration_snapshot_id,
      configured.snapshot.snapshotId,
    );
    assert.equal(
      run.runtimeMetadata.configuration_version_id,
      configured.snapshot.versionId,
    );
    assert.equal(run.runtimeMetadata.preview, 'false');
    assert.equal(
      JSON.stringify(run.runtimeMetadata).includes('CUSTOM_'),
      false,
    );
    assert.ok(detail);
    assert.equal(detail.thread.activeRunId, null);
    assert.deepEqual(
      detail.turns.map((turn) => turn.role),
      ['USER'],
    );
    assert.equal(detail.checkpoint, null);
  });
});

void test('feedback remains bound to an owner-owned run and foreign identifiers stay opaque', async () => {
  await withD1(async (db) => {
    const runs = new D1RunRepository(db);
    const feedback = new D1FeedbackRepository(db);
    await runs.createStarted(
      startedRun('feedback-owner-a-run', OWNER_A.userId),
    );
    const created = await feedback.create(OWNER_A.userId, {
      runId: 'feedback-owner-a-run',
      classification: 'INCORRECT',
      expectedResult: '应保留来源字段',
      note: 'independent regression sample',
    });
    assert.equal(created.runId, 'feedback-owner-a-run');
    assert.equal((await feedback.list(OWNER_B.userId)).feedback.length, 0);
    assert.equal(await feedback.get(OWNER_B.userId, created.feedbackId), null);
    await assert.rejects(
      feedback.create(OWNER_B.userId, {
        runId: 'feedback-owner-a-run',
        classification: 'OTHER',
        expectedResult: '不应看到 foreign run',
      }),
      FeedbackRunNotFoundError,
    );
    await assert.rejects(
      feedback.update(OWNER_B.userId, created.feedbackId, {
        expectedResult: '不应修改 foreign feedback',
      }),
      FeedbackNotFoundError,
    );
    const updated = await feedback.update(OWNER_A.userId, created.feedbackId, {
      classification: 'INCOMPLETE',
      expectedResult: '应补充当前处理人',
    });
    assert.equal(updated.classification, 'INCOMPLETE');
    assert.equal((await feedback.list(OWNER_A.userId)).feedback.length, 1);
    assert.equal((await feedback.list(OWNER_B.userId)).feedback.length, 0);
  });
});
