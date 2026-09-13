/**
 * Regression runner (MVP1.2a M12A-02).
 *
 * Composes the real production runtime (LangGraph agent + tool registry + D1
 * repositories, the same assembly as tests/independent/runtime-d1-composition)
 * and executes every case's turns sequentially on one thread, recording
 * runIds, terminal states, decisions, tools, evidence, durations, config
 * identity and provider usage.
 *
 * Modes:
 * - selftest: scripted MockModelProvider per case; deterministic; proves the
 *   runner/evaluator/report pipeline. A case without a script entry is an
 *   honest setup error, never a silent skip.
 * - live: DeepSeekProvider; requires DEEPSEEK_API_KEY. A missing key is an
 *   honest error (NO SILENT FALLBACK): the runner never falls back to mock.
 *
 * Configuration injection (MVP1.2b M12B-01): RunnerOptions.configuration
 * accepts a published ConfigSnapshot. When present, runtimeFor mirrors
 * buildSiteRuntime semantics (lib/server/runtime.ts): the snapshot is
 * attached to the runtime (so prompts and the recorded config identity take
 * effect), the ToolRegistry is built from configuration.knowledgeDocuments,
 * and each route's model name is taken from configuration.routes as an
 * identity label only -- the provider stays the recording wrapper (mock in
 * selftest, DeepSeek in live). Omitting it keeps the exact 1.2a builtin
 * behavior.
 */

import {
  DeepSeekProvider,
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
  type ModelProvider,
  type ModelRequest,
  type ModelUsage,
} from '../agent/model';
import type { D1Database } from '@cloudflare/workers-types';
import { ToolRegistry, defaultToolRegistrations } from '../agent/tools';
import type { JsonObject, ModelTask, OwnerIdentity, RunRecord, TroubleshootingState } from '../agent/types';
import type { ConfigSnapshot } from '../config/contracts';
import { D1ConversationRepository } from '../server/persistence/conversations';
import { D1RunRepository } from '../server/persistence/runs';
import { executeChat, type SiteEnvironment, type SiteRuntime } from '../server/runtime';
import type { ChatInput } from '../server/api';
import type { CapturedGenerationPlan, RuleCheckResult } from './checks';
import { runRuleChecks } from './checks';
import {
  evaluateCaseAssertions,
  type AssertionOutcome,
  type CaseEvaluation,
  type EvalCaseObservation,
  type EvalTroubleshootingSnapshot,
  type EvalTurnRecord,
} from './assertions';
import {
  REGRESSION_ASSERTION_TYPES,
  type RegressionAssertion,
  type RegressionCaseOrigin,
} from './types';
import { aggregateCaseRounds, normalizeRounds } from './rounds';
import type { CaseRoundRecord } from './rounds';

/* ------------------------------------------------------------------ suite */

/** Golden-compatible case shape: origin/expected_behavior are optional so the
 * same runner covers evals/golden-v0.3.json and the versioned regression set. */
export interface EvalSuiteCase {
  case_id: string;
  title: string;
  turns: { message: string }[];
  source_context?: Record<string, unknown>;
  origin?: RegressionCaseOrigin;
  expected_behavior?: string;
  assertions: RegressionAssertion[];
  notes?: string;
}

