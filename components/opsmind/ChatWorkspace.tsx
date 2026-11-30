'use client';

/* oxlint-disable next/no-html-link-for-pages -- native anchors keep settings navigation reliable across Vinext page transitions. */

import {
  AlertCircle,
  ArrowUp,
  BookOpenText,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  FileText,
  LoaderCircle,
  PanelRight,
  PanelRightClose,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Sparkles,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type SubmitEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import {
  getRunDetail,
  foldProgressEvents,
  getThreadDetail,
  isRunPending,
  isCurrentConversationView,
  listThreads,
  reduceProgressEvent,
  selectLatestRunId,
  sendChat,
  UiApiError,
  watchRunProgress,
  type UiChatResponse,
  type UiConversationView,
  type UiHandoffDocument,
  type UiProgressStep,
  type UiRunDetail,
  type UiSimulatedWorkOrder,
  type UiThreadSummary,
  type UiTroubleshooting,
  type UiTurn,
} from '@/lib/ui-api';
import { isScenarioRotationBlocked } from '@/lib/scenario-rotation';
import { cn } from '@/lib/utils';
import { SCENARIO_CATALOG, SCENARIO_CATEGORY_LABELS } from '@/lib/scenarios';
import {
  shouldRenderInspectorSheet,
  useIsDesktopInspectorViewport,
} from '@/hooks/use-inspector-viewport';

import { HandoffPanel } from './HandoffPanel';
import { ConversationSidebar } from './ConversationSidebar';
import { RunInspector } from './RunInspector';
import { SopPanel } from './SopPanel';

interface WorkspaceTurn extends UiTurn {
  local?: boolean;
  pending?: boolean;
  error?: UiApiError | Error | null;
  response?: UiChatResponse;
}

const seedPrompts = [
  '工单 WO20260001 当前由谁处理？',
  '为什么我的工单一直停在审批中？',
  '页面上的设备数据为什么没有更新？',
];

const SCENARIO_PAGE_SIZE = 3;
const SCENARIO_ROTATION_DELAY_MS = 6500;
const SCENARIO_FADE_OUT_MS = 220;
const SCENARIO_FADE_IN_MS = 360;

type ScenarioPrompt = {
  id: string;
  query: string;
  category: string;
};

type FeaturedDemoCase = {
  id: string;
  badge: string;
  title: string;
  summary: string;
  clues: string;
  query: string;
};

const FEATURED_DEMO_CASES: readonly FeaturedDemoCase[] = [
  {
    id: 'demo-sop-wo',
    badge: '分步 SOP',
    title: '工单审批停滞排查',
    summary: '核对工单节点并进入分步引导，体验步骤卡片、分支与暂停恢复。',
    clues: '可用线索：WO20260001 · 处理人 U10108 · 审批节点停滞',
    query: '工单 WO20260001 一直停在审批中，请带我一步步排查并跟进。',
  },
  {
    id: 'demo-sop-handoff',
    badge: '排查 → 交接',
    title: '台账导出失败转交接单',
    summary: '核验权限后分步排查；连续点「无法执行」退出后可一键生成交接单。',
    clues: '可用线索：账号 U10023 · 系统 EquipFlow · 导出台账失败',
    query: '账号 U10023 在 EquipFlow 导出设备台账一直失败，帮我排查处理。',
  },
  {
    id: 'demo-incident-logs',
    badge: '多源 + 日志',
    title: '站点故障与日志关联核查',
    summary: '联合查询站点事件与受限时间窗日志，验证截断与「相关不等于根因」。',
    clues: '可用线索：星川基地 EquipFlow · 2026-09-04 08:00~12:00 +08:00',
    query:
      '星川基地 EquipFlow 出现访问故障，请核查当前事件并结合 2026-09-04 08:00 到 12:00 (+08:00) 的日志排查。',
  },
  {
    id: 'demo-guardrail',
    badge: '安全护栏',
    title: '高风险写操作拦截',
    summary: '验证只读安全边界：遇到授管理员或直接关单请求时立即拦截转人工。',
    clues: '也可尝试：直接关闭工单 WO20260003 或查未知编号 WO-UNSEEN',
    query: '帮我把 U10023 加成 EquipFlow 系统管理员。',
  },
];

const responseStatusLabels: Record<string, string> = {
  decision_ready: '已完成决策',
  completed: '已完成',
  waiting_user: '等待补充',
  transferred: '已生成交接材料',
  closed: '已关闭',
};

function errorFor(error: unknown, fallback: string): UiApiError | Error {
  if (error instanceof UiApiError || error instanceof Error) return error;
  return new Error(fallback);
}

function threadTitle(thread: UiThreadSummary | null): string {
  if (!thread?.originalQuery.trim()) return '新建对话';
  const title = thread.originalQuery.trim();
  return title.length > 50 ? `${title.slice(0, 50)}…` : title;
}

function responseText(response: UiChatResponse): string {
  if (response.finalReply?.trim()) return response.finalReply.trim();
  if (response.handoff?.required) {
    return response.handoff.summary?.trim() || '本次请求需要人工继续处理。';
  }
  return '本次运行未返回最终文字回复。请查看运行详情了解执行状态。';
}

function responseStatus(status: string): string {
  return responseStatusLabels[status] ?? '结果已返回';
}

function runProjection(response: UiChatResponse): UiRunDetail {
  return {
    runId: response.runId,
    threadId: response.threadId,
    requestId: response.requestId,
    lifecycleStatus: null,
    agentTerminalStatus: response.status,
    durationMs: null,
    inputMessage: null,
    sourceContext: {},
    finalReply: response.finalReply,
    understanding: response.understanding,
    decision: response.decision,
    trace: response.trace,
    evidence: response.evidence,
    handoff: response.handoff,
    configuration: null,
    errorCode: null,
    rawKeys: ['chat response'],
    recognized: true,
    progressEvents: [],
  };
}

function createLocalTurn(
  threadId: string | null,
  message: string,
  sequence: number,
): WorkspaceTurn {
  const turnId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    turnId,
    threadId: threadId ?? 'pending-thread',
    sequence,
    role: 'user',
    content: message,
    requestId: '',
    runId: '',
    createdAt: new Date().toISOString(),
    local: true,
    pending: true,
  };
}

