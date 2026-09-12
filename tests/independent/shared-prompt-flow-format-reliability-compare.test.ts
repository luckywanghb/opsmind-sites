import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';

import {
  MODEL_SCHEMAS,
  ModelInvocationError,
  ModelStructuredOutputError,
} from '../../lib/agent/model';
import {
  decisionMessages,
  groundedPlanMessages,
} from '../../lib/agent/prompts';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import {
  createInitialState,
  MODEL_TASKS,
  type IdentityState,
  type ModelProfile,
  type ModelTask,
  type OpsAgentState,
} from '../../lib/agent/types';
import { builtinSnapshot } from '../../lib/server/config/defaults';
import {
  buildProductionGateway,
  type SiteEnvironment,
} from '../../lib/server/runtime';
import { SCENARIO_CATALOG } from '../../lib/scenarios/catalog';
import type {
  ConfigModelRoutes,
  DeepSeekModelId,
} from '../../lib/config/contracts';

/**
 * Opt-in, provider-backed comparison. It sends a fixed request set to each
 * model and records only bounded outcome metadata. The full 16-case acceptance
 * remains in shared-prompt-flow-live.test.ts; this test is diagnostic evidence
 * and cannot combine its results with a live acceptance report.
 */

const PROJECT_ROOT = '/Users/hongbo/vscode/agent/opsmind-sites';
const MODELS: readonly DeepSeekModelId[] = [
  'deepseek-v4-flash',
  'deepseek-v4-pro',
];
const REPEATS_PER_MODEL_TASK = 2;
const COMPARE_TASKS: readonly {
  task: ModelTask;
  profile: Exclude<ModelProfile, 'FALLBACK'>;
}[] = [
  { task: 'ACTION_DECISION', profile: 'CHEAP' },
  { task: 'RESPONSE_GENERATION', profile: 'STRONG' },
];

type SafeResult = {
  model: DeepSeekModelId;
  task: ModelTask;
  profile: Exclude<ModelProfile, 'FALLBACK'>;
  schemaName: string;
  repeat: number;
  outboundModel: string | null;
  statusCode: number | null;
  accepted: boolean;
  failureCategory: string | null;
  errorCode: string | null;
};

const IDENTITY: IdentityState = {
  userId: 'format-model-compare-owner',
  siteId: null,
  department: null,
  roles: [],
  sourceContext: {
    channel: 'independent-format-model-compare',
    user_id: 'format-model-compare-owner',
  },
};

function fileHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function keyFromDevVars(content: string): string | null {
  const match = content.match(/^DEEPSEEK_API_KEY=(.*)$/m);
  if (!match) return null;
  const value = match[1].trim();
  if (!value) return null;
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  )
    return value.slice(1, -1);
  return value;
}

function temporaryRoutes(model: DeepSeekModelId): ConfigModelRoutes {
  return {
    CHEAP: { profile: 'CHEAP', provider: 'deepseek', model },
    STRONG: { profile: 'STRONG', provider: 'deepseek', model },
    FALLBACK: { profile: 'FALLBACK', provider: 'deepseek', model },
  };
}

function comparisonStates(): Record<ModelTask, OpsAgentState> {
  const base = createInitialState({
    threadId: 'format-model-compare-thread',
    message: 'WO20260003 卡在验收，星川基地 EquipFlow 当前有故障吗？',
    identity: IDENTITY,
  });
  const decisionState: OpsAgentState = {
    ...base,
    understanding: {
      primaryIntent: 'WORKFLOW_ISSUE',
      requestType: 'CHECK_STATUS',
      symptom: '工单卡在验收且需要核对站点故障',
      entities: {
        work_order_id: 'WO20260003',
        system_id: 'EquipFlow',
        site: '星川基地',
      },
      riskSignal: 'NONE',
      uncertainty: null,
    },
    task: {
      ...base.task,
      objective: '按来源分别核对工单和站点事件',
      status: 'INVESTIGATING',
    },
  };
  const responseState: OpsAgentState = {
    ...decisionState,
    task: { ...decisionState.task, status: 'READY_TO_REPLY' },
    evidence: {
      items: [
        {
          evidenceId: 'E1',
          source: 'work_order_query',
          summary: 'work_order_query: found',
          keyFields: {
            result_status: 'found',
            work_order_id: 'WO20260003',
            status: 'PENDING_ACCEPTANCE',
            current_node: '验收',
            current_handler: '质量负责人',
          },
          metadata: { result_status: 'found', reviewed: true },
          artifactRef: null,
          timestamp: '2026-09-08T00:00:00.000Z',
        },
        {
          evidenceId: 'E2',
          source: 'incident_query',
          summary: 'incident_query: found',
          keyFields: {
            result_status: 'found',
            system_id: 'EquipFlow',
            site: '星川基地',
            incident_id: 'INC-20260908-01',
            incident_status: 'OPEN',
          },
          metadata: { result_status: 'found', reviewed: true },
          artifactRef: null,
          timestamp: '2026-09-08T00:00:00.000Z',
        },
      ],
    },
  };
  return {
    ACTION_DECISION: decisionState,
    RESPONSE_GENERATION: responseState,
    REQUEST_UNDERSTANDING: base,
    TOOL_SELECTION: base,
    TOOL_RESULT_REVIEW: base,
    CLARIFICATION: base,
    HANDOFF_GENERATION: base,
    SOP_STEP_DECISION: base,
  };
}

