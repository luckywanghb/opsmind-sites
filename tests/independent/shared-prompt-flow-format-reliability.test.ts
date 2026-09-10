import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import type { D1Database } from '@cloudflare/workers-types';
import { getPlatformProxy } from 'wrangler';

import {
  MODEL_SCHEMAS,
  MAX_STRUCTURED_CORRECTIONS_PER_RUN,
  DeepSeekProvider,
  ModelGateway,
  ModelInvocationError,
  ModelStructuredOutputError,
  attachStructuredNodeDiagnostic,
  readStructuredReliabilityRecords,
  type ModelInvocation,
  type ModelProvider,
  type ModelRequest,
} from '../../lib/agent/model';
import { runAgentWithTrace } from '../../lib/agent/graph';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import { builtinSnapshot } from '../../lib/server/config/defaults';
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import {
  executeChat,
  type SiteEnvironment,
  type SiteRuntime,
} from '../../lib/server/runtime';
import {
  createInitialState,
  type IdentityState,
  type JsonObject,
  type ModelTask,
  type OwnerIdentity,
} from '../../lib/agent/types';

/**
 * These tests are deliberately provider-controlled. They exercise the real
 * ModelGateway, parser, LangGraph, ToolRegistry, and grounding path without
 * sending a request to a provider. The opt-in live harness remains the only
 * place where a real model is called.
 */

type InvocationRecord = {
  request: ModelRequest;
  model: string;
};

type ReplyPlan = (
  request: ModelRequest,
  model: string,
  occurrence: number,
) => unknown;
type InvocationKey = (request: ModelRequest) => string;

class ControlledProvider implements ModelProvider {
  readonly name = 'format-reliability-controlled';
  readonly invocations: InvocationRecord[] = [];

  constructor(
    private readonly plan: ReplyPlan,
    private readonly invocationKey: InvocationKey = () => '',
  ) {}

  async invokeStructured(
    request: ModelRequest,
    model: string,
  ): Promise<ModelInvocation<unknown>> {
    const record: InvocationRecord = { request, model };
    this.invocations.push(record);
    const key = this.invocationKey(request);
    const occurrence = this.invocations.filter(
      (item) =>
        item.request.task === request.task &&
        this.invocationKey(item.request) === key,
    ).length;
    const value = this.plan(request, model, occurrence);
    if (value instanceof Error) throw value;
    return {
      value,
      metadata: {
        provider: this.name,
        model,
        latencyMs: 0,
        requestId: `controlled-${this.invocations.length}`,
      },
    };
  }

  forTask(task: ModelTask): InvocationRecord[] {
    return this.invocations.filter((item) => item.request.task === task);
  }
}

const IDENTITY: IdentityState = {
  userId: 'format-reliability-owner',
  siteId: null,
  department: null,
  roles: [],
  sourceContext: {
    channel: 'independent-format-reliability-controlled',
    user_id: 'format-reliability-owner',
  },
};

const D1_OWNER: OwnerIdentity = {
  userId: 'format-reliability-d1-owner',
  email: 'format-reliability-d1-owner@example.invalid',
  displayName: 'Format reliability D1 owner',
};

const D1_ENV: SiteEnvironment = {
  DEEPSEEK_API_KEY: 'format-reliability-test-key',
  DEEPSEEK_REASONING_EFFORT: 'none',
  OPSMIND_BUILD_SHA: 'format-reliability-controlled-freeze',
  OPSMIND_APP_VERSION: 'format-reliability-controlled-test',
};

const PROJECT_ROOT = '/Users/hongbo/vscode/agent/opsmind-sites';

