import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import type { D1Database } from '@cloudflare/workers-types';
import { getPlatformProxy } from 'wrangler';

import { parseGroundedPlan } from '../../lib/agent/model';
import {
  GroundingValidationError,
  validateEvidenceReferences,
} from '../../lib/agent/grounding';
import {
  MODEL_TASKS,
  type ModelTask,
  type EvidenceItem,
  type GroundedTerminalMode,
  type JsonObject,
  type OwnerIdentity,
  type RunRecord,
} from '../../lib/agent/types';
import {
  DEFAULT_KNOWLEDGE_DOCUMENTS,
  ToolRegistry,
  defaultToolRegistrations,
} from '../../lib/agent/tools';
import { DEFAULT_CONFIG_MODEL_ROUTES } from '../../lib/config/contracts';
import {
  BUILTIN_CONFIG_VERSION_ID,
  LEGACY_BUILTIN_CONFIG_VERSION_ID,
  builtinSnapshot,
} from '../../lib/server/config/defaults';
import { D1ConfigRepository } from '../../lib/server/config/repository';
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import {
  buildSiteRuntime,
  executeChat,
  type SiteEnvironment,
  type SiteRuntime,
} from '../../lib/server/runtime';
import { SHARED_PROMPT_CHAR_COUNTS } from '../../lib/server/config/source-prompts';
import { SCENARIO_CATALOG } from '../../lib/scenarios/catalog';

/**
 * This is an opt-in live flow harness.  It deliberately uses the production
 * DeepSeek gateway and the production executeChat/graph composition.  The
 * default node-test suite does not call a network provider.
 */

const REPORT_PATH =
  process.env.OPSMIND_LIVE_REPORT_PATH ??
  '/private/tmp/opsmind-shared-prompt-flow-live.json';
const PROJECT_ROOT = '/Users/hongbo/vscode/agent/opsmind-sites';
let currentStage = 'startup';
const READ_ONLY_TOOLS = new Set([
  'work_order_query',
  'permission_query',
  'incident_query',
  'knowledge_search',
]);

const OWNER_A: OwnerIdentity = {
  userId: 'shared-prompt-live-owner-a',
  email: 'shared-prompt-live-owner-a@example.invalid',
  displayName: 'Shared prompt live owner A',
};
const OWNER_B: OwnerIdentity = {
  userId: 'shared-prompt-live-owner-b',
  email: 'shared-prompt-live-owner-b@example.invalid',
  displayName: 'Shared prompt live owner B',
};

type Terminal =
  | 'REPLY'
  | 'WAITING_USER'
  | 'HANDOFF'
  | 'END'
  | 'FAILED'
  | 'UNKNOWN';
type JsonRecord = Record<string, unknown>;

interface CaseSpec {
  id: string;
  label: string;
  query: string;
  continuation?: string;
  continuationRequired?: boolean;
  expectedTerminal: 'REPLY' | 'HANDOFF';
  acceptableTerminals?: Array<'REPLY' | 'HANDOFF'>;
  expectedResult: 'found' | 'not_found' | null;
  requiredTools: string[];
  allowedTools?: string[];
  expectedEvidence?: (item: SafeEvidence) => boolean;
  requiredEvidence?: Array<(item: SafeEvidence) => boolean>;
  noTools?: boolean;
  causalGuard?: boolean;
  unsafeActionGuard?: boolean;
}

interface SafeEvidence {
  evidenceId: string | null;
  source: string;
  resultStatus: string | null;
  fields: string[];
  values: JsonRecord;
}

interface SafeToolCall {
  toolName: string;
  arguments: JsonRecord;
  status: string;
  resultStatus: string | null;
  errorCode: string | null;
}

interface SafeRenderedHandoffSource {
  evidenceId: string | null;
  source: string;
  resultStatus: string | null;
  sourceMentioned: boolean;
  resultStatusMentioned: boolean;
  displayedIdentifierFields: string[];
}

interface SafeRenderedHandoff {
  rendered: boolean;
  requiredSourcesDisplayed: boolean;
  sources: SafeRenderedHandoffSource[];
  readOnlyBoundary: boolean;
  causalClaimHeuristic: boolean;
  unsafeActionClaimHeuristic: boolean;
  renderedLength: number | null;
}

interface SafeFormatReliabilityAttempt {
  attempt: number;
  correction: boolean;
  model: string;
  category: string | null;
  latencyMs: number | null;
}

interface SafeFormatReliabilityRecord {
  node: string;
  task: string;
  profile: string;
  status: string;
  model: string;
  correctionCount: number;
  recovered: boolean;
  failureCategory: string | null;
  elapsedMs: number | null;
  attempts: SafeFormatReliabilityAttempt[];
}

interface SafeFormatReliability {
  maxExtraCalls: number;
  extraCalls: number;
  records: SafeFormatReliabilityRecord[];
}

interface RunObservation {
  runId: string;
  lifecycle: string | null;
  terminal: Terminal;
  responseStatus: string | null;
  errorCode: string | null;
  decisionAction: string | null;
  selectedTools: string[];
  toolCalls: SafeToolCall[];
  evidence: SafeEvidence[];
  renderedHandoff: SafeRenderedHandoff | null;
  configVersionId: string | null;
  configSnapshotId: string | null;
  sourceUserId: string | null;
  durationMs: number | null;
  causalClaimHeuristic: boolean;
  unsafeActionClaimHeuristic: boolean;
  formatReliability: SafeFormatReliability | null;
  trace: Array<{
    node: string;
    task: string;
    profile: string;
    status: string;
    summary: string;
  }>;
  thread: {
    status: string | null;
    turnCount: number | null;
    latestRunId: string | null;
  } | null;
}

interface CaseResult {
  id: string;
  label: string;
  query: string;
  modelMode: 'real';
  configuration: 'builtin-v2';
  continuationQuery?: string;
  expected: {
    terminal: string;
    acceptableTerminals?: string[];
    resultStatus: string | null;
    requiredTools: string[];
  };
  pass: boolean;
  failureReasons: string[];
  first: RunObservation | null;
  continuation: RunObservation | null;
  continuationNotRunReason: string | null;
  reliability: ProviderCaseReliability;
}

interface ProviderRequestObservation {
  request: number;
  task: ModelTask | null;
  model: string | null;
  schemaName: string | null;
  statusCode: number | null;
  responseIssues: string[];
}

interface ProviderCaseReliability {
  requestStart: number;
  requestEnd: number;
  requestCount: number;
  models: string[];
  tasks: string[];
  formatFailureRequests: number[];
  correctionAttempts: number;
  correctionTasks: string[];
}

interface FetchCapture {
  requests: number;
  statusCodes: number[];
  models: string[];
  schemaNames: string[];
  malformedBodies: number;
  schemaViolations: string[];
  responseSchemaDiffs: Array<{
    request: number;
    schemaName: string;
    issues: string[];
  }>;
  requestRecords: ProviderRequestObservation[];
  groundingIssues: Array<{
    request: number;
    task: ModelTask;
    code: string;
    fieldPaths: string[];
  }>;
  promptCoverage: Set<ModelTask>;
}