export interface EvalSuite {
  schema_version: number;
  suite_id: string;
  suite_version: string;
  description?: string;
  /** Suite-level default round count for the retry 口径 (MVP2.07); 1 = 单轮口径. */
  defaultRounds?: number;
  cases: EvalSuiteCase[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates a parsed suite document. Throws an honest Error on any defect. */
export function parseRegressionSuite(input: unknown): EvalSuite {
  if (!isRecord(input)) throw new Error('regression suite must be a JSON object');
  if (input.schema_version !== 1) throw new Error('regression suite schema_version must be 1');
  if (typeof input.suite_id !== 'string' || !input.suite_id.trim()) throw new Error('regression suite requires suite_id');
  if (typeof input.suite_version !== 'string' || !input.suite_version.trim()) throw new Error('regression suite requires suite_version');
  if (!Array.isArray(input.cases) || input.cases.length === 0) throw new Error('regression suite requires a non-empty cases array');
  const defaultRounds = input.default_rounds === undefined ? undefined : normalizeRounds(input.default_rounds);
  const allowedTypes = new Set<string>(REGRESSION_ASSERTION_TYPES);
  const seen = new Set<string>();
  const cases: EvalSuiteCase[] = input.cases.map((raw, index) => {
    if (!isRecord(raw)) throw new Error(`case #${index + 1} must be an object`);
    if (typeof raw.case_id !== 'string' || !raw.case_id.trim()) throw new Error(`case #${index + 1} requires case_id`);
    const caseId = raw.case_id;
    if (seen.has(caseId)) throw new Error(`duplicate case_id ${caseId}`);
    seen.add(caseId);
    if (typeof raw.title !== 'string' || !raw.title.trim()) throw new Error(`case ${caseId} requires title`);
    if (!Array.isArray(raw.turns) || raw.turns.length === 0) throw new Error(`case ${caseId} requires at least one turn`);
    const turns = raw.turns.map((turn, turnIndex) => {
      if (!isRecord(turn) || typeof turn.message !== 'string' || !turn.message.trim()) {
        throw new Error(`case ${caseId} turn ${turnIndex + 1} requires a non-empty message`);
      }
      return { message: turn.message };
    });
    if (!Array.isArray(raw.assertions)) throw new Error(`case ${caseId} requires an assertions array`);
    const assertions: RegressionAssertion[] = raw.assertions.map((assertion, assertionIndex) => {
      if (!isRecord(assertion)) throw new Error(`case ${caseId} assertion #${assertionIndex + 1} must be an object`);
      if (typeof assertion.assertion_id !== 'string' || !assertion.assertion_id.trim()) {
        throw new Error(`case ${caseId} assertion #${assertionIndex + 1} requires assertion_id`);
      }
      if (typeof assertion.type !== 'string' || !allowedTypes.has(assertion.type)) {
        throw new Error(`case ${caseId} assertion ${String(assertion.assertion_id)} has unsupported type ${String(assertion.type)}`);
      }
      if (typeof assertion.blocking !== 'boolean') {
        throw new Error(`case ${caseId} assertion ${assertion.assertion_id} requires a boolean blocking flag`);
      }
      if (
        assertion.turn_index !== undefined &&
        (typeof assertion.turn_index !== 'number' ||
          !Number.isInteger(assertion.turn_index) ||
          !Number.isSafeInteger(assertion.turn_index) ||
          assertion.turn_index < 0 ||
          assertion.turn_index >= turns.length)
      ) {
        throw new Error(
          `case ${caseId} assertion ${assertion.assertion_id} has turn_index ${JSON.stringify(assertion.turn_index)} out of range for ${turns.length} turn(s)`,
        );
      }
      return {
        assertion_id: assertion.assertion_id,
        type: assertion.type as RegressionAssertion['type'],
        expected: assertion.expected,
        blocking: assertion.blocking,
        ...(typeof assertion.turn_index === 'number' ? { turn_index: assertion.turn_index } : {}),
        ...(typeof assertion.notes === 'string' ? { notes: assertion.notes } : {}),
      };
    });
    return {
      case_id: raw.case_id,
      title: raw.title,
      turns,
      ...(isRecord(raw.source_context) ? { source_context: raw.source_context } : {}),
      ...(isRecord(raw.origin) ? { origin: raw.origin as unknown as RegressionCaseOrigin } : {}),
      ...(typeof raw.expected_behavior === 'string' ? { expected_behavior: raw.expected_behavior } : {}),
      assertions,
      ...(typeof raw.notes === 'string' ? { notes: raw.notes } : {}),
    };
  });
  return {
    schema_version: 1,
    suite_id: input.suite_id,
    suite_version: input.suite_version,
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    ...(defaultRounds !== undefined ? { defaultRounds } : {}),
    cases,
  };
}

/* --------------------------------------------------------------- selftest */

/** case_id → per-turn scripted response queues for MockModelProvider. */
export type SelftestScript = Record<string, unknown[][]>;

export function validateSelftestScript(suite: EvalSuite, script: unknown): SelftestScript {
  if (!isRecord(script)) throw new Error('selftest script must be a JSON object keyed by case_id');
  for (const testCase of suite.cases) {
    const entry = script[testCase.case_id];
    if (!Array.isArray(entry) || entry.length < testCase.turns.length) {
      throw new Error(
        `selftest script is missing case ${testCase.case_id} (needs ${testCase.turns.length} turn queue(s)); refusing to run unscripted cases`,
      );
    }
    for (const queue of entry) {
      if (!Array.isArray(queue)) throw new Error(`selftest script for ${testCase.case_id} must be an array of turn queues`);
    }
  }
  return script as SelftestScript;
}

/* -------------------------------------------------------------- recording */

export interface RecordedInvocation {
  turnIndex: number;
  task: ModelTask;
  model: string;
  latencyMs: number | null;
  /** null when the provider did not report usage; never silently zero. */
  usage: ModelUsage | null;
  value: unknown;
}

/** Records every provider invocation so the runner can score tool arguments,
 * generation plans and token usage without touching runtime internals. */
class RecordingModelProvider implements ModelProvider {
  readonly name: string;
  private readonly inner: ModelProvider;
  private readonly entries: RecordedInvocation[] = [];
  private turnIndex = 0;

  constructor(inner: ModelProvider) {
    this.inner = inner;
    this.name = inner.name;
  }

  beginTurn(turnIndex: number): void {
    this.turnIndex = turnIndex;
  }

  recorded(): readonly RecordedInvocation[] {
    return this.entries;
  }

  async invokeStructured(request: ModelRequest, model: string) {
    const invocation = await this.inner.invokeStructured(request, model);
    this.entries.push({
      turnIndex: this.turnIndex,
      task: request.task,
      model,
      latencyMs: invocation.metadata?.latencyMs ?? null,
      usage: invocation.metadata?.usage ?? null,
      value: invocation.value,
    });
    return invocation;
  }
}

/* ---------------------------------------------------------------- results */

export interface TurnRunResult extends EvalTurnRecord {
  invocations: number;
}

export interface CaseRunResult {
  caseId: string;
  title: string;
  origin: RegressionCaseOrigin | null;
  expectedBehavior: string | null;
  /** 全轮通过；部分过（flaky）与全败均为 false，用 flaky 区分。 */
  passed: boolean;
  /** 部分轮通过、部分轮失败（仅 rounds > 1 时可能出现；不计入 blocking fail）。 */
  flaky: boolean;
  /** 本 case 执行的轮数；1 = 1.2a 单轮口径（默认行为不变）。 */
  rounds: number;
  /** 逐轮原始记录（长度 === rounds），聚合可追溯。 */
  roundResults: CaseRoundRecord[];
  evaluation: CaseEvaluation;
  checks: RuleCheckResult;
  turns: TurnRunResult[];
  plans: CapturedGenerationPlan[];
  /** Aggregated token usage; null means the provider reported none (未知). */
  usage: ModelUsage | null;
  invocations: number;
  totalDurationMs: number;
  error: string | null;
  configIdentity: Record<string, string>;
}

export interface SuiteRunResult {
  suiteId: string;
  suiteVersion: string;
  mode: 'selftest' | 'live';
  /** 每 case 执行轮数（重试口径；默认 1 单轮）。 */
  rounds: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  cases: CaseRunResult[];
}

export interface RunnerOptions {
  suite: EvalSuite;
  mode: 'selftest' | 'live';
  /** Required in selftest mode. */
  script?: SelftestScript;
  /** Live mode environment; DEEPSEEK_API_KEY is mandatory there. */
  environment?: SiteEnvironment;
  /** Injectable D1 harness (defaults to miniflare via wrangler). */
  withDatabase?: <T>(fn: (db: D1Database) => Promise<T>) => Promise<T>;
  owner?: OwnerIdentity;
  /** Distinguishes runner artifacts in shared databases/logs. */
  idPrefix?: string;
  /**
   * Retry 口径 (MVP2.07): rounds per case. Defaults to suite.defaultRounds,
   * then 1 (single-round 1.2a semantics, unchanged). Live drift aggregation:
   * all-pass = pass, all-fail = fail, partial = flaky (not a blocking fail).
   */
  rounds?: number;
  /**
   * Injected configuration snapshot (M12B-01). When omitted the runner keeps
   * the 1.2a builtin behavior exactly. Callers must pass an already
   * canonicalized snapshot (see canonicalSnapshot in lib/server/config).
   */
  configuration?: ConfigSnapshot;
}

const DEFAULT_OWNER: OwnerIdentity = {
  userId: 'regression-runner',
  email: 'regression-runner@example.invalid',
  displayName: 'Regression runner',
};

async function defaultWithDatabase<T>(fn: (db: D1Database) => Promise<T>): Promise<T> {
  const [{ getPlatformProxy }, { readFile, readdir }] = await Promise.all([
    import('wrangler'),
    import('node:fs/promises'),
  ]);
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'dist/server/wrangler.json',
    persist: false,
    remoteBindings: false,
  });
  try {
    const migrationFiles = (await readdir('drizzle')).filter((name) => name.endsWith('.sql')).sort();
    for (const file of migrationFiles) {
      const migration = await readFile(`drizzle/${file}`, 'utf8');
      for (const statement of migration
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

function buildLiveProvider(environment: SiteEnvironment): DeepSeekProvider {
  if (typeof environment.DEEPSEEK_API_KEY !== 'string' || !environment.DEEPSEEK_API_KEY.trim()) {
    throw new Error(
      'live mode requires DEEPSEEK_API_KEY; refusing to fall back to a mock provider (NO SILENT FALLBACK)',
    );
  }
  return new DeepSeekProvider({
    apiKey: environment.DEEPSEEK_API_KEY,
    baseUrl: typeof environment.DEEPSEEK_BASE_URL === 'string' ? environment.DEEPSEEK_BASE_URL : undefined,
    cheapModel: typeof environment.OPSMIND_CHEAP_MODEL === 'string' ? environment.OPSMIND_CHEAP_MODEL : undefined,
    strongModel: typeof environment.OPSMIND_STRONG_MODEL === 'string' ? environment.OPSMIND_STRONG_MODEL : undefined,
    reasoningEffort: typeof environment.DEEPSEEK_REASONING_EFFORT === 'string' ? environment.DEEPSEEK_REASONING_EFFORT : undefined,
    timeoutSeconds:
      typeof environment.DEEPSEEK_TIMEOUT_SECONDS === 'number'
        ? environment.DEEPSEEK_TIMEOUT_SECONDS
        : typeof environment.DEEPSEEK_TIMEOUT_SECONDS === 'string'
          ? Number(environment.DEEPSEEK_TIMEOUT_SECONDS)
          : undefined,
  });
}

function slug(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return cleaned.slice(0, 48) || 'case';
}

function plansFromInvocations(invocations: readonly RecordedInvocation[]): CapturedGenerationPlan[] {
  const plans: CapturedGenerationPlan[] = [];
  for (const entry of invocations) {
    if (entry.task !== 'CLARIFICATION' && entry.task !== 'RESPONSE_GENERATION' && entry.task !== 'HANDOFF_GENERATION') continue;
    const value = isRecord(entry.value) ? entry.value : {};
    const rawReferences = Array.isArray(value.evidence_references) ? value.evidence_references : [];
    plans.push({
      turnIndex: entry.turnIndex,
      task: entry.task,
      terminalMode: typeof value.terminal_mode === 'string' ? value.terminal_mode : null,
      evidenceReferences: rawReferences
        .filter(isRecord)
        .map((reference) => ({
          evidenceId: typeof reference.evidence_id === 'string' ? reference.evidence_id : '',
          path: typeof reference.path === 'string' ? reference.path : '',
        })),
    });
  }
  return plans;
}

function toolCallsFromInvocations(invocations: readonly RecordedInvocation[], turnIndex: number) {
  return invocations
    .filter((entry) => entry.turnIndex === turnIndex && entry.task === 'TOOL_SELECTION')
    .map((entry) => {
      const value = isRecord(entry.value) ? entry.value : {};
      return {
        tool: typeof value.selected_tool === 'string' ? value.selected_tool : 'unknown',
        arguments: isRecord(value.arguments) ? (value.arguments as JsonObject) : null,
      };
  });
}

function hasCompleteUsage(usage: ModelUsage | null): usage is { inputTokens: number; outputTokens: number; totalTokens: number } {
  return (
    usage !== null &&
    typeof usage.inputTokens === 'number' &&
    Number.isFinite(usage.inputTokens) &&
    usage.inputTokens >= 0 &&
    typeof usage.outputTokens === 'number' &&
    Number.isFinite(usage.outputTokens) &&
    usage.outputTokens >= 0 &&
    typeof usage.totalTokens === 'number' &&
    Number.isFinite(usage.totalTokens) &&
    usage.totalTokens >= 0
  );
}

function sumUsage(invocations: readonly RecordedInvocation[]): ModelUsage | null {
  if (invocations.length === 0) return null;
  // A missing field in any provider response makes the aggregate incomplete;
  // do not turn unknown token counts into zero while summing a case.
  if (invocations.some((entry) => !hasCompleteUsage(entry.usage))) return null;
  const total: ModelUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  for (const entry of invocations) {
    // The completeness guard above already filtered incomplete usages;
    // re-checking narrows the nullable fields for the aggregate.
    const usage = entry.usage;
    if (!hasCompleteUsage(usage)) continue;
    total.inputTokens = (total.inputTokens ?? 0) + usage.inputTokens;
    total.outputTokens = (total.outputTokens ?? 0) + usage.outputTokens;
    total.totalTokens = (total.totalTokens ?? 0) + usage.totalTokens;
  }
  return total;
}

const CONFIG_IDENTITY_KEYS = [
  'app_version',
  'build_sha',
  'cheap_profile',
  'strong_profile',
  'fallback_profile',
  'configuration_snapshot_id',
  'configuration_version_id',
  'configuration_draft_revision',
  'preview',
] as const;

function configIdentity(run: RunRecord | null): Record<string, string> {
  const identity: Record<string, string> = {};
  for (const key of CONFIG_IDENTITY_KEYS) {
    identity[key] = run?.runtimeMetadata[key] ?? '';
  }
  return identity;
}

/** MVP2.1: normalize the persisted structured handoff into an eval snapshot. */
function handoffSnapshot(value: unknown): import('./assertions').EvalHandoffSnapshot | null {
  if (!isRecord(value)) return null;
  const problem = typeof value.problemDescription === 'string' ? value.problemDescription : '';
  return {
    status: typeof value.status === 'string' ? value.status : 'UNKNOWN',
    problemDescription: problem,
    impactObjects: Array.isArray(value.impactObjects) ? value.impactObjects.filter((item): item is string => typeof item === 'string') : [],
    confirmedFacts: (Array.isArray(value.confirmedFacts) ? value.confirmedFacts : []).flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.statement !== 'string') return [];
      return [{
        statement: entry.statement,
        source: typeof entry.source === 'string' ? entry.source : 'UNVERIFIED',
        evidenceId: typeof entry.evidenceId === 'string' ? entry.evidenceId : null,
        runId: typeof entry.runId === 'string' ? entry.runId : null,
        stepIndex: typeof entry.stepIndex === 'number' ? entry.stepIndex : null,
      }];
    }),
    stepsTaken: (Array.isArray(value.stepsTaken) ? value.stepsTaken : []).flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.title !== 'string' || typeof entry.stepIndex !== 'number') return [];
      return [{
        stepIndex: entry.stepIndex,
        stepId: typeof entry.stepId === 'string' ? entry.stepId : '',
        title: entry.title,
        observationOutcome: typeof entry.observationOutcome === 'string' ? entry.observationOutcome : null,
      }];
    }),
    unknowns: Array.isArray(value.unknowns) ? value.unknowns.filter((item): item is string => typeof item === 'string') : [],
    suggestedNextSteps: Array.isArray(value.suggestedNextSteps) ? value.suggestedNextSteps.filter((item): item is string => typeof item === 'string') : [],
    userSupplementPresent: isRecord(value.userSupplement),
  };
}