async function withIsolatedD1<T>(
  fn: (db: D1Database) => Promise<T>,
): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(PROJECT_ROOT, 'dist/server/wrangler.json'),
    persist: false,
    remoteBindings: false,
  });
  try {
    const files = (await readdir(join(PROJECT_ROOT, 'drizzle')))
      .filter((file) => file.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const sql = await readFile(join(PROJECT_ROOT, 'drizzle', file), 'utf8');
      for (const statement of sql
        .split('--> statement-breakpoint')
        .map((item) => item.trim())
        .filter(Boolean)) {
        await proxy.env.DB.prepare(statement).run();
      }
    }
    return await fn(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

function runtimeForD1(
  db: D1Database,
  provider: ControlledProvider,
): SiteRuntime {
  const snapshot = builtinSnapshot();
  return {
    gateway: gatewayFor(provider),
    toolRegistry: new ToolRegistry(
      defaultToolRegistrations({
        knowledgeDocuments: snapshot.knowledgeDocuments,
      }),
    ),
    repositories: {
      conversations: new D1ConversationRepository(db),
      runs: new D1RunRepository(db),
    },
    environment: D1_ENV,
    configuration: snapshot,
  };
}

async function persistedRun(
  db: D1Database,
  runId: string,
): Promise<Awaited<ReturnType<D1RunRepository['getRun']>>> {
  return new D1RunRepository(db).getRun({
    runId,
    userId: D1_OWNER.userId,
  });
}

function persistedReliability(
  run: NonNullable<Awaited<ReturnType<D1RunRepository['getRun']>>>,
): JsonObject {
  const serialized = run.runtimeMetadata.format_reliability;
  assert.equal(typeof serialized, 'string');
  const value = JSON.parse(serialized) as unknown;
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as JsonObject;
}

function gatewayFor(provider: ModelProvider): ModelGateway {
  return new ModelGateway({
    routes: {
      CHEAP: {
        provider: provider.name,
        model: 'deepseek-v4-flash',
      },
      STRONG: {
        provider: provider.name,
        model: 'deepseek-v4-pro',
      },
      // This route is intentionally present in the contract but is never
      // selected by the graph as an implicit retry/fallback route.
      FALLBACK: {
        provider: provider.name,
        model: 'deepseek-v4-flash',
      },
    },
    providers: { [provider.name]: provider },
  });
}

function makeState(message = 'WO20260001 现在卡在哪个节点？') {
  return createInitialState({
    threadId: 'format-reliability-thread',
    message,
    identity: IDENTITY,
  });
}

function runKey(request: ModelRequest): string {
  const userText = request.messages
    .filter((message) => message.role === 'user')
    .at(-1)?.content;
  if (userText?.includes('format-budget-run-a')) return 'run-a';
  if (userText?.includes('format-budget-run-b')) return 'run-b';
  return '';
}

function understanding(entities: JsonObject = {}): JsonObject {
  return {
    primary_intent: 'WORKFLOW_ISSUE',
    request_type: 'CHECK_STATUS',
    symptom: null,
    entities,
    risk_signal: 'NONE',
    uncertainty: null,
  };
}

function decision(action: string, goal: string): JsonObject {
  return {
    action,
    goal,
    rationale: `controlled decision ${action}`,
  };
}

function selection(): JsonObject {
  return {
    selected_tool: 'work_order_query',
    arguments: { work_order_id: 'WO20260001' },
    expected_resolution: 'read the current work-order fields',
  };
}

function review(): JsonObject {
  return {
    evidence_sufficient: true,
    summary: 'controlled typed result review',
    confirmed_facts: [],
    unresolved_questions: [],
    recommended_action: 'REPLY',
  };
}

function responsePlan(
  refs: Array<{ evidence_id: string; path: string }>,
): JsonObject {
  return {
    terminal_mode: 'REPLY',
    presentation_intent: 'FACTS',
    evidence_references: refs,
    limitation: 'NONE',
    clarification_target: 'GENERIC',
  };
}

function handoffPlan(): JsonObject {
  return {
    terminal_mode: 'TRANSFER_HUMAN',
    presentation_intent: 'HANDOFF',
    evidence_references: [],
    limitation: 'REMEDIATION_UNAVAILABLE',
    clarification_target: 'GENERIC',
  };
}

function schemaEcho(task: ModelTask): JsonObject {
  const contract = MODEL_SCHEMAS[task].schema;
  return {
    type: contract.type ?? 'object',
    properties: contract.properties ?? {},
    required: contract.required ?? [],
  };
}

function normalWorkOrderReply(
  request: ModelRequest,
  occurrence: number,
): unknown {
  switch (request.task) {
    case 'REQUEST_UNDERSTANDING':
      return understanding({ work_order_id: 'WO20260001' });
    case 'ACTION_DECISION':
      return decision(
        occurrence <= 2 ? 'SEARCH' : 'REPLY',
        'read current work-order evidence',
      );
    case 'TOOL_SELECTION':
      return selection();
    case 'TOOL_RESULT_REVIEW':
      return review();
    case 'RESPONSE_GENERATION':
      return responsePlan([
        { evidence_id: 'E1', path: 'work_order_id' },
        { evidence_id: 'E1', path: 'status' },
      ]);
    case 'HANDOFF_GENERATION':
      return handoffPlan();
    case 'CLARIFICATION':
      return {
        terminal_mode: 'ASK_USER',
        presentation_intent: 'CLARIFICATION',
        evidence_references: [],
        limitation: 'EVIDENCE_INSUFFICIENT',
        clarification_target: 'IDENTIFIER',
      };
  }
}

function requestContract(record: InvocationRecord): JsonObject {
  return {
    task: record.request.task,
    profile: record.request.profile,
    model: record.model,
    schemaName: record.request.schemaName,
    schema: record.request.schema,
  };
}

function assertSameModelContract(
  first: InvocationRecord,
  second: InvocationRecord,
): void {
  assert.equal(
    second.model,
    first.model,
    'format correction must keep the same model',
  );
  assert.deepEqual(
    requestContract(second),
    requestContract(first),
    'format correction must keep task/profile/schema unchanged',
  );
}

async function runGraph(provider: ControlledProvider, message?: string) {
  return runAgentWithTrace(
    makeState(message),
    gatewayFor(provider),
    new ToolRegistry(defaultToolRegistrations()),
    { useConfiguredProfiles: true },
  );
}

void test('ambiguous site-only incident evidence is insufficient, not not_found', async () => {
  const tools = new ToolRegistry(defaultToolRegistrations());

  const ambiguous = await tools.execute('incident_query', {
    site: '星川基地',
  });
  assert.equal(ambiguous.status, 'completed');
  assert.equal(ambiguous.errorCode, null);
  assert.ok(ambiguous.output);
  assert.equal(ambiguous.output.result_status, 'insufficient_evidence');
  assert.equal(ambiguous.output.system_id, null);
  assert.equal(ambiguous.output.site, '星川基地');
  assert.equal(ambiguous.output.site_id, null);
  assert.equal(ambiguous.output.scope, null);
  assert.equal(ambiguous.output.incident_id, null);
  assert.equal(ambiguous.output.incident_status, null);
  assert.equal(ambiguous.output.impact, null);

  const identified = await tools.execute('incident_query', {
    system_id: 'EquipFlow',
    site: '星川基地',
  });
  assert.equal(identified.status, 'completed');
  assert.equal(identified.errorCode, null);
  assert.ok(identified.output);
  assert.equal(identified.output.result_status, 'found');
  assert.equal(identified.output.system_id, 'EquipFlow');
  assert.equal(identified.output.site, '星川基地');
  assert.equal(identified.output.incident_id, 'INC20260904001');

  const otherSystem = await tools.execute('incident_query', {
    system_id: 'QualityHub',
    site: '星川基地',
  });
  assert.equal(otherSystem.status, 'completed');
  assert.equal(otherSystem.errorCode, null);
  assert.ok(otherSystem.output);
  assert.equal(otherSystem.output.result_status, 'found');
  assert.equal(otherSystem.output.system_id, 'QualityHub');
  assert.equal(otherSystem.output.incident_id, 'INC20260906001');

  const uniqueSite = await tools.execute('incident_query', {
    site: '赤湾基地',
  });
  assert.equal(uniqueSite.status, 'completed');
  assert.equal(uniqueSite.errorCode, null);
  assert.ok(uniqueSite.output);
  assert.equal(uniqueSite.output.result_status, 'found');
  assert.equal(uniqueSite.output.system_id, 'EquipFlow');
  assert.equal(uniqueSite.output.incident_id, 'INC20260905001');

  const unknownSite = await tools.execute('incident_query', {
    system_id: 'EquipFlow',
    site: '未登记站点',
  });
  assert.equal(unknownSite.status, 'completed');
  assert.equal(unknownSite.errorCode, null);
  assert.ok(unknownSite.output);
  assert.equal(unknownSite.output.result_status, 'not_found');
  assert.equal(unknownSite.output.system_id, 'EquipFlow');
  assert.equal(unknownSite.output.site, '未登记站点');
  assert.equal(unknownSite.output.incident_id, null);
});

void test('controlled ACTION_DECISION format error recovers once on the same model and then completes', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'ACTION_DECISION' && occurrence === 1)
      return schemaEcho('ACTION_DECISION');
    return normalWorkOrderReply(request, occurrence);
  });

  const result = await runGraph(provider);

  assert.equal(result.state.task.status, 'RESOLVED');
  const decisions = provider.forTask('ACTION_DECISION');
  assert.equal(
    decisions.length,
    3,
    'one initial decision, one correction, one post-tool decision',
  );
  assertSameModelContract(decisions[0]!, decisions[1]!);
  assert.equal(decisions[0]!.model, 'deepseek-v4-flash');
  assert.deepEqual(
    result.trace
      .filter((step) => step.node === 'decide_action')
      .map((step) => step.summary),
    ['SEARCH', 'REPLY'],
  );
  assert.ok(
    provider.invocations.every((item) => item.model !== 'fallback'),
    'the controlled run must not silently select the fallback route',
  );
});

