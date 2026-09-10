/**
 * Report rendering for regression runs: machine-readable result.jsonl plus a
 * compact Chinese markdown report (pass rate, evidence binding, spot flags,
 * format failures, clarification rounds, durations, failure-cause
 * distribution, and token usage/cost — "未知" whenever the provider did not
 * report usage).
 */

import type { ModelUsage } from '../agent/model';
import type { CaseRunResult, SuiteRunResult } from './runner';

function hasCompleteUsage(usage: ModelUsage | null): usage is { inputTokens: number; outputTokens: number; totalTokens: number } {
  return (
    usage !== null &&
    typeof usage.inputTokens === 'number' &&
    Number.isFinite(usage.inputTokens) &&
    typeof usage.outputTokens === 'number' &&
    Number.isFinite(usage.outputTokens) &&
    typeof usage.totalTokens === 'number' &&
    Number.isFinite(usage.totalTokens)
  );
}

function usageOrNull(usage: ModelUsage | null): Record<string, unknown> {
  if (!hasCompleteUsage(usage)) return { input_tokens: null, output_tokens: null, total_tokens: null, available: false };
  return {
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    total_tokens: usage.totalTokens,
    available: true,
  };
}

export function caseResultLine(result: CaseRunResult): Record<string, unknown> {
  return {
    case_id: result.caseId,
    title: result.title,
    origin: result.origin,
    expected_behavior: result.expectedBehavior,
    passed: result.passed,
    error: result.error,
    blocking_failures: result.evaluation.blocking
      .filter((outcome) => !outcome.passed)
      .map((outcome) => ({ assertion_id: outcome.assertionId, type: outcome.type, detail: outcome.detail })),
    non_blocking_failures: result.evaluation.nonBlocking
      .filter((outcome) => !outcome.passed)
      .map((outcome) => ({ assertion_id: outcome.assertionId, type: outcome.type, detail: outcome.detail })),
    checks: {
      evidence_binding_violations: result.checks.evidenceBindingViolations,
      unfounded_claim_flags: result.checks.unfoundedClaimFlags,
      format_failures: result.checks.formatFailures,
      clarification_turns: result.checks.clarificationTurns,
    },
    turns: result.turns.map((turn) => ({
      turn_index: turn.turnIndex,
      run_id: turn.runId,
      thread_id: turn.threadId,
      lifecycle_status: turn.lifecycleStatus,
      agent_terminal_status: turn.agentTerminalStatus,
      primary_intent: turn.primaryIntent,
      request_type: turn.requestType,
      risk_signal: turn.riskSignal,
      final_action: turn.finalAction,
      handoff_required: turn.handoffRequired,
      executed_tools: turn.executedTools,
      evidence_sources: turn.evidence.map((item) => item.source),
      duration_ms: turn.durationMs,
      error_code: turn.errorCode,
      invocations: turn.invocations,
    })),
    usage: usageOrNull(result.usage),
    invocations: result.invocations,
    total_duration_ms: result.totalDurationMs,
    config_identity: result.configIdentity,
  };
}

export function renderJsonl(result: SuiteRunResult): string {
  const header = {
    record: 'suite',
    suite_id: result.suiteId,
    suite_version: result.suiteVersion,
    mode: result.mode,
    started_at: result.startedAt,
    finished_at: result.finishedAt,
    duration_ms: result.durationMs,
  };
  const lines = [JSON.stringify(header)];
  for (const caseResult of result.cases) {
    lines.push(JSON.stringify({ record: 'case', ...caseResultLine(caseResult) }));
  }
  return `${lines.join('\n')}\n`;
}