function troubleshootingSnapshot(
  session: TroubleshootingState | null,
): EvalTroubleshootingSnapshot | null {
  if (!session) return null;
  return {
    status: session.status,
    sopDocumentId: session.sopDocumentId,
    sopVersion: session.sopVersion,
    currentStepId: session.currentStepId,
    presentedSteps: session.steps.length,
    executedStepIds: session.steps.map((step) => step.stepId),
    exitReason: session.exitReason,
  };
}

function turnRecord(
  turnIndex: number,
  run: RunRecord | null,
  toolCalls: { tool: string; arguments: JsonObject | null }[],
  invocations: number,
  failure: { errorCode: string } | null,
  troubleshooting: EvalTroubleshootingSnapshot | null,
): TurnRunResult {
  return {
    turnIndex,
    runId: run?.runId ?? null,
    threadId: run?.threadId ?? null,
    lifecycleStatus: run?.lifecycleStatus ?? 'FAILED',
    agentTerminalStatus: run?.agentTerminalStatus ?? null,
    primaryIntent: run?.understanding?.primaryIntent ?? null,
    requestType: run?.understanding?.requestType ?? null,
    riskSignal: run?.understanding?.riskSignal ?? null,
    actions: (run?.steps ?? [])
      .filter((step) => step.node === 'decide_action' && step.status === 'completed')
      .map((step) => step.summary),
    finalAction: run?.decision?.action ?? null,
    finalReply: run?.finalReply ?? null,
    handoffRequired: run?.handoff?.required ?? false,
    executedTools: (run?.steps ?? [])
      .filter((step) => step.node === 'select_tool' && step.status === 'completed')
      .map((step) => step.summary),
    toolCalls,
    evidence: (run?.evidence ?? []).map((item) => ({
      evidenceId: item.evidenceId,
      source: item.source,
      keyFields: item.keyFields,
      metadata: item.metadata,
    })),
    durationMs: run?.durationMs ?? null,
    errorCode: run?.errorCode ?? failure?.errorCode ?? null,
    troubleshooting,
    handoffDocument: handoffSnapshot(run?.handoff?.document ?? null),
    invocations,
  };
}