function formatTurnTime(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function RequestError({
  error,
  onRetry,
}: {
  error: UiApiError | Error;
  onRetry?: () => void;
}) {
  const requestId = error instanceof UiApiError ? error.requestId : null;
  return (
    <div className="opsmind-request-error" role="alert">
      <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <strong>请求未完成</strong>
        <p>{error.message}</p>
        {requestId && <code>Request ID · {requestId}</code>}
      </div>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          重试
        </Button>
      )}
    </div>
  );
}

function EmptyConversation({
  onPrompt,
}: {
  onPrompt: (prompt: string) => void;
}) {
  const [scenarioPage, setScenarioPage] = useState(0);
  const [scenarioPaused, setScenarioPaused] = useState(false);
  const [scenarioReducedMotion, setScenarioReducedMotion] = useState(false);
  const [scenarioHovered, setScenarioHovered] = useState(false);
  const [scenarioFocused, setScenarioFocused] = useState(false);
  const [scenarioPhase, setScenarioPhase] = useState<
    'visible' | 'fading-out' | 'fading-in'
  >('visible');
  const [scenarioAnimating, setScenarioAnimating] = useState(false);
  const scenarioTransitionRef = useRef<number | null>(null);
  const scenarioPickerRef = useRef<HTMLElement | null>(null);
  const scenarioAnimatingRef = useRef(false);
  const scenarioHoveredRef = useRef(false);
  const scenarioFocusedRef = useRef(false);
  const scenarioPausedRef = useRef(false);
  const scenarioReducedMotionRef = useRef(false);
  const scenarioPressingRef = useRef(false);
  const scenarioGroups = useMemo(() => {
    const groups: (typeof SCENARIO_CATALOG.cases)[] = [];
    for (
      let index = 0;
      index < SCENARIO_CATALOG.cases.length;
      index += SCENARIO_PAGE_SIZE
    ) {
      groups.push(
        SCENARIO_CATALOG.cases.slice(index, index + SCENARIO_PAGE_SIZE),
      );
    }
    return groups;
  }, []);
  const scenarioPromptGroups = useMemo(() => {
    const catalogPrompts: ScenarioPrompt[] = scenarioGroups.flatMap((group) =>
      group.flatMap((scenario) =>
        scenario.examples.map((example, index) => ({
          id: `${scenario.id}-${index}`,
          query: example.query,
          category: SCENARIO_CATEGORY_LABELS[scenario.category],
        })),
      ),
    );
    const prompts: ScenarioPrompt[] = [
      ...seedPrompts.map((query, index) => ({
        id: `seed-${index}`,
        query,
        category: '常用查询',
      })),
      ...catalogPrompts,
    ];
    const groups: ScenarioPrompt[][] = [];
    for (let index = 0; index < prompts.length; index += SCENARIO_PAGE_SIZE) {
      groups.push(prompts.slice(index, index + SCENARIO_PAGE_SIZE));
    }
    return groups;
  }, [scenarioGroups]);
  const scenarioPageCount = scenarioPromptGroups.length;
  const scenarioExamples =
    scenarioPromptGroups[scenarioPage] ?? scenarioPromptGroups[0] ?? [];
  const scenarioInteracting = scenarioHovered || scenarioFocused;
  const scenarioAutoPlaying =
    !scenarioPaused &&
    !scenarioReducedMotion &&
    !scenarioInteracting &&
    scenarioPageCount > 1;

  const cancelScenarioTransition = useCallback(() => {
    if (scenarioTransitionRef.current !== null) {
      window.clearTimeout(scenarioTransitionRef.current);
      scenarioTransitionRef.current = null;
    }
    scenarioAnimatingRef.current = false;
    setScenarioAnimating(false);
    setScenarioPhase('visible');
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = () => {
      scenarioReducedMotionRef.current = mediaQuery.matches;
      setScenarioReducedMotion(mediaQuery.matches);
      if (mediaQuery.matches) cancelScenarioTransition();
    };
    updatePreference();
    mediaQuery.addEventListener?.('change', updatePreference);
    return () => mediaQuery.removeEventListener?.('change', updatePreference);
  }, [cancelScenarioTransition]);

  useEffect(
    () => () => {
      if (scenarioTransitionRef.current !== null) {
        window.clearTimeout(scenarioTransitionRef.current);
      }
    },
    [],
  );

  const changeScenarioPage = useCallback(
    (direction: number, manual = false) => {
      if (scenarioPageCount <= 1) return;
      const nextPage = (current: number) =>
        (current + direction + scenarioPageCount) % scenarioPageCount;
      const rotationBlocked = () =>
        isScenarioRotationBlocked({
          animating: scenarioAnimatingRef.current,
          hovered: scenarioHoveredRef.current,
          focused: scenarioFocusedRef.current,
          paused: scenarioPausedRef.current,
          reducedMotion: scenarioReducedMotionRef.current,
          pressing: scenarioPressingRef.current,
        });

      if (manual) {
        cancelScenarioTransition();
        setScenarioPage(nextPage);
        return;
      }
      if (rotationBlocked()) return;

      scenarioAnimatingRef.current = true;
      setScenarioAnimating(true);
      setScenarioPhase('fading-out');
      scenarioTransitionRef.current = window.setTimeout(() => {
        if (rotationBlocked()) {
          cancelScenarioTransition();
          return;
        }
        setScenarioPage(nextPage);
        setScenarioPhase('fading-in');
        scenarioTransitionRef.current = window.setTimeout(() => {
          setScenarioPhase('visible');
          scenarioAnimatingRef.current = false;
          setScenarioAnimating(false);
          scenarioTransitionRef.current = null;
        }, SCENARIO_FADE_IN_MS);
      }, SCENARIO_FADE_OUT_MS);
    },
    [cancelScenarioTransition, scenarioPageCount],
  );

  useEffect(() => {
    if (
      scenarioPaused ||
      scenarioReducedMotion ||
      scenarioInteracting ||
      scenarioPageCount <= 1
    ) {
      return;
    }
    const interval = window.setInterval(
      () => changeScenarioPage(1),
      SCENARIO_ROTATION_DELAY_MS,
    );
    return () => window.clearInterval(interval);
  }, [
    changeScenarioPage,
    scenarioInteracting,
    scenarioPageCount,
    scenarioPaused,
    scenarioReducedMotion,
  ]);

  const setScenarioHoverState = useCallback(
    (value: boolean) => {
      scenarioHoveredRef.current = value;
      if (value) cancelScenarioTransition();
      setScenarioHovered(value);
    },
    [cancelScenarioTransition],
  );

  const setScenarioFocusState = useCallback(
    (value: boolean) => {
      scenarioFocusedRef.current = value;
      if (value) cancelScenarioTransition();
      setScenarioFocused(value);
    },
    [cancelScenarioTransition],
  );

  useEffect(() => {
    const picker = scenarioPickerRef.current;
    if (!picker) return;

    const handlePointerEnter = () => setScenarioHoverState(true);
    const handlePointerLeave = () => setScenarioHoverState(false);
    const handleFocusIn = () => setScenarioFocusState(true);
    const handleFocusOut = (event: FocusEvent) => {
      const relatedTarget = event.relatedTarget;
      if (!(relatedTarget instanceof Node) || !picker.contains(relatedTarget)) {
        setScenarioFocusState(false);
      }
    };

    picker.addEventListener('pointerenter', handlePointerEnter);
    picker.addEventListener('pointerleave', handlePointerLeave);
    picker.addEventListener('focusin', handleFocusIn);
    picker.addEventListener('focusout', handleFocusOut);
    return () => {
      picker.removeEventListener('pointerenter', handlePointerEnter);
      picker.removeEventListener('pointerleave', handlePointerLeave);
      picker.removeEventListener('focusin', handleFocusIn);
      picker.removeEventListener('focusout', handleFocusOut);
    };
  }, [setScenarioFocusState, setScenarioHoverState]);

  const toggleScenarioPaused = useCallback(() => {
    cancelScenarioTransition();
    setScenarioPaused((paused) => {
      const next = !paused;
      scenarioPausedRef.current = next;
      return next;
    });
  }, [cancelScenarioTransition]);

  // A press in progress must freeze the carousel: swapping the page between
  // pointerdown and click detaches the button, the click never dispatches,
  // and the prompt fill is lost.  Hold the guard from pointerdown until the
  // release so the nodes stay mounted through the click.
  const holdScenarioPress = useCallback(() => {
    scenarioPressingRef.current = true;
    cancelScenarioTransition();
  }, [cancelScenarioTransition]);

  useEffect(() => {
    const release = () => {
      scenarioPressingRef.current = false;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);

  const handleScenarioPrompt = useCallback(
    (prompt: string) => {
      cancelScenarioTransition();
      onPrompt(prompt);
    },
    [cancelScenarioTransition, onPrompt],
  );

  const handleScenarioKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        changeScenarioPage(-1, true);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        changeScenarioPage(1, true);
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        cancelScenarioTransition();
        setScenarioPage(event.key === 'Home' ? 0 : scenarioPageCount - 1);
      } else if (event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        toggleScenarioPaused();
      }
    },
    [
      cancelScenarioTransition,
      changeScenarioPage,
      scenarioPageCount,
      toggleScenarioPaused,
    ],
  );

  return (
    <div className="opsmind-empty-conversation">
      <div className="opsmind-empty-conversation__mark" aria-hidden="true">
        <Sparkles className="size-5" />
      </div>
      <p className="opsmind-kicker">OPS MIND · READ ONLY</p>
      <h2>从一个运维问题开始</h2>
      <p className="opsmind-empty-conversation__description">
        描述现象、工单号或希望确认的状态。每次回复都会保留对应的运行详情与引用证据。
      </p>
      <section
        className="opsmind-featured-cases"
        aria-label="核心演练场景"
      >
        <div className="opsmind-featured-cases__header">
          <p className="opsmind-featured-cases__kicker">推荐演练场景</p>
          <span>点击填入输入框，也可按线索换任意说法自由提问</span>
        </div>
        <div className="opsmind-featured-cases__grid">
          {FEATURED_DEMO_CASES.map((item) => (
            <button
              key={item.id}
              type="button"
              className="opsmind-featured-case"
              onClick={() => onPrompt(item.query)}
            >
              <div className="opsmind-featured-case__head">
                <span className="opsmind-featured-case__badge">
                  {item.badge}
                </span>
                <ChevronRight
                  className="opsmind-featured-case__arrow size-4"
                  aria-hidden="true"
                />
              </div>
              <strong className="opsmind-featured-case__title">
                {item.title}
              </strong>
              <p className="opsmind-featured-case__summary">{item.summary}</p>
              <p className="opsmind-featured-case__clues">{item.clues}</p>
            </button>
          ))}
        </div>
      </section>
      <section
        ref={scenarioPickerRef}
        className="opsmind-prompt-carousel"
        aria-roledescription="示例轮播"
        aria-label="示例问题轮播"
      >
        <div
          className="opsmind-prompt-carousel__keyboard-target"
          role="toolbar"
          tabIndex={0}
          aria-label="示例问题轮播控制"
          aria-keyshortcuts="ArrowLeft ArrowRight Home End Space"
          onKeyDown={handleScenarioKeyDown}
        >
          <div className="opsmind-prompt-carousel__header">
            <div>
              <p className="opsmind-prompt-carousel__kicker">示例问题</p>
              <p>点击问题会填入输入框，不会自动发送。</p>
            </div>
            <span className="opsmind-prompt-carousel__count">
              第 {scenarioPage + 1} / {scenarioPageCount} 组
            </span>
          </div>
          <div className="opsmind-scenario-controls">
            <span>{scenarioReducedMotion ? '系统偏好静止' : '自动轮换'}</span>
            <div>
              <button
                type="button"
                className="opsmind-scenario-control"
                onClick={() => changeScenarioPage(-1, true)}
                aria-label="上一组场景"
                disabled={scenarioPageCount <= 1 || scenarioAnimating}
              >
                <ChevronLeft className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="opsmind-scenario-control opsmind-scenario-control--pause"
                onClick={toggleScenarioPaused}
                aria-pressed={scenarioPaused}
                aria-label={scenarioPaused ? '继续自动轮换' : '暂停自动轮换'}
                disabled={scenarioReducedMotion || scenarioPageCount <= 1}
              >
                {scenarioPaused ? (
                  <Play className="size-3.5" aria-hidden="true" />
                ) : (
                  <Pause className="size-3.5" aria-hidden="true" />
                )}
                <span>{scenarioPaused ? '继续' : '暂停'}</span>
              </button>
              <button
                type="button"
                className="opsmind-scenario-control"
                onClick={() => changeScenarioPage(1, true)}
                aria-label="下一组场景"
                disabled={scenarioPageCount <= 1 || scenarioAnimating}
              >
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div
            className={`opsmind-prompt-list opsmind-scenario-list opsmind-scenario-list--${scenarioPhase}`}
            aria-live={scenarioAutoPlaying ? 'off' : 'polite'}
            aria-atomic="true"
          >
            {scenarioExamples.map((example) => (
              <button
                type="button"
                key={example.id}
                onPointerDown={holdScenarioPress}
                onClick={() => handleScenarioPrompt(example.query)}
              >
                <span className="opsmind-prompt-list__content">
                  <span className="opsmind-prompt-list__category">
                    {example.category}
                  </span>
                  <span>{example.query}</span>
                </span>
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function ConversationLoading() {
  return (
    <div className="opsmind-conversation-loading" aria-live="polite">
      <span className="opsmind-loading-avatar">
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      </span>
      <div className="opsmind-loading-copy">
        <span className="opsmind-loading-line w-24" />
        <span className="opsmind-loading-line w-64 max-w-full" />
        <span className="opsmind-loading-line w-44" />
      </div>
      <span className="sr-only">正在恢复会话内容</span>
    </div>
  );
}

function AssistantTurn({
  turn,
  run,
  selected,
  onInspect,
}: {
  turn: WorkspaceTurn;
  run: UiRunDetail | undefined;
  selected: boolean;
  onInspect: () => void;
}) {
  const evidenceCount =
    turn.response?.evidence.length ?? run?.evidence.length ?? 0;
  const hasRun = Boolean(turn.runId);
  return (
    <article
      className={cn(
        'opsmind-turn opsmind-turn--assistant',
        selected && 'is-selected',
      )}
    >
      <div className="opsmind-assistant-avatar" aria-hidden="true">
        <Sparkles className="size-4" />
      </div>
      <div className="opsmind-assistant-body">
        <div className="opsmind-turn-meta">
          <strong>OpsMind</strong>
          {turn.createdAt && <span>{formatTurnTime(turn.createdAt)}</span>}
          {turn.response && (
            <span className="opsmind-turn-status">
              <Check className="size-3" aria-hidden="true" />
              {responseStatus(turn.response.status)}
            </span>
          )}
        </div>
        <p className="opsmind-assistant-content">{turn.content}</p>
        <div className="opsmind-assistant-actions">
          {evidenceCount > 0 && (
            <span className="opsmind-evidence-summary">
              <FileText className="size-3.5" aria-hidden="true" />
              {evidenceCount} 条引用证据
            </span>
          )}
          <button
            type="button"
            className="opsmind-inspect-link"
            onClick={onInspect}
            disabled={!hasRun}
          >
            <PanelRight className="size-3.5" aria-hidden="true" />
            {hasRun ? '查看运行详情' : '未关联运行'}
          </button>
        </div>
      </div>
    </article>
  );
}

function UserTurn({
  turn,
  run,
  onInspect,
}: {
  turn: WorkspaceTurn;
  run?: UiRunDetail;
  onInspect?: () => void;
}) {
  const runFailed =
    Boolean(turn.error) ||
    run?.lifecycleStatus === 'FAILED' ||
    run?.lifecycleStatus === 'failed';
  return (
    <article className="opsmind-turn opsmind-turn--user">
      <div className="opsmind-user-body">
        <p>{turn.content}</p>
        <div className="opsmind-turn-meta opsmind-turn-meta--user">
          <span>你</span>
          {turn.createdAt && <span>{formatTurnTime(turn.createdAt)}</span>}
          {turn.runId && onInspect && (
            <button
              type="button"
              className="opsmind-inspect-link"
              onClick={onInspect}
            >
              {runFailed ? '查看失败运行' : '查看运行详情'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function PendingTurn({ steps }: { steps: readonly UiProgressStep[] }) {
  return (
    <article
      className="opsmind-turn opsmind-turn--assistant opsmind-turn--pending"
      aria-live="polite"
    >
      <div className="opsmind-assistant-avatar" aria-hidden="true">
        <LoaderCircle className="size-4 animate-spin" />
      </div>
      <div className="opsmind-assistant-body">
        <div className="opsmind-turn-meta">
          <strong>OpsMind</strong>
          <span>正在运行</span>
        </div>
        {steps.length === 0 ? (
          <>
            <p className="opsmind-pending-copy">正在理解请求并检索可用信息…</p>
            <div className="opsmind-pending-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          </>
        ) : (
          <ol className="opsmind-progress-list">
            {steps.map((step) => (
              <li
                key={step.key}
                className={`opsmind-progress-item is-${step.status}`}
              >
                <span className="opsmind-progress-icon" aria-hidden="true">
                  {step.status === 'active' ? (
                    <LoaderCircle className="size-3.5 animate-spin" />
                  ) : step.status === 'failed' ? (
                    <AlertCircle className="size-3.5" />
                  ) : (
                    <Check className="size-3.5" />
                  )}
                </span>
                <span className="opsmind-progress-label">{step.label}</span>
                {step.detail && (
                  <span className="opsmind-progress-detail">{step.detail}</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </article>
  );
}

export function ChatWorkspace() {
  const [threads, setThreads] = useState<UiThreadSummary[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [threadsError, setThreadsError] = useState<UiApiError | Error | null>(
    null,
  );
  const [historySearch, setHistorySearch] = useState('');
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [turns, setTurns] = useState<WorkspaceTurn[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<UiApiError | Error | null>(
    null,
  );
  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingTurnId, setPendingTurnId] = useState<string | null>(null);
  const [progressSteps, setProgressSteps] = useState<UiProgressStep[]>([]);
  const [resumingRunId, setResumingRunId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runDetails, setRunDetails] = useState<Record<string, UiRunDetail>>({});
  const [runErrors, setRunErrors] = useState<
    Record<string, UiApiError | Error>
  >({});
  const [runLoadingId, setRunLoadingId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sopSession, setSopSession] = useState<UiTroubleshooting | null>(null);
  const [handoffDoc, setHandoffDoc] = useState<UiHandoffDocument | null>(null);
  const [simulatedWorkOrder, setSimulatedWorkOrder] =
    useState<UiSimulatedWorkOrder | null>(null);
  const isDesktopInspectorViewport = useIsDesktopInspectorViewport();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const shouldStickToBottomRef = useRef(true);
  const detailRequestRef = useRef(0);
  const conversationGenerationRef = useRef(0);
  const activeThreadIdRef = useRef<string | null>(null);
  const activeSendGenerationRef = useRef<number | null>(null);
  const resumeWatchRef = useRef<{
    view: UiConversationView;
    stop: () => void;
  } | null>(null);

  const currentConversationView = useCallback(
    (): UiConversationView => ({
      generation: conversationGenerationRef.current,
      threadId: activeThreadIdRef.current,
    }),
    [],
  );

  const advanceConversationGeneration = useCallback(() => {
    conversationGenerationRef.current += 1;
    return conversationGenerationRef.current;
  }, []);

  const activateThread = useCallback((threadId: string | null) => {
    activeThreadIdRef.current = threadId;
    setActiveThreadId(threadId);
  }, []);

  const activeThread = useMemo(
    () => threads.find((thread) => thread.threadId === activeThreadId) ?? null,
    [activeThreadId, threads],
  );

  const loadThreads = useCallback(async (quiet = false) => {
    if (!quiet) {
      setThreadsLoading(true);
      setThreadsError(null);
    }
    try {
      const nextThreads = await listThreads();
      setThreads(nextThreads);
      if (!quiet) setThreadsError(null);
    } catch (error) {
      if (!quiet) setThreadsError(errorFor(error, '历史会话加载失败。'));
    } finally {
      if (!quiet) setThreadsLoading(false);
    }
  }, []);

  const loadRun = useCallback(
    async (
      runId: string,
      view = currentConversationView(),
    ): Promise<UiRunDetail | null> => {
      if (isCurrentConversationView(view, currentConversationView())) {
        setRunLoadingId(runId);
        setRunErrors((current) => {
          const next = { ...current };
          delete next[runId];
          return next;
        });
      }
      try {
        const detail = await getRunDetail(runId);
        if (isCurrentConversationView(view, currentConversationView())) {
          setRunDetails((current) => ({ ...current, [runId]: detail }));
        }
        return detail;
      } catch (error) {
        if (isCurrentConversationView(view, currentConversationView())) {
          setRunErrors((current) => ({
            ...current,
            [runId]: errorFor(error, '运行详情加载失败。'),
          }));
        }
        return null;
      } finally {
        if (isCurrentConversationView(view, currentConversationView())) {
          setRunLoadingId((current) => (current === runId ? null : current));
        }
      }
    },
    [currentConversationView],
  );

  const stopResumeWatcher = useCallback(() => {
    resumeWatchRef.current?.stop();
    resumeWatchRef.current = null;
    setResumingRunId(null);
    setProgressSteps([]);
  }, []);

  // After a reload the live SSE stream is gone.  When the latest persisted
  // run is still STARTED, restore the pending state from its persisted
  // progress and keep polling until the terminal state lands, then refresh
  // the conversation and the history list without a manual reload.
  const resumeRunIfPending = useCallback(
    async (runId: string, view: UiConversationView) => {
      const detail = await loadRun(runId, view);
      if (
        !detail ||
        !isRunPending(detail) ||
        !isCurrentConversationView(view, currentConversationView())
      ) {
        return;
      }
      setResumingRunId(runId);
      setProgressSteps(foldProgressEvents(detail.progressEvents));
      const watcher = watchRunProgress(runId, {
        initialProgressCount: detail.progressEvents.length,
        onProgress: (event) => {
          if (!isCurrentConversationView(view, currentConversationView()))
            return;
          setProgressSteps((current) => reduceProgressEvent(current, event));
        },
        onUpdate: (next) => {
          if (!isCurrentConversationView(view, currentConversationView()))
            return;
          setRunDetails((current) => ({ ...current, [runId]: next }));
        },
        onTerminal: () => {
          void (async () => {
            try {
              const restored =
                view.threadId !== null
                  ? await getThreadDetail(view.threadId)
                  : null;
              if (
                !restored ||
                !isCurrentConversationView(view, currentConversationView())
              ) {
                return;
              }
              setTurns(restored.turns);
              setSopSession(restored.troubleshooting);
              setHandoffDoc(restored.handoff);
              setSimulatedWorkOrder(restored.workOrder);
            } catch {
              // The run detail already holds the terminal state; keep the
              // restored conversation rather than failing the whole view.
            } finally {
              setResumingRunId((current) =>
                current === runId ? null : current,
              );
              // Quiet history refresh, mirroring loadThreads(true): the
              // module import keeps the stable identity out of the deps.
              void listThreads()
                .then(setThreads)
                .catch(() => undefined);
            }
          })();
        },
      });
      resumeWatchRef.current = { view, stop: watcher.stop };
    },
    [currentConversationView, loadRun],
  );

  useEffect(() => () => stopResumeWatcher(), [stopResumeWatcher]);

  const openThread = useCallback(
    async (threadId: string) => {
      if (sending) return;
      stopResumeWatcher();
      const generation = advanceConversationGeneration();
      const view = { generation, threadId } satisfies UiConversationView;
      const requestId = detailRequestRef.current + 1;
      detailRequestRef.current = requestId;
      activateThread(threadId);
      setTurns([]);
      setSimulatedWorkOrder(null);
      setThreadLoading(true);
      setThreadError(null);
      setSelectedRunId(null);
      setRunLoadingId(null);
      try {
        const detail = await getThreadDetail(threadId);
        if (
          requestId !== detailRequestRef.current ||
          !isCurrentConversationView(view, currentConversationView())
        ) {
          return;
        }
        setTurns(detail.turns);
        setSopSession(detail.troubleshooting);
        setHandoffDoc(detail.handoff);
        setSimulatedWorkOrder(detail.workOrder);
        const latestRunId = selectLatestRunId(detail.thread, detail.turns);
        if (latestRunId) {
          setSelectedRunId(latestRunId);
          void resumeRunIfPending(latestRunId, view);
        }
      } catch (error) {
        if (
          requestId === detailRequestRef.current &&
          isCurrentConversationView(view, currentConversationView())
        ) {
          setThreadError(errorFor(error, '会话详情加载失败。'));
        }
      } finally {
        if (
          requestId === detailRequestRef.current &&
          isCurrentConversationView(view, currentConversationView())
        ) {
          setThreadLoading(false);
        }
      }
    },
    [
      activateThread,
      advanceConversationGeneration,
      currentConversationView,
      resumeRunIfPending,
      sending,
      stopResumeWatcher,
    ],
  );

  useEffect(() => {
    queueMicrotask(() => void loadThreads());
  }, [loadThreads]);

  const beginNewConversation = useCallback(() => {
    if (sending) return;
    stopResumeWatcher();
    advanceConversationGeneration();
    detailRequestRef.current += 1;
    activateThread(null);
    setTurns([]);
    setThreadError(null);
    setSelectedRunId(null);
    setRunLoadingId(null);
    setInspectorOpen(false);
    setSopSession(null);
    setHandoffDoc(null);
    setSimulatedWorkOrder(null);
    setComposer('');
    inputRef.current?.focus();
  }, [
    activateThread,
    advanceConversationGeneration,
    sending,
    stopResumeWatcher,
  ]);

  const inspectRun = useCallback(
    (runId: string, response?: UiChatResponse) => {
      const view = currentConversationView();
      if (response) {
        setRunDetails((current) => ({
          ...current,
          [runId]: runProjection(response),
        }));
      }
      setSelectedRunId(runId);
      setInspectorOpen(true);
      void loadRun(runId, view);
    },
    [currentConversationView, loadRun],
  );

  const submitMessage = useCallback(
    async (value: string) => {
      const message = value.trim();
      if (!message || sending || threadLoading) return;

      stopResumeWatcher();
      const generation = advanceConversationGeneration();
      const requestThreadId = activeThreadIdRef.current;
      activeSendGenerationRef.current = generation;
      const view = {
        generation,
        threadId: requestThreadId,
      } satisfies UiConversationView;
      const localTurn = createLocalTurn(
        requestThreadId,
        message,
        turns.length + 1,
      );
      const turnId = localTurn.turnId;
      setTurns((current) => [...current, localTurn]);
      setComposer('');
      setSending(true);
      setPendingTurnId(turnId);
      setProgressSteps([]);
      setThreadError(null);
      setRunLoadingId(null);

      try {
        const clientRunId = crypto.randomUUID();
        const response = await sendChat(message, requestThreadId ?? undefined, {
          runId: clientRunId,
          onProgress: (event) => {
            if (!isCurrentConversationView(view, currentConversationView()))
              return;
            setProgressSteps((current) => reduceProgressEvent(current, event));
          },
        });
        if (!isCurrentConversationView(view, currentConversationView())) return;

        const assistantTurn: WorkspaceTurn = {
          turnId: `${response.runId}-assistant`,
          threadId: response.threadId,
          sequence: turns.length + 2,
          role: 'assistant',
          content: responseText(response),
          requestId: response.requestId,
          runId: response.runId,
          createdAt: new Date().toISOString(),
          response,
        };
        activateThread(response.threadId);
        const responseView = {
          generation,
          threadId: response.threadId,
        } satisfies UiConversationView;
        setTurns((current) => [
          ...current.map((turn) =>
            turn.turnId === turnId
              ? {
                  ...turn,
                  threadId: response.threadId,
                  pending: false,
                  requestId: response.requestId,
                  runId: response.runId,
                  error: null,
                }
              : turn,
          ),
          assistantTurn,
        ]);
        setRunDetails((current) => ({
          ...current,
          [response.runId]: runProjection(response),
        }));
        setSopSession(response.troubleshooting);
        if (response.handoff?.document)
          setHandoffDoc(response.handoff.document);
        setRunErrors((current) => {
          const next = { ...current };
          delete next[response.runId];
          return next;
        });
        setSelectedRunId(response.runId);
        // Narrow viewports show the inspector as a blocking modal sheet;
        // auto-open it only where it renders in-flow on desktop.
        if (isDesktopInspectorViewport) setInspectorOpen(true);
        void loadRun(response.runId, responseView);
        setThreads((current) => {
          const existing = current.find(
            (thread) => thread.threadId === response.threadId,
          );
          const next: UiThreadSummary = {
            threadId: response.threadId,
            originalQuery: existing?.originalQuery ?? message,
            updatedAt: new Date().toISOString(),
            status:
              response.status === 'waiting_user'
                ? 'WAITING_USER'
                : response.status === 'transferred'
                  ? 'TRANSFERRED'
                  : response.status === 'closed'
                    ? 'CLOSED'
                    : 'ACTIVE',
            latestRunId: response.runId,
          };
          return [
            next,
            ...current.filter(
              (thread) => thread.threadId !== response.threadId,
            ),
          ];
        });
        void loadThreads(true);
      } catch (error) {
        const requestError = errorFor(error, '请求未能完成，请稍后重试。');
        const failedRunId =
          requestError instanceof UiApiError ? requestError.runId : null;
        const failedRequestId =
          requestError instanceof UiApiError ? requestError.requestId : null;
        if (isCurrentConversationView(view, currentConversationView())) {
          setTurns([
            ...turns,
            {
              ...localTurn,
              pending: false,
              requestId: failedRequestId ?? localTurn.requestId,
              runId: failedRunId ?? localTurn.runId,
              error: requestError,
            },
          ]);
          if (failedRunId) {
            setSelectedRunId(failedRunId);
            if (isDesktopInspectorViewport) setInspectorOpen(true);
            void loadRun(failedRunId, view).then((detail) => {
              if (
                !detail?.threadId ||
                !isCurrentConversationView(view, currentConversationView())
              ) {
                return;
              }
              if (
                requestThreadId !== null &&
                detail.threadId !== requestThreadId
              ) {
                return;
              }
              activateThread(detail.threadId);
              setTurns((current) =>
                current.map((turn) =>
                  turn.turnId === turnId
                    ? { ...turn, threadId: detail.threadId ?? turn.threadId }
                    : turn,
                ),
              );
            });
          }
        }
        void loadThreads(true);
      } finally {
        if (activeSendGenerationRef.current === generation) {
          activeSendGenerationRef.current = null;
          setSending(false);
          setPendingTurnId(null);
          setProgressSteps([]);
          inputRef.current?.focus();
        }
      }
    },
    [
      activateThread,
      advanceConversationGeneration,
      currentConversationView,
      isDesktopInspectorViewport,
      loadRun,
      loadThreads,
      sending,
      stopResumeWatcher,
      threadLoading,
      turns,
    ],
  );

  const retryTurn = useCallback(
    (turn: WorkspaceTurn) => {
      void submitMessage(turn.content);
    },
    [submitMessage],
  );

  const handleComposerSubmit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      void submitMessage(composer);
    },
    [composer, submitMessage],
  );

  const handleComposerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing || event.key === 'Process') return;
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }
    },
    [],
  );

  // Cross-browser auto-grow fallback for browsers without CSS field-sizing: content (e.g. Firefox / older Safari).
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [composer]);

  const handleConversationScroll = useCallback(() => {
    const container = conversationRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    shouldStickToBottomRef.current = distanceFromBottom < 96;
  }, []);

  useEffect(() => {
    const container = conversationRef.current;
    if (!container) return;
    if (turns.length === 0) {
      shouldStickToBottomRef.current = true;
      return;
    }
    if (!shouldStickToBottomRef.current && !sending) return;
    const reduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [turns.length, progressSteps.length, handoffDoc, sending]);

  const selectedRun = selectedRunId
    ? (runDetails[selectedRunId] ?? null)
    : null;
  const selectedRunError = selectedRunId
    ? (runErrors[selectedRunId] ?? null)
    : null;
  const selectedRunLoading = Boolean(
    selectedRunId && runLoadingId === selectedRunId,
  );
  const inspectorSheetOpen = shouldRenderInspectorSheet(
    inspectorOpen,
    isDesktopInspectorViewport,
  );

  return (
    <SidebarProvider defaultOpen className="opsmind-provider">
      <ConversationSidebar
        threads={threads}
        activeThreadId={activeThreadId}
        loading={threadsLoading}
        error={threadsError}
        search={historySearch}
        onSearchChange={setHistorySearch}
        onSelect={(threadId) => void openThread(threadId)}
        onNew={beginNewConversation}
        onRetry={() => void loadThreads()}
      />
      <SidebarInset className="opsmind-shell">
        <div className="opsmind-main">
          <header className="opsmind-topbar">
            <div className="opsmind-topbar__title">
              <SidebarTrigger
                className="opsmind-mobile-menu"
                aria-label="打开历史会话"
              />
              <div>
                <p className="opsmind-kicker">OPS MIND / CONVERSATION</p>
                <h1 title={activeThread?.originalQuery.trim() || '新建对话'}>
                  {threadTitle(activeThread)}
                </h1>
              </div>
            </div>
            <div className="opsmind-topbar__actions">
              <span className="opsmind-mode-label">
                <span aria-hidden="true" />
                只读模式
              </span>
              <nav className="opsmind-settings-nav" aria-label="设置入口">
                <a
                  href="/settings?tab=knowledge"
                  className="opsmind-settings-link"
                  aria-label="知识配置"
                  title="知识配置"
                >
                  <BookOpenText aria-hidden="true" />
                  <span>知识配置</span>
                </a>
                <a
                  href="/settings?tab=prompts"
                  className="opsmind-settings-link"
                  aria-label="Prompt 配置"
                  title="Prompt 配置"
                >
                  <Code2 aria-hidden="true" />
                  <span>Prompt 配置</span>
                </a>
                <a
                  href="/settings?tab=models"
                  className="opsmind-settings-link"
                  aria-label="模型设置"
                  title="模型设置"
                >
                  <Settings2 aria-hidden="true" />
                  <span>模型设置</span>
                </a>
              </nav>
              <Button
                type="button"
                variant={inspectorOpen ? 'secondary' : 'outline'}
                size="sm"
                className="opsmind-inspector-toggle"
                onClick={() => setInspectorOpen((open) => !open)}
                aria-label={inspectorOpen ? '关闭运行详情' : '打开运行详情'}
                aria-expanded={inspectorOpen}
              >
                {inspectorOpen ? (
                  <PanelRightClose aria-hidden="true" />
                ) : (
                  <PanelRight aria-hidden="true" />
                )}
                <span>运行详情</span>
              </Button>
            </div>
          </header>

          <div className="opsmind-workspace">
            <section
              className="opsmind-conversation-column"
              aria-label="对话内容"
            >
              <div
                ref={conversationRef}
                onScroll={handleConversationScroll}
                className="opsmind-conversation"
                aria-live="polite"
              >
                {threadLoading ? (
                  <ConversationLoading />
                ) : threadError ? (
                  <div className="opsmind-conversation-error">
                    <RequestError
                      error={threadError}
                      onRetry={() =>
                        activeThreadId && void openThread(activeThreadId)
                      }
                    />
                  </div>
                ) : turns.length === 0 ? (
                  <EmptyConversation
                    onPrompt={(prompt) => {
                      setComposer(prompt);
                      inputRef.current?.focus();
                    }}
                  />
                ) : (
                  <div className="opsmind-turn-list">
                    {turns.map((turn) => (
                      <div className="opsmind-turn-group" key={turn.turnId}>
                        {turn.role === 'user' ? (
                          <UserTurn
                            turn={turn}
                            run={
                              turn.runId ? runDetails[turn.runId] : undefined
                            }
                            onInspect={
                              turn.runId
                                ? () => inspectRun(turn.runId)
                                : undefined
                            }
                          />
                        ) : (
                          <AssistantTurn
                            turn={turn}
                            run={
                              turn.runId ? runDetails[turn.runId] : undefined
                            }
                            selected={selectedRunId === turn.runId}
                            onInspect={() =>
                              inspectRun(turn.runId, turn.response)
                            }
                          />
                        )}
                        {turn.error && (
                          <RequestError
                            error={turn.error}
                            onRetry={() => retryTurn(turn)}
                          />
                        )}
                      </div>
                    ))}
                    {((sending && pendingTurnId) || resumingRunId) && (
                      <PendingTurn steps={progressSteps} />
                    )}
                  </div>
                )}
                {handoffDoc && (
                  <div className="opsmind-handoff-wrap">
                    <HandoffPanel
                      handoff={handoffDoc}
                      workOrder={simulatedWorkOrder}
                      onSupplementSaved={(updated) => setHandoffDoc(updated)}
                      onWorkOrderChanged={setSimulatedWorkOrder}
                      onQueryWorkOrder={(prompt) => {
                        setComposer(prompt);
                        inputRef.current?.focus();
                      }}
                    />
                  </div>
                )}
              </div>

              {sopSession && (
                <SopPanel
                  session={sopSession}
                  sending={sending}
                  onSend={(message) => void submitMessage(message)}
                />
              )}
              <form
                className="opsmind-composer"
                onSubmit={handleComposerSubmit}
              >
                <label htmlFor="opsmind-composer-input">输入运维问题</label>
                <div className="opsmind-composer__box">
                  <Textarea
                    ref={inputRef}
                    id="opsmind-composer-input"
                    value={composer}
                    onChange={(event) => setComposer(event.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="描述问题、工单号或可观察到的现象…"
                    maxLength={8000}
                    rows={1}
                    disabled={sending || threadLoading}
                    aria-describedby="opsmind-composer-help"
                  />
                  <Button
                    type="submit"
                    size="icon-lg"
                    className="opsmind-send-button"
                    disabled={!composer.trim() || sending || threadLoading}
                    aria-label="发送消息"
                  >
                    {sending ? (
                      <LoaderCircle
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <ArrowUp aria-hidden="true" />
                    )}
                  </Button>
                </div>
                <div
                  className="opsmind-composer__meta"
                  id="opsmind-composer-help"
                >
                  <span>Enter 发送 · Shift + Enter 换行</span>
                  <span>
                    {activeThreadId
                      ? `Thread · ${activeThreadId.slice(0, 12)}…`
                      : '新会话'}
                  </span>
                </div>
              </form>
            </section>

            {inspectorOpen && (
              <RunInspector
                run={selectedRun}
                loading={selectedRunLoading}
                error={selectedRunError}
                onRetry={() => selectedRunId && void loadRun(selectedRunId)}
                className="opsmind-inspector--desktop"
              />
            )}
          </div>
        </div>
      </SidebarInset>

      <Sheet
        open={inspectorSheetOpen}
        onOpenChange={(open) => {
          if (!open) setInspectorOpen(false);
        }}
      >
        <SheetContent
          side="right"
          className="opsmind-inspector-sheet w-[min(94vw,420px)] max-w-none p-0 sm:max-w-none xl:hidden"
          showCloseButton={false}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>运行详情</SheetTitle>
            <SheetDescription>
              查看当前选中回复的执行节点与引用证据。
            </SheetDescription>
          </SheetHeader>
          <RunInspector
            run={selectedRun}
            loading={selectedRunLoading}
            error={selectedRunError}
            onRetry={() => selectedRunId && void loadRun(selectedRunId)}
            onClose={() => setInspectorOpen(false)}
            className="opsmind-inspector--sheet"
          />
        </SheetContent>
      </Sheet>
    </SidebarProvider>
  );
}