void test('controlled RESPONSE_GENERATION format error recovers once on the same strong model', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'RESPONSE_GENERATION' && occurrence === 1)
      return schemaEcho('RESPONSE_GENERATION');
    return normalWorkOrderReply(request, occurrence);
  });

  const result = await runGraph(provider);

  assert.equal(result.state.task.status, 'RESOLVED');
  const responses = provider.forTask('RESPONSE_GENERATION');
  assert.equal(
    responses.length,
    2,
    'response generation may have only one correction',
  );
  assertSameModelContract(responses[0]!, responses[1]!);
  assert.equal(responses[0]!.model, 'deepseek-v4-pro');
  assert.equal(
    result.trace.filter((step) => step.node === 'generate_response').length,
    1,
  );
});

void test('a second invalid format output fails closed after one correction and never uses FALLBACK', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'RESPONSE_GENERATION')
      return schemaEcho('RESPONSE_GENERATION');
    return normalWorkOrderReply(request, occurrence);
  });

  await assert.rejects(
    () => runGraph(provider),
    (error: unknown) =>
      (error as { code?: unknown }).code === 'MODEL_STRUCTURED_OUTPUT_INVALID',
  );

  const responses = provider.forTask('RESPONSE_GENERATION');
  assert.equal(
    responses.length,
    2,
    'a node cannot receive an unbounded correction loop',
  );
  assertSameModelContract(responses[0]!, responses[1]!);
  assert.ok(responses.every((item) => item.model === 'deepseek-v4-pro'));
});