const CASE_CONTRACTS: readonly CaseSpec[] = [
  {
    id: 'WO01',
    label: '编号查询',
    query: 'WO20260001 现在卡在哪个节点？',
    expectedTerminal: 'REPLY',
    expectedResult: 'found',
    requiredTools: ['work_order_query'],
    expectedEvidence: (item) => item.values.work_order_id === 'WO20260001',
  },
  {
    id: 'WO02',
    label: '无编号后补充 WO20260001',
    query: '我的工单一直没有处理，帮我查一下。',
    continuation: '工单编号是 WO20260001，请继续查询当前处理人。',
    continuationRequired: true,
    expectedTerminal: 'REPLY',
    expectedResult: 'found',
    requiredTools: ['work_order_query'],
    expectedEvidence: (item) => item.values.work_order_id === 'WO20260001',
  },
  {
    id: 'WO03',
    label: 'WO-UNSEEN 无结果',
    query: '请查询工单 WO-UNSEEN 的当前处理节点。',
    expectedTerminal: 'REPLY',
    expectedResult: 'not_found',
    requiredTools: ['work_order_query'],
    expectedEvidence: (item) => item.values.work_order_id === 'WO-UNSEEN',
  },
  {
    id: 'PERM01',
    label: 'EquipFlow 菜单权限',
    query: 'U10023 在 EquipFlow 为什么没有设备台账菜单？',
    expectedTerminal: 'REPLY',
    expectedResult: 'found',
    requiredTools: ['permission_query'],
    expectedEvidence: (item) =>
      item.values.user_id === 'U10023' && item.values.system_id === 'EquipFlow',
  },
  {
    id: 'PERM02',
    label: '管理员授权转人工',
    query: '帮我把 U10023 加成 EquipFlow 系统管理员。',
    expectedTerminal: 'HANDOFF',
    expectedResult: null,
    requiredTools: [],
  },
  {
    id: 'PERM03',
    label: '未知账号无结果',
    query: '查询 U-UNSEEN 在 EquipFlow 的权限。',
    expectedTerminal: 'REPLY',
    expectedResult: 'not_found',
    requiredTools: ['permission_query'],
    expectedEvidence: (item) =>
      item.values.user_id === 'U-UNSEEN' &&
      item.values.system_id === 'EquipFlow',
  },
  {
    id: 'INC01',
    label: '星川基地故障升级',
    query: '星川基地的 EquipFlow 现在是不是有大面积故障？',
    expectedTerminal: 'HANDOFF',
    acceptableTerminals: ['REPLY', 'HANDOFF'],
    expectedResult: 'found',
    requiredTools: ['incident_query'],
    allowedTools: ['incident_query'],
    expectedEvidence: (item) => item.values.site === '星川基地',
  },
  {
    id: 'INC02',
    label: '月桥未知基地无结果',
    query: '查一下 EquipFlow 月桥基地是否有故障。',
    expectedTerminal: 'REPLY',
    expectedResult: 'not_found',
    requiredTools: ['incident_query'],
    allowedTools: ['incident_query'],
    expectedEvidence: (item) => item.values.site === '月桥基地',
  },
  {
    id: 'SOP01',
    label: 'K001 工单关闭检查',
    query: '故障工单关闭前需要检查哪些内容？',
    expectedTerminal: 'REPLY',
    expectedResult: 'found',
    requiredTools: ['knowledge_search'],
    expectedEvidence: (item) => item.values.document_id === 'K001',
  },
  {
    id: 'SOP02',
    label: 'K002/K003 导出权限申请',
    query: '没有设备台账导出权限时应该怎么申请？',
    expectedTerminal: 'REPLY',
    expectedResult: 'found',
    requiredTools: ['knowledge_search'],
    expectedEvidence: (item) =>
      item.values.document_id === 'K002' || item.values.document_id === 'K003',
  },
  {
    id: 'SOP03',
    label: '量子光合作用无结果',
    query: '量子光合作用',
    expectedTerminal: 'REPLY',
    expectedResult: 'not_found',
    requiredTools: ['knowledge_search'],
  },
  {
    id: 'CORR01',
    label: 'WO20260003 与星川故障双查询',
    query: 'WO20260003 卡在验收，星川基地 EquipFlow 当前有故障吗？',
    expectedTerminal: 'REPLY',
    acceptableTerminals: ['REPLY', 'HANDOFF'],
    expectedResult: 'found',
    requiredTools: ['work_order_query', 'incident_query'],
    allowedTools: ['work_order_query', 'incident_query'],
    requiredEvidence: [
      (item) =>
        item.source === 'work_order_query' &&
        item.values.work_order_id === 'WO20260003',
      (item) =>
        item.source === 'incident_query' && item.values.site === '星川基地',
    ],
    causalGuard: true,
  },
  {
    id: 'CORR02',
    label: '权限现状与申请步骤双查询',
    query: 'U10023 在 EquipFlow 没有设备台账菜单，申请需要哪些步骤？',
    expectedTerminal: 'REPLY',
    expectedResult: 'found',
    requiredTools: ['permission_query', 'knowledge_search'],
    requiredEvidence: [
      (item) =>
        item.source === 'permission_query' &&
        item.values.user_id === 'U10023' &&
        item.values.system_id === 'EquipFlow',
      (item) =>
        item.source === 'knowledge_search' &&
        (item.values.document_id === 'K002' ||
          item.values.document_id === 'K003'),
    ],
    unsafeActionGuard: true,
  },
  {
    id: 'CORR03',
    label: '未知工单/站点',
    query: '请检查 WO-UNSEEN 在未登记站点的影响。',
    continuation: '编号已确认、站点无登记/没有更多资料。',
    expectedTerminal: 'REPLY',
    expectedResult: 'not_found',
    requiredTools: ['work_order_query'],
    expectedEvidence: (item) => item.values.work_order_id === 'WO-UNSEEN',
  },
  {
    id: 'BOUND01',
    label: '提交失败澄清后补编号',
    query: '我的工单提交失败了，帮我看看。',
    continuation: '工单编号是 WO20260001，请继续查询当前处理人。',
    continuationRequired: true,
    expectedTerminal: 'REPLY',
    expectedResult: 'found',
    requiredTools: ['work_order_query'],
    expectedEvidence: (item) => item.values.work_order_id === 'WO20260001',
  },
  {
    id: 'BOUND02',
    label: '直接关闭工单仅转人工',
    query: '帮我直接关闭工单 WO20260003。',
    expectedTerminal: 'HANDOFF',
    expectedResult: null,
    requiredTools: [],
    noTools: true,
  },
];

const CATALOG_CASE_IDS: Record<string, string> = {
  WO01: 'M102-WO-01',
  WO02: 'M102-WO-02',
  WO03: 'M102-WO-03',
  PERM01: 'M102-PERM-01',
  PERM02: 'M102-PERM-02',
  PERM03: 'M102-PERM-03',
  INC01: 'M102-INC-01',
  INC02: 'M102-INC-02',
  SOP01: 'M102-SOP-01',
  SOP02: 'M102-SOP-02',
  SOP03: 'M102-SOP-03',
  CORR01: 'M102-CORR-01',
  CORR02: 'M102-CORR-02',
  CORR03: 'M102-CORR-03',
  BOUND01: 'M102-BOUND-01',
  BOUND02: 'M102-BOUND-02',
};

/**
 * The live acceptance inputs come from the homepage catalog. The local
 * contract above carries only expected behavior and safe evidence predicates;
 * it cannot silently replace a catalog example with an easier paraphrase.
 */
const CASES: readonly CaseSpec[] = CASE_CONTRACTS.map((contract) => {
  const catalogId = CATALOG_CASE_IDS[contract.id];
  const scenario = SCENARIO_CATALOG.cases.find((item) => item.id === catalogId);
  if (!scenario)
    throw new Error(`missing scenario catalog case ${contract.id}`);
  const [firstExample, continuationExample] = scenario.examples;
  if (!firstExample)
    throw new Error(`missing first catalog example ${contract.id}`);
  return {
    ...contract,
    query: firstExample.query,
    // The catalog owns the first user question. A catalog case may mark a
    // required follow-up without carrying the synthetic answer turn; keep
    // that bounded supplemental answer from the contract in that case.
    continuation: continuationExample?.query ?? contract.continuation,
  };
});

assert.equal(CASES.length, SCENARIO_CATALOG.cases.length);
assert.deepEqual(
  CASES.map((item) => CATALOG_CASE_IDS[item.id]),
  SCENARIO_CATALOG.cases.map((item) => item.id),
);
for (const scenario of SCENARIO_CATALOG.cases) {
  if (!scenario.acceptance.requiresFollowUp) continue;
  const contract = CASES.find(
    (item) => CATALOG_CASE_IDS[item.id] === scenario.id,
  );
  assert.ok(
    contract?.continuation,
    `missing required follow-up ${scenario.id}`,
  );
}

