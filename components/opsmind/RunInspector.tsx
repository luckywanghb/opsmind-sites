'use client';

import Link from 'next/link';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileText,
  Flag,
  GitBranch,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import type {
  UiApiError,
  UiDecision,
  UiEvidence,
  UiRunConfiguration,
  UiRunDetail,
  UiTraceEntry,
  UiUnderstanding,
} from '@/lib/ui-api';
import { cn } from '@/lib/utils';

type InspectorError = UiApiError | Error | null;

interface RunInspectorProps {
  run: UiRunDetail | null;
  loading: boolean;
  error: InspectorError;
  onRetry: () => void;
  onClose?: () => void;
  className?: string;
}

const taskLabels: Record<string, string> = {
  REQUEST_UNDERSTANDING: '请求理解',
  ACTION_DECISION: '动作决策',
  TOOL_SELECTION: '工具选择',
  TOOL_RESULT_REVIEW: '工具结果复核',
  CLARIFICATION: '澄清问题',
  RESPONSE_GENERATION: '结果与回复',
  HANDOFF_GENERATION: '交接材料生成',
  SOP_STEP_DECISION: '排查步骤决策',
};

const nodeLabels: Record<string, string> = {
  select_tool: '工具选择',
  execute_tool: '工具执行',
  'execute_tool:read': '读取工具',
  close_conversation: '结束会话',
};

const statusLabels: Record<string, string> = {
  completed: '已完成',
  failed: '失败',
  blocked: '已拦截',
  STARTED: '运行中',
  SUCCEEDED: '已完成',
  FAILED: '失败',
  decision_ready: '已完成决策',
  waiting_user: '等待补充',
  transferred: '需人工处理',
  closed: '已关闭',
};

const intentLabels: Record<string, string> = {
  SYSTEM_OPERATION: '系统操作',
  BUSINESS_RULE: '业务规则',
  ACCESS_ISSUE: '访问权限',
  WORKFLOW_ISSUE: '流程问题',
  DATA_ISSUE: '数据问题',
  OTHER: '其他',
};

const requestTypeLabels: Record<string, string> = {
  HOW_TO: '操作指引',
  EXPLAIN: '原因解释',
  DIAGNOSE: '问题诊断',
  CHECK_STATUS: '状态查询',
  EXECUTE_CHANGE: '执行变更',
  CONTINUE_CASE: '继续处理',
  CONFIRM_RESOLVED: '确认解决',
  OTHER: '其他',
};

const actionLabels: Record<string, string> = {
  ASK_USER: '等待补充',
  SEARCH: '检索信息',
  REPLY: '生成回复',
  SOP_GUIDE: '分步排查',
  TRANSFER_HUMAN: '转人工',
  END_CONVERSATION: '结束会话',
};

function labelFor(value: string, labels: Record<string, string>): string {
  return labels[value] ?? value.replaceAll('_', ' ').toLowerCase();
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return '无法显示';
  }
}

function statusTone(status: string | null): 'success' | 'danger' | 'pending' {
  if (status === 'FAILED' || status === 'failed' || status === 'blocked') {
    return 'danger';
  }
  if (status === 'STARTED') return 'pending';
  return 'success';
}

function formatDateTime(value: string): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function InspectorStatus({
  status,
  loading,
}: {
  status: string | null;
  loading: boolean;
}) {
  const tone = statusTone(status);
  return (
    <span className={cn('opsmind-status', `opsmind-status--${tone}`)}>
      {loading ? (
        <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
      ) : tone === 'danger' ? (
        <AlertCircle className="size-3" aria-hidden="true" />
      ) : tone === 'pending' ? (
        <Clock3 className="size-3" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="size-3" aria-hidden="true" />
      )}
      {loading ? '刷新中' : (statusLabels[status ?? ''] ?? '结果已返回')}
    </span>
  );
}