void test('one run correction budget is finite across nodes', async () => {
  assert.equal(MAX_STRUCTURED_CORRECTIONS_PER_RUN, 2);
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (
      (request.task === 'ACTION_DECISION' && occurrence === 1) ||
      (request.task === 'TOOL_RESULT_REVIEW' && occurrence === 1) ||
      request.task === 'RESPONSE_GENERATION'
    ) {
      return schemaEcho(request.task);
    }
    return normalWorkOrderReply(request, occurrence);
  });

  await assert.rejects(
    () => runGraph(provider),
    (error: unknown) =>
      (error as { code?: unknown }).code === 'MODEL_STRUCTURED_OUTPUT_INVALID',
  );

  assert.equal(provider.forTask('ACTION_DECISION').length, 3);
  assert.equal(provider.forTask('TOOL_RESULT_REVIEW').length, 2);
  assert.equal(
    provider.forTask('RESPONSE_GENERATION').length,
    1,
    'the third format failure must observe the per-run correction budget',
  );
  assert.ok(
    provider.invocations.every((item) => item.model !== 'fallback'),
    'run budget exhaustion must not switch models',
  );
});

void test('concurrent runs own independent correction budgets', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'ACTION_DECISION' && occurrence === 1)
      return schemaEcho('ACTION_DECISION');
    return normalWorkOrderReply(request, occurrence);
  }, runKey);
  const gateway = gatewayFor(provider);
  const run = (message: string) =>
    runAgentWithTrace(
      makeState(message),
      gateway,
      new ToolRegistry(defaultToolRegistrations()),
      { useConfiguredProfiles: true },
    );

  const [first, second] = await Promise.all([
    run('format-budget-run-a WO20260001 现在卡在哪个节点？'),
    run('format-budget-run-b WO20260001 现在卡在哪个节点？'),
  ]);
  assert.equal(first.state.task.status, 'RESOLVED');
  assert.equal(second.state.task.status, 'RESOLVED');
  for (const key of ['run-a', 'run-b']) {
    const decisions = provider
      .forTask('ACTION_DECISION')
      .filter((item) => runKey(item.request) === key);
    assert.equal(decisions.length, 3);
    assertSameModelContract(decisions[0]!, decisions[1]!);
  }
});