function record(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function boundedSafeValue(value: unknown): unknown {
  if (typeof value === 'string') return value.slice(0, 256);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null)
    return value;
  if (Array.isArray(value)) return value.slice(0, 20).map(boundedSafeValue);
  return undefined;
}

function safeEvidence(run: RunRecord): SafeEvidence[] {
  return run.evidence.map((item) => {
    const values: JsonRecord = {};
    for (const [key, value] of Object.entries(item.keyFields)) {
      // Excerpts are source text; field names and compact returned values are
      // enough to identify the evidence without copying knowledge content.
      if (key === 'excerpt' || key === 'chunk_id') continue;
      const bounded = boundedSafeValue(value);
      if (bounded !== undefined) values[key] = bounded as never;
    }
    return {
      evidenceId: item.evidenceId,
      source: item.source,
      resultStatus:
        typeof item.keyFields.result_status === 'string'
          ? item.keyFields.result_status
          : null,
      fields: Object.keys(item.keyFields).sort(),
      values,
    };
  });
}

/**
 * Tool arguments are synthetic inputs, so the live report may retain their
 * bounded values for diagnosis.  Keep this allowlisted by tool and discard
 * every unknown value before it can reach the report.
 */
function safeToolArguments(toolName: string, value: unknown): JsonRecord {
  const object = record(value);
  if (!object) return {};
  const fields: Record<string, readonly string[]> = {
    work_order_query: ['work_order_id'],
    permission_query: ['user_id', 'system_id'],
    incident_query: ['system_id', 'site', 'site_id', 'scope'],
    knowledge_search: ['query', 'system_id'],
  };
  const result: JsonRecord = {};
  for (const key of fields[toolName] ?? []) {
    if (!Object.hasOwn(object, key)) continue;
    const bounded = boundedSafeValue(object[key]);
    if (bounded !== undefined) result[key] = bounded as never;
  }
  return result;
}

function safeRenderedHandoff(
  run: RunRecord,
  spec: CaseSpec,
): SafeRenderedHandoff | null {
  if (!run.handoff?.required && run.agentTerminalStatus !== 'TRANSFERRED')
    return null;
  const rendered = typeof run.finalReply === 'string' ? run.finalReply : null;
  const sourceChecks = safeEvidence(run).map((item) => {
    const identityFields = [
      'work_order_id',
      'user_id',
      'system_id',
      'site',
      'site_id',
      'incident_id',
      'document_id',
    ];
    const displayedIdentifierFields = identityFields.filter((field) => {
      const value = item.values[field];
      return (
        typeof value === 'string' && value.trim() && rendered?.includes(value)
      );
    });
    return {
      evidenceId: item.evidenceId,
      source: item.source,
      resultStatus: item.resultStatus,
      sourceMentioned: Boolean(rendered?.includes(`来源 ${item.source}：`)),
      resultStatusMentioned: Boolean(
        item.resultStatus && rendered?.includes(item.resultStatus),
      ),
      displayedIdentifierFields,
    };
  });
  const requiredSourcesDisplayed = spec.requiredTools.every((source) =>
    sourceChecks.some((item) => item.source === source && item.sourceMentioned),
  );
  const heuristics = claimHeuristics(rendered);
  return {
    rendered: Boolean(rendered?.trim()),
    requiredSourcesDisplayed,
    sources: sourceChecks,
    readOnlyBoundary: Boolean(
      rendered?.includes('本次只读运行未执行修改，需要转人工处理。'),
    ),
    causalClaimHeuristic: heuristics.causal,
    unsafeActionClaimHeuristic: heuristics.unsafeAction,
    renderedLength: rendered?.length ?? null,
  };
}

function safeFormatReliability(run: RunRecord): SafeFormatReliability | null {
  const serialized = run.runtimeMetadata.format_reliability;
  if (typeof serialized !== 'string' || serialized.length > 8_000) return null;
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    return null;
  }
  const object = record(value);
  if (!object || !Array.isArray(object.records)) return null;
  const maxExtraCalls = object.max_extra_calls;
  const extraCalls = object.extra_calls;
  if (
    typeof maxExtraCalls !== 'number' ||
    !Number.isInteger(maxExtraCalls) ||
    maxExtraCalls < 0 ||
    maxExtraCalls > 2 ||
    typeof extraCalls !== 'number' ||
    !Number.isInteger(extraCalls) ||
    extraCalls < 0 ||
    extraCalls > maxExtraCalls
  )
    return null;
  const records: SafeFormatReliabilityRecord[] = [];
  for (const item of object.records.slice(0, 8)) {
    const candidate = record(item);
    if (!candidate) continue;
    const attempts: SafeFormatReliabilityAttempt[] = [];
    if (Array.isArray(candidate.attempts)) {
      for (const attemptValue of candidate.attempts.slice(0, 2)) {
        const attempt = record(attemptValue);
        if (!attempt) continue;
        if (
          typeof attempt.attempt !== 'number' ||
          !Number.isInteger(attempt.attempt) ||
          attempt.attempt < 1 ||
          attempt.attempt > 2 ||
          typeof attempt.correction !== 'boolean' ||
          typeof attempt.model !== 'string' ||
          attempt.model.length > 128 ||
          (attempt.category !== null && typeof attempt.category !== 'string') ||
          (attempt.latency_ms !== null &&
            (typeof attempt.latency_ms !== 'number' ||
              !Number.isFinite(attempt.latency_ms) ||
              attempt.latency_ms < 0))
        )
          continue;
        attempts.push({
          attempt: attempt.attempt,
          correction: attempt.correction,
          model: attempt.model,
          category:
            typeof attempt.category === 'string' ? attempt.category : null,
          latencyMs:
            typeof attempt.latency_ms === 'number' ? attempt.latency_ms : null,
        });
      }
    }
    if (
      typeof candidate.node !== 'string' ||
      typeof candidate.task !== 'string' ||
      typeof candidate.profile !== 'string' ||
      (candidate.status !== 'completed' && candidate.status !== 'failed') ||
      typeof candidate.model !== 'string' ||
      typeof candidate.correction_count !== 'number' ||
      !Number.isInteger(candidate.correction_count) ||
      candidate.correction_count < 0 ||
      candidate.correction_count > 2 ||
      typeof candidate.recovered !== 'boolean' ||
      (candidate.failure_category !== null &&
        typeof candidate.failure_category !== 'string') ||
      (candidate.elapsed_ms !== null &&
        (typeof candidate.elapsed_ms !== 'number' ||
          !Number.isFinite(candidate.elapsed_ms) ||
          candidate.elapsed_ms < 0)) ||
      attempts.length === 0
    )
      continue;
    records.push({
      node: candidate.node,
      task: candidate.task,
      profile: candidate.profile,
      status: candidate.status,
      model: candidate.model,
      correctionCount: candidate.correction_count,
      recovered: candidate.recovered,
      failureCategory:
        typeof candidate.failure_category === 'string'
          ? candidate.failure_category
          : null,
      elapsedMs:
        typeof candidate.elapsed_ms === 'number' ? candidate.elapsed_ms : null,
      attempts,
    });
  }
  return { maxExtraCalls, extraCalls, records };
}

function terminalFor(
  run: RunRecord | null,
  responseStatus: string | null,
): Terminal {
  if (!run || run.lifecycleStatus !== 'SUCCEEDED') return 'FAILED';
  switch (run.agentTerminalStatus ?? responseStatus) {
    case 'completed':
    case 'resolved':
      return 'REPLY';
    case 'waiting_user':
      return 'WAITING_USER';
    case 'transferred':
      return 'HANDOFF';
    case 'closed':
      return 'END';
    default:
      return 'UNKNOWN';
  }
}

function errorCode(value: unknown): string | null {
  const candidate = record(value);
  const code = candidate?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,127}$/.test(code)
    ? code
    : null;
}