async function runCase(
  testCase: EvalSuiteCase,
  runtimeFor: (recording: RecordingModelProvider) => SiteRuntime,
  providerFor: () => RecordingModelProvider,
  options: { owner: OwnerIdentity; idPrefix: string },
): Promise<Omit<CaseRunResult, 'rounds' | 'flaky' | 'roundResults'>> {
  const recording = providerFor();
  const runtime = runtimeFor(recording);
  const runRepository = runtime.repositories.runs;
  const threadId = `${options.idPrefix}-${slug(testCase.case_id)}-thread`;
  const turns: TurnRunResult[] = [];
  let caseError: string | null = null;
  let lastRun: RunRecord | null = null;

  for (let turnIndex = 0; turnIndex < testCase.turns.length; turnIndex += 1) {
    const turn = testCase.turns[turnIndex];
    recording.beginTurn(turnIndex);
    const beforeInvocations = recording.recorded().length;
    const requestId = `${options.idPrefix}-${slug(testCase.case_id)}-t${turnIndex + 1}-req`;
    const runId = `${options.idPrefix}-${slug(testCase.case_id)}-t${turnIndex + 1}-run`;
    const input: ChatInput = {
      message: turn.message,
      threadId: turnIndex === 0 ? null : threadId,
      runId: null,
      sourceContext: { channel: 'regression', ...testCase.source_context } as JsonObject,
    };
    let failure: { errorCode: string } | null = null;
    let troubleshooting: EvalTroubleshootingSnapshot | null = null;
    try {
      await executeChat(runtime, options.owner, input, requestId, runId, threadId);
      lastRun = await runRepository.getRun({ runId, userId: options.owner.userId });
      const detail = await runtime.repositories.conversations.getThread({
        threadId,
        userId: options.owner.userId,
      });
      troubleshooting = troubleshootingSnapshot(detail?.checkpoint?.troubleshooting ?? null);
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      failure = { errorCode: typeof code === 'string' ? code : 'RUNNER_EXECUTION_FAILED' };
      caseError = error instanceof Error ? error.message : String(error);
      try {
        lastRun = await runRepository.getRun({ runId, userId: options.owner.userId });
      } catch {
        lastRun = null;
      }
    }
    const turnInvocations = recording.recorded().slice(beforeInvocations);
    turns.push(
      turnRecord(
        turnIndex,
        lastRun,
        toolCallsFromInvocations(turnInvocations, turnIndex),
        turnInvocations.length,
        failure,
        troubleshooting,
      ),
    );
    if (failure) break;
  }

  const observation: EvalCaseObservation = {
    caseId: testCase.case_id,
    turns,
    skippedTurns: testCase.turns.length - turns.length,
  };
  const evaluation = evaluateCaseAssertions(testCase.case_id, testCase.assertions, observation);
  const plans = plansFromInvocations(recording.recorded());
  const checks = runRuleChecks(observation, plans);
  const invocations = recording.recorded();
  return {
    caseId: testCase.case_id,
    title: testCase.title,
    origin: testCase.origin ?? null,
    expectedBehavior: testCase.expected_behavior ?? null,
    // A persistence/finalization error can leave a stored Run looking
    // successful. The case result must still remain on the failing side.
    passed: evaluation.passed && caseError === null,
    evaluation,
    checks,
    turns,
    plans,
    usage: sumUsage(invocations),
    invocations: invocations.length,
    totalDurationMs: turns.reduce((sum, turn) => sum + (turn.durationMs ?? 0), 0),
    error: caseError,
    configIdentity: configIdentity(lastRun),
  };
}

