'use client';

import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronRight,
  FileText,
  LoaderCircle,
  PanelRight,
  PanelRightClose,
  RefreshCw,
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
  getThreadDetail,
  listThreads,
  sendChat,
  UiApiError,
  type UiChatResponse,
  type UiRunDetail,
  type UiThreadSummary,
  type UiTurn,
} from '@/lib/ui-api';
import { cn } from '@/lib/utils';

import { ConversationSidebar } from './ConversationSidebar';
import { RunInspector } from './RunInspector';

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

const responseStatusLabels: Record<string, string> = {
  decision_ready: '已完成决策',
  completed: '已完成',
  waiting_user: '等待补充',
  transferred: '已转人工',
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
    finalReply: response.finalReply,
    understanding: response.understanding,
    decision: response.decision,
    trace: response.trace,
    evidence: response.evidence,
    handoff: response.handoff,
    errorCode: null,
    rawKeys: ['chat response'],
    recognized: true,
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
      <div className="opsmind-prompt-list" aria-label="示例问题">
        {seedPrompts.map((prompt) => (
          <button type="button" key={prompt} onClick={() => onPrompt(prompt)}>
            <span>{prompt}</span>
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        ))}
      </div>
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
  onInspect,
}: {
  turn: WorkspaceTurn;
  onInspect?: () => void;
}) {
  return (
    <article className="opsmind-turn opsmind-turn--user">
      <div className="opsmind-user-body">
        <p>{turn.content}</p>
        <div className="opsmind-turn-meta opsmind-turn-meta--user">
          <span>你</span>
          {turn.createdAt && <span>{formatTurnTime(turn.createdAt)}</span>}
          {turn.error && turn.runId && onInspect && (
            <button
              type="button"
              className="opsmind-inspect-link"
              onClick={onInspect}
            >
              查看失败运行
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function PendingTurn() {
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
        <p className="opsmind-pending-copy">正在理解请求并检索可用信息…</p>
        <div className="opsmind-pending-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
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
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runDetails, setRunDetails] = useState<Record<string, UiRunDetail>>({});
  const [runErrors, setRunErrors] = useState<
    Record<string, UiApiError | Error>
  >({});
  const [runLoadingId, setRunLoadingId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const detailRequestRef = useRef(0);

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
    async (runId: string): Promise<UiRunDetail | null> => {
      setRunLoadingId(runId);
      setRunErrors((current) => {
        const next = { ...current };
        delete next[runId];
        return next;
      });
      try {
        const detail = await getRunDetail(runId);
        setRunDetails((current) => ({ ...current, [runId]: detail }));
        return detail;
      } catch (error) {
        setRunErrors((current) => ({
          ...current,
          [runId]: errorFor(error, '运行详情加载失败。'),
        }));
        return null;
      } finally {
        setRunLoadingId((current) => (current === runId ? null : current));
      }
    },
    [],
  );

  const openThread = useCallback(
    async (threadId: string) => {
      if (sending) return;
      const requestId = detailRequestRef.current + 1;
      detailRequestRef.current = requestId;
      setActiveThreadId(threadId);
      setTurns([]);
      setThreadLoading(true);
      setThreadError(null);
      setSelectedRunId(null);
      try {
        const detail = await getThreadDetail(threadId);
        if (requestId !== detailRequestRef.current) return;
        setTurns(detail.turns);
        const latestRun = [...detail.turns]
          .reverse()
          .find((turn) => turn.role === 'assistant' && turn.runId);
        if (latestRun?.runId) {
          setSelectedRunId(latestRun.runId);
          void loadRun(latestRun.runId);
        }
      } catch (error) {
        if (requestId === detailRequestRef.current) {
          setThreadError(errorFor(error, '会话详情加载失败。'));
        }
      } finally {
        if (requestId === detailRequestRef.current) setThreadLoading(false);
      }
    },
    [loadRun, sending],
  );

  useEffect(() => {
    queueMicrotask(() => void loadThreads());
  }, [loadThreads]);

  const beginNewConversation = useCallback(() => {
    if (sending) return;
    detailRequestRef.current += 1;
    setActiveThreadId(null);
    setTurns([]);
    setThreadError(null);
    setSelectedRunId(null);
    setInspectorOpen(false);
    setComposer('');
    inputRef.current?.focus();
  }, [sending]);

  const inspectRun = useCallback(
    (runId: string, response?: UiChatResponse) => {
      if (response) {
        setRunDetails((current) => ({
          ...current,
          [runId]: runProjection(response),
        }));
      }
      setSelectedRunId(runId);
      setInspectorOpen(true);
      void loadRun(runId);
    },
    [loadRun],
  );

  const submitMessage = useCallback(
    async (value: string) => {
      const message = value.trim();
      if (!message || sending || threadLoading) return;

      const localTurn = createLocalTurn(
        activeThreadId,
        message,
        turns.length + 1,
      );
      const turnId = localTurn.turnId;
      setTurns((current) => [...current, localTurn]);
      setComposer('');
      setSending(true);
      setPendingTurnId(turnId);
      setThreadError(null);

      try {
        const response = await sendChat(message, activeThreadId ?? undefined);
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
        setActiveThreadId(response.threadId);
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
        setRunErrors((current) => {
          const next = { ...current };
          delete next[response.runId];
          return next;
        });
        setSelectedRunId(response.runId);
        setInspectorOpen(true);
        void loadRun(response.runId);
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
          setInspectorOpen(true);
          void loadRun(failedRunId).then((detail) => {
            if (!detail?.threadId) return;
            setActiveThreadId(detail.threadId);
            setTurns((current) =>
              current.map((turn) =>
                turn.turnId === turnId
                  ? { ...turn, threadId: detail.threadId ?? turn.threadId }
                  : turn,
              ),
            );
          });
        }
        void loadThreads(true);
      } finally {
        setSending(false);
        setPendingTurnId(null);
        inputRef.current?.focus();
      }
    },
    [activeThreadId, loadRun, loadThreads, sending, threadLoading, turns],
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
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }
    },
    [],
  );

  const selectedRun = selectedRunId
    ? (runDetails[selectedRunId] ?? null)
    : null;
  const selectedRunError = selectedRunId
    ? (runErrors[selectedRunId] ?? null)
    : null;
  const selectedRunLoading = Boolean(
    selectedRunId && runLoadingId === selectedRunId,
  );

  return (
    <SidebarProvider defaultOpen>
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
                <h1>{threadTitle(activeThread)}</h1>
              </div>
            </div>
            <div className="opsmind-topbar__actions">
              <span className="opsmind-mode-label">
                <span aria-hidden="true" />
                只读模式
              </span>
              <Button
                type="button"
                variant={inspectorOpen ? 'secondary' : 'outline'}
                size="sm"
                className="opsmind-inspector-toggle"
                onClick={() => setInspectorOpen((open) => !open)}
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
              <div className="opsmind-conversation" aria-live="polite">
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
                            onInspect={
                              turn.error && turn.runId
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
                    {sending && pendingTurnId && <PendingTurn />}
                  </div>
                )}
              </div>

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

      <Sheet open={inspectorOpen} onOpenChange={setInspectorOpen}>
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
