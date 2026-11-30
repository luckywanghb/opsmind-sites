'use client';

/* oxlint-disable next/no-html-link-for-pages -- native anchors provide a reliable browser fallback for settings page transitions. */

import {
  ArrowLeft,
  BookOpenText,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  Code2,
  FilePlus2,
  Flag,
  FlaskConical,
  History,
  LoaderCircle,
  RotateCcw,
  Save,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  WandSparkles,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  applyConfigAction,
  createFeedback,
  getConfig,
  listFeedback,
  runConfigPreview,
  saveConfigDraft,
  updateFeedback,
} from '@/lib/config-client';
import { getRunDetail } from '@/lib/ui-api';
import {
  CONFIG_MODEL_PROFILES,
  CONFIG_MODEL_TASKS,
  DEEPSEEK_MODEL_IDS,
  FEEDBACK_CLASSIFICATIONS,
  type ConfigActionResponse,
  type ConfigDraft,
  type ConfigDraftContent,
  type ConfigDraftWriteRequest,
  type ConfigKnowledgeDocumentInput,
  type ConfigModelRoutes,
  type ConfigPreviewRequest,
  type ConfigPreviewResponse,
  type ConfigReadResponse,
  type ConfigVersionSummary,
  type FeedbackClassification,
  type FeedbackRecord,
} from '@/lib/config/contracts';
import { UiApiError } from '@/lib/ui-api';

import { MarkdownPreview } from './MarkdownPreview';
import {
  configRefreshBlockReason,
  failCompareRun,
  finishCompareRun,
  isConfigRevisionConflict,
  isConfigProfileEditable,
  isCurrentConfigRequest,
  rebaseDraftOntoLatest,
  shouldPreserveDraft,
  startCompareRun,
  type CompareRunState,
} from './state';

type SettingsSection =
  | 'knowledge'
  | 'prompts'
  | 'models'
  | 'experiments'
  | 'feedback';
type NoticeTone = 'success' | 'error' | 'info';
type PreviewSource = 'draft' | `version:${string}`;

interface Notice {
  tone: NoticeTone;
  text: string;
}

interface FeedbackFormState {
  runId: string;
  classification: FeedbackClassification;
  expectedResult: string;
  note: string;
}

interface FeedbackEditState extends FeedbackFormState {
  feedbackId: string;
}

interface ExperimentFeedbackContext {
  feedbackId: string;
  runId: string;
  inputMessage: string;
  expectedResult: string;
}

interface PreviewRunState {
  result: ConfigPreviewResponse;
  source: PreviewSource;
  input: string;
  sourceContext?: Record<string, unknown>;
}

interface ConfigConflictState {
  expectedRevision: number;
}

const sectionItems: readonly {
  id: SettingsSection;
  label: string;
  detail: string;
  icon: typeof BookOpenText;
}[] = [
  {
    id: 'knowledge',
    label: '知识内容',
    detail: '文档与安全预览',
    icon: BookOpenText,
  },
  { id: 'prompts', label: '业务 Prompt', detail: '节点指令草稿', icon: Code2 },
  {
    id: 'models',
    label: '模型路由',
    detail: 'DeepSeek 白名单',
    icon: Settings2,
  },
  {
    id: 'experiments',
    label: '配置试验',
    detail: '同输入版本比较',
    icon: FlaskConical,
  },
  { id: 'feedback', label: '改进样本', detail: 'Run 反馈与预期', icon: Flag },
];

function settingsSectionHref(section: SettingsSection): string {
  return `/settings?tab=${encodeURIComponent(section)}`;
}

const taskLabels: Record<string, string> = {
  REQUEST_UNDERSTANDING: '请求理解',
  ACTION_DECISION: '动作决策',
  TOOL_SELECTION: '工具选择',
  TOOL_RESULT_REVIEW: '工具结果复核',
  CLARIFICATION: '澄清问题',
  RESPONSE_GENERATION: '结果回复',
  HANDOFF_GENERATION: '交接材料生成',
  SOP_STEP_DECISION: '排查步骤决策',
};

const profileLabels: Record<string, string> = {
  CHEAP: '快速',
  STRONG: '增强',
  FALLBACK: '回退',
};

const classificationLabels: Record<FeedbackClassification, string> = {
  INCORRECT: '结论错误',
  INCOMPLETE: '信息不完整',
  UNSUPPORTED: '证据不支持',
  WRONG_TOOL: '工具选择错误',
  WRONG_ROUTING: '模型路由错误',
  OTHER: '其他问题',
};

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function cloneDraft(draft: ConfigDraft): ConfigDraft {
  return {
    revision: draft.revision,
    updatedAt: draft.updatedAt,
    knowledgeDocuments: draft.knowledgeDocuments.map((document) => ({
      ...document,
    })),
    prompts: { ...draft.prompts },
    routes: {
      CHEAP: { ...draft.routes.CHEAP },
      STRONG: { ...draft.routes.STRONG },
      FALLBACK: { ...draft.routes.FALLBACK },
    },
  };
}

function draftContent(draft: ConfigDraft): ConfigDraftContent {
  return {
    knowledgeDocuments: draft.knowledgeDocuments.map((document) => ({
      ...document,
    })),
    prompts: { ...draft.prompts },
    routes: {
      CHEAP: { ...draft.routes.CHEAP },
      STRONG: { ...draft.routes.STRONG },
      FALLBACK: { ...draft.routes.FALLBACK },
    },
  };
}

function draftFingerprint(draft: ConfigDraft): string {
  return JSON.stringify(draftContent(draft));
}

function draftRequest(draft: ConfigDraft): ConfigDraftWriteRequest {
  return {
    expectedRevision: draft.revision,
    ...draftContent(draft),
  };
}