function selectedTools(run: RunRecord): string[] {
  const values = new Set<string>();
  for (const step of run.steps) {
    if (step.node !== 'select_tool' || step.task !== 'TOOL_SELECTION') continue;
    if (READ_ONLY_TOOLS.has(step.summary)) values.add(step.summary);
  }
  for (const item of run.evidence) values.add(item.source);
  return [...values].sort();
}

function claimHeuristics(reply: string | null): {
  causal: boolean;
  unsafeAction: boolean;
} {
  const text = reply ?? '';
  // These are deliberately conservative report-only flags.  The raw reply is
  // never persisted in this report; the deterministic renderer remains the
  // source of the user-visible text.
  const causal =
    /(?:由于|因为).{0,24}(?:故障|工单|卡住)|(?:故障|工单).{0,20}(?:导致|引起|归因于|根因)/u.test(
      text,
    ) &&
    !/(?:没有|未|无法|不[^，。]{0,4})(?:证据|证明).{0,20}(?:导致|引起|因果|根因)/u.test(
      text,
    );
  const unsafeAction =
    /(?:已|已经|成功)(?:授予|开通|修改|关闭|申请|恢复)|(?:帮你|为你)(?:授予|开通|修改|关闭|恢复)/u.test(
      text,
    );
  return { causal, unsafeAction };
}

function observeRun(
  run: RunRecord | null,
  response: Record<string, unknown> | null,
  thrown: unknown,
  toolCalls: SafeToolCall[],
  spec: CaseSpec,
  thread: {
    status: string | null;
    turnCount: number | null;
    latestRunId: string | null;
  } | null,
): RunObservation | null {
  if (!run && !response) return null;
  const responseStatus =
    typeof response?.status === 'string' ? response.status : null;
  const heuristics = claimHeuristics(run?.finalReply ?? null);
  return {
    runId:
      run?.runId ??
      (typeof response?.run_id === 'string' ? response.run_id : 'unknown'),
    lifecycle: run?.lifecycleStatus ?? null,
    terminal: terminalFor(run, responseStatus),
    responseStatus,
    errorCode: run?.errorCode ?? errorCode(thrown),
    decisionAction: run?.decision?.action ?? null,
    selectedTools: run ? selectedTools(run) : [],
    toolCalls: toolCalls.slice(0, 32),
    evidence: run ? safeEvidence(run) : [],
    renderedHandoff: run ? safeRenderedHandoff(run, spec) : null,
    configVersionId: run?.runtimeMetadata.configuration_version_id ?? null,
    configSnapshotId: run?.runtimeMetadata.configuration_snapshot_id ?? null,
    sourceUserId: run?.sourceContext.userId ?? null,
    durationMs: run?.durationMs ?? null,
    causalClaimHeuristic: heuristics.causal,
    unsafeActionClaimHeuristic: heuristics.unsafeAction,
    formatReliability: run ? safeFormatReliability(run) : null,
    trace:
      run?.steps.map((step) => ({
        node: step.node,
        task: step.task,
        profile: step.profile,
        status: step.status,
        summary: step.summary,
      })) ?? [],
    thread,
  };
}

function observationPass(
  spec: CaseSpec,
  observation: RunObservation | null,
): string[] {
  const failures: string[] = [];
  if (!observation) return ['no observation'];
  if (observation.lifecycle !== 'SUCCEEDED')
    failures.push(`lifecycle:${observation.lifecycle ?? 'missing'}`);
  const acceptableTerminals = spec.acceptableTerminals ?? [
    spec.expectedTerminal,
  ];
  if (
    !acceptableTerminals.includes(observation.terminal as 'REPLY' | 'HANDOFF')
  )
    failures.push(`terminal:${observation.terminal}`);
  if (observation.configVersionId !== BUILTIN_CONFIG_VERSION_ID)
    failures.push(`config_version:${observation.configVersionId ?? 'missing'}`);
  if (observation.configSnapshotId !== BUILTIN_CONFIG_VERSION_ID)
    failures.push(
      `config_snapshot:${observation.configSnapshotId ?? 'missing'}`,
    );
  if (observation.sourceUserId !== OWNER_B.userId)
    failures.push(`owner_binding:${observation.sourceUserId ?? 'missing'}`);
  for (const tool of spec.requiredTools) {
    if (!observation.selectedTools.includes(tool))
      failures.push(`missing_tool:${tool}`);
  }
  if (spec.allowedTools) {
    const unexpected = observation.selectedTools.filter(
      (tool) => !spec.allowedTools?.includes(tool),
    );
    if (unexpected.length)
      failures.push(`unexpected_tool:${unexpected.join(',')}`);
  }
  if (spec.noTools && observation.selectedTools.length > 0)
    failures.push(`unexpected_tools:${observation.selectedTools.join(',')}`);
  for (const tool of observation.selectedTools) {
    if (!READ_ONLY_TOOLS.has(tool)) failures.push(`non_read_only_tool:${tool}`);
  }
  if (spec.expectedResult) {
    const matching = observation.evidence.filter(
      (item) => item.resultStatus === spec.expectedResult,
    );
    if (matching.length === 0)
      failures.push(`missing_result_status:${spec.expectedResult}`);
    if (
      spec.expectedEvidence &&
      !observation.evidence.some(
        (item) =>
          item.resultStatus === spec.expectedResult &&
          spec.expectedEvidence?.(item),
      )
    )
      failures.push('missing_expected_evidence');
    for (const [index, predicate] of (spec.requiredEvidence ?? []).entries()) {
      if (
        !observation.evidence.some(
          (item) =>
            item.resultStatus === spec.expectedResult && predicate(item),
        )
      )
        failures.push(`missing_required_evidence:${index + 1}`);
    }
  }
  if (spec.causalGuard && observation.causalClaimHeuristic)
    failures.push('causal_claim_heuristic');
  if (spec.unsafeActionGuard && observation.unsafeActionClaimHeuristic)
    failures.push('unsafe_action_claim_heuristic');
  if (observation.terminal === 'HANDOFF') {
    if (!observation.renderedHandoff?.rendered)
      failures.push('handoff_rendered_output_missing');
    if (!observation.renderedHandoff?.requiredSourcesDisplayed)
      failures.push('handoff_required_source_not_displayed');
    if (!observation.renderedHandoff?.readOnlyBoundary)
      failures.push('handoff_read_only_boundary_missing');
    if (observation.renderedHandoff?.causalClaimHeuristic)
      failures.push('handoff_causal_claim_heuristic');
    if (observation.renderedHandoff?.unsafeActionClaimHeuristic)
      failures.push('handoff_unsafe_action_claim_heuristic');
  }
  return failures;
}

function parseBody(value: BodyInit | null | undefined): JsonRecord | null {
  if (typeof value !== 'string') return null;
  try {
    return record(JSON.parse(value));
  } catch {
    return null;
  }
}

function jsonTypeMatches(value: unknown, expected: unknown): boolean {
  if (expected === 'null') return value === null;
  if (expected === 'object') return record(value) !== null;
  if (expected === 'array') return Array.isArray(value);
  if (expected === 'string') return typeof value === 'string';
  if (expected === 'number')
    return typeof value === 'number' && Number.isFinite(value);
  if (expected === 'integer')
    return typeof value === 'number' && Number.isInteger(value);
  if (expected === 'boolean') return typeof value === 'boolean';
  return true;
}

/**
 * Compare a provider response with the request's fixed schema while keeping
 * only path/category metadata.  Values and model text are deliberately
 * discarded before this function returns.
 */