void test('network/provider invocation errors are not format-corrected', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'ACTION_DECISION')
      return new ModelInvocationError('controlled network failure');
    return normalWorkOrderReply(request, occurrence);
  });

  await assert.rejects(
    () => runGraph(provider),
    (error: unknown) =>
      (error as { code?: unknown }).code === 'MODEL_INVOCATION_FAILED',
  );
  assert.equal(provider.forTask('ACTION_DECISION').length, 1);
});

void test('ordinary provider Error and TypeError failures are invocation failures, never format corrections', async () => {
  for (const providerError of [
    new Error('controlled provider failure'),
    new TypeError('controlled transport failure'),
  ]) {
    const provider = new ControlledProvider((request, _model, occurrence) => {
      if (request.task === 'ACTION_DECISION') return providerError;
      return normalWorkOrderReply(request, occurrence);
    });

    await assert.rejects(
      () => runGraph(provider),
      (error: unknown) =>
        (error as { code?: unknown }).code === 'MODEL_INVOCATION_FAILED',
    );
    assert.equal(provider.forTask('ACTION_DECISION').length, 1);
  }
});

void test('outer provider JSON/response metadata errors are not format-corrected', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'ACTION_DECISION') {
      const error = new ModelStructuredOutputError(
        'controlled outer response failure',
      );
      return attachStructuredNodeDiagnostic(error, {
        node: 'decide_action',
        task: 'ACTION_DECISION',
        logicalProfile: 'CHEAP',
        category: 'response_metadata',
      });
    }
    return normalWorkOrderReply(request, occurrence);
  });

  await assert.rejects(
    () => runGraph(provider),
    (error: unknown) =>
      (error as { code?: unknown }).code === 'MODEL_STRUCTURED_OUTPUT_INVALID',
  );
  assert.equal(provider.forTask('ACTION_DECISION').length, 1);
});

void test('malformed DeepSeek output envelopes are response metadata failures', async () => {
  for (const payload of [
    {
      output: [
        {
          type: 'message',
          content: [{ type: 'output_text', text: 42 }],
        },
      ],
    },
    { output: [{ type: 'unexpected_output_item' }] },
  ]) {
    let calls = 0;
    const provider = new DeepSeekProvider({
      apiKey: 'format-reliability-in-memory-key',
      fetchFn: async () => {
        calls += 1;
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    const gateway = gatewayFor(provider);
    await assert.rejects(
      () =>
        gateway.invokeStructured(
          {
            task: 'ACTION_DECISION',
            profile: 'CHEAP',
            messages: [
              { role: 'system', content: 'controlled metadata envelope' },
              { role: 'user', content: 'controlled input' },
            ],
          },
          undefined,
          {
            node: 'decide_action',
            correctionBudget: {
              extraCalls: 0,
              correctedNodeModels: new Set(),
              maxExtraCalls: 2,
            },
          },
        ),
      (error: unknown) =>
        error instanceof ModelStructuredOutputError &&
        error.category === 'response_metadata',
    );
    assert.equal(calls, 1);
  }
});

void test('grounding validation errors do not trigger a model correction', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'RESPONSE_GENERATION')
      return responsePlan([{ evidence_id: 'E999', path: 'status' }]);
    return normalWorkOrderReply(request, occurrence);
  });

  await assert.rejects(
    () => runGraph(provider),
    (error: unknown) =>
      (error as { code?: unknown }).code === 'MODEL_STRUCTURED_OUTPUT_INVALID',
  );
  assert.equal(provider.forTask('RESPONSE_GENERATION').length, 1);
});