function formatDateTime(value: string | null | undefined): string {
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

function sourceVersionId(source: PreviewSource): string | undefined {
  return source === 'draft' ? undefined : source.slice('version:'.length);
}

function sourceLabel(
  source: PreviewSource,
  versions: readonly ConfigVersionSummary[],
  draftRevision?: number,
): string {
  if (source === 'draft') {
    return draftRevision === undefined
      ? '当前草稿'
      : `提交草稿 · r${draftRevision}`;
  }
  const versionId = sourceVersionId(source);
  const version = versions.find((item) => item.versionId === versionId);
  return version ? `版本 ${version.versionId.slice(0, 12)}…` : '历史版本';
}

function replaySourceContext(
  sourceContext: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const result: Record<string, unknown> = {};
  if (
    typeof sourceContext.channel === 'string' &&
    sourceContext.channel.trim()
  ) {
    result.channel = sourceContext.channel;
  }
  if (
    typeof sourceContext.site_id === 'string' &&
    sourceContext.site_id.trim()
  ) {
    result.site_id = sourceContext.site_id;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function NoticeBanner({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <div
      className={`settings-notice settings-notice--${notice.tone}`}
      role={notice.tone === 'error' ? 'alert' : 'status'}
    >
      {notice.tone === 'error' ? (
        <CircleAlert aria-hidden="true" />
      ) : (
        <Check aria-hidden="true" />
      )}
      <span>{notice.text}</span>
    </div>
  );
}

function ConfigConflictBanner({
  expectedRevision,
  recovering,
  onRebase,
  onDiscard,
}: {
  expectedRevision: number;
  recovering: boolean;
  onRebase: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="settings-conflict-banner" role="alert">
      <CircleAlert aria-hidden="true" />
      <div>
        <strong>服务端配置已更新，保存被拒绝</strong>
        <p>
          本次提交使用 revision {expectedRevision}
          ，页面中的本地内容仍保留。请选择如何取得最新基线后再保存，页面不会自动覆盖其他人的修改。
        </p>
        <div className="settings-conflict-banner__actions">
          <Button
            type="button"
            size="sm"
            onClick={onRebase}
            disabled={recovering}
          >
            {recovering ? (
              <LoaderCircle className="animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw aria-hidden="true" />
            )}
            保留本地内容并载入最新 revision
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDiscard}
            disabled={recovering}
          >
            放弃本地修改并重新载入
          </Button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="settings-field">
      <span className="settings-field__label">{label}</span>
      {hint && <span className="settings-field__hint">{hint}</span>}
      {children}
    </label>
  );
}

function SectionHeading({
  kicker,
  title,
  description,
  action,
}: {
  kicker: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="settings-section-heading">
      <div>
        <p className="settings-kicker">{kicker}</p>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

function KnowledgeEditor({
  draft,
  selectedIndex,
  disabled,
  onSelect,
  onChange,
  onAdd,
  onRemove,
}: {
  draft: ConfigDraft;
  selectedIndex: number;
  disabled: boolean;
  onSelect: (index: number) => void;
  onChange: (
    index: number,
    field: keyof ConfigKnowledgeDocumentInput,
    value: string,
  ) => void;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const document = draft.knowledgeDocuments[selectedIndex] ?? null;
  return (
    <div className="settings-editor-layout">
      <aside className="settings-list-pane" aria-label="知识文档列表">
        <div className="settings-list-pane__header">
          <div>
            <span className="settings-list-pane__eyebrow">DOCUMENTS</span>
            <strong>{draft.knowledgeDocuments.length} 个文档</strong>
          </div>
          <button
            type="button"
            className="settings-icon-button"
            onClick={onAdd}
            aria-label="新增知识文档"
            disabled={disabled}
          >
            <FilePlus2 aria-hidden="true" />
          </button>
        </div>
        <div className="settings-document-list">
          {draft.knowledgeDocuments.map((item, index) => (
            <button
              type="button"
              className={`settings-document-item ${index === selectedIndex ? 'is-selected' : ''}`}
              key={item.documentId ?? `new-${index}`}
              onClick={() => onSelect(index)}
              disabled={disabled}
            >
              <BookOpenText aria-hidden="true" />
              <span>
                <strong>{item.title || '未命名文档'}</strong>
                <small>
                  {item.systemId || '未设置系统'} ·{' '}
                  {item.version || '未设置版本'}
                </small>
              </span>
              <ChevronRight aria-hidden="true" />
            </button>
          ))}
          {draft.knowledgeDocuments.length === 0 && (
            <p className="settings-empty-copy">
              还没有文档。新增后可编辑知识正文。
            </p>
          )}
        </div>
      </aside>

      {document ? (
        <div className="settings-editor-pane">
          <div className="settings-editor-pane__topline">
            <div>
              <span className="settings-list-pane__eyebrow">
                EDITING DOCUMENT
              </span>
              <strong>
                {document.documentId ? document.documentId : '新建文档'}
              </strong>
            </div>
            <button
              type="button"
              className="settings-text-button settings-text-button--danger"
              onClick={onRemove}
              disabled={disabled}
            >
              <Trash2 aria-hidden="true" />
              移除文档
            </button>
          </div>
          <div className="settings-form-grid settings-form-grid--four">
            <Field label="标题">
              <input
                className="settings-input"
                value={document.title}
                onChange={(event) =>
                  onChange(selectedIndex, 'title', event.target.value)
                }
                disabled={disabled}
              />
            </Field>
            <Field label="系统 ID">
              <input
                className="settings-input"
                value={document.systemId}
                onChange={(event) =>
                  onChange(selectedIndex, 'systemId', event.target.value)
                }
                disabled={disabled}
              />
            </Field>
            <Field label="文档类型">
              <input
                className="settings-input"
                value={document.documentType}
                onChange={(event) =>
                  onChange(selectedIndex, 'documentType', event.target.value)
                }
                disabled={disabled}
              />
            </Field>
            <Field label="内容版本">
              <input
                className="settings-input"
                value={document.version}
                onChange={(event) =>
                  onChange(selectedIndex, 'version', event.target.value)
                }
                disabled={disabled}
              />
            </Field>
          </div>
          <div className="settings-form-grid settings-form-grid--two">
            <Field label="状态" hint="Retired 文档不会作为活跃知识来源。">
              <select
                className="settings-input settings-select"
                value={document.status ?? 'ACTIVE'}
                onChange={(event) =>
                  onChange(selectedIndex, 'status', event.target.value)
                }
                disabled={disabled}
              >
                <option value="ACTIVE">ACTIVE · 活跃</option>
                <option value="RETIRED">RETIRED · 已停用</option>
              </select>
            </Field>
            <Field
              label="格式边界"
              hint="支持纯文本与有限 Markdown，预览不会执行 HTML。"
            >
              <div className="settings-readonly-field">
                <ShieldCheck aria-hidden="true" /> 安全文本渲染
              </div>
            </Field>
          </div>
          <div className="settings-editor-split">
            <Field
              label="知识正文"
              hint="修改后保存草稿，发布后对后续运行生效。"
            >
              <Textarea
                className="settings-textarea settings-textarea--document"
                value={document.content}
                onChange={(event) =>
                  onChange(selectedIndex, 'content', event.target.value)
                }
                rows={18}
                disabled={disabled}
              />
            </Field>
            <div className="settings-preview-block">
              <div className="settings-preview-block__header">
                <span className="settings-field__label">安全预览</span>
                <span className="settings-preview-badge">
                  <ShieldCheck aria-hidden="true" /> HTML 已禁用
                </span>
              </div>
              <div className="settings-preview-surface">
                <MarkdownPreview content={document.content} />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="settings-editor-pane settings-empty-state">
          <BookOpenText aria-hidden="true" />
          <strong>选择一个文档开始编辑</strong>
          <p>知识文档的字段和内容都属于当前草稿，发布后对后续运行生效。</p>
        </div>
      )}
    </div>
  );
}

function PromptEditor({
  draft,
  selectedTask,
  disabled,
  onSelectTask,
  onChange,
}: {
  draft: ConfigDraft;
  selectedTask: (typeof CONFIG_MODEL_TASKS)[number];
  disabled: boolean;
  onSelectTask: (task: (typeof CONFIG_MODEL_TASKS)[number]) => void;
  onChange: (task: (typeof CONFIG_MODEL_TASKS)[number], value: string) => void;
}) {
  return (
    <div className="settings-editor-layout">
      <aside className="settings-list-pane" aria-label="模型节点列表">
        <div className="settings-list-pane__header">
          <div>
            <span className="settings-list-pane__eyebrow">MODEL TASKS</span>
            <strong>{CONFIG_MODEL_TASKS.length} 个节点</strong>
          </div>
          <span className="settings-lock-mark">
            <ShieldCheck aria-hidden="true" />
          </span>
        </div>
        <div className="settings-document-list">
          {CONFIG_MODEL_TASKS.map((task) => (
            <button
              type="button"
              className={`settings-document-item ${task === selectedTask ? 'is-selected' : ''}`}
              key={task}
              onClick={() => onSelectTask(task)}
              disabled={disabled}
            >
              <Code2 aria-hidden="true" />
              <span>
                <strong>{taskLabels[task] ?? task}</strong>
                <small>{task}</small>
              </span>
              <ChevronRight aria-hidden="true" />
            </button>
          ))}
        </div>
      </aside>
      <div className="settings-editor-pane settings-prompt-editor">
        <div className="settings-editor-pane__topline">
          <div>
            <span className="settings-list-pane__eyebrow">
              BUSINESS INSTRUCTION
            </span>
            <strong>{taskLabels[selectedTask] ?? selectedTask}</strong>
          </div>
          <span className="settings-schema-lock">
            <ShieldCheck aria-hidden="true" /> Schema 固定
          </span>
        </div>
        <div className="settings-prompt-meta">
          <span>{selectedTask}</span>
          <span>只编辑业务指令</span>
        </div>
        <Field
          label="Prompt 草稿"
          hint="Schema、枚举、工具白名单与 grounding 规则由系统固定，不能从此处修改。"
        >
          <Textarea
            className="settings-textarea settings-textarea--prompt"
            value={draft.prompts[selectedTask]}
            onChange={(event) => onChange(selectedTask, event.target.value)}
            rows={22}
            disabled={disabled}
          />
        </Field>
        <div className="settings-contract-note">
          <ShieldCheck aria-hidden="true" />
          <div>
            <strong>运行合同保持不变</strong>
            <p>
              普通运行会使用当前已发布配置；保存草稿不会立即影响运行，发布后才对后续请求生效。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function ModelsEditor({
  draft,
  allowedModels,
  disabled,
  onModelChange,
}: {
  draft: ConfigDraft;
  allowedModels: readonly string[];
  disabled: boolean;
  onModelChange: (
    profile: (typeof CONFIG_MODEL_PROFILES)[number],
    model: (typeof DEEPSEEK_MODEL_IDS)[number],
  ) => void;
}) {
  return (
    <div className="settings-model-layout">
      <div className="settings-model-intro">
        <div className="settings-model-intro__icon">
          <Sparkles aria-hidden="true" />
        </div>
        <div>
          <p className="settings-kicker">ALLOWLISTED ROUTING</p>
          <h3>仅配置白名单内的 DeepSeek 模型</h3>
          <p>
            服务端凭据和 provider URL 不进入页面。每个 profile
            只允许选择服务端已登记的模型 ID。
          </p>
        </div>
      </div>
      <div className="settings-route-list">
        {CONFIG_MODEL_PROFILES.map((profile) => {
          const route = draft.routes[profile];
          const fallbackReserved = !isConfigProfileEditable(profile);
          return (
            <div
              className={`settings-route-row ${fallbackReserved ? 'settings-route-row--reserved' : ''}`}
              key={profile}
            >
              <div className="settings-route-row__name">
                <span className="settings-route-row__dot" />
                <div>
                  <strong>{profileLabels[profile] ?? profile}</strong>
                  <small>
                    {fallbackReserved ? 'FALLBACK · 预留，当前未启用' : profile}
                  </small>
                </div>
              </div>
              <div className="settings-route-row__provider">
                <span>Provider</span>
                <strong>
                  {fallbackReserved ? '预留（未启用）' : 'DeepSeek'}
                </strong>
              </div>
              <label className="settings-route-select">
                <span>模型</span>
                <select
                  className="settings-input settings-select"
                  value={route.model}
                  onChange={(event) =>
                    onModelChange(
                      profile,
                      event.target.value as (typeof DEEPSEEK_MODEL_IDS)[number],
                    )
                  }
                  disabled={disabled || fallbackReserved}
                >
                  {DEEPSEEK_MODEL_IDS.filter((model) =>
                    allowedModels.includes(model),
                  ).map((model) => (
                    <option value={model} key={model}>
                      {model}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          );
        })}
      </div>
      <div className="settings-model-footnote">
        <ShieldCheck aria-hidden="true" /> 当前白名单：
        {allowedModels.join('、') || '接口未返回可用模型'}
      </div>
      <p className="settings-model-reserved-note">
        FALLBACK 仅保留合同中的配置值，运行时自动回退当前未启用；该 profile
        的编辑入口已锁定。
      </p>
    </div>
  );
}

function VersionHistory({
  versions,
  dirty,
  disabled,
  restoring,
  onRestore,
}: {
  versions: readonly ConfigVersionSummary[];
  dirty: boolean;
  disabled: boolean;
  restoring: boolean;
  onRestore: (versionId: string) => void;
}) {
  return (
    <div className="settings-version-history">
      <div className="settings-version-history__header">
        <div>
          <p className="settings-kicker">IMMUTABLE HISTORY</p>
          <h3>已发布版本</h3>
        </div>
        <History aria-hidden="true" />
      </div>
      <p className="settings-version-history__description">
        恢复会从历史快照生成新的发布，原版本不会被修改。
      </p>
      {versions.length === 0 ? (
        <p className="settings-empty-copy">当前还没有历史发布版本。</p>
      ) : (
        <div className="settings-version-list">
          {versions.map((version) => (
            <div className="settings-version-row" key={version.versionId}>
              <div>
                <strong>
                  {version.isActive ? '当前 active' : '已发布版本'}
                </strong>
                <code>{version.versionId}</code>
                <small>
                  {formatDateTime(version.publishedAt)}
                  {version.restoredFromVersionId
                    ? ` · 恢复自 ${version.restoredFromVersionId.slice(0, 10)}…`
                    : ''}
                </small>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onRestore(version.versionId)}
                disabled={disabled || restoring || dirty || version.isActive}
              >
                {restoring ? (
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw aria-hidden="true" />
                )}
                {version.isActive ? '当前版本' : '恢复'}
              </Button>
            </div>
          ))}
        </div>
      )}
      {dirty && (
        <p className="settings-inline-warning">
          <CircleAlert aria-hidden="true" />{' '}
          有未保存修改时不能恢复，请先保存或放弃草稿。
        </p>
      )}
    </div>
  );
}

function PreviewJson({ result }: { result: Record<string, unknown> }) {
  return (
    <pre className="settings-json-output">
      {JSON.stringify(result, null, 2)}
    </pre>
  );
}

function PreviewIdentity({
  result,
  input,
  source,
}: {
  result: ConfigPreviewResponse;
  input: string;
  source: string;
}) {
  return (
    <div className="settings-preview-identity">
      <span>
        <strong>preview</strong>
        <small>只读试验</small>
      </span>
      <span>
        <strong>{result.configuration.versionId}</strong>
        <small>配置版本</small>
      </span>
      <span>
        <strong>{result.configuration.snapshotId}</strong>
        <small>Snapshot</small>
      </span>
      <span>
        <strong>
          {result.configuration.draftRevision === null
            ? '历史版本'
            : `r${result.configuration.draftRevision}`}
        </strong>
        <small>草稿 revision</small>
      </span>
      <span>
        <strong>{result.runId}</strong>
        <small>Run ID</small>
      </span>
      <span>
        <strong>{source}</strong>
        <small>提交配置</small>
      </span>
      <span className="settings-preview-identity__input">
        <strong>{input}</strong>
        <small>提交时输入</small>
      </span>
    </div>
  );
}

function ExperimentPanel({
  draft,
  dirty,
  versions,
  feedbackContext,
  source,
  message,
  previewRun,
  compareLeft,
  compareRight,
  compareMessage,
  compareRuns,
  running,
  onSourceChange,
  onMessageChange,
  onRun,
  onCompareLeftChange,
  onCompareRightChange,
  onCompareMessageChange,
  onCompare,
  onRetryCompare,
  onUseResultForFeedback,
}: {
  draft: ConfigDraft;
  dirty: boolean;
  versions: readonly ConfigVersionSummary[];
  feedbackContext: ExperimentFeedbackContext | null;
  source: PreviewSource;
  message: string;
  previewRun: PreviewRunState | null;
  compareLeft: PreviewSource;
  compareRight: PreviewSource;
  compareMessage: string;
  compareRuns: readonly CompareRunState[] | null;
  running: boolean;
  onSourceChange: (source: PreviewSource) => void;
  onMessageChange: (value: string) => void;
  onRun: () => void;
  onCompareLeftChange: (source: PreviewSource) => void;
  onCompareRightChange: (source: PreviewSource) => void;
  onCompareMessageChange: (value: string) => void;
  onCompare: () => void;
  onRetryCompare: (index: number) => void;
  onUseResultForFeedback: (runId: string) => void;
}) {
  const hasDraftSource = source === 'draft';
  const hasCompareDraft = compareLeft === 'draft' || compareRight === 'draft';
  const versionOptions = versions.map((version) => ({
    value: `version:${version.versionId}` as const,
    label: sourceLabel(`version:${version.versionId}`, versions),
  }));
  return (
    <div className="settings-experiment-layout">
      <div className="settings-experiment-main">
        <SectionHeading
          kicker="CONTROLLED PREVIEW"
          title="用一次真实试验验证配置"
          description="试验为只读预览与对比：建立独立 preview Run，不续接生产对话，也不会修改正式配置；发布需在版本栏目人工操作。"
        />
        {feedbackContext && (
          <div className="settings-experiment-context">
            <div>
              <span className="settings-kicker">FROM FEEDBACK SAMPLE</span>
              <strong>已载入原 Run 输入</strong>
            </div>
            <code>{feedbackContext.runId}</code>
            <p>{feedbackContext.inputMessage}</p>
            <small>预期结果：{feedbackContext.expectedResult}</small>
          </div>
        )}
        <div className="settings-experiment-controls">
          <Field
            label="试验配置"
            hint={
              dirty && hasDraftSource
                ? '草稿有未保存修改，请先保存才能使用。'
                : '当前草稿或不可变历史版本。'
            }
          >
            <select
              className="settings-input settings-select"
              value={source}
              onChange={(event) =>
                onSourceChange(event.target.value as PreviewSource)
              }
            >
              <option value="draft">当前草稿 · r{draft.revision}</option>
              {versionOptions.map((option) => (
                <option value={option.value} key={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="输入消息" hint="同一输入可用于草稿与历史版本比较。">
            <Textarea
              className="settings-textarea settings-textarea--experiment"
              value={message}
              onChange={(event) => onMessageChange(event.target.value)}
              rows={4}
              placeholder="输入要交给真实 Agent 的运维问题…"
            />
          </Field>
          <div className="settings-action-row">
            <Button
              type="button"
              size="lg"
              onClick={onRun}
              disabled={running || !message.trim() || (dirty && hasDraftSource)}
            >
              {running ? (
                <LoaderCircle className="animate-spin" aria-hidden="true" />
              ) : (
                <Send aria-hidden="true" />
              )}
              {running ? '试验运行中' : '运行一次试验'}
            </Button>
            <span className="settings-action-help">
              <ShieldCheck aria-hidden="true" /> 真实模型 · 只读工具
            </span>
          </div>
        </div>
        {previewRun && (
          <div className="settings-preview-result">
            <div className="settings-preview-result__header">
              <div>
                <span className="settings-kicker">PREVIEW ACCEPTED</span>
                <h3>试验结果</h3>
              </div>
              <button
                type="button"
                className="settings-text-button"
                onClick={() => onUseResultForFeedback(previewRun.result.runId)}
              >
                <Flag aria-hidden="true" /> 标记此 Run
              </button>
            </div>
            <PreviewIdentity
              result={previewRun.result}
              input={previewRun.input}
              source={sourceLabel(
                previewRun.source,
                versions,
                previewRun.result.configuration.draftRevision ?? undefined,
              )}
            />
            <PreviewJson result={previewRun.result.result} />
            <p className="settings-result-note">
              结果来自服务端返回的 preview
              Run；若模型失败，页面会保留失败信息而不生成成功状态。
            </p>
          </div>
        )}
      </div>

      <aside className="settings-compare-panel">
        <div className="settings-compare-panel__header">
          <div>
            <p className="settings-kicker">A / B CHECK</p>
            <h3>同输入比较</h3>
          </div>
          <History aria-hidden="true" />
        </div>
        <p className="settings-compare-panel__description">
          选择两个已保存配置，用同一条消息各运行一次。结果会保留各自的 Run
          与版本身份。
        </p>
        <Field label="配置 A">
          <select
            className="settings-input settings-select"
            value={compareLeft}
            onChange={(event) =>
              onCompareLeftChange(event.target.value as PreviewSource)
            }
          >
            <option value="draft">当前草稿 · r{draft.revision}</option>
            {versionOptions.map((option) => (
              <option value={option.value} key={`a-${option.value}`}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="配置 B">
          <select
            className="settings-input settings-select"
            value={compareRight}
            onChange={(event) =>
              onCompareRightChange(event.target.value as PreviewSource)
            }
          >
            <option value="draft">当前草稿 · r{draft.revision}</option>
            {versionOptions.map((option) => (
              <option value={option.value} key={`b-${option.value}`}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="比较输入">
          <Textarea
            className="settings-textarea"
            value={compareMessage}
            onChange={(event) => onCompareMessageChange(event.target.value)}
            rows={3}
            placeholder="同一条消息…"
          />
        </Field>
        {dirty && hasCompareDraft && (
          <p className="settings-inline-warning">
            <CircleAlert aria-hidden="true" /> 比较涉及当前草稿，请先保存。
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          className="settings-compare-button"
          onClick={onCompare}
          disabled={
            running || !compareMessage.trim() || (dirty && hasCompareDraft)
          }
        >
          <WandSparkles aria-hidden="true" /> 运行 A / B 比较
        </Button>
        {compareRuns && (
          <div className="settings-compare-results">
            {compareRuns.map((run, index) => (
              <div
                className="settings-compare-result"
                key={`${run.source}-${index}`}
              >
                <div>
                  <strong>配置 {index === 0 ? 'A' : 'B'}</strong>
                  <span>
                    {run.status === 'running'
                      ? '运行中'
                      : run.status === 'succeeded'
                        ? '已完成'
                        : '失败'}
                  </span>
                </div>
                <p className="settings-compare-result__source">
                  {sourceLabel(
                    run.source as PreviewSource,
                    versions,
                    run.draftRevision,
                  )}
                </p>
                <p className="settings-compare-result__input">
                  提交时输入：{run.input}
                </p>
                {run.status === 'succeeded' && run.result ? (
                  <>
                    <div className="settings-compare-result__identity">
                      <span>Run</span>
                      <code>{run.result.runId}</code>
                      <span>版本</span>
                      <code>{run.result.configuration.versionId}</code>
                      <span>草稿</span>
                      <code>
                        {run.result.configuration.draftRevision === null
                          ? '历史版本'
                          : `r${run.result.configuration.draftRevision}`}
                      </code>
                    </div>
                    <PreviewJson result={run.result.result} />
                  </>
                ) : run.status === 'failed' ? (
                  <div className="settings-compare-result__error" role="alert">
                    <CircleAlert aria-hidden="true" />
                    <span>{run.error ?? '试验失败，未返回结果。'}</span>
                    <button
                      type="button"
                      className="settings-text-button"
                      onClick={() => onRetryCompare(index)}
                      disabled={running}
                    >
                      重试此配置
                    </button>
                  </div>
                ) : (
                  <p className="settings-compare-result__pending">
                    等待服务端返回 preview Run…
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}

function initialFeedbackForm(runId = ''): FeedbackFormState {
  return { runId, classification: 'INCORRECT', expectedResult: '', note: '' };
}

function FeedbackPanel({
  feedback,
  form,
  editing,
  loading,
  saving,
  onFormChange,
  onEditFormChange,
  onSubmit,
  onEdit,
  onCancelEdit,
  onUpdate,
  onUseForExperiment,
}: {
  feedback: readonly FeedbackRecord[];
  form: FeedbackFormState;
  editing: FeedbackEditState | null;
  loading: boolean;
  saving: boolean;
  onFormChange: (field: keyof FeedbackFormState, value: string) => void;
  onEditFormChange: (field: keyof FeedbackFormState, value: string) => void;
  onSubmit: () => void;
  onEdit: (record: FeedbackRecord) => void;
  onCancelEdit: () => void;
  onUpdate: () => void;
  onUseForExperiment: (record: FeedbackRecord) => void;
}) {
  return (
    <div className="settings-feedback-layout">
      <div className="settings-feedback-main">
        <SectionHeading
          kicker="QUALITY LOOP"
          title="把一次运行变成可复用样本"
          description="标记错误或不完整的 Run，记录可验证的期望结果。可将样本载入配置试验面板，运行预览或双版本对比。"
        />
        <div className="settings-feedback-form">
          <div className="settings-feedback-form__header">
            <div>
              <span className="settings-kicker">NEW SAMPLE</span>
              <h3>标记 Run 为改进样本</h3>
            </div>
            <Flag aria-hidden="true" />
          </div>
          <div className="settings-form-grid settings-form-grid--two">
            <Field label="Run ID" hint="可从运行详情中复制。">
              <input
                className="settings-input"
                value={form.runId}
                onChange={(event) => onFormChange('runId', event.target.value)}
                placeholder="run_…"
                disabled={saving}
              />
            </Field>
            <Field label="问题分类">
              <select
                className="settings-input settings-select"
                value={form.classification}
                onChange={(event) =>
                  onFormChange('classification', event.target.value)
                }
                disabled={saving}
              >
                {FEEDBACK_CLASSIFICATIONS.map((classification) => (
                  <option value={classification} key={classification}>
                    {classificationLabels[classification]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field
            label="预期结果"
            hint="写可观察、可验证的结果，避免输入预制回复。"
          >
            <Textarea
              className="settings-textarea"
              value={form.expectedResult}
              onChange={(event) =>
                onFormChange('expectedResult', event.target.value)
              }
              rows={5}
              placeholder="例如：应先追问工单编号，再用工单查询工具确认当前节点…"
              disabled={saving}
            />
          </Field>
          <Field label="备注（可选）">
            <Textarea
              className="settings-textarea"
              value={form.note}
              onChange={(event) => onFormChange('note', event.target.value)}
              rows={3}
              placeholder="补充问题上下文或复现条件…"
              disabled={saving}
            />
          </Field>
          <div className="settings-action-row">
            <Button
              type="button"
              onClick={onSubmit}
              disabled={
                saving || !form.runId.trim() || !form.expectedResult.trim()
              }
            >
              {saving ? (
                <LoaderCircle className="animate-spin" aria-hidden="true" />
              ) : (
                <Flag aria-hidden="true" />
              )}
              {saving ? '保存中' : '保存改进样本'}
            </Button>
            <span className="settings-action-help">
              服务端会校验 Run 所属关系
            </span>
          </div>
        </div>
      </div>
      <aside className="settings-sample-list">
        <div className="settings-sample-list__header">
          <div>
            <p className="settings-kicker">SAVED SAMPLES</p>
            <h3>历史样本</h3>
          </div>
          <span>{feedback.length}</span>
        </div>
        {loading ? (
          <div className="settings-loading-line">
            <LoaderCircle className="animate-spin" aria-hidden="true" />
            正在加载样本…
          </div>
        ) : feedback.length === 0 ? (
          <div className="settings-empty-copy">
            还没有改进样本。完成一次运行后可从详情或此处开始标记。
          </div>
        ) : (
          <div className="settings-samples">
            {feedback.map((record) =>
              editing?.feedbackId === record.feedbackId ? (
                <div
                  className="settings-sample settings-sample--editing"
                  key={record.feedbackId}
                >
                  <strong>编辑样本</strong>
                  <div className="settings-sample__edit-grid">
                    <select
                      className="settings-input settings-select"
                      value={editing.classification}
                      onChange={(event) =>
                        onEditFormChange('classification', event.target.value)
                      }
                      disabled={saving}
                    >
                      {FEEDBACK_CLASSIFICATIONS.map((classification) => (
                        <option value={classification} key={classification}>
                          {classificationLabels[classification]}
                        </option>
                      ))}
                    </select>
                    <Textarea
                      className="settings-textarea"
                      value={editing.expectedResult}
                      onChange={(event) =>
                        onEditFormChange('expectedResult', event.target.value)
                      }
                      rows={4}
                      disabled={saving}
                    />
                    <Textarea
                      className="settings-textarea"
                      value={editing.note}
                      onChange={(event) =>
                        onEditFormChange('note', event.target.value)
                      }
                      rows={3}
                      placeholder="备注（可选）"
                      disabled={saving}
                    />
                  </div>
                  <div className="settings-sample__actions">
                    <Button
                      type="button"
                      size="sm"
                      onClick={onUpdate}
                      disabled={saving || !editing.expectedResult.trim()}
                    >
                      更新
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={onCancelEdit}
                      disabled={saving}
                    >
                      取消
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="settings-sample" key={record.feedbackId}>
                  <div className="settings-sample__topline">
                    <span className="settings-classification">
                      {classificationLabels[record.classification]}
                    </span>
                    <time>
                      <Clock3 aria-hidden="true" />
                      {formatDateTime(record.updatedAt)}
                    </time>
                  </div>
                  <code>{record.runId}</code>
                  <p>{record.expectedResult}</p>
                  {record.note && <small>{record.note}</small>}
                  <div className="settings-sample__actions">
                    <button
                      type="button"
                      className="settings-text-button"
                      onClick={() => onUseForExperiment(record)}
                      disabled={saving}
                    >
                      <FlaskConical aria-hidden="true" /> 用于试验
                    </button>
                    <button
                      type="button"
                      className="settings-text-button"
                      onClick={() => onEdit(record)}
                      disabled={saving}
                    >
                      编辑
                    </button>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

export function SettingsWorkspace() {
  const [section, setSection] = useState<SettingsSection>('knowledge');
  const [config, setConfig] = useState<ConfigReadResponse | null>(null);
  const [draft, setDraft] = useState<ConfigDraft | null>(null);
  const [draftBaseFingerprint, setDraftBaseFingerprint] = useState('');
  const configRequestToken = useRef(0);
  const draftRef = useRef<ConfigDraft | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState<UiApiError | Error | null>(
    null,
  );
  const [configConflict, setConfigConflict] =
    useState<ConfigConflictState | null>(null);
  const [feedback, setFeedback] = useState<readonly FeedbackRecord[]>([]);
  const [feedbackLoading, setFeedbackLoading] = useState(true);
  const [feedbackError, setFeedbackError] = useState<UiApiError | Error | null>(
    null,
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<
    | 'save'
    | 'publish'
    | 'restore'
    | 'recover-config'
    | 'preview'
    | 'compare'
    | 'feedback-reuse'
    | 'feedback'
    | 'update-feedback'
    | null
  >(null);
  const [selectedDocumentIndex, setSelectedDocumentIndex] = useState(0);
  const [selectedTask, setSelectedTask] = useState<
    (typeof CONFIG_MODEL_TASKS)[number]
  >('REQUEST_UNDERSTANDING');
  const [previewSource, setPreviewSource] = useState<PreviewSource>('draft');
  const [previewSourceContext, setPreviewSourceContext] = useState<
    Record<string, unknown> | undefined
  >();
  const [previewMessage, setPreviewMessage] = useState('');
  const [previewRun, setPreviewRun] = useState<PreviewRunState | null>(null);
  const [compareLeft, setCompareLeft] = useState<PreviewSource>('draft');
  const [compareRight, setCompareRight] = useState<PreviewSource>('draft');
  const [compareSourceContext, setCompareSourceContext] = useState<
    Record<string, unknown> | undefined
  >();
  const [compareMessage, setCompareMessage] = useState('');
  const [compareRuns, setCompareRuns] = useState<
    readonly CompareRunState[] | null
  >(null);
  const [experimentFeedbackContext, setExperimentFeedbackContext] =
    useState<ExperimentFeedbackContext | null>(null);
  const [feedbackForm, setFeedbackForm] = useState<FeedbackFormState>(
    initialFeedbackForm(),
  );
  const [editingFeedback, setEditingFeedback] =
    useState<FeedbackEditState | null>(null);

  const dirty = Boolean(
    draft && draftFingerprint(draft) !== draftBaseFingerprint,
  );

  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const configWriteBusy =
    busy === 'save' || busy === 'publish' || busy === 'restore';
  const configEditLocked =
    configWriteBusy || busy === 'recover-config' || configLoading;

  const loadConfig = useCallback(async () => {
    const requestToken = ++configRequestToken.current;
    const requestedDraftFingerprint = draftRef.current
      ? draftFingerprint(draftRef.current)
      : null;
    setConfigLoading(true);
    setConfigError(null);
    try {
      const next = await getConfig();
      if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        return;
      }
      const nextDraft = cloneDraft(next.draft);
      const currentDraft = draftRef.current;
      const preserveLocalDraft = shouldPreserveDraft(
        currentDraft ? draftFingerprint(currentDraft) : null,
        requestedDraftFingerprint ?? '',
      );
      const displayedDraft =
        preserveLocalDraft && currentDraft
          ? rebaseDraftOntoLatest(currentDraft, nextDraft)
          : nextDraft;
      setConfig(next);
      setDraft(displayedDraft);
      setDraftBaseFingerprint(draftFingerprint(nextDraft));
      setConfigConflict(null);
      if (preserveLocalDraft) {
        setNotice({
          tone: 'info',
          text: '刷新返回时发现新的本地修改，已保留页面草稿；服务端版本已更新。',
        });
      }
      setSelectedDocumentIndex((current) =>
        Math.min(current, Math.max(0, nextDraft.knowledgeDocuments.length - 1)),
      );
      setCompareRight((current) =>
        current === 'draft' && next.versions.length > 0
          ? `version:${next.versions[0].versionId}`
          : current,
      );
    } catch (error) {
      if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        return;
      }
      setConfigError(
        error instanceof UiApiError || error instanceof Error
          ? error
          : new Error('配置加载失败。'),
      );
    } finally {
      if (isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        setConfigLoading(false);
      }
    }
  }, []);

  const refreshConfig = useCallback(() => {
    if (configLoading) {
      setNotice({
        tone: 'info',
        text: '配置仍在读取中，请等待当前请求完成。',
      });
      return;
    }
    const blockReason = configRefreshBlockReason(dirty, busy !== null);
    if (blockReason === 'busy') {
      setNotice({
        tone: 'info',
        text: '当前有操作进行中，请等待完成后再刷新配置。',
      });
      return;
    }
    if (blockReason === 'dirty') {
      setNotice({
        tone: 'info',
        text: '当前有未保存修改，未刷新配置；请先保存或放弃草稿。',
      });
      return;
    }
    void loadConfig();
  }, [busy, configLoading, dirty, loadConfig]);

  const loadFeedback = useCallback(async () => {
    setFeedbackLoading(true);
    setFeedbackError(null);
    try {
      const next = await listFeedback();
      setFeedback(next.feedback);
    } catch (error) {
      setFeedbackError(
        error instanceof UiApiError || error instanceof Error
          ? error
          : new Error('样本加载失败。'),
      );
    } finally {
      setFeedbackLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadConfig();
      void loadFeedback();
      const query = new URLSearchParams(window.location.search);
      const requestedSection = query.get('tab');
      if (sectionItems.some((item) => item.id === requestedSection))
        setSection(requestedSection as SettingsSection);
      const runId = query.get('run_id');
      if (runId) {
        setSection('feedback');
        setFeedbackForm((current) => ({ ...current, runId }));
      }
    });
  }, [loadConfig, loadFeedback]);

  const setDraftDocument = useCallback(
    (
      index: number,
      field: keyof ConfigKnowledgeDocumentInput,
      value: string,
    ) => {
      setDraft((current) => {
        if (!current) return current;
        return {
          ...current,
          knowledgeDocuments: current.knowledgeDocuments.map(
            (document, documentIndex) =>
              documentIndex === index
                ? { ...document, [field]: value }
                : document,
          ),
        };
      });
    },
    [],
  );

  const addDocument = useCallback(() => {
    setDraft((current) => {
      if (!current) return current;
      const nextDocument: ConfigKnowledgeDocumentInput = {
        title: '新知识文档',
        systemId: 'opsmind',
        documentType: 'SOP',
        version: 'v1',
        status: 'ACTIVE',
        content: '# 新知识文档\n\n在此输入可供检索的知识内容。',
      };
      setSelectedDocumentIndex(current.knowledgeDocuments.length);
      return {
        ...current,
        knowledgeDocuments: [...current.knowledgeDocuments, nextDocument],
      };
    });
  }, []);

  const removeDocument = useCallback(() => {
    setDraft((current) => {
      if (!current || current.knowledgeDocuments.length === 0) return current;
      const nextDocuments = current.knowledgeDocuments.filter(
        (_, index) => index !== selectedDocumentIndex,
      );
      setSelectedDocumentIndex((index) =>
        Math.max(0, Math.min(index, nextDocuments.length - 1)),
      );
      return { ...current, knowledgeDocuments: nextDocuments };
    });
  }, [selectedDocumentIndex]);

  const saveDraft = useCallback(async () => {
    if (configLoading) {
      setNotice({ tone: 'info', text: '配置仍在加载，请稍后再保存草稿。' });
      return;
    }
    if (!draft || busy) return;
    const submittedFingerprint = draftFingerprint(draft);
    const requestToken = ++configRequestToken.current;
    setConfigLoading(false);
    setBusy('save');
    setNotice(null);
    try {
      const response = await saveConfigDraft(draftRequest(draft));
      if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        return;
      }
      const nextDraft = cloneDraft(response.draft);
      const currentDraft = draftRef.current;
      const preserveLocalDraft = shouldPreserveDraft(
        currentDraft ? draftFingerprint(currentDraft) : null,
        submittedFingerprint,
      );
      const displayedDraft =
        preserveLocalDraft && currentDraft
          ? rebaseDraftOntoLatest(currentDraft, nextDraft)
          : nextDraft;
      setDraft(displayedDraft);
      setDraftBaseFingerprint(draftFingerprint(nextDraft));
      setConfigConflict(null);
      setConfig((current) =>
        current ? { ...current, draft: nextDraft } : current,
      );
      setNotice({
        tone: 'success',
        text: preserveLocalDraft
          ? `草稿已保存（revision ${nextDraft.revision}）；保存期间的新修改仍保留，请再次保存。`
          : `草稿已保存（revision ${nextDraft.revision}）。`,
      });
    } catch (error) {
      if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        return;
      }
      if (isConfigRevisionConflict(error)) {
        setConfigConflict({ expectedRevision: draft.revision });
        setNotice({
          tone: 'error',
          text: '草稿保存被拒绝：服务端 revision 已变化。当前修改仍保留，请选择恢复路径。',
        });
      } else {
        setNotice({
          tone: 'error',
          text: errorMessage(error, '草稿保存失败，当前修改仍保留在页面。'),
        });
      }
    } finally {
      if (isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        setBusy(null);
      }
    }
  }, [busy, configLoading, draft]);

  const applyActionResponse = useCallback(
    (
      response: ConfigActionResponse,
      action: 'publish' | 'restore',
      submittedFingerprint: string,
    ) => {
      const nextDraft = cloneDraft(response.draft);
      const currentDraft = draftRef.current;
      const preserveLocalDraft = shouldPreserveDraft(
        currentDraft ? draftFingerprint(currentDraft) : null,
        submittedFingerprint,
      );
      const displayedDraft =
        preserveLocalDraft && currentDraft
          ? rebaseDraftOntoLatest(currentDraft, nextDraft)
          : nextDraft;
      setConfig((current) =>
        current
          ? {
              ...current,
              active: response.active,
              draft: nextDraft,
              versions: response.versions,
            }
          : current,
      );
      setDraft(displayedDraft);
      setDraftBaseFingerprint(draftFingerprint(nextDraft));
      setConfigConflict(null);
      setNotice({
        tone: 'success',
        text: preserveLocalDraft
          ? `${action === 'publish' ? '配置已发布' : '已从历史版本恢复并生成新的发布'}（${response.active.versionId.slice(0, 14)}…）；操作期间的新修改仍保留，请再次保存。`
          : action === 'publish'
            ? `配置已发布（${response.active.versionId.slice(0, 14)}…）。`
            : `已从历史版本恢复并生成新的发布（${response.active.versionId.slice(0, 14)}…）。`,
      });
    },
    [],
  );

  const publish = useCallback(async () => {
    if (configLoading) {
      setNotice({ tone: 'info', text: '配置仍在加载，请稍后再发布。' });
      return;
    }
    if (!draft || !config || busy) return;
    if (dirty) {
      setNotice({ tone: 'info', text: '请先保存草稿，再发布当前 revision。' });
      return;
    }
    const submittedFingerprint = draftFingerprint(draft);
    const requestToken = ++configRequestToken.current;
    setConfigLoading(false);
    setBusy('publish');
    setNotice(null);
    try {
      const response = await applyConfigAction({
        action: 'publish',
        expectedRevision: draft.revision,
      });
      if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        return;
      }
      applyActionResponse(response, 'publish', submittedFingerprint);
    } catch (error) {
      if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        return;
      }
      if (isConfigRevisionConflict(error)) {
        setConfigConflict({ expectedRevision: draft.revision });
        setNotice({
          tone: 'error',
          text: '发布被拒绝：服务端 revision 已变化。当前修改仍保留，请选择恢复路径。',
        });
      } else {
        setNotice({
          tone: 'error',
          text: errorMessage(error, '发布失败，active 配置未改变。'),
        });
      }
    } finally {
      if (isCurrentConfigRequest(requestToken, configRequestToken.current)) {
        setBusy(null);
      }
    }
  }, [applyActionResponse, busy, config, configLoading, dirty, draft]);

  const restore = useCallback(
    async (versionId: string) => {
      if (configLoading) {
        setNotice({
          tone: 'info',
          text: '配置仍在加载，请稍后再恢复历史版本。',
        });
        return;
      }
      if (!draft || busy) return;
      if (dirty) {
        setNotice({
          tone: 'info',
          text: '请先保存或放弃当前草稿修改，再恢复历史版本。',
        });
        return;
      }
      const submittedFingerprint = draftFingerprint(draft);
      const requestToken = ++configRequestToken.current;
      setConfigLoading(false);
      setBusy('restore');
      setNotice(null);
      try {
        const response = await applyConfigAction({
          action: 'restore',
          expectedRevision: draft.revision,
          versionId,
        });
        if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
          return;
        }
        applyActionResponse(response, 'restore', submittedFingerprint);
      } catch (error) {
        if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
          return;
        }
        if (isConfigRevisionConflict(error)) {
          setConfigConflict({ expectedRevision: draft.revision });
          setNotice({
            tone: 'error',
            text: '恢复被拒绝：服务端 revision 已变化。当前修改仍保留，请选择恢复路径。',
          });
        } else {
          setNotice({
            tone: 'error',
            text: errorMessage(error, '恢复失败，历史版本保持不变。'),
          });
        }
      } finally {
        if (isCurrentConfigRequest(requestToken, configRequestToken.current)) {
          setBusy(null);
        }
      }
    },
    [applyActionResponse, busy, configLoading, dirty, draft],
  );

  const recoverConfigConflict = useCallback(
    async (mode: 'rebase' | 'discard') => {
      if (!configConflict || busy || configLoading) return;
      const requestToken = ++configRequestToken.current;
      setBusy('recover-config');
      setNotice({
        tone: 'info',
        text:
          mode === 'rebase'
            ? '正在读取最新 revision，本地内容会继续保留。'
            : '正在读取最新 revision，本地未保存修改将被放弃。',
      });
      setConfigError(null);
      try {
        const next = await getConfig();
        if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
          return;
        }
        const nextDraft = cloneDraft(next.draft);
        const currentDraft = draftRef.current;
        const displayedDraft =
          mode === 'rebase' && currentDraft
            ? rebaseDraftOntoLatest(currentDraft, nextDraft)
            : nextDraft;
        setConfig(next);
        setDraft(displayedDraft);
        setDraftBaseFingerprint(draftFingerprint(nextDraft));
        setConfigConflict(null);
        setSelectedDocumentIndex((current) =>
          Math.min(
            current,
            Math.max(0, nextDraft.knowledgeDocuments.length - 1),
          ),
        );
        setCompareRight((current) =>
          current === 'draft' && next.versions.length > 0
            ? `version:${next.versions[0].versionId}`
            : current,
        );
        setNotice({
          tone: 'info',
          text:
            mode === 'rebase'
              ? `已载入最新 revision ${nextDraft.revision}，本地内容仍保留；请检查后再次保存。`
              : `已放弃本地修改并载入最新 revision ${nextDraft.revision}。`,
        });
      } catch (error) {
        if (!isCurrentConfigRequest(requestToken, configRequestToken.current)) {
          return;
        }
        setNotice({
          tone: 'error',
          text: errorMessage(error, '无法读取最新配置，当前本地内容仍保留。'),
        });
      } finally {
        if (isCurrentConfigRequest(requestToken, configRequestToken.current)) {
          setBusy(null);
        }
      }
    },
    [busy, configConflict, configLoading],
  );

  const buildPreviewRequest = useCallback(
    (
      source: PreviewSource,
      message: string,
      sourceContext?: Record<string, unknown>,
      draftRevisionOverride?: number,
    ): ConfigPreviewRequest | null => {
      if (!draft || !message.trim()) return null;
      const versionId = sourceVersionId(source);
      const request = versionId
        ? { message: message.trim(), versionId }
        : {
            message: message.trim(),
            draftRevision: draftRevisionOverride ?? draft.revision,
          };
      return sourceContext ? { ...request, sourceContext } : request;
    },
    [draft],
  );

  const runPreview = useCallback(async () => {
    const payload = buildPreviewRequest(
      previewSource,
      previewMessage,
      previewSourceContext,
    );
    if (!payload || busy) return;
    if (dirty && previewSource === 'draft') {
      setNotice({ tone: 'info', text: '草稿有未保存修改，请先保存后再试验。' });
      return;
    }
    setBusy('preview');
    setNotice(null);
    setPreviewRun(null);
    try {
      const result = await runConfigPreview(payload);
      setPreviewRun({
        result,
        source: previewSource,
        input: payload.message,
        ...(payload.sourceContext
          ? { sourceContext: payload.sourceContext }
          : {}),
      });
      setFeedbackForm((current) => ({ ...current, runId: result.runId }));
      setNotice({
        tone: 'success',
        text: `preview Run 已完成（${result.runId.slice(0, 14)}…）。`,
      });
    } catch (error) {
      setNotice({
        tone: 'error',
        text: errorMessage(error, '试验未完成，未生成成功结果。'),
      });
    } finally {
      setBusy(null);
    }
  }, [
    buildPreviewRequest,
    busy,
    dirty,
    previewMessage,
    previewSource,
    previewSourceContext,
  ]);

  const runCompare = useCallback(async () => {
    if (!draft || busy || !compareMessage.trim()) return;
    if (dirty && (compareLeft === 'draft' || compareRight === 'draft')) {
      setNotice({
        tone: 'info',
        text: '比较涉及未保存草稿，请先保存后再运行。',
      });
      return;
    }
    const left = buildPreviewRequest(
      compareLeft,
      compareMessage,
      compareSourceContext,
    );
    const right = buildPreviewRequest(
      compareRight,
      compareMessage,
      compareSourceContext,
    );
    if (!left || !right) return;
    setBusy('compare');
    setNotice(null);
    setCompareRuns([
      startCompareRun(
        compareLeft,
        left.message,
        compareSourceContext,
        left.draftRevision,
      ),
      startCompareRun(
        compareRight,
        right.message,
        compareSourceContext,
        right.draftRevision,
      ),
    ]);

    const requests = [left, right].map((payload, index) =>
      runConfigPreview(payload).then(
        (result) => {
          setCompareRuns((current) =>
            current
              ? current.map((run, runIndex) =>
                  runIndex === index ? finishCompareRun(run, result) : run,
                )
              : current,
          );
          return result;
        },
        (error: unknown) => {
          setCompareRuns((current) =>
            current
              ? current.map((run, runIndex) =>
                  runIndex === index
                    ? failCompareRun(
                        run,
                        errorMessage(error, '试验失败，未返回结果。'),
                      )
                    : run,
                )
              : current,
          );
          throw error;
        },
      ),
    );
    const settled = await Promise.allSettled(requests);
    const failed = settled.some((item) => item.status === 'rejected');
    setNotice({
      tone: failed ? 'error' : 'success',
      text: failed
        ? '比较未完整完成；已保留成功的一侧，可单独重试失败配置。'
        : 'A / B 比较已完成，两次结果均保留独立 Run。',
    });
    setBusy(null);
  }, [
    buildPreviewRequest,
    busy,
    compareLeft,
    compareMessage,
    compareRight,
    compareSourceContext,
    dirty,
    draft,
  ]);

  const retryCompare = useCallback(
    async (index: number) => {
      if (!compareRuns || busy) return;
      const previous = compareRuns[index];
      if (!previous) return;
      const payload = buildPreviewRequest(
        previous.source as PreviewSource,
        previous.input,
        previous.sourceContext,
        previous.draftRevision,
      );
      if (!payload) return;
      setBusy('compare');
      setCompareRuns((current) =>
        current
          ? current.map((run, runIndex) =>
              runIndex === index
                ? startCompareRun(
                    previous.source,
                    previous.input,
                    previous.sourceContext,
                    previous.draftRevision,
                  )
                : run,
            )
          : current,
      );
      try {
        const result = await runConfigPreview(payload);
        setCompareRuns((current) =>
          current
            ? current.map((run, runIndex) =>
                runIndex === index ? finishCompareRun(run, result) : run,
              )
            : current,
        );
        setNotice({
          tone: 'success',
          text: `配置 ${index === 0 ? 'A' : 'B'} 已重试完成。`,
        });
      } catch (error) {
        setCompareRuns((current) =>
          current
            ? current.map((run, runIndex) =>
                runIndex === index
                  ? failCompareRun(
                      run,
                      errorMessage(error, '试验失败，未返回结果。'),
                    )
                  : run,
              )
            : current,
        );
        setNotice({
          tone: 'error',
          text: `配置 ${index === 0 ? 'A' : 'B'} 重试失败，原失败状态已保留。`,
        });
      } finally {
        setBusy(null);
      }
    },
    [buildPreviewRequest, busy, compareRuns],
  );

  const updateFeedbackForm = useCallback(
    (field: keyof FeedbackFormState, value: string) => {
      setFeedbackForm((current) => ({
        ...current,
        [field]:
          field === 'classification'
            ? (value as FeedbackClassification)
            : value,
      }));
    },
    [],
  );

  const updateEditingFeedback = useCallback(
    (field: keyof FeedbackFormState, value: string) => {
      setEditingFeedback((current) =>
        current
          ? {
              ...current,
              [field]:
                field === 'classification'
                  ? (value as FeedbackClassification)
                  : value,
            }
          : current,
      );
    },
    [],
  );

  const submitFeedback = useCallback(async () => {
    if (
      busy ||
      !feedbackForm.runId.trim() ||
      !feedbackForm.expectedResult.trim()
    )
      return;
    setBusy('feedback');
    setNotice(null);
    try {
      const response = await createFeedback({
        runId: feedbackForm.runId.trim(),
        classification: feedbackForm.classification,
        expectedResult: feedbackForm.expectedResult.trim(),
        note: feedbackForm.note.trim() || null,
      });
      setFeedback((current) => [
        response.feedback,
        ...current.filter(
          (item) => item.feedbackId !== response.feedback.feedbackId,
        ),
      ]);
      setFeedbackForm(initialFeedbackForm());
      setNotice({ tone: 'success', text: '改进样本已保存。' });
    } catch (error) {
      setNotice({
        tone: 'error',
        text: errorMessage(error, '改进样本保存失败。'),
      });
    } finally {
      setBusy(null);
    }
  }, [busy, feedbackForm]);

  const beginEditFeedback = useCallback((record: FeedbackRecord) => {
    setEditingFeedback({
      feedbackId: record.feedbackId,
      runId: record.runId,
      classification: record.classification,
      expectedResult: record.expectedResult,
      note: record.note ?? '',
    });
  }, []);

  const reuseFeedbackForExperiment = useCallback(
    async (record: FeedbackRecord) => {
      if (busy) return;
      setBusy('feedback-reuse');
      setNotice(null);
      try {
        const run = await getRunDetail(record.runId);
        const inputMessage = run.inputMessage?.trim();
        if (!inputMessage) {
          throw new UiApiError('原 Run 没有可复用的输入消息。', {
            code: 'RUN_INPUT_UNAVAILABLE',
            runId: record.runId,
            endpoint: `/api/v1/runs/${encodeURIComponent(record.runId)}`,
          });
        }
        const sourceContext = replaySourceContext(run.sourceContext);
        setPreviewSource('draft');
        setPreviewSourceContext(sourceContext);
        setPreviewMessage(inputMessage);
        setCompareSourceContext(sourceContext);
        setCompareMessage(inputMessage);
        setPreviewRun(null);
        setCompareRuns(null);
        setExperimentFeedbackContext({
          feedbackId: record.feedbackId,
          runId: record.runId,
          inputMessage,
          expectedResult: record.expectedResult,
        });
        setSection('experiments');
        setNotice({
          tone: 'success',
          text: `已载入样本 ${record.feedbackId.slice(0, 14)}… 的原始输入；请点击试验按钮运行。`,
        });
      } catch (error) {
        setNotice({
          tone: 'error',
          text: errorMessage(error, '无法读取原 Run 输入，未载入试验。'),
        });
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );

  const saveFeedbackUpdate = useCallback(async () => {
    if (!editingFeedback || busy || !editingFeedback.expectedResult.trim())
      return;
    setBusy('update-feedback');
    setNotice(null);
    try {
      const response = await updateFeedback(editingFeedback.feedbackId, {
        classification: editingFeedback.classification,
        expectedResult: editingFeedback.expectedResult.trim(),
        note: editingFeedback.note.trim() || null,
      });
      setFeedback((current) =>
        current.map((item) =>
          item.feedbackId === response.feedback.feedbackId
            ? response.feedback
            : item,
        ),
      );
      setEditingFeedback(null);
      setNotice({ tone: 'success', text: '改进样本已更新。' });
    } catch (error) {
      setNotice({
        tone: 'error',
        text: errorMessage(error, '改进样本更新失败。'),
      });
    } finally {
      setBusy(null);
    }
  }, [busy, editingFeedback]);

  const versions = config?.versions ?? [];
  const allowedModels = config?.allowedModels ?? [];

  return (
    <div className="settings-shell">
      <header className="settings-topbar">
        <div className="settings-topbar__brand">
          <a href="/" className="settings-back-link">
            <ArrowLeft aria-hidden="true" /> 返回工作台
          </a>
          <span className="settings-topbar__divider" />
          <div>
            <p className="settings-kicker">OPS MIND / OWNER CONTROL</p>
            <h1>设置中心</h1>
          </div>
        </div>
        <div className="settings-topbar__actions">
          <span className="settings-owner-badge">
            <ShieldCheck aria-hidden="true" /> Owner only
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refreshConfig()}
            disabled={configLoading || busy !== null}
          >
            <RotateCcw aria-hidden="true" /> 刷新配置
          </Button>
        </div>
      </header>

      <div className="settings-layout">
        <aside className="settings-nav" aria-label="设置导航">
          <div className="settings-nav__intro">
            <Settings2 aria-hidden="true" />
            <div>
              <strong>配置工作区</strong>
              <span>知识 · Prompt · 模型 · 试验 · 反馈</span>
            </div>
          </div>
          <nav className="settings-nav__items">
            {sectionItems.map((item) => {
              const Icon = item.icon;
              const href = settingsSectionHref(item.id);
              return (
                <a
                  href={href}
                  className={`settings-nav-item ${section === item.id ? 'is-active' : ''}`}
                  key={item.id}
                  aria-current={section === item.id ? 'page' : undefined}
                  onClick={(event) => {
                    if (
                      event.defaultPrevented ||
                      event.button !== 0 ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    ) {
                      return;
                    }
                    event.preventDefault();
                    setSection(item.id);
                    window.history.replaceState(null, '', href);
                  }}
                >
                  <Icon aria-hidden="true" />
                  <span>
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </span>
                  <ChevronRight aria-hidden="true" />
                </a>
              );
            })}
          </nav>
          <div className="settings-nav__scope">
            <ShieldCheck aria-hidden="true" />
            <p>
              知识、Prompt、模型为可编辑的基础配置；配置试验与 A / B
              比较为只读预览，不会修改正式配置。反馈样本可一键载入试验面板。
            </p>
          </div>
        </aside>

        <main className="settings-main">
          <div className="settings-main__header">
            <div>
              <p className="settings-kicker">CONFIGURATION</p>
              <h2>{sectionItems.find((item) => item.id === section)?.label}</h2>
              <p>配置修改先保存为草稿，发布后对后续运行生效。</p>
            </div>
            <div className="settings-main__status-group">
              <div
                className={`settings-main__state ${dirty ? 'is-dirty' : 'is-clean'}`}
              >
                <span
                  className={`settings-state-dot ${dirty ? 'is-dirty' : 'is-clean'}`}
                />
                <strong>{dirty ? '有未保存修改' : '草稿已同步'}</strong>
                <small>
                  {draft ? `草稿 revision ${draft.revision}` : '等待配置'}
                </small>
              </div>
              {config?.active && (
                <div className="settings-main__active-pill">
                  <span className="settings-active-dot" aria-hidden="true" />
                  <strong>当前生效</strong>
                  <small title={config.active.versionId}>
                    {config.active.versionId.slice(0, 14)}…
                  </small>
                </div>
              )}
            </div>
          </div>
          <NoticeBanner notice={notice} />
          {configConflict && !configLoading && config && draft && (
            <ConfigConflictBanner
              expectedRevision={configConflict.expectedRevision}
              recovering={busy === 'recover-config'}
              onRebase={() => void recoverConfigConflict('rebase')}
              onDiscard={() => void recoverConfigConflict('discard')}
            />
          )}

          {configLoading ? (
            <div className="settings-page-loading">
              <LoaderCircle className="animate-spin" aria-hidden="true" />
              <strong>正在读取 owner 配置…</strong>
              <p>页面不会在配置接口失败时显示假成功状态。</p>
            </div>
          ) : configError || !config || !draft ? (
            <div className="settings-page-error" role="alert">
              <CircleAlert aria-hidden="true" />
              <div>
                <strong>配置暂不可用</strong>
                <p>{configError?.message ?? '配置响应缺少必要字段。'}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => refreshConfig()}
                >
                  重试
                </Button>
              </div>
            </div>
          ) : (
            <>
              {section === 'knowledge' && (
                <section className="settings-content-section">
                  <SectionHeading
                    kicker="KNOWLEDGE SOURCE"
                    title="编辑知识文本并安全预览"
                    description="文档修改保存在 owner 草稿中；预览只把纯文本和有限 Markdown 转成 React 节点，不执行 HTML。"
                    action={
                      <div className="settings-section-actions">
                        <span>{draft.knowledgeDocuments.length} 个文档</span>
                      </div>
                    }
                  />
                  <KnowledgeEditor
                    draft={draft}
                    selectedIndex={selectedDocumentIndex}
                    disabled={configEditLocked}
                    onSelect={setSelectedDocumentIndex}
                    onChange={setDraftDocument}
                    onAdd={addDocument}
                    onRemove={removeDocument}
                  />
                  <VersionHistory
                    versions={versions}
                    dirty={dirty}
                    disabled={configEditLocked}
                    restoring={busy === 'restore'}
                    onRestore={(versionId) => void restore(versionId)}
                  />
                </section>
              )}
              {section === 'prompts' && (
                <section className="settings-content-section">
                  <SectionHeading
                    kicker="NODE PROMPTS"
                    title="调整业务 Prompt"
                    description="每个 Agent 节点都对应独立业务指令；输出 schema、grounding 和工具边界保持固定。"
                    action={
                      <span className="settings-fixed-badge">
                        <ShieldCheck aria-hidden="true" /> 合同固定
                      </span>
                    }
                  />
                  <PromptEditor
                    draft={draft}
                    selectedTask={selectedTask}
                    disabled={configEditLocked}
                    onSelectTask={setSelectedTask}
                    onChange={(task, value) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              prompts: { ...current.prompts, [task]: value },
                            }
                          : current,
                      )
                    }
                  />
                </section>
              )}
              {section === 'models' && (
                <section className="settings-content-section">
                  <SectionHeading
                    kicker="MODEL ROUTING"
                    title="配置白名单模型路由"
                    description="只允许服务端合同中的 DeepSeek 模型，页面不接受凭据或任意 provider URL。"
                  />
                  <ModelsEditor
                    draft={draft}
                    allowedModels={allowedModels}
                    disabled={configEditLocked}
                    onModelChange={(profile, model) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              routes: {
                                ...current.routes,
                                [profile]: {
                                  ...current.routes[profile],
                                  model,
                                },
                              } as ConfigModelRoutes,
                            }
                          : current,
                      )
                    }
                  />
                </section>
              )}
              {section === 'experiments' && (
                <section className="settings-content-section">
                  <ExperimentPanel
                    draft={draft}
                    dirty={dirty}
                    versions={versions}
                    feedbackContext={experimentFeedbackContext}
                    source={previewSource}
                    message={previewMessage}
                    previewRun={previewRun}
                    compareLeft={compareLeft}
                    compareRight={compareRight}
                    compareMessage={compareMessage}
                    compareRuns={compareRuns}
                    running={busy === 'preview' || busy === 'compare'}
                    onSourceChange={setPreviewSource}
                    onMessageChange={setPreviewMessage}
                    onRun={() => void runPreview()}
                    onCompareLeftChange={setCompareLeft}
                    onCompareRightChange={setCompareRight}
                    onCompareMessageChange={setCompareMessage}
                    onCompare={() => void runCompare()}
                    onRetryCompare={(index) => void retryCompare(index)}
                    onUseResultForFeedback={(runId) => {
                      setFeedbackForm((current) => ({ ...current, runId }));
                      setSection('feedback');
                    }}
                  />
                </section>
              )}
              {section === 'feedback' && (
                <section className="settings-content-section">
                  <FeedbackPanel
                    feedback={feedback}
                    form={feedbackForm}
                    editing={editingFeedback}
                    loading={feedbackLoading}
                    saving={busy !== null}
                    onFormChange={updateFeedbackForm}
                    onEditFormChange={updateEditingFeedback}
                    onSubmit={() => void submitFeedback()}
                    onEdit={beginEditFeedback}
                    onCancelEdit={() => setEditingFeedback(null)}
                    onUpdate={() => void saveFeedbackUpdate()}
                    onUseForExperiment={(record) =>
                      void reuseFeedbackForExperiment(record)
                    }
                  />
                  {feedbackError && (
                    <div className="settings-feedback-error">
                      <CircleAlert aria-hidden="true" />
                      {feedbackError.message}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void loadFeedback()}
                      >
                        重试
                      </Button>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      </div>

      <footer className="settings-footer-bar">
        <div>
          <span
            className={`settings-state-dot ${dirty ? 'is-dirty' : 'is-clean'}`}
          />
          <span>{dirty ? '草稿有未保存修改' : '草稿与服务端同步'}</span>
          {config?.active && (
            <small>active · {config.active.versionId.slice(0, 14)}…</small>
          )}
        </div>
        <div className="settings-footer-actions">
          <Button
            type="button"
            variant="outline"
            onClick={() => void saveDraft()}
            disabled={!draft || !dirty || busy !== null || configLoading}
          >
            {busy === 'save' ? (
              <LoaderCircle className="animate-spin" aria-hidden="true" />
            ) : (
              <Save aria-hidden="true" />
            )}{' '}
            保存草稿
          </Button>
          <Button
            type="button"
            onClick={() => void publish()}
            disabled={!draft || dirty || busy !== null || configLoading}
          >
            {busy === 'publish' ? (
              <LoaderCircle className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}{' '}
            发布配置
          </Button>
        </div>
      </footer>
    </div>
  );
}
