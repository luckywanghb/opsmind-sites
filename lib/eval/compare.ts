/**
 * Compare engine (MVP1.2b M12B-02).
 *
 * Reads two regression run artifacts (each a directory containing the 1.2a
 * runner's `result.jsonl`) and aligns them case-by-case to produce a
 * reproducible 改善/退化/持平 report. The engine never re-runs anything: the
 * inputs are decoupled artifacts, and a run pair is only comparable when
 * suite_id + suite_version + mode all match (frozen contract, see
 * docs/TASK-MVP12B-000-overview.md).
 *
 * Verdict conventions (aligned with lib/eval/assertions.ts + report.ts):
 * - Case-level verdicts use the runner's recorded fields: `outcome`
 *   (pass/fail/flaky, MVP2.07 重试口径) when present, falling back to the
 *   1.2a `passed` flag for legacy artifacts (outcome = passed?pass:fail,
 *   rounds = 1, flaky impossible). The 1.2a 口径 means "all blocking
 *   assertions passed AND the whole case executed" (an execution error
 *   therefore counts as the failing side even when no blocking assertion
 *   failure was recorded).
 * - Retry 口径 (MVP2.07): flaky (部分轮通过) is never a blocking fail.
 *   退化 requires B to be a consistent fail; pass→flaky is destabilized
 *   (非阻塞提示); flaky→fail is counted as 退化 (不稳定固化为持续失败，
 *   需人工关注); flaky→pass is stabilized; fail→flaky is improved（仍不稳定，
 *   附提示）. 改善 = A failed → B (pass|flaky)；持续通过 / 持续失败 are
 *   the two 持平 classes, listed separately.
 * - Assertion-level flips are derived from the recorded failure lists
 *   (result.jsonl only persists failures), so the detail section covers
 *   fixed / newly-failing / persistent-failing assertions, blocking and
 *   non-blocking alike; pass→pass assertions are not observable here.
 * - `case_round` records (逐轮原始记录) are validated for shape but do not
 *   participate in alignment; the aggregate `case` record carries the
 *   rounds_detail summaries used for display.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

/* -------------------------------------------------------------- loading */

export interface AssertionFailureRecord {
  assertionId: string;
  type: string;
  detail: string;
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export type LoadedCaseOutcome = 'pass' | 'fail' | 'flaky';

export interface LoadedCaseResult {
  caseId: string;
  title: string;
  /** Runner 口径：全过 = true（部分过 flaky 与全败均为 false）。 */
  passed: boolean;
  /** 三档口径（MVP2.07）；旧工件缺省为 passed?pass:fail。 */
  outcome: LoadedCaseOutcome;
  /** 每 case 轮数；旧工件缺省为 1。 */
  rounds: number;
  /** 部分轮通过（不稳定，不计入 blocking fail）。 */
  flaky: boolean;
  error: string | null;
  blockingFailures: AssertionFailureRecord[];
  nonBlockingFailures: AssertionFailureRecord[];
  clarificationTurns: number;
  evidenceBindingViolations: number;
  formatFailures: number;
  totalDurationMs: number;
  /** null = provider 未返回 usage（"未知"）。 */
  usage: UsageTotals | null;
  configIdentity: Record<string, string>;
}

export interface LoadedRun {
  suiteId: string;
  suiteVersion: string;
  mode: string;
  /** 每 case 轮数（重试口径；旧工件缺省为 1）。 */
  rounds: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  cases: LoadedCaseResult[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(record: Record<string, unknown>, field: string, label: string): string {
  const value = record[field];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}: missing or invalid "${field}"`);
  return value;
}

function requireNumber(record: Record<string, unknown>, field: string, label: string): number {
  const value = record[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label}: missing or invalid "${field}"`);
  return value;
}

function parseFailureList(value: unknown, label: string): AssertionFailureRecord[] {
  if (!Array.isArray(value)) throw new Error(`${label}: failure list must be an array`);
  return value.map((item, index) => {
    if (!isRecord(item)) throw new Error(`${label}: failure #${index + 1} must be an object`);
    return {
      assertionId: requireString(item, 'assertion_id', `${label} failure #${index + 1}`),
      type: requireString(item, 'type', `${label} failure #${index + 1}`),
      detail: typeof item.detail === 'string' ? item.detail : '',
    };
  });
}

function parseUsage(value: unknown, label: string): UsageTotals | null {
  if (!isRecord(value)) throw new Error(`${label}: usage must be an object`);
  if (value.available !== true) return null;
  const input = value.input_tokens;
  const output = value.output_tokens;
  const total = value.total_tokens;
  if (typeof input !== 'number' || typeof output !== 'number' || typeof total !== 'number') {
    throw new Error(`${label}: usage marked available but token counts are missing`);
  }
  return { inputTokens: input, outputTokens: output, totalTokens: total };
}

function parseConfigIdentity(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const identity: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') identity[key] = item;
  }
  return identity;
}