void test('format recovery followed by grounding failure preserves both attempts and final category', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'RESPONSE_GENERATION' && occurrence === 1)
      return schemaEcho('RESPONSE_GENERATION');
    if (request.task === 'RESPONSE_GENERATION')
      return responsePlan([{ evidence_id: 'E999', path: 'status' }]);
    return normalWorkOrderReply(request, occurrence);
  });

  let error: unknown;
  try {
    await runGraph(provider);
  } catch (caught) {
    error = caught;
  }
  assert.ok(error);
  assert.equal(
    (error as { code?: unknown }).code,
    'MODEL_STRUCTURED_OUTPUT_INVALID',
  );
  const records = readStructuredReliabilityRecords(error);
  const responseRecord = records.find(
    (record) => record.task === 'RESPONSE_GENERATION',
  );
  assert.ok(responseRecord);
  assert.equal(responseRecord.status, 'failed');
  assert.equal(responseRecord.failureCategory, 'grounding_validation');
  assert.equal(responseRecord.correctionCount, 1);
  assert.equal(responseRecord.recovered, false);
  assert.equal(responseRecord.attempts.length, 2);
  assert.equal(responseRecord.attempts[0]?.category, 'schema_mismatch');
  assert.equal(responseRecord.attempts[1]?.category, null);
});

void test('executeChat persists grounding as the final category after format recovery', async () => {
  await withIsolatedD1(async (db) => {
    const provider = new ControlledProvider((request, _model, occurrence) => {
      if (request.task === 'RESPONSE_GENERATION' && occurrence === 1)
        return schemaEcho('RESPONSE_GENERATION');
      if (request.task === 'RESPONSE_GENERATION')
        return responsePlan([{ evidence_id: 'E999', path: 'status' }]);
      return normalWorkOrderReply(request, occurrence);
    });
    await assert.rejects(
      () =>
        executeChat(
          runtimeForD1(db, provider),
          D1_OWNER,
          {
            message: 'WO20260001 现在卡在哪个节点？',
            runId: null,
            threadId: 'format-reliability-d1-grounding-thread',
            sourceContext: {
              channel: 'independent-format-reliability-d1',
              user_id: 'spoofed-client-user',
            },
          },
          'format-reliability-d1-grounding-request',
          'format-reliability-d1-grounding-run',
          'format-reliability-d1-grounding-thread',
        ),
      (error: unknown) =>
        (error as { code?: unknown }).code ===
        'MODEL_STRUCTURED_OUTPUT_INVALID',
    );
    const run = await persistedRun(db, 'format-reliability-d1-grounding-run');
    assert.ok(run);
    assert.equal(run.lifecycleStatus, 'FAILED');
    const reliability = persistedReliability(run);
    const records = reliability.records;
    assert.ok(Array.isArray(records));
    const responseRecord = records.find(
      (item: unknown) =>
        item &&
        typeof item === 'object' &&
        (item as JsonObject).node === 'generate_response',
    );
    assert.ok(responseRecord && typeof responseRecord === 'object');
    assert.equal((responseRecord as JsonObject).status, 'failed');
    assert.equal(
      (responseRecord as JsonObject).failure_category,
      'grounding_validation',
    );
    assert.equal((responseRecord as JsonObject).recovered, false);
    const attempts = (responseRecord as JsonObject).attempts;
    assert.ok(Array.isArray(attempts));
    assert.equal(attempts.length, 2);
    assert.equal((attempts[0] as JsonObject).category, 'schema_mismatch');
    assert.equal((attempts[1] as JsonObject).category, null);
  });
});