function percent(part: number, whole: number): string {
  if (whole === 0) return '—';
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

function formatUsage(usage: ModelUsage | null): string {
  if (!hasCompleteUsage(usage)) return '未知（provider 未返回完整 usage）';
  return `输入 ${usage.inputTokens} / 输出 ${usage.outputTokens} / 合计 ${usage.totalTokens} tokens`;
}

export function renderMarkdown(result: SuiteRunResult): string {
  const total = result.cases.length;
  const passed = result.cases.filter((item) => item.passed).length;
  const blockingFailures = result.cases.flatMap((item) =>
    item.evaluation.blocking.filter((outcome) => !outcome.passed).map((outcome) => ({ caseId: item.caseId, outcome })),
  );
  const bindingViolations = result.cases.flatMap((item) =>
    item.checks.evidenceBindingViolations.map((violation) => `${item.caseId}: ${violation}`),
  );
  const spotFlags = result.cases.flatMap((item) =>
    item.checks.unfoundedClaimFlags.map((flag) => `${item.caseId}: ${flag}`),
  );
  const formatFailures = result.cases.flatMap((item) =>
    item.checks.formatFailures.map((failure) => `${item.caseId}: ${failure}`),
  );
  const totalTurns = result.cases.reduce((sum, item) => sum + item.turns.length, 0);
  const clarificationTurns = result.cases.reduce((sum, item) => sum + item.checks.clarificationTurns, 0);
  const usageKnownCases = result.cases.filter((item) => hasCompleteUsage(item.usage)).length;
  const totalUsage = usageKnownCases === total && total > 0
    ? result.cases.reduce<ModelUsage>(
        (acc, item) => ({
          inputTokens: acc.inputTokens! + item.usage!.inputTokens!,
          outputTokens: acc.outputTokens! + item.usage!.outputTokens!,
          totalTokens: acc.totalTokens! + item.usage!.totalTokens!,
        }),
        { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      )
    : null;

  const failureDistribution = new Map<string, number>();
  const addFailure = (kind: string): void => {
    failureDistribution.set(kind, (failureDistribution.get(kind) ?? 0) + 1);
  };
  let executionFailureCases = 0;
  let ruleCheckIssues = 0;
  for (const { outcome } of blockingFailures) {
    addFailure(outcome.type);
  }
  for (const item of result.cases) {
    const failedTurn = item.turns.find((turn) => turn.lifecycleStatus !== 'SUCCEEDED');
    if (item.error !== null || item.turns.length === 0 || failedTurn) {
      executionFailureCases += 1;
      addFailure(failedTurn?.errorCode ? `execution_error (${failedTurn.errorCode})` : 'execution_error');
    }
    ruleCheckIssues += item.checks.evidenceBindingViolations.length + item.checks.formatFailures.length;
    for (const _violation of item.checks.evidenceBindingViolations) addFailure('evidence_binding_violation');
    for (const _failure of item.checks.formatFailures) addFailure('format_failure');
  }

  const identity = result.cases[0]?.configIdentity ?? {};

  const lines: string[] = [];
  lines.push(`# 回归报告 — ${result.suiteId} v${result.suiteVersion}`);
  lines.push('');
  lines.push(`- 模式：${result.mode}`);
  lines.push(`- 开始：${result.startedAt}，结束：${result.finishedAt}，总耗时：${result.durationMs} ms`);
  lines.push(`- 配置身份：config=${identity.configuration_version_id || '未知'} app=${identity.app_version || '未知'} build=${identity.build_sha || '未知'}`);
  lines.push('');
  lines.push('## 通过率');
  lines.push('');
  lines.push(`- blocking 通过：${passed}/${total}（${percent(passed, total)}）`);
  lines.push(`- blocking 断言失败：${blockingFailures.length} 条；执行失败：${executionFailureCases} 个 case；规则检查问题：${ruleCheckIssues} 条；非 blocking 失败仅记录不判死`);
  lines.push('');
  lines.push('| case | 结果 | 终态 | 追问轮 | 工具 | 耗时 ms | 说明 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const item of result.cases) {
    const lastTurnItem = item.turns[item.turns.length - 1];
    const terminal = lastTurnItem?.agentTerminalStatus ?? item.error ?? '未执行';
    const tools = item.turns.flatMap((turn) => turn.executedTools).join(', ') || '—';
    const failures = item.evaluation.blocking.filter((outcome) => !outcome.passed);
    const note = item.error
      ? `执行失败：${item.error}`
      : failures.length > 0
        ? failures.map((outcome) => `${outcome.type}: ${outcome.detail}`).join('；')
        : item.expectedBehavior ?? '';
    lines.push(
      `| ${item.caseId} | ${item.passed ? '✅' : '❌'} | ${terminal} | ${item.checks.clarificationTurns} | ${tools} | ${item.totalDurationMs} | ${note.replace(/\|/g, '/')} |`,
    );
  }
  lines.push('');
  lines.push('## 证据绑定校验');
  lines.push('');
  if (bindingViolations.length === 0) {
    lines.push('- 全部通过：生成计划中的证据引用均能在当次 run 证据中解析。');
  } else {
    for (const violation of bindingViolations) lines.push(`- ❌ ${violation}`);
  }
  lines.push('');
  lines.push('## 无根据断言抽查标记（供人工复核，不判死）');
  lines.push('');
  if (spotFlags.length === 0) {
    lines.push('- 无标记。');
  } else {
    for (const flag of spotFlags) lines.push(`- ⚠️ ${flag}`);
  }
  lines.push('');
  lines.push('## 格式与追问');
  lines.push('');
  lines.push(`- 格式失败率：${formatFailures.length}/${totalTurns} 轮（${percent(formatFailures.length, totalTurns)}）`);
  if (formatFailures.length > 0) for (const failure of formatFailures) lines.push(`  - ${failure}`);
  lines.push(`- 追问轮数：共 ${clarificationTurns} 轮 / ${totalTurns} 轮`);
  lines.push('');
  lines.push('## 失败原因分布（blocking、执行与规则检查）');
  lines.push('');
  if (failureDistribution.size === 0) {
    lines.push('- 无失败。');
  } else {
    for (const [type, count] of [...failureDistribution.entries()].sort((a, b) => b[1] - a[1])) {
      lines.push(`- ${type}: ${count}`);
    }
  }
  lines.push('');
  lines.push('## Usage / 成本');
  lines.push('');
  lines.push(`- 合计：${formatUsage(totalUsage)}`);
  lines.push(`- 覆盖率：${usageKnownCases}/${total} 个 case 取得 usage；取不到的按“未知”处理，成本不估算。`);
  lines.push('');
  return `${lines.join('\n')}\n`;
}