function requestFor(
  task: ModelTask,
  state: OpsAgentState,
  registry: ToolRegistry,
  prompts: ReturnType<typeof builtinSnapshot>['prompts'],
) {
  if (task === 'ACTION_DECISION')
    return decisionMessages(state, registry, prompts);
  if (task === 'RESPONSE_GENERATION')
    return groundedPlanMessages(state, 'REPLY', registry, prompts);
  throw new Error(`unexpected comparison task ${task}`);
}

function errorCategory(error: unknown): string | null {
  if (
    error instanceof ModelInvocationError ||
    error instanceof ModelStructuredOutputError
  )
    return error.category;
  return null;
}

function errorCode(error: unknown): string | null {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,127}$/.test(code)
    ? code
    : null;
}

async function runComparison(): Promise<void> {
  const devVars = await readFile(`${PROJECT_ROOT}/.dev.vars`, 'utf8');
  const apiKey = keyFromDevVars(devVars);
  assert.ok(
    apiKey,
    'DEEPSEEK_API_KEY must be available for the opt-in comparison',
  );
  const snapshot = builtinSnapshot();
  const states = comparisonStates();
  const registry = new ToolRegistry(
    defaultToolRegistrations({
      knowledgeDocuments: snapshot.knowledgeDocuments,
    }),
  );
  const requests = COMPARE_TASKS.map(({ task, profile }) => ({
    task,
    profile,
    messages: requestFor(task, states[task], registry, snapshot.prompts),
    schemaName: MODEL_SCHEMAS[task].name,
  }));
  const observed: Array<{
    model: string | null;
    statusCode: number | null;
    schemaName: string | null;
  }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const body = typeof init?.body === 'string' ? init.body : null;
    let requestedModel: string | null = null;
    let schemaName: string | null = null;
    if (body) {
      try {
        const payload = JSON.parse(body) as {
          model?: unknown;
          text?: { format?: { name?: unknown } };
        };
        requestedModel =
          typeof payload.model === 'string' ? payload.model : null;
        schemaName =
          typeof payload.text?.format?.name === 'string'
            ? payload.text.format.name
            : null;
      } catch {
        // The provider reports the resulting failure; no body is retained.
      }
    }
    try {
      const response = await originalFetch(input, init);
      observed.push({
        model: requestedModel,
        statusCode: response.status,
        schemaName,
      });
      return response;
    } catch (error) {
      observed.push({ model: requestedModel, statusCode: null, schemaName });
      throw error;
    }
  };

  const results: SafeResult[] = [];
  try {
    let requestIndex = 0;
    for (const model of MODELS) {
      const environment: SiteEnvironment = {
        DEEPSEEK_API_KEY: apiKey,
        DEEPSEEK_REASONING_EFFORT: 'none',
      };
      // The route object is a temporary in-memory configuration snapshot. It
      // is passed explicitly so environment model overrides cannot mask the
      // model actually being compared.
      const gateway = buildProductionGateway(
        environment,
        temporaryRoutes(model),
      );
      for (let repeat = 1; repeat <= REPEATS_PER_MODEL_TASK; repeat += 1) {
        for (const request of requests) {
          const observedBefore = observed.length;
          try {
            await gateway.invokeStructured(
              {
                task: request.task,
                profile: request.profile,
                messages: request.messages,
              },
              undefined,
            );
            const requestObservation = observed[observedBefore];
            results.push({
              model,
              task: request.task,
              profile: request.profile,
              schemaName: request.schemaName,
              repeat,
              outboundModel: requestObservation?.model ?? null,
              statusCode: requestObservation?.statusCode ?? null,
              accepted: true,
              failureCategory: null,
              errorCode: null,
            });
          } catch (error) {
            const requestObservation = observed[observedBefore];
            results.push({
              model,
              task: request.task,
              profile: request.profile,
              schemaName: request.schemaName,
              repeat,
              outboundModel: requestObservation?.model ?? null,
              statusCode: requestObservation?.statusCode ?? null,
              accepted: false,
              failureCategory: errorCategory(error),
              errorCode: errorCode(error),
            });
          }
          requestIndex += 1;
        }
      }
    }
    assert.equal(
      requestIndex,
      MODELS.length * REPEATS_PER_MODEL_TASK * requests.length,
    );
    assert.equal(observed.length, requestIndex);
    assert.ok(results.every((item) => item.outboundModel === item.model));
    assert.ok(
      results.every(
        (item) => item.schemaName === MODEL_SCHEMAS[item.task].name,
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  const sourcePromptFileHash = fileHash(
    await readFile(
      `${PROJECT_ROOT}/lib/server/config/source-prompts.ts`,
      'utf8',
    ),
  );
  const fixedPromptFileHash = fileHash(
    await readFile(`${PROJECT_ROOT}/lib/agent/prompts.ts`, 'utf8'),
  );
  const promptContentHash = fileHash(
    JSON.stringify(
      MODEL_TASKS.map((task) => `${task}\u0000${snapshot.prompts[task]}`).join(
        '\u0000',
      ),
    ),
  );
  const catalogInputHash = fileHash(
    JSON.stringify(
      SCENARIO_CATALOG.cases.map((scenario) => ({
        id: scenario.id,
        examples: scenario.examples.map((example) => example.query),
      })),
    ),
  );
  const grouped = Object.fromEntries(
    MODELS.map((model) => [
      model,
      Object.fromEntries(
        COMPARE_TASKS.map(({ task }) => {
          const subset = results.filter(
            (item) => item.model === model && item.task === task,
          );
          return [
            task,
            {
              samples: subset.length,
              firstPass: subset.filter((item) => item.accepted).length,
              formatFailures: subset.filter((item) =>
                ['empty_output', 'json_decode', 'schema_mismatch'].includes(
                  item.failureCategory ?? '',
                ),
              ).length,
              otherFailures: subset.filter(
                (item) =>
                  !item.accepted &&
                  !['empty_output', 'json_decode', 'schema_mismatch'].includes(
                    item.failureCategory ?? '',
                  ),
              ).length,
            },
          ];
        }),
      ),
    ]),
  );
  const report = {
    status: 'FORMAT_MODEL_COMPARISON_RAN',
    scope: 'fixed direct ModelGateway requests; diagnostic only',
    sample: {
      models: MODELS,
      tasks: COMPARE_TASKS,
      repeatsPerModelTask: REPEATS_PER_MODEL_TASK,
      requestCount: results.length,
      maxConcurrent: 1,
      correctionEnabled: false,
    },
    freeze: {
      configuration: snapshot.versionId,
      routes: MODELS.map((model) => temporaryRoutes(model)),
      sourcePromptFileHash,
      fixedPromptFileHash,
      promptContentHash,
      catalogInputHash,
      catalogCaseIds: SCENARIO_CATALOG.cases.map((scenario) => scenario.id),
      schemas: requests.map((request) => ({
        task: request.task,
        schemaName: request.schemaName,
      })),
    },
    provider: {
      provider: 'deepseek',
      outboundModels: [...new Set(results.map((item) => item.outboundModel))],
      statusCodes: [...new Set(results.map((item) => item.statusCode))],
      requestContract: results.map((item) => ({
        model: item.model,
        task: item.task,
        profile: item.profile,
        schemaName: item.schemaName,
        repeat: item.repeat,
        outboundModel: item.outboundModel,
        statusCode: item.statusCode,
        accepted: item.accepted,
        failureCategory: item.failureCategory,
        errorCode: item.errorCode,
      })),
    },
    grouped,
    limitation:
      'Fixed synthetic samples describe this batch only; they do not prove causality, default-route superiority, or full 16-case acceptance.',
  };
  const configuredPath = process.env.OPSMIND_FORMAT_COMPARE_REPORT_PATH;
  const reportPath =
    configuredPath ??
    `/private/tmp/opsmind-format-reliability-compare-${Date.now()}.json`;
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    JSON.stringify({
      status: report.status,
      requestCount: results.length,
      grouped,
      reportPath,
    }),
  );
}

if (process.env.OPSMIND_RUN_FORMAT_MODEL_COMPARE === '1') {
  void test('fixed Flash/Pro format comparison', async () => {
    await runComparison();
  });
} else {
  void test(
    'fixed Flash/Pro format comparison is opt-in',
    { skip: 'set OPSMIND_RUN_FORMAT_MODEL_COMPARE=1 to call DeepSeek' },
    () => {},
  );
}