function parseCaseLine(record: Record<string, unknown>, label: string): LoadedCaseResult {
  const caseId = requireString(record, 'case_id', label);
  const caseLabel = `${label} case ${caseId}`;
  if (typeof record.passed !== 'boolean') throw new Error(`${caseLabel}: missing or invalid "passed"`);
  // MVP2.07 重试口径：新工件携带 outcome/flaky/rounds；旧工件回退到
  // 1.2a 单轮口径（outcome = passed?pass:fail，rounds = 1）。
  const rawOutcome = record.outcome;
  const outcome: LoadedCaseOutcome =
    rawOutcome === 'pass' || rawOutcome === 'fail' || rawOutcome === 'flaky'
      ? rawOutcome
      : record.passed
        ? 'pass'
        : 'fail';
  const rawRounds = record.rounds;
  const rounds = rawRounds === undefined ? 1 : rawRounds;
  if (typeof rounds !== 'number' || !Number.isInteger(rounds) || rounds < 1) {
    throw new Error(`${caseLabel}: missing or invalid "rounds"`);
  }
  const flaky = outcome === 'flaky';
  const checks = record.checks;
  if (!isRecord(checks)) throw new Error(`${caseLabel}: missing "checks" object`);
  const countList = (field: string): number => {
    const list = checks[field];
    if (!Array.isArray(list)) throw new Error(`${caseLabel}: checks.${field} must be an array`);
    return list.length;
  };
  return {
    caseId,
    title: typeof record.title === 'string' ? record.title : caseId,
    passed: record.passed,
    outcome,
    rounds,
    flaky,
    error: typeof record.error === 'string' ? record.error : null,
    blockingFailures: parseFailureList(record.blocking_failures ?? [], caseLabel),
    nonBlockingFailures: parseFailureList(record.non_blocking_failures ?? [], caseLabel),
    clarificationTurns: typeof checks.clarification_turns === 'number' ? checks.clarification_turns : 0,
    evidenceBindingViolations: countList('evidence_binding_violations'),
    formatFailures: countList('format_failures'),
    totalDurationMs: requireNumber(record, 'total_duration_ms', caseLabel),
    usage: parseUsage(record.usage, caseLabel),
    configIdentity: parseConfigIdentity(record.config_identity),
  };
}