void test('tool policy rejection is handled as a bounded handoff without model format correction', async () => {
  const provider = new ControlledProvider((request, _model, occurrence) => {
    if (request.task === 'TOOL_SELECTION') {
      return {
        selected_tool: 'work_order_mutation',
        arguments: { work_order_id: 'WO20260001' },
        expected_resolution: 'controlled policy rejection',
      };
    }
    if (request.task === 'ACTION_DECISION')
      return decision('SEARCH', 'select a read-only tool');
    return normalWorkOrderReply(request, occurrence);
  });

  const result = await runGraph(provider);

  assert.equal(result.state.task.status, 'TRANSFERRED');
  assert.equal(provider.forTask('TOOL_SELECTION').length, 1);
  assert.equal(provider.forTask('HANDOFF_GENERATION').length, 1);
  assert.ok(
    result.trace.some(
      (step) => step.node === 'select_tool' && step.status === 'blocked',
    ),
  );
});

void test('executeChat persists safe correction attempts in an isolated D1 success run', async () => {
  await withIsolatedD1(async (db) => {
    const provider = new ControlledProvider((request, _model, occurrence) => {
      if (request.task === 'ACTION_DECISION' && occurrence === 1)
        return schemaEcho('ACTION_DECISION');
      return normalWorkOrderReply(request, occurrence);
    });
    const response = await executeChat(
      runtimeForD1(db, provider),
      D1_OWNER,
      {
        message: 'WO20260001 现在卡在哪个节点？',
        runId: null,
        threadId: 'format-reliability-d1-success-thread',
        sourceContext: {
          channel: 'independent-format-reliability-d1',
          user_id: 'spoofed-client-user',
        },
      },
      'format-reliability-d1-success-request',
      'format-reliability-d1-success-run',
      'format-reliability-d1-success-thread',
    );
    assert.equal(response.status, 'completed');

    const run = await persistedRun(db, 'format-reliability-d1-success-run');
    assert.ok(run);
    assert.equal(run.lifecycleStatus, 'SUCCEEDED');
    const reliability = persistedReliability(run);
    assert.equal(reliability.max_extra_calls, 2);
    const records = reliability.records;
    assert.ok(Array.isArray(records));
    const actionRecord = records.find(
      (item) =>
        item &&
        typeof item === 'object' &&
        (item as JsonObject).node === 'decide_action',
    );
    assert.ok(actionRecord && typeof actionRecord === 'object');
    assert.equal((actionRecord as JsonObject).correction_count, 1);
    assert.equal((actionRecord as JsonObject).recovered, true);
    const attempts = (actionRecord as JsonObject).attempts;
    assert.ok(Array.isArray(attempts));
    assert.equal(attempts.length, 2);
    assert.equal(
      (attempts[0] as JsonObject).model,
      (attempts[1] as JsonObject).model,
    );
    const serializedMetadata = JSON.stringify(reliability);
    assert.doesNotMatch(serializedMetadata, /format-reliability-test-key/u);
    assert.doesNotMatch(serializedMetadata, /Structured output correction/u);
    assert.doesNotMatch(serializedMetadata, /schema_rules/u);
    assert.doesNotMatch(serializedMetadata, /WO20260001/u);
  });
});