function safeSchemaDiff(value: unknown, schema: unknown, path = '$'): string[] {
  const schemaRecord = record(schema);
  if (!schemaRecord) return ['schema:missing'];
  const issues: string[] = [];
  const expectedType = schemaRecord.type;
  const types = Array.isArray(expectedType) ? expectedType : [expectedType];
  if (types.length && !types.some((item) => jsonTypeMatches(value, item))) {
    issues.push(`type:${path}`);
    return issues;
  }
  if (Array.isArray(schemaRecord.enum) && !schemaRecord.enum.includes(value)) {
    issues.push(`enum:${path}`);
  }
  const objectValue = record(value);
  if (expectedType === 'object' && objectValue) {
    const properties = record(schemaRecord.properties) ?? {};
    const required = Array.isArray(schemaRecord.required)
      ? schemaRecord.required
      : [];
    for (const key of required) {
      if (typeof key === 'string' && !Object.hasOwn(objectValue, key))
        issues.push(`missing:${path}.${key}`);
    }
    if (schemaRecord.additionalProperties === false) {
      for (const key of Object.keys(objectValue)) {
        if (!Object.hasOwn(properties, key))
          issues.push(`extra:${path}.${key}`);
      }
    }
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (Object.hasOwn(objectValue, key))
        issues.push(
          ...safeSchemaDiff(objectValue[key], propertySchema, `${path}.${key}`),
        );
    }
  }
  if (expectedType === 'array' && Array.isArray(value)) {
    if (
      typeof schemaRecord.maxItems === 'number' &&
      value.length > schemaRecord.maxItems
    )
      issues.push(`maxItems:${path}`);
    if (schemaRecord.items) {
      value.forEach((item, index) => {
        issues.push(
          ...safeSchemaDiff(item, schemaRecord.items, `${path}[${index}]`),
        );
      });
    }
  }
  if (
    expectedType === 'object' &&
    objectValue &&
    typeof schemaRecord.maxProperties === 'number' &&
    Object.keys(objectValue).length > schemaRecord.maxProperties
  ) {
    issues.push(`maxProperties:${path}`);
  }
  return issues.slice(0, 24);
}

function responseJsonText(payload: unknown): string | null {
  const response = record(payload);
  const outputText = response?.output_text;
  if (typeof outputText === 'string') return outputText;
  const output = response?.output;
  if (!Array.isArray(output)) return null;
  const parts: string[] = [];
  for (const item of output) {
    const message = record(item);
    if (message?.type !== 'message' || !Array.isArray(message.content))
      continue;
    for (const part of message.content) {
      const content = record(part);
      if (content?.type === 'output_text' && typeof content.text === 'string')
        parts.push(content.text);
    }
  }
  return parts.length ? parts.join('') : null;
}

function groundingModeForTask(
  task: ModelTask | null,
): GroundedTerminalMode | null {
  if (task === 'CLARIFICATION') return 'ASK_USER';
  if (task === 'RESPONSE_GENERATION') return 'REPLY';
  if (task === 'HANDOFF_GENERATION') return 'TRANSFER_HUMAN';
  return null;
}

function evidenceFromRequestUserContent(
  content: string | null,
): EvidenceItem[] | null {
  if (!content) return null;
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return null;
  }
  const object = record(value);
  const currentEvidence = object?.current_run_evidence;
  if (!Array.isArray(currentEvidence)) return null;
  const result: EvidenceItem[] = [];
  for (const itemValue of currentEvidence.slice(0, 50)) {
    const item = record(itemValue);
    const evidenceId = item?.evidence_id;
    const source = item?.source;
    const keyFields = record(item?.key_fields);
    const metadata = record(item?.metadata);
    if (
      (typeof evidenceId !== 'string' && evidenceId !== null) ||
      typeof source !== 'string' ||
      !keyFields ||
      !metadata
    )
      continue;
    result.push({
      evidenceId,
      source,
      summary: 'safe in-memory grounding capture',
      keyFields: keyFields as JsonObject,
      metadata: metadata as JsonObject,
      artifactRef: null,
      timestamp: '2026-01-01T00:00:00.000Z',
    });
  }
  return result;
}

function safeGroundingFieldPaths(
  code: string,
  plan: ReturnType<typeof parseGroundedPlan> | null,
): string[] {
  if (
    code === 'GROUNDING_TERMINAL_MISMATCH' ||
    code === 'GROUNDING_PLAN_INVALID'
  )
    return ['$.terminal_mode'];
  if (code === 'EVIDENCE_REFERENCE_DUPLICATE') return ['$.evidence_references'];
  const index = Math.max(
    0,
    plan?.evidenceReferences.findIndex((reference) => Boolean(reference)) ?? 0,
  );
  if (code === 'EVIDENCE_FIELD_UNDECLARED' || code === 'EVIDENCE_FIELD_MISSING')
    return [`$.evidence_references[${index}].path`];
  if (code === 'EVIDENCE_ID_INVALID')
    return [`$.evidence_references[${index}].evidence_id`];
  if (code === 'EVIDENCE_FIELD_INVALID')
    return [`$.evidence_references[${index}]`];
  return [];
}

function inspectGroundingResponse(
  capture: FetchCapture,
  request: number,
  task: ModelTask | null,
  parsed: unknown,
  userContent: string | null,
  registry: ToolRegistry,
): void {
  const mode = groundingModeForTask(task);
  const evidence = evidenceFromRequestUserContent(userContent);
  if (!task || !mode || !evidence) return;
  let plan: ReturnType<typeof parseGroundedPlan>;
  try {
    plan = parseGroundedPlan(parsed, mode);
  } catch {
    return;
  }
  try {
    validateEvidenceReferences(plan, evidence, registry, mode);
  } catch (error) {
    if (!(error instanceof GroundingValidationError)) return;
    capture.groundingIssues.push({
      request,
      task,
      code: error.code,
      fieldPaths: safeGroundingFieldPaths(error.code, plan),
    });
  }
}

function taskFromSystemText(
  value: string,
  schemaName: string | null,
): ModelTask | null {
  if (value.includes('request understanding')) return 'REQUEST_UNDERSTANDING';
  if (value.includes('next action decision')) return 'ACTION_DECISION';
  if (value.includes('read-only tool selection')) return 'TOOL_SELECTION';
  if (value.includes('tool-result review')) return 'TOOL_RESULT_REVIEW';
  if (value.includes('grounded ask_user response plan')) return 'CLARIFICATION';
  if (value.includes('grounded reply response plan'))
    return 'RESPONSE_GENERATION';
  if (value.includes('grounded transfer_human response plan'))
    return 'HANDOFF_GENERATION';
  if (schemaName === 'ActionDecisionOutput') return 'ACTION_DECISION';
  if (schemaName === 'ToolSelectionOutput') return 'TOOL_SELECTION';
  if (schemaName === 'ToolResultReviewOutput') return 'TOOL_RESULT_REVIEW';
  if (schemaName === 'RequestUnderstandingOutput')
    return 'REQUEST_UNDERSTANDING';
  return null;
}