function TraceSection({ trace }: { trace: UiTraceEntry[] }) {
  return (
    <details
      className="opsmind-inspector__section opsmind-inspector__details"
      open
    >
      <summary
        className="opsmind-inspector__section-summary"
        aria-labelledby="trace-title"
      >
        <div className="opsmind-inspector__section-heading">
          <div>
            <p className="opsmind-inspector__kicker">EXECUTION</p>
            <h3 id="trace-title">执行节点</h3>
          </div>
          <div className="opsmind-inspector__section-meta">
            <span className="opsmind-inspector__count">{trace.length}</span>
            <ChevronDown
              className="opsmind-inspector__chevron size-4"
              aria-hidden="true"
            />
          </div>
        </div>
      </summary>
      <div className="opsmind-inspector__section-content">
        {trace.length === 0 ? (
          <div className="opsmind-inspector__empty-line">
            <Activity className="size-4" aria-hidden="true" />
            <span>本次运行没有可显示的执行节点。</span>
          </div>
        ) : (
          <ol className="opsmind-trace-list">
            {trace.map((entry, index) => {
              const tone = statusTone(entry.status);
              return (
                <li
                  className="opsmind-trace-item"
                  key={`${entry.node}-${index}`}
                >
                  <span
                    className={cn('opsmind-trace-item__marker', `is-${tone}`)}
                  >
                    {index + 1}
                  </span>
                  <div className="opsmind-trace-item__body">
                    <div className="opsmind-trace-item__title">
                      <strong>
                        {nodeLabels[entry.node] ??
                          taskLabels[entry.task] ??
                          entry.task}
                      </strong>
                      <span
                        className={cn(
                          'opsmind-trace-item__status',
                          `is-${tone}`,
                        )}
                      >
                        {statusLabels[entry.status] ?? entry.status}
                      </span>
                    </div>
                    <p>{entry.summary || '没有附加说明。'}</p>
                    <div className="opsmind-trace-item__meta">
                      <code>{entry.node}</code>
                      <span>{entry.profile.toLowerCase()}</span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </details>
  );
}

function UnderstandingSection({
  understanding,
}: {
  understanding: UiUnderstanding | null;
}) {
  if (!understanding) return null;
  const entities = Object.entries(understanding.entities);
  return (
    <details className="opsmind-inspector__section opsmind-inspector__details">
      <summary
        className="opsmind-inspector__section-summary"
        aria-labelledby="understanding-title"
      >
        <div className="opsmind-inspector__section-heading">
          <div>
            <p className="opsmind-inspector__kicker">INTERPRETATION</p>
            <h3 id="understanding-title">请求理解</h3>
          </div>
          <div className="opsmind-inspector__section-meta">
            <ShieldCheck
              className="opsmind-inspector__accent-icon size-4"
              aria-hidden="true"
            />
            <ChevronDown
              className="opsmind-inspector__chevron size-4"
              aria-hidden="true"
            />
          </div>
        </div>
      </summary>
      <div className="opsmind-inspector__section-content">
        <dl className="opsmind-detail-list">
          <div>
            <dt>主要意图</dt>
            <dd>{labelFor(understanding.primaryIntent, intentLabels)}</dd>
          </div>
          <div>
            <dt>请求类型</dt>
            <dd>{labelFor(understanding.requestType, requestTypeLabels)}</dd>
          </div>
          <div>
            <dt>风险信号</dt>
            <dd>
              {understanding.riskSignal === 'NONE'
                ? '未发现'
                : understanding.riskSignal}
            </dd>
          </div>
          {understanding.symptom && (
            <div className="opsmind-detail-list__wide">
              <dt>现象摘要</dt>
              <dd>{understanding.symptom}</dd>
            </div>
          )}
          {understanding.uncertainty && (
            <div className="opsmind-detail-list__wide">
              <dt>不确定项</dt>
              <dd>{understanding.uncertainty}</dd>
            </div>
          )}
          {entities.length > 0 && (
            <div className="opsmind-detail-list__wide">
              <dt>识别对象</dt>
              <dd className="opsmind-entity-list">
                {entities.map(([key, value]) => (
                  <span key={key}>
                    <b>{key}</b>
                    {formatValue(value)}
                  </span>
                ))}
              </dd>
            </div>
          )}
        </dl>
      </div>
    </details>
  );
}

function DecisionSection({ decision }: { decision: UiDecision | null }) {
  if (!decision) return null;
  return (
    <details className="opsmind-inspector__section opsmind-inspector__details">
      <summary
        className="opsmind-inspector__section-summary"
        aria-labelledby="decision-title"
      >
        <div className="opsmind-inspector__section-heading">
          <div>
            <p className="opsmind-inspector__kicker">NEXT ACTION</p>
            <h3 id="decision-title">动作决策</h3>
          </div>
          <div className="opsmind-inspector__section-meta">
            <GitBranch
              className="opsmind-inspector__accent-icon size-4"
              aria-hidden="true"
            />
            <ChevronDown
              className="opsmind-inspector__chevron size-4"
              aria-hidden="true"
            />
          </div>
        </div>
      </summary>
      <div className="opsmind-inspector__section-content">
        <div className="opsmind-decision-action">
          <span>下一步</span>
          <strong>{labelFor(decision.action, actionLabels)}</strong>
        </div>
        {decision.goal && (
          <div className="opsmind-detail-note">
            <span>目标</span>
            <p>{decision.goal}</p>
          </div>
        )}
        {decision.rationale && (
          <div className="opsmind-detail-note">
            <span>理由</span>
            <p>{decision.rationale}</p>
          </div>
        )}
      </div>
    </details>
  );
}

function ConfigurationSection({
  configuration,
}: {
  configuration: UiRunConfiguration | null;
}) {
  if (!configuration) return null;
  return (
    <details className="opsmind-inspector__section opsmind-inspector__details">
      <summary
        className="opsmind-inspector__section-summary"
        aria-labelledby="configuration-title"
      >
        <div className="opsmind-inspector__section-heading">
          <div>
            <p className="opsmind-inspector__kicker">CONFIGURATION</p>
            <h3 id="configuration-title">运行配置身份</h3>
          </div>
          <div className="opsmind-inspector__section-meta">
            <ShieldCheck
              className="opsmind-inspector__accent-icon size-4"
              aria-hidden="true"
            />
            <ChevronDown
              className="opsmind-inspector__chevron size-4"
              aria-hidden="true"
            />
          </div>
        </div>
      </summary>
      <div className="opsmind-inspector__section-content">
        <dl className="opsmind-detail-list">
          <div>
            <dt>运行类型</dt>
            <dd>{configuration.preview ? 'preview 试验' : '正常对话'}</dd>
          </div>
          {configuration.versionId && (
            <div>
              <dt>版本</dt>
              <dd>
                <code title={configuration.versionId}>
                  {configuration.versionId}
                </code>
              </dd>
            </div>
          )}
          {configuration.snapshotId && (
            <div>
              <dt>Snapshot</dt>
              <dd>
                <code title={configuration.snapshotId}>
                  {configuration.snapshotId}
                </code>
              </dd>
            </div>
          )}
          {configuration.draftRevision !== null && (
            <div>
              <dt>草稿</dt>
              <dd>revision {configuration.draftRevision}</dd>
            </div>
          )}
        </dl>
      </div>
    </details>
  );
}

function EvidenceSection({ evidence }: { evidence: UiEvidence[] }) {
  return (
    <section
      className="opsmind-inspector__section"
      aria-labelledby="evidence-title"
    >
      <div className="opsmind-inspector__section-heading">
        <div>
          <p className="opsmind-inspector__kicker">GROUNDED SOURCES</p>
          <h3 id="evidence-title">引用证据</h3>
        </div>
        <span className="opsmind-inspector__count">{evidence.length}</span>
      </div>
      {evidence.length === 0 ? (
        <div className="opsmind-inspector__empty-line">
          <FileText className="size-4" aria-hidden="true" />
          <span>本次回复没有返回可展示的证据。</span>
        </div>
      ) : (
        <div className="opsmind-evidence-list">
          {evidence.map((item, index) => {
            const keyFields = Object.entries(item.keyFields);
            return (
              <details
                className="opsmind-evidence"
                key={`${item.evidenceId ?? item.source}-${index}`}
              >
                <summary>
                  <span className="opsmind-evidence__index">
                    {item.evidenceId ?? `E${index + 1}`}
                  </span>
                  <span className="opsmind-evidence__summary">
                    <strong>{item.source}</strong>
                    <span>{item.summary}</span>
                  </span>
                  <ChevronDown className="size-4" aria-hidden="true" />
                </summary>
                {keyFields.length > 0 && (
                  <dl className="opsmind-evidence__fields">
                    {keyFields.map(([key, value]) => (
                      <div key={key}>
                        <dt>{key}</dt>
                        <dd>{formatValue(value)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <p className="opsmind-evidence__timestamp">
                  记录时间 · {formatDateTime(item.timestamp)}
                </p>
              </details>
            );
          })}
        </div>
      )}
    </section>
  );
}

function InspectorBody({
  run,
  loading,
  error,
  onRetry,
}: Omit<RunInspectorProps, 'className' | 'onClose'>) {
  return (
    <div className="opsmind-inspector__body">
      {error && (
        <div className="opsmind-inline-error" role="alert">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <div>
            <strong>运行详情暂不可用</strong>
            <p>{error.message}</p>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RotateCcw aria-hidden="true" />
              重试
            </Button>
          </div>
        </div>
      )}

      {!run && loading && !error && (
        <div className="opsmind-inspector__blank" aria-live="polite">
          <span className="opsmind-inspector__blank-mark">
            <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />
          </span>
          <strong>正在加载运行详情</strong>
          <p>正在读取这条回复对应的持久化运行记录。</p>
        </div>
      )}

      {!run && !loading && !error && (
        <div className="opsmind-inspector__blank">
          <span className="opsmind-inspector__blank-mark">
            <Activity className="size-5" aria-hidden="true" />
          </span>
          <strong>选择一条回复</strong>
          <p>查看该轮请求的执行节点、决策与引用证据。</p>
        </div>
      )}

      {run && (
        <>
          <div className="opsmind-run-summary">
            <div className="opsmind-run-summary__topline">
              <InspectorStatus status={run.lifecycleStatus} loading={loading} />
              {run.durationMs !== null && (
                <span className="opsmind-run-summary__duration">
                  {Math.round(run.durationMs)} ms
                </span>
              )}
            </div>
            <div className="opsmind-run-summary__ids">
              <code title={run.runId}>{run.runId}</code>
              {run.requestId && (
                <span title={run.requestId}>Request ID · {run.requestId}</span>
              )}
            </div>
            <Link
              href={`/settings?tab=feedback&run_id=${encodeURIComponent(run.runId)}`}
              className="opsmind-feedback-link"
            >
              <Flag className="size-3.5" aria-hidden="true" />
              标记为改进样本
            </Link>
          </div>
          {!run.recognized && (
            <p className="opsmind-inspector__contract-note">
              运行接口返回了未识别字段，当前仅展示已知的运行信息。
            </p>
          )}
          {run.handoff?.required && (
            <section className="opsmind-handoff" aria-label="交接材料">
              <span>
                {run.handoff.document
                  ? '已生成交接材料（未提交外部渠道）'
                  : '需要人工继续处理'}
              </span>
              {run.handoff.summary && <p>{run.handoff.summary}</p>}
            </section>
          )}
          <EvidenceSection evidence={run.evidence} />
          <TraceSection trace={run.trace} />
          <UnderstandingSection understanding={run.understanding} />
          <DecisionSection decision={run.decision} />
          <ConfigurationSection configuration={run.configuration} />
        </>
      )}
    </div>
  );
}

export function RunInspector({
  run,
  loading,
  error,
  onRetry,
  onClose,
  className,
}: RunInspectorProps) {
  return (
    <aside className={cn('opsmind-inspector', className)} aria-label="运行详情">
      <div className="opsmind-inspector__header">
        <div>
          <p className="opsmind-inspector__kicker">RUN INSPECTOR</p>
          <h2>运行详情</h2>
        </div>
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="关闭运行详情"
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
      <InspectorBody
        run={run}
        loading={loading}
        error={error}
        onRetry={onRetry}
      />
    </aside>
  );
}