void test('executeChat keeps the original failed run and safe attempt metadata after the correction is exhausted', async () => {
  await withIsolatedD1(async (db) => {
    const provider = new ControlledProvider((request, _model, occurrence) => {
      if (request.task === 'RESPONSE_GENERATION')
        return schemaEcho('RESPONSE_GENERATION');
      return normalWorkOrderReply(request, occurrence);
    });
    await assert.rejects(
      () =>
        executeChat(
          runtimeForD1(db, provider),
          D1_OWNER,
          {
            message: 'WO20260001 现在卡在哪个节点？',
            runId: null,
            threadId: 'format-reliability-d1-failed-thread',
            sourceContext: {
              channel: 'independent-format-reliability-d1',
              user_id: 'spoofed-client-user',
            },
          },
          'format-reliability-d1-failed-request',
          'format-reliability-d1-failed-run',
          'format-reliability-d1-failed-thread',
        ),
      (error: unknown) =>
        (error as { code?: unknown }).code ===
        'MODEL_STRUCTURED_OUTPUT_INVALID',
    );

    const run = await persistedRun(db, 'format-reliability-d1-failed-run');
    assert.ok(run);
    assert.equal(run.lifecycleStatus, 'FAILED');
    assert.equal(run.errorCode, 'MODEL_STRUCTURED_OUTPUT_INVALID');
    const reliability = persistedReliability(run);
    const records = reliability.records;
    assert.ok(Array.isArray(records));
    const responseRecord = records.find(
      (item) =>
        item &&
        typeof item === 'object' &&
        (item as JsonObject).node === 'generate_response',
    );
    assert.ok(responseRecord && typeof responseRecord === 'object');
    assert.equal((responseRecord as JsonObject).status, 'failed');
    assert.equal((responseRecord as JsonObject).correction_count, 1);
    assert.equal((responseRecord as JsonObject).recovered, false);
    assert.equal(
      (responseRecord as JsonObject).failure_category,
      'schema_mismatch',
    );
    const attempts = (responseRecord as JsonObject).attempts;
    assert.ok(Array.isArray(attempts));
    assert.equal(attempts.length, 2);
    assert.ok(
      (attempts as JsonObject[]).every(
        (attempt) => attempt.model === 'deepseek-v4-pro',
      ),
    );
    const serializedMetadata = JSON.stringify(reliability);
    assert.doesNotMatch(serializedMetadata, /format-reliability-test-key/u);
    assert.doesNotMatch(serializedMetadata, /Structured output correction/u);
    assert.doesNotMatch(serializedMetadata, /schema_rules/u);
    assert.doesNotMatch(serializedMetadata, /WO20260001/u);
  });
});

void test('executeChat bounds persisted metadata when two nodes spend the run budget', async () => {
  await withIsolatedD1(async (db) => {
    const provider = new ControlledProvider((request, _model, occurrence) => {
      if (
        (request.task === 'ACTION_DECISION' && occurrence === 1) ||
        (request.task === 'TOOL_RESULT_REVIEW' && occurrence === 1) ||
        request.task === 'RESPONSE_GENERATION'
      )
        return schemaEcho(request.task);
      return normalWorkOrderReply(request, occurrence);
    });
    await assert.rejects(
      () =>
        executeChat(
          runtimeForD1(db, provider),
          D1_OWNER,
          {
            message: 'WO20260001 现在卡在哪个节点？',
            runId: null,
            threadId: 'format-reliability-d1-budget-thread',
            sourceContext: {
              channel: 'independent-format-reliability-d1',
              user_id: 'spoofed-client-user',
            },
          },
          'format-reliability-d1-budget-request',
          'format-reliability-d1-budget-run',
          'format-reliability-d1-budget-thread',
        ),
      (error: unknown) =>
        (error as { code?: unknown }).code ===
        'MODEL_STRUCTURED_OUTPUT_INVALID',
    );
    const run = await persistedRun(db, 'format-reliability-d1-budget-run');
    assert.ok(run);
    assert.equal(run.lifecycleStatus, 'FAILED');
    const serialized = run.runtimeMetadata.format_reliability;
    assert.equal(typeof serialized, 'string');
    assert.ok(serialized.length <= 2_000);
    const reliability = persistedReliability(run);
    assert.equal(reliability.max_extra_calls, 2);
    assert.equal(reliability.extra_calls, 2);
    assert.ok(Array.isArray(reliability.records));
    assert.equal(reliability.records.length, 3);
    const responseRecord = reliability.records.find(
      (item) =>
        item &&
        typeof item === 'object' &&
        (item as JsonObject).node === 'generate_response',
    );
    assert.ok(responseRecord && typeof responseRecord === 'object');
    assert.equal((responseRecord as JsonObject).status, 'failed');
    assert.equal((responseRecord as JsonObject).correction_count, 0);
    assert.equal(
      (responseRecord as JsonObject).failure_category,
      'schema_mismatch',
    );
  });
});