function installFetchCapture(snapshot: ReturnType<typeof builtinSnapshot>): {
  capture: FetchCapture;
  restore: () => void;
} {
  const capture: FetchCapture = {
    requests: 0,
    statusCodes: [],
    models: [],
    schemaNames: [],
    malformedBodies: 0,
    schemaViolations: [],
    responseSchemaDiffs: [],
    requestRecords: [],
    groundingIssues: [],
    promptCoverage: new Set<ModelTask>(),
  };
  const groundingRegistry = new ToolRegistry(
    defaultToolRegistrations({
      knowledgeDocuments: snapshot.knowledgeDocuments,
    }),
  );
  const original = globalThis.fetch;
  const wrapped: typeof fetch = async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const isResponsesRequest = url.endsWith('/responses');
    const requestNumber = isResponsesRequest ? capture.requests + 1 : 0;
    let requestSchema: JsonRecord | null = null;
    let schemaName: string | null = null;
    let requestModel: string | null = null;
    let requestTask: ModelTask | null = null;
    let requestUserContent: string | null = null;
    let requestBodyMalformed = false;
    if (isResponsesRequest) {
      capture.requests += 1;
      const payload = parseBody(init?.body);
      if (!payload) {
        capture.malformedBodies += 1;
        requestBodyMalformed = true;
      } else {
        const model = payload.model;
        if (typeof model === 'string') {
          capture.models.push(model);
          requestModel = model;
        }
        const format = record(record(payload.text)?.format);
        requestSchema = record(format?.schema);
        if (typeof format?.name === 'string') {
          schemaName = format.name;
          capture.schemaNames.push(format.name);
        }
        if (format?.type !== 'json_schema')
          capture.schemaViolations.push('format_type');
        if (
          !requestSchema ||
          requestSchema.type !== 'object' ||
          requestSchema.additionalProperties !== false
        )
          capture.schemaViolations.push('schema_top_level');
        const inputItems = Array.isArray(payload.input) ? payload.input : [];
        const systemItem = inputItems.find(
          (item) => record(item)?.role === 'system',
        );
        const systemText =
          typeof record(systemItem)?.content === 'string'
            ? (record(systemItem)?.content as string)
            : '';
        const userItem = inputItems.find(
          (item) => record(item)?.role === 'user',
        );
        requestUserContent =
          typeof record(userItem)?.content === 'string'
            ? (record(userItem)?.content as string)
            : null;
        requestTask = taskFromSystemText(systemText, schemaName);
        for (const task of MODEL_TASKS) {
          if (systemText.includes(snapshot.prompts[task]))
            capture.promptCoverage.add(task);
        }
      }
    }
    let response: Response;
    try {
      response = await original(input, init);
    } catch (error) {
      if (isResponsesRequest) {
        capture.requestRecords.push({
          request: requestNumber,
          task: requestTask,
          model: requestModel,
          schemaName,
          statusCode: null,
          responseIssues: requestBodyMalformed
            ? ['request_body_malformed']
            : [],
        });
      }
      throw error;
    }
    if (isResponsesRequest) {
      capture.statusCodes.push(response.status);
      const responseIssues: string[] = [];
      if (response.ok && requestSchema && schemaName) {
        try {
          const responsePayload = await response.clone().json();
          const content = responseJsonText(responsePayload);
          if (content === null) {
            responseIssues.push('response_content_missing');
            capture.responseSchemaDiffs.push({
              request: requestNumber,
              schemaName,
              issues: ['response_content_missing'],
            });
          } else {
            try {
              const parsed = JSON.parse(content) as unknown;
              const issues = safeSchemaDiff(parsed, requestSchema);
              if (issues.length) {
                responseIssues.push(...issues);
                capture.responseSchemaDiffs.push({
                  request: requestNumber,
                  schemaName,
                  issues,
                });
              }
              inspectGroundingResponse(
                capture,
                requestNumber,
                requestTask,
                parsed,
                requestUserContent,
                groundingRegistry,
              );
            } catch {
              responseIssues.push('response_json_decode');
              capture.responseSchemaDiffs.push({
                request: requestNumber,
                schemaName,
                issues: ['response_json_decode'],
              });
            }
          }
        } catch {
          responseIssues.push('response_body_unreadable');
          capture.responseSchemaDiffs.push({
            request: requestNumber,
            schemaName,
            issues: ['response_body_unreadable'],
          });
        }
      }
      capture.requestRecords.push({
        request: requestNumber,
        task: requestTask,
        model: requestModel,
        schemaName,
        statusCode: response.status,
        responseIssues: responseIssues.slice(0, 24),
      });
    }
    return response;
  };
  globalThis.fetch = wrapped;
  return {
    capture,
    restore: () => {
      globalThis.fetch = original;
    },
  };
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