/** Parses result.jsonl text. Throws an honest Error on any shape defect. */
export function parseResultJsonl(text: string, label: string): LoadedRun {
  const lines = text.split('\n').filter((line) => line.trim().length > 0);
  if (lines.length === 0) throw new Error(`${label}: result.jsonl is empty`);
  let header: unknown;
  try {
    header = JSON.parse(lines[0]);
  } catch (error) {
    throw new Error(`${label}: first line is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!isRecord(header) || header.record !== 'suite') {
    throw new Error(`${label}: first line must be the suite header (record="suite")`);
  }
  const suiteId = requireString(header, 'suite_id', label);
  const suiteVersion = requireString(header, 'suite_version', label);
  const mode = requireString(header, 'mode', label);
  const headerRounds = header.rounds;
  if (headerRounds !== undefined && (typeof headerRounds !== 'number' || !Number.isInteger(headerRounds) || headerRounds < 1)) {
    throw new Error(`${label}: missing or invalid "rounds"`);
  }
  const cases: LoadedCaseResult[] = [];
  const seen = new Set<string>();
  for (let index = 1; index < lines.length; index += 1) {
    const lineLabel = `${label} line ${index + 1}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(lines[index]);
    } catch (error) {
      throw new Error(`${lineLabel}: not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    }
    if (!isRecord(parsed)) {
      throw new Error(`${lineLabel}: expected a JSON object record`);
    }
    if (parsed.record === 'case_round') {
      // 逐轮原始记录：仅做形状校验，不参与对齐（聚合行已带 rounds_detail）。
      requireString(parsed, 'case_id', lineLabel);
      if (typeof parsed.round_index !== 'number') throw new Error(`${lineLabel}: case_round missing "round_index"`);
      continue;
    }
    if (parsed.record !== 'case') {
      throw new Error(`${lineLabel}: expected a case record (record="case")`);
    }
    const caseResult = parseCaseLine(parsed, lineLabel);
    if (seen.has(caseResult.caseId)) throw new Error(`${lineLabel}: duplicate case_id ${caseResult.caseId}`);
    seen.add(caseResult.caseId);
    cases.push(caseResult);
  }
  if (cases.length === 0) throw new Error(`${label}: result.jsonl contains no case records`);
  return {
    suiteId,
    suiteVersion,
    mode,
    rounds: headerRounds ?? 1,
    startedAt: typeof header.started_at === 'string' ? header.started_at : '',
    finishedAt: typeof header.finished_at === 'string' ? header.finished_at : '',
    durationMs: typeof header.duration_ms === 'number' ? header.duration_ms : 0,
    cases,
  };
}

/** Loads `<dir>/result.jsonl` from a run output directory. */
export async function loadRunDirectory(dir: string): Promise<LoadedRun> {
  const file = path.join(dir, 'result.jsonl');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new Error(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseResultJsonl(text, file);
}

/* -------------------------------------------------------------- compare */

export type CaseFlip =
  | 'improved'
  | 'regressed'
  | 'still_passing'
  | 'still_failing'
  // MVP2.07 重试口径下的不稳定档（非阻塞，显式可见）：
  | 'destabilized' // A 通过 → B 不稳定
  | 'stabilized' // A 不稳定 → B 通过
  | 'still_flaky'; // 两侧均不稳定

export const CASE_FLIP_LABELS: Record<CaseFlip, string> = {
  improved: '改善',
  regressed: '退化',
  still_passing: '持续通过',
  still_failing: '持续失败',
  destabilized: '转不稳定（提示）',
  stabilized: '不稳定转通过',
  still_flaky: '持续不稳定',
};

export interface CaseFlipRecord {
  caseId: string;
  title: string;
  flip: CaseFlip;
  aPassed: boolean;
  bPassed: boolean;
  aOutcome: LoadedCaseOutcome;
  bOutcome: LoadedCaseOutcome;
  aRounds: number;
  bRounds: number;
  aError: string | null;
  bError: string | null;
}

export type AssertionFlipDirection = 'fixed' | 'new' | 'persistent';

export interface AssertionFlipRecord {
  caseId: string;
  assertionId: string;
  type: string;
  blocking: boolean;
  direction: AssertionFlipDirection;
  aDetail: string | null;
  bDetail: string | null;
}

export interface RunSummary {
  cases: number;
  passed: number;
  /** 不稳定（flaky）case 数：部分轮通过，不计入 blocking fail。 */
  flaky: number;
  /** 每 case 轮数（重试口径；旧工件为 1）。 */
  rounds: number;
  passRate: number | null;
  evidenceBindingViolations: number;
  formatFailures: number;
  clarificationTurnsTotal: number;
  clarificationTurnsAvg: number;
  totalDurationMs: number;
  avgDurationMs: number;
  runDurationMs: number;
  startedAt: string;
  finishedAt: string;
  /** null = 至少一个 case 缺 usage，合计标"未知"。 */
  usage: UsageTotals | null;
  usageKnownCases: number;
  configIdentity: Record<string, string>;
}

export interface CompareReport {
  schemaVersion: 1;
  suiteId: string;
  suiteVersion: string;
  mode: string;
  a: RunSummary;
  b: RunSummary;
  counts: Record<CaseFlip, number>;
  caseFlips: CaseFlipRecord[];
  assertionFlips: AssertionFlipRecord[];
  unmatched: { onlyA: string[]; onlyB: string[] };
}

function summarize(run: LoadedRun): RunSummary {
  const total = run.cases.length;
  const passed = run.cases.filter((item) => item.outcome === 'pass').length;
  const flaky = run.cases.filter((item) => item.outcome === 'flaky').length;
  const clarificationTotal = run.cases.reduce((sum, item) => sum + item.clarificationTurns, 0);
  const durationTotal = run.cases.reduce((sum, item) => sum + item.totalDurationMs, 0);
  const usageKnown = run.cases.filter((item) => item.usage !== null);
  const usage =
    usageKnown.length === total
      ? usageKnown.reduce<UsageTotals>(
          (acc, item) => ({
            inputTokens: acc.inputTokens + (item.usage?.inputTokens ?? 0),
            outputTokens: acc.outputTokens + (item.usage?.outputTokens ?? 0),
            totalTokens: acc.totalTokens + (item.usage?.totalTokens ?? 0),
          }),
          { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        )
      : null;
  return {
    cases: total,
    passed,
    flaky,
    rounds: run.rounds,
    passRate: total === 0 ? null : passed / total,
    evidenceBindingViolations: run.cases.reduce((sum, item) => sum + item.evidenceBindingViolations, 0),
    formatFailures: run.cases.reduce((sum, item) => sum + item.formatFailures, 0),
    clarificationTurnsTotal: clarificationTotal,
    clarificationTurnsAvg: total === 0 ? 0 : clarificationTotal / total,
    totalDurationMs: durationTotal,
    avgDurationMs: total === 0 ? 0 : durationTotal / total,
    runDurationMs: run.durationMs,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    usage,
    usageKnownCases: usageKnown.length,
    configIdentity: run.cases[0]?.configIdentity ?? {},
  };
}

function failureKey(caseId: string, assertionId: string): string {
  return `${caseId}::${assertionId}`;
}

/** 重试口径判定矩阵：退化要求 B 全败（flaky→fail 视为不稳定固化，计退化）。 */
export function classifyFlip(a: LoadedCaseOutcome, b: LoadedCaseOutcome): CaseFlip {
  if (a === 'pass' && b === 'pass') return 'still_passing';
  if (a === 'pass' && b === 'flaky') return 'destabilized';
  if (a === 'pass' && b === 'fail') return 'regressed';
  if (a === 'flaky' && b === 'pass') return 'stabilized';
  if (a === 'flaky' && b === 'flaky') return 'still_flaky';
  if (a === 'flaky' && b === 'fail') return 'regressed';
  if (a === 'fail' && b === 'pass') return 'improved';
  if (a === 'fail' && b === 'flaky') return 'improved';
  return 'still_failing';
}

/**
 * Aligns two loaded runs by case_id and computes flips. Throws when the runs
 * are not comparable (suite_id / suite_version / mode mismatch).
 */
export function compareRuns(a: LoadedRun, b: LoadedRun): CompareReport {
  const mismatches: string[] = [];
  if (a.suiteId !== b.suiteId) mismatches.push(`suite_id 不同（A=${a.suiteId}，B=${b.suiteId}）`);
  if (a.suiteVersion !== b.suiteVersion) mismatches.push(`suite_version 不同（A=${a.suiteVersion}，B=${b.suiteVersion}）`);
  if (a.mode !== b.mode) mismatches.push(`mode 不同（A=${a.mode}，B=${b.mode}）`);
  if (mismatches.length > 0) {
    throw new Error(`两次运行不可比，拒绝对比：${mismatches.join('；')}`);
  }

  const aByCase = new Map(a.cases.map((item) => [item.caseId, item]));
  const bByCase = new Map(b.cases.map((item) => [item.caseId, item]));
  const onlyA = a.cases.filter((item) => !bByCase.has(item.caseId)).map((item) => item.caseId);
  const onlyB = b.cases.filter((item) => !aByCase.has(item.caseId)).map((item) => item.caseId);
  const alignedCaseIds = new Set(a.cases.filter((item) => bByCase.has(item.caseId)).map((item) => item.caseId));

  const caseFlips: CaseFlipRecord[] = [];
  const counts: Record<CaseFlip, number> = {
    improved: 0,
    regressed: 0,
    still_passing: 0,
    still_failing: 0,
    destabilized: 0,
    stabilized: 0,
    still_flaky: 0,
  };
  for (const aCase of a.cases) {
    const bCase = bByCase.get(aCase.caseId);
    if (!bCase) continue;
    // 重试口径判定矩阵（A 行 → B 列）。退化要求 B 为持续失败；
    // flaky 相关档位为非阻塞提示，显式列出但不计为退化/改善。
    const flip: CaseFlip = classifyFlip(aCase.outcome, bCase.outcome);
    counts[flip] += 1;
    caseFlips.push({
      caseId: aCase.caseId,
      title: aCase.title,
      flip,
      aPassed: aCase.passed,
      bPassed: bCase.passed,
      aOutcome: aCase.outcome,
      bOutcome: bCase.outcome,
      aRounds: aCase.rounds,
      bRounds: bCase.rounds,
      aError: aCase.error,
      bError: bCase.error,
    });
  }

  // Assertion-level flips from the recorded failure lists (failures only are
  // persisted in result.jsonl; pass→pass assertions are not observable).
  const aFailures = new Map<string, { record: AssertionFailureRecord; blocking: boolean }>();
  for (const item of a.cases) {
    if (!alignedCaseIds.has(item.caseId)) continue;
    for (const failure of item.blockingFailures) aFailures.set(failureKey(item.caseId, failure.assertionId), { record: failure, blocking: true });
    for (const failure of item.nonBlockingFailures) aFailures.set(failureKey(item.caseId, failure.assertionId), { record: failure, blocking: false });
  }
  const bFailures = new Map<string, { record: AssertionFailureRecord; blocking: boolean }>();
  for (const item of b.cases) {
    if (!alignedCaseIds.has(item.caseId)) continue;
    for (const failure of item.blockingFailures) bFailures.set(failureKey(item.caseId, failure.assertionId), { record: failure, blocking: true });
    for (const failure of item.nonBlockingFailures) bFailures.set(failureKey(item.caseId, failure.assertionId), { record: failure, blocking: false });
  }
  const assertionFlips: AssertionFlipRecord[] = [];
  for (const [key, aEntry] of aFailures) {
    const [caseId, assertionId] = key.split('::');
    const bEntry = bFailures.get(key);
    assertionFlips.push({
      caseId,
      assertionId,
      type: aEntry.record.type,
      blocking: aEntry.blocking,
      direction: bEntry ? 'persistent' : 'fixed',
      aDetail: aEntry.record.detail,
      bDetail: bEntry?.record.detail ?? null,
    });
  }
  for (const [key, bEntry] of bFailures) {
    if (aFailures.has(key)) continue;
    const [caseId, assertionId] = key.split('::');
    assertionFlips.push({
      caseId,
      assertionId,
      type: bEntry.record.type,
      blocking: bEntry.blocking,
      direction: 'new',
      aDetail: null,
      bDetail: bEntry.record.detail,
    });
  }

  return {
    schemaVersion: 1,
    suiteId: a.suiteId,
    suiteVersion: a.suiteVersion,
    mode: a.mode,
    a: summarize(a),
    b: summarize(b),
    counts,
    caseFlips,
    assertionFlips,
    unmatched: { onlyA, onlyB },
  };
}

/* ------------------------------------------------------------- rendering */

export function renderCompareJson(report: CompareReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

function percent(part: number, whole: number): string {
  if (whole === 0) return '—';
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatUsage(summary: RunSummary): string {
  if (!summary.usage) return `未知（${summary.usageKnownCases}/${summary.cases} 个 case 取得 usage）`;
  return `输入 ${summary.usage.inputTokens} / 输出 ${summary.usage.outputTokens} / 合计 ${summary.usage.totalTokens} tokens`;
}

function formatIdentity(identity: Record<string, string>): string {
  const entries = Object.entries(identity);
  if (entries.length === 0) return '未知';
  return entries.map(([key, value]) => `${key}=${value || '未知'}`).join('，');
}

const ASSERTION_DIRECTION_LABELS: Record<AssertionFlipDirection, string> = {
  fixed: '已修复（A 失败 → B 通过）',
  new: '新增失败（A 通过 → B 失败）',
  persistent: '持续失败（A、B 均失败）',
};

function outcomeLabel(outcome: LoadedCaseOutcome): string {
  return outcome === 'pass' ? '通过' : outcome === 'flaky' ? '不稳定' : '失败';
}

export function renderCompareMarkdown(report: CompareReport): string {
  const { a, b, counts } = report;
  const lines: string[] = [];
  lines.push(`# 对比报告 — ${report.suiteId} v${report.suiteVersion}（${report.mode}）`);
  lines.push('');
  lines.push(`- A：开始 ${a.startedAt || '未知'}，运行耗时 ${a.runDurationMs} ms`);
  lines.push(`- B：开始 ${b.startedAt || '未知'}，运行耗时 ${b.runDurationMs} ms`);
  lines.push(`- 对齐 case 数：${report.caseFlips.length}（仅 A：${report.unmatched.onlyA.length}，仅 B：${report.unmatched.onlyB.length}）`);
  lines.push('');
  lines.push('## 结论概览');
  lines.push('');
  lines.push(`- 每 case 轮数：A ${a.rounds} / B ${b.rounds}（重试口径；1 = 单轮 1.2a 口径）`);
  lines.push(`- 终态通过率（全过）：A ${a.passed}/${a.cases}（${percent(a.passed, a.cases)}） → B ${b.passed}/${b.cases}（${percent(b.passed, b.cases)}）`);
  lines.push(`- 不稳定（flaky，不计入 blocking fail）：A ${a.flaky} → B ${b.flaky}`);
  lines.push(
    `- 改善 ${counts.improved} / 退化 ${counts.regressed} / 持续通过 ${counts.still_passing} / 持续失败 ${counts.still_failing}` +
      ` / 转不稳定 ${counts.destabilized} / 不稳定转通过 ${counts.stabilized} / 持续不稳定 ${counts.still_flaky}`,
  );
  lines.push('');
  lines.push('## 退化');
  lines.push('');
  const regressed = report.caseFlips.filter((item) => item.flip === 'regressed');
  if (regressed.length === 0) {
    lines.push('- 无退化。');
  } else {
    for (const item of regressed) {
      const note = item.bError ? `（B 执行失败：${item.bError}）` : '';
      const aNote = item.aOutcome === 'flaky' ? '（A 不稳定，固化为持续失败）' : '';
      lines.push(`- ❌ ${item.caseId} ${item.title}：A ${outcomeLabel(item.aOutcome)} → B 失败${aNote}${note}`);
    }
  }
  lines.push('');
  lines.push('## 改善');
  lines.push('');
  const improved = report.caseFlips.filter((item) => item.flip === 'improved');
  if (improved.length === 0) {
    lines.push('- 无改善。');
  } else {
    for (const item of improved) {
      const bNote = item.bOutcome === 'flaky' ? '（B 仍不稳定，需继续关注）' : '';
      lines.push(`- ✅ ${item.caseId} ${item.title}：A 失败 → B ${outcomeLabel(item.bOutcome)}${bNote}`);
    }
  }
  lines.push('');
  lines.push('## 不稳定（flaky，非阻塞提示）');
  lines.push('');
  const unstable = report.caseFlips.filter((item) =>
    item.flip === 'destabilized' || item.flip === 'stabilized' || item.flip === 'still_flaky',
  );
  if (unstable.length === 0) {
    lines.push('- 无不稳定变化。');
  } else {
    for (const item of unstable) {
      lines.push(`- ⚠️ ${item.caseId} ${item.title}：${CASE_FLIP_LABELS[item.flip]}（A ${outcomeLabel(item.aOutcome)} → B ${outcomeLabel(item.bOutcome)}）`);
    }
  }
  lines.push('');
  lines.push('## 持平');
  lines.push('');
  const stillPassing = report.caseFlips.filter((item) => item.flip === 'still_passing');
  const stillFailing = report.caseFlips.filter((item) => item.flip === 'still_failing');
  lines.push(`- 持续通过（${stillPassing.length}）：${stillPassing.map((item) => item.caseId).join('、') || '无'}`);
  lines.push(`- 持续失败（${stillFailing.length}）：${stillFailing.map((item) => item.caseId).join('、') || '无'}`);
  lines.push('');
  lines.push('## 逐断言翻转明细（含非 blocking）');
  lines.push('');
  if (report.assertionFlips.length === 0) {
    lines.push('- 两侧均无断言失败记录，无可列翻转。');
  } else {
    lines.push('| case | 断言 | 类型 | blocking | 翻转方向 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const flip of report.assertionFlips) {
      lines.push(
        `| ${flip.caseId} | ${flip.assertionId} | ${flip.type} | ${flip.blocking ? '是' : '否'} | ${ASSERTION_DIRECTION_LABELS[flip.direction]} |`,
      );
    }
  }
  lines.push('');
  lines.push('## 汇总指标前后对比');
  lines.push('');
  lines.push('| 指标 | A | B |');
  lines.push('| --- | --- | --- |');
  lines.push(`| 终态通过率（全过） | ${a.passed}/${a.cases}（${percent(a.passed, a.cases)}） | ${b.passed}/${b.cases}（${percent(b.passed, b.cases)}） |`);
  lines.push(`| 不稳定 flaky | ${a.flaky} | ${b.flaky} |`);
  lines.push(`| 每 case 轮数 | ${a.rounds} | ${b.rounds} |`);
  lines.push(`| 证据校验失败计数 | ${a.evidenceBindingViolations} | ${b.evidenceBindingViolations} |`);
  lines.push(`| 格式失败计数 | ${a.formatFailures} | ${b.formatFailures} |`);
  lines.push(`| 平均追问轮数 | ${round1(a.clarificationTurnsAvg)}（共 ${a.clarificationTurnsTotal}） | ${round1(b.clarificationTurnsAvg)}（共 ${b.clarificationTurnsTotal}） |`);
  lines.push(`| 平均耗时 ms | ${round1(a.avgDurationMs)} | ${round1(b.avgDurationMs)} |`);
  lines.push(`| 总耗时 ms | ${a.totalDurationMs} | ${b.totalDurationMs} |`);
  lines.push(`| usage 合计 | ${formatUsage(a)} | ${formatUsage(b)} |`);
  lines.push('');
  lines.push('## 配置身份');
  lines.push('');
  lines.push(`- A：${formatIdentity(a.configIdentity)}`);
  lines.push(`- B：${formatIdentity(b.configIdentity)}`);
  if (report.unmatched.onlyA.length > 0 || report.unmatched.onlyB.length > 0) {
    lines.push('');
    lines.push('## 未对齐 case（不参与翻转统计）');
    lines.push('');
    if (report.unmatched.onlyA.length > 0) lines.push(`- 仅 A 存在：${report.unmatched.onlyA.join('、')}`);
    if (report.unmatched.onlyB.length > 0) lines.push(`- 仅 B 存在：${report.unmatched.onlyB.join('、')}`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('小样本结果仅代表该测试集，不宣称总体准确率。');
  lines.push('');
  return `${lines.join('\n')}\n`;
}