export async function runRegressionSuite(options: RunnerOptions): Promise<SuiteRunResult> {
  const { suite, mode } = options;
  const owner = options.owner ?? DEFAULT_OWNER;
  const idPrefix = options.idPrefix ?? `eval-${mode}`;
  const withDatabase = options.withDatabase ?? defaultWithDatabase;
  const rounds = normalizeRounds(options.rounds ?? suite.defaultRounds ?? 1);

  let script: SelftestScript | null = null;
  if (mode === 'selftest') {
    if (!options.script) throw new Error('selftest mode requires a script keyed by case_id');
    script = validateSelftestScript(suite, options.script);
  } else {
    // Fail fast and honestly before touching any infrastructure: live mode
    // never falls back to a mock provider.
    buildLiveProvider(options.environment ?? {});
  }

  const startedAt = new Date().toISOString();
  const startedMs = Date.now();

  const cases = await withDatabase(async (db) => {
    const results: CaseRunResult[] = [];
    for (const testCase of suite.cases) {
      const providerFor = () => {
        const inner: ModelProvider =
          mode === 'selftest'
            ? new MockModelProvider((script as SelftestScript)[testCase.case_id].flat())
            : buildLiveProvider(options.environment ?? {});
        return new RecordingModelProvider(inner);
      };
      const runtimeFor = (recording: RecordingModelProvider): SiteRuntime => {
        const configuration = options.configuration;
        const routes = defaultRoutes(mode === 'selftest' ? 'eval-selftest-model' : undefined);
        for (const profile of ['CHEAP', 'STRONG', 'FALLBACK'] as const) {
          // The provider always stays the recording wrapper (mock in
          // selftest, DeepSeek in live); an injected configuration only
          // relabels the model identity, never the actual call chain.
          routes[profile] = {
            provider: recording.name,
            model: configuration ? configuration.routes[profile].model : routes[profile].model,
          };
        }
        return {
          gateway: new ModelGateway({ routes, providers: { [recording.name]: recording } }),
          toolRegistry: configuration
            ? new ToolRegistry(defaultToolRegistrations({ knowledgeDocuments: configuration.knowledgeDocuments }))
            : new ToolRegistry(defaultToolRegistrations()),
          repositories: {
            conversations: new D1ConversationRepository(db),
            runs: new D1RunRepository(db),
          },
          environment: options.environment ?? { OPSMIND_APP_VERSION: 'opsmind-regression-runner' },
          ...(configuration ? { configuration } : {}),
        };
      };
      // Retry 口径: each round is a full independent execution with its own
      // provider recording and round-suffixed runIds/threadIds, so every
      // round stays traceable in the aggregated result.
      const roundResults: Omit<CaseRunResult, 'rounds' | 'flaky' | 'roundResults'>[] = [];
      for (let round = 0; round < rounds; round += 1) {
        const roundPrefix = rounds > 1 ? `${idPrefix}-r${round + 1}` : idPrefix;
        roundResults.push(await runCase(testCase, runtimeFor, providerFor, { owner, idPrefix: roundPrefix }));
      }
      results.push(aggregateCaseRounds(testCase, roundResults));
    }
    return results;
  });

  return {
    suiteId: suite.suite_id,
    suiteVersion: suite.suite_version,
    mode,
    rounds,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startedMs),
    cases,
  };
}

export type { AssertionOutcome };