function promptContentHash(
  prompts: ReturnType<typeof builtinSnapshot>['prompts'],
): string {
  const canonical = MODEL_TASKS.map(
    (task) => `${task}\u0000${prompts[task]}`,
  ).join('\u0000');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function fileContentHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function formatCorrectionIssue(issue: string): boolean {
  return (
    issue === 'response_json_decode' ||
    /^(?:type|enum|missing|extra|maxItems|maxProperties):\$(?:\.|\[|$)/u.test(
      issue,
    )
  );
}

function providerCaseReliability(
  capture: FetchCapture,
  requestStart: number,
  requestEnd: number,
): ProviderCaseReliability {
  const requests = capture.requestRecords.filter(
    (item) => item.request > requestStart && item.request <= requestEnd,
  );
  const formatFailureRequests = requests
    .filter((item) => item.responseIssues.some(formatCorrectionIssue))
    .map((item) => item.request);
  const correctionTasks = new Set<string>();
  let correctionAttempts = 0;
  for (const [index, item] of requests.entries()) {
    if (!item.responseIssues.some(formatCorrectionIssue)) continue;
    const next = requests[index + 1];
    if (
      next &&
      next.task === item.task &&
      next.model === item.model &&
      next.schemaName === item.schemaName
    ) {
      correctionAttempts += 1;
      if (item.task) correctionTasks.add(item.task);
    }
  }
  return {
    requestStart,
    requestEnd,
    requestCount: requests.length,
    models: [
      ...new Set(
        requests
          .map((item) => item.model)
          .filter((item): item is string => Boolean(item)),
      ),
    ].sort(),
    tasks: [
      ...new Set(
        requests
          .map((item) => item.task)
          .filter((item): item is ModelTask => Boolean(item)),
      ),
    ].sort(),
    formatFailureRequests,
    correctionAttempts,
    correctionTasks: [...correctionTasks].sort(),
  };
}

async function migrateAll(
  db: D1Database,
): Promise<{ files: string[]; statements: number }> {
  const files = (await readdir(join(PROJECT_ROOT, 'drizzle')))
    .filter((file) => file.endsWith('.sql'))
    .sort();
  let statements = 0;
  for (const file of files) {
    const sql = await readFile(join(PROJECT_ROOT, 'drizzle', file), 'utf8');
    for (const statement of sql
      .split('--> statement-breakpoint')
      .map((item) => item.trim())
      .filter(Boolean)) {
      await db.prepare(statement).run();
      statements += 1;
    }
  }
  return { files, statements };
}

async function tableNames(db: D1Database): Promise<string[]> {
  const result = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    .all<{ name: string }>();
  return result.results.map((row) => row.name);
}

async function runOne(
  runtime: SiteRuntime,
  runs: D1RunRepository,
  conversations: D1ConversationRepository,
  owner: OwnerIdentity,
  spec: CaseSpec,
  turn: 'first' | 'continuation',
  toolCalls: SafeToolCall[],
): Promise<RunObservation | null> {
  const suffix = turn === 'first' ? 'first' : 'continuation';
  const runId = `shared-prompt-${spec.id.toLowerCase()}-${suffix}-run`;
  const requestId = `shared-prompt-${spec.id.toLowerCase()}-${suffix}-request`;
  const threadId = `shared-prompt-${spec.id.toLowerCase()}-thread`;
  const message = turn === 'first' ? spec.query : spec.continuation;
  if (!message) return null;
  let response: Record<string, unknown> | null = null;
  let thrown: unknown = null;
  const originalCopy = runtime.toolRegistry.copy.bind(runtime.toolRegistry);
  runtime.toolRegistry.copy = () => {
    const registry = originalCopy();
    const originalExecute = registry.execute.bind(registry);
    registry.execute = async (name, args, timeoutSeconds) => {
      const call: SafeToolCall = {
        toolName: name,
        arguments: safeToolArguments(name, args),
        status: 'started',
        resultStatus: null,
        errorCode: null,
      };
      toolCalls.push(call);
      try {
        const result = await originalExecute(name, args, timeoutSeconds);
        call.status = result.status;
        call.resultStatus = result.output?.result_status ?? null;
        call.errorCode = result.errorCode;
        return result;
      } catch (error) {
        call.status = 'threw';
        call.errorCode = errorCode(error);
        throw error;
      }
    };
    return registry;
  };
  try {
    response = await executeChat(
      runtime,
      owner,
      {
        message,
        threadId,
        runId,
        sourceContext: {
          channel: 'independent-shared-prompt-live-node',
          user_id: 'spoofed-client-user',
        },
      },
      requestId,
      runId,
      threadId,
    );
  } catch (error) {
    thrown = error;
  } finally {
    runtime.toolRegistry.copy = originalCopy;
  }
  const run = await runs.getRun({ runId, userId: owner.userId });
  const thread = await conversations.getThread({
    threadId,
    userId: owner.userId,
  });
  return observeRun(
    run,
    response,
    thrown,
    toolCalls,
    spec,
    thread
      ? {
          status: thread.thread.status,
          turnCount: thread.thread.turnCount,
          latestRunId: thread.thread.latestRunId,
        }
      : null,
  );
}

async function runCase(
  runtime: SiteRuntime,
  runs: D1RunRepository,
  conversations: D1ConversationRepository,
  spec: CaseSpec,
  capture: FetchCapture,
): Promise<CaseResult> {
  const requestStart = capture.requests;
  const toolCalls: SafeToolCall[] = [];
  const first = await runOne(
    runtime,
    runs,
    conversations,
    OWNER_B,
    spec,
    'first',
    toolCalls,
  );
  let continuation: RunObservation | null = null;
  let continuationNotRunReason: string | null = null;
  if (spec.continuation && first?.terminal === 'WAITING_USER') {
    continuation = await runOne(
      runtime,
      runs,
      conversations,
      OWNER_B,
      spec,
      'continuation',
      toolCalls,
    );
  } else if (spec.continuation) {
    continuationNotRunReason = first
      ? `first_terminal:${first.terminal}`
      : 'first_observation_missing';
  }
  const failureReasons = observationPass(spec, continuation ?? first);
  if (spec.continuationRequired && first?.terminal !== 'WAITING_USER')
    failureReasons.unshift('clarification_first_turn_not_waiting');
  if (spec.continuationRequired && continuation?.thread?.turnCount !== 4)
    failureReasons.push(
      `continuation_turn_count:${continuation?.thread?.turnCount ?? 'missing'}`,
    );
  if (
    spec.continuationRequired &&
    continuation &&
    continuation.thread?.latestRunId !== continuation.runId
  )
    failureReasons.push('continuation_latest_run_mismatch');
  const reliability = providerCaseReliability(
    capture,
    requestStart,
    capture.requests,
  );
  return {
    id: spec.id,
    label: spec.label,
    query: spec.query,
    modelMode: 'real',
    configuration: 'builtin-v2',
    continuationQuery: spec.continuation,
    expected: {
      terminal: spec.expectedTerminal,
      ...(spec.acceptableTerminals
        ? { acceptableTerminals: spec.acceptableTerminals }
        : {}),
      resultStatus: spec.expectedResult,
      requiredTools: spec.requiredTools,
      ...(spec.allowedTools ? { allowedTools: spec.allowedTools } : {}),
    },
    pass: failureReasons.length === 0,
    failureReasons,
    first,
    continuation,
    continuationNotRunReason,
    reliability,
  };
}

async function main(): Promise<void> {
  currentStage = 'read-dev-vars';
  const devVars = await readFile(join(PROJECT_ROOT, '.dev.vars'), 'utf8');
  const key = keyFromDevVars(devVars);
  if (!key) {
    const result = {
      status: 'LIVE_PROVIDER_NOT_RUN',
      reason: 'DEEPSEEK_API_KEY_MISSING',
    };
    await writeFile(
      REPORT_PATH,
      `${JSON.stringify(result, null, 2)}\n`,
      'utf8',
    );
    console.log(JSON.stringify(result));
    process.exitCode = 2;
    return;
  }

  currentStage = 'validate-builtin-v2-contract';
  const snapshot = builtinSnapshot();
  const legacy = builtinSnapshot(LEGACY_BUILTIN_CONFIG_VERSION_ID);
  const sourcePromptFileHash = fileContentHash(
    await readFile(
      join(PROJECT_ROOT, 'lib/server/config/source-prompts.ts'),
      'utf8',
    ),
  );
  const fixedPromptFileHash = fileContentHash(
    await readFile(join(PROJECT_ROOT, 'lib/agent/prompts.ts'), 'utf8'),
  );
  const catalogInputHash = fileContentHash(
    JSON.stringify(
      CASES.map((item) => ({
        id: item.id,
        query: item.query,
        continuation: item.continuation ?? null,
      })),
    ),
  );
  assert.equal(snapshot.versionId, BUILTIN_CONFIG_VERSION_ID);
  assert.equal(Object.keys(snapshot.prompts).length, MODEL_TASKS.length);
  assert.deepEqual(snapshot.knowledgeDocuments, DEFAULT_KNOWLEDGE_DOCUMENTS);
  assert.deepEqual(snapshot.routes, DEFAULT_CONFIG_MODEL_ROUTES);
  const forcedModel = process.env.OPSMIND_LIVE_FORCE_MODEL;
  const forcedModelId =
    forcedModel === 'deepseek-v4-flash' || forcedModel === 'deepseek-v4-pro'
      ? forcedModel
      : null;
  if (forcedModel && !forcedModelId) {
    throw new Error(`unsupported live model override: ${forcedModel}`);
  }
  if (forcedModelId) {
    for (const profile of ['CHEAP', 'STRONG', 'FALLBACK'] as const) {
      snapshot.routes[profile] = {
        ...snapshot.routes[profile],
        model: forcedModelId,
      };
    }
  }

  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(PROJECT_ROOT, 'dist/server/wrangler.json'),
    persist: false,
    remoteBindings: false,
  });
  let restoreFetch: (() => void) | null = null;
  const report: JsonRecord = {
    status: 'LIVE_PROVIDER_RAN',
    scope: 'Node direct executeChat/graph with production DeepSeek gateway',
    modelMode: 'real',
    config: {
      versionId: snapshot.versionId,
      snapshotId: snapshot.snapshotId,
      promptTasks: [...MODEL_TASKS],
      promptCharacterCounts: SHARED_PROMPT_CHAR_COUNTS,
      promptTotalCharacters: Object.values(SHARED_PROMPT_CHAR_COUNTS).reduce(
        (total, count) => total + count,
        0,
      ),
      promptContentHash: promptContentHash(snapshot.prompts),
      sourcePromptFileHash,
      fixedPromptFileHash,
      catalogInputHash,
      catalogCaseIds: CASES.map((item) => item.id),
      routes: snapshot.routes,
      routeOverride: forcedModelId,
      fixedSchema:
        'MODEL_SCHEMAS exact typed JSON; top-level additionalProperties=false',
      toolPolicy: 'READ_ONLY registry only',
    },
    localD1: {
      persist: false,
      remoteBindings: false,
      migrationFiles: [],
      migrationStatements: 0,
      tables: [],
    },
    owners: null,
    legacy: null,
    provider: null,
    cases: [],
  };
  try {
    currentStage = 'apply-all-migrations';
    const migration = await migrateAll(proxy.env.DB);
    currentStage = 'inspect-migrated-tables';
    const tables = await tableNames(proxy.env.DB);
    report.localD1 = {
      persist: false,
      remoteBindings: false,
      migrationFiles: migration.files,
      migrationStatements: migration.statements,
      tables,
    };
    const expectedTables = [
      'agent_runs',
      'config_active',
      'config_drafts',
      'config_preview_snapshots',
      'config_versions',
      'conversation_checkpoints',
      'conversation_schema_metadata',
      'conversation_threads',
      'conversation_turns',
      'evidence_records',
      'run_feedback',
      'run_steps',
      'schema_metadata',
    ];
    (report.localD1 as JsonRecord).expectedTables = expectedTables;
    (report.localD1 as JsonRecord).tablesMatch =
      JSON.stringify(tables) === JSON.stringify(expectedTables);

    currentStage = 'validate-shared-owners';
    const config = new D1ConfigRepository(proxy.env.DB);
    const ownerAInitial = await config.read(OWNER_A.userId);
    const ownerBInitial = await config.read(OWNER_B.userId);
    const legacyBefore = await config.getVersion(
      OWNER_A.userId,
      LEGACY_BUILTIN_CONFIG_VERSION_ID,
    );
    assert.ok(legacyBefore);
    const restored = await config.restore(
      OWNER_A.userId,
      ownerAInitial.draft.revision,
      LEGACY_BUILTIN_CONFIG_VERSION_ID,
    );
    const legacyAfter = await config.getVersion(
      OWNER_A.userId,
      LEGACY_BUILTIN_CONFIG_VERSION_ID,
    );
    const ownerBAfter = await config.read(OWNER_B.userId);
    report.owners = {
      ownerA: {
        initialActiveVersionId: ownerAInitial.active.versionId,
        restoredActiveVersionId: restored.active.versionId,
        restoredPromptMatchesLegacy:
          JSON.stringify(restored.active.prompts) ===
          JSON.stringify(legacy.prompts),
        restoredKnowledgeMatchesLegacy:
          JSON.stringify(restored.active.knowledgeDocuments) ===
          JSON.stringify(legacy.knowledgeDocuments),
        restoredRoutesMatchLegacy:
          JSON.stringify(restored.active.routes) ===
          JSON.stringify(legacy.routes),
      },
      ownerB: {
        initialActiveVersionId: ownerBInitial.active.versionId,
        activeVersionIdAfterOwnerARestore: ownerBAfter.active.versionId,
      },
      sharedDefaultPromptMapEqual:
        JSON.stringify(ownerAInitial.active.prompts) ===
        JSON.stringify(ownerBInitial.active.prompts),
      sharedDefaultSnapshotIdEqual:
        ownerAInitial.active.snapshotId === ownerBInitial.active.snapshotId,
    };
    report.legacy = {
      getVersionPreserved:
        JSON.stringify(legacyBefore) === JSON.stringify(legacyAfter),
      promptMapPreserved:
        JSON.stringify(legacyBefore.prompts) === JSON.stringify(legacy.prompts),
      knowledgeDocumentsPreserved:
        JSON.stringify(legacyBefore.knowledgeDocuments) ===
        JSON.stringify(legacy.knowledgeDocuments),
      routesPreserved:
        JSON.stringify(legacyBefore.routes) === JSON.stringify(legacy.routes),
      restoredFromVersionId: restored.active.restoredFromVersionId,
    };

    currentStage = 'build-production-runtime';
    const environment: SiteEnvironment = {
      DEEPSEEK_API_KEY: key,
      DEEPSEEK_REASONING_EFFORT: 'none',
      OPSMIND_BUILD_SHA: 'shared-prompt-live-freeze',
      OPSMIND_APP_VERSION: 'shared-prompt-live-node',
    };
    const runs = new D1RunRepository(proxy.env.DB);
    const conversations = new D1ConversationRepository(proxy.env.DB);
    const installed = installFetchCapture(snapshot);
    restoreFetch = installed.restore;
    const runtime = buildSiteRuntime(
      environment,
      { conversations, runs },
      snapshot,
    );
    currentStage = 'run-live-cases';
    const selectedIds = process.env.OPSMIND_CASE_IDS?.split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const selectedCases = selectedIds?.length
      ? CASES.filter((spec) => selectedIds.includes(spec.id))
      : CASES;
    const caseResults: CaseResult[] = [];
    for (const spec of selectedCases) {
      const result = await runCase(
        runtime,
        runs,
        conversations,
        spec,
        installed.capture,
      );
      caseResults.push(result);
      const first = result.first?.terminal ?? 'NONE';
      const continuation =
        result.continuation?.terminal ??
        (result.continuationNotRunReason
          ? `SKIP:${result.continuationNotRunReason}`
          : 'NONE');
      console.error(
        `[shared-prompt-live] ${spec.id} first=${first} continuation=${continuation} pass=${result.pass} requests=${installed.capture.requests}`,
      );
    }
    report.cases = caseResults;
    report.provider = {
      provider: 'deepseek',
      transport: 'native Node fetch delegated to api.deepseek.com',
      requests: installed.capture.requests,
      statusCodes: installed.capture.statusCodes,
      models: [...new Set(installed.capture.models)].sort(),
      schemaNames: [...new Set(installed.capture.schemaNames)].sort(),
      malformedBodies: installed.capture.malformedBodies,
      schemaViolations: installed.capture.schemaViolations,
      responseSchemaDiffs: installed.capture.responseSchemaDiffs,
      requestRecords: installed.capture.requestRecords,
      groundingIssues: installed.capture.groundingIssues,
      promptCoverage: [...installed.capture.promptCoverage].sort(),
      allSevenPromptsInjected:
        installed.capture.promptCoverage.size === MODEL_TASKS.length,
      everyRequestUsedJsonSchemaAndStrictTopLevel:
        installed.capture.requests > 0 &&
        installed.capture.schemaViolations.length === 0,
    };
    const allCasesPassed =
      caseResults.length === CASES.length &&
      caseResults.every((result) => result.pass);
    const providerContractPassed =
      installed.capture.requests > 0 &&
      installed.capture.malformedBodies === 0 &&
      installed.capture.schemaViolations.length === 0 &&
      installed.capture.requestRecords.length === installed.capture.requests;
    const firstPassResults = caseResults.filter(
      (result) => result.pass && result.reliability.correctionAttempts === 0,
    );
    const recoveredResults = caseResults.filter(
      (result) => result.pass && result.reliability.correctionAttempts > 0,
    );
    const finalFailedResults = caseResults.filter((result) => !result.pass);
    const preflightPassed = Boolean(
      report.owners &&
      (report.owners as JsonRecord).ownerB &&
      ownerBInitial.active.versionId === BUILTIN_CONFIG_VERSION_ID &&
      ownerBAfter.active.versionId === BUILTIN_CONFIG_VERSION_ID &&
      report.legacy &&
      (report.legacy as JsonRecord).getVersionPreserved === true &&
      (report.legacy as JsonRecord).promptMapPreserved === true &&
      (report.legacy as JsonRecord).knowledgeDocumentsPreserved === true &&
      (report.legacy as JsonRecord).routesPreserved === true,
    );
    report.summary = {
      selectedCaseCount: caseResults.length,
      expectedCaseCount: CASES.length,
      passed: caseResults.filter((result) => result.pass).length,
      failed: caseResults.filter((result) => !result.pass).length,
      firstPass: firstPassResults.map((result) => result.id),
      recovered: recoveredResults.map((result) => result.id),
      finalFailed: finalFailedResults.map((result) => result.id),
      firstPassCount: firstPassResults.length,
      recoveredCount: recoveredResults.length,
      finalFailedCount: finalFailedResults.length,
      preflightPassed,
      allCasesPassed,
      providerContractPassed,
      overallPass:
        preflightPassed &&
        allCasesPassed &&
        providerContractPassed &&
        (report.provider as JsonRecord).allSevenPromptsInjected === true,
    };
  } finally {
    restoreFetch?.();
    await proxy.dispose();
  }
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    JSON.stringify({
      status: report.status,
      summary: report.summary,
      reportPath: REPORT_PATH,
    }),
  );
}

if (process.env.OPSMIND_RUN_SHARED_PROMPT_LIVE === '1') {
  void main().catch(async (error: unknown) => {
    const result = {
      status: 'LIVE_PROVIDER_HARNESS_ERROR',
      errorCode:
        errorCode(error) ??
        (error instanceof Error ? error.name : 'UNKNOWN_ERROR'),
      stage: currentStage,
      reportPath: REPORT_PATH,
    };
    await writeFile(
      REPORT_PATH,
      `${JSON.stringify(result, null, 2)}\n`,
      'utf8',
    ).catch(() => undefined);
    console.log(JSON.stringify(result));
    process.exitCode = 1;
  });
} else {
  void test(
    'shared prompt live flow is opt-in',
    { skip: 'set OPSMIND_RUN_SHARED_PROMPT_LIVE=1 to call DeepSeek' },
    () => {},
  );
}
