'use client';

import {
  AlertCircle,
  Clock3,
  FilePlus2,
  MessageSquare,
  RefreshCw,
  Search,
} from 'lucide-react';

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { UiApiError, UiThreadSummary } from '@/lib/ui-api';
import { cn } from '@/lib/utils';

interface ConversationSidebarProps {
  threads: UiThreadSummary[];
  activeThreadId: string | null;
  loading: boolean;
  error: UiApiError | Error | null;
  search: string;
  onSearchChange: (value: string) => void;
  onSelect: (threadId: string) => void;
  onNew: () => void;
  onRetry: () => void;
}

const statusLabels: Record<string, string> = {
  ACTIVE: '进行中',
  WAITING_USER: '待补充',
  RESOLVED: '已解决',
  TRANSFERRED: '需人工处理',
  CLOSED: '已关闭',
  active: '进行中',
  waiting_user: '待补充',
  resolved: '已解决',
  transferred: '需人工处理',
  closed: '已关闭',
};

function threadTitle(thread: UiThreadSummary): string {
  const title = thread.originalQuery.trim();
  if (!title) return '未命名会话';
  return title.length > 42 ? `${title.slice(0, 42)}…` : title;
}

function formatThreadTime(value: string): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未知';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
  }).format(date);
}

function statusTone(status: string): string {
  if (status === 'RESOLVED' || status === 'resolved') return 'is-resolved';
  if (status === 'WAITING_USER' || status === 'waiting_user') {
    return 'is-waiting';
  }
  if (status === 'TRANSFERRED' || status === 'transferred') {
    return 'is-transferred';
  }
  return 'is-active';
}

function HistoryLoading() {
  return (
    <div className="opsmind-history-loading" aria-label="正在加载历史会话">
      {[70, 86, 58, 78].map((width) => (
        <div className="opsmind-history-loading__item" key={width}>
          <Skeleton className="size-7 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3" style={{ width: `${width}%` }} />
            <Skeleton className="h-2.5 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

function HistoryError({
  error,
  onRetry,
}: {
  error: UiApiError | Error;
  onRetry: () => void;
}) {
  return (
    <div
      className="opsmind-history-state opsmind-history-state--error"
      role="alert"
    >
      <AlertCircle className="size-4" aria-hidden="true" />
      <div>
        <strong>历史会话暂不可用</strong>
        <p>{error.message}</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          重试
        </Button>
      </div>
    </div>
  );
}

export function ConversationSidebar({
  threads,
  activeThreadId,
  loading,
  error,
  search,
  onSearchChange,
  onSelect,
  onNew,
  onRetry,
}: ConversationSidebarProps) {
  const { isMobile, setOpenMobile } = useSidebar();
  const query = search.trim().toLocaleLowerCase();
  const visibleThreads = query
    ? threads.filter((thread) =>
        `${thread.originalQuery} ${thread.threadId}`
          .toLocaleLowerCase()
          .includes(query),
      )
    : threads;

  const handleNew = () => {
    onNew();
    if (isMobile) setOpenMobile(false);
  };

  const handleSelect = (threadId: string) => {
    onSelect(threadId);
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar
      collapsible="offcanvas"
      className="opsmind-sidebar"
      aria-label="历史会话"
    >
      <SidebarHeader className="opsmind-sidebar__header">
        <div className="opsmind-brand">
          <span className="opsmind-brand__mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <div>
            <strong>OpsMind</strong>
            <span>运维分析工作台</span>
          </div>
        </div>
        <Button
          type="button"
          size="lg"
          className="opsmind-new-button"
          onClick={handleNew}
        >
          <FilePlus2 aria-hidden="true" />
          新建对话
        </Button>
        <div className="opsmind-history-search">
          <Search className="size-4" aria-hidden="true" />
          <SidebarInput
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜索历史会话"
            aria-label="搜索历史会话"
          />
          {search && (
            <button
              type="button"
              className="opsmind-search-clear"
              aria-label="清除搜索"
              onClick={() => onSearchChange('')}
            >
              ×
            </button>
          )}
        </div>
      </SidebarHeader>

      <SidebarSeparator className="mx-0" />

      <SidebarContent className="opsmind-sidebar__content">
        <SidebarGroup className="px-3 py-4">
          <SidebarGroupLabel className="opsmind-sidebar__label">
            最近会话
            {!loading && threads.length > 0 && <span>{threads.length}</span>}
          </SidebarGroupLabel>
          <SidebarGroupContent>
            {loading ? (
              <HistoryLoading />
            ) : error ? (
              <HistoryError error={error} onRetry={onRetry} />
            ) : visibleThreads.length === 0 ? (
              <div className="opsmind-history-state">
                <MessageSquare className="size-4" aria-hidden="true" />
                <p>{query ? '没有匹配的历史会话。' : '还没有历史会话。'}</p>
                {!query && <span>新建对话后会显示在这里。</span>}
              </div>
            ) : (
              <SidebarMenu className="gap-1">
                {visibleThreads.map((thread) => (
                  <SidebarMenuItem key={thread.threadId}>
                    <SidebarMenuButton
                      type="button"
                      isActive={activeThreadId === thread.threadId}
                      onClick={() => handleSelect(thread.threadId)}
                      className="opsmind-thread-button"
                      title={thread.originalQuery.trim() || '未命名会话'}
                      aria-label={`打开会话：${threadTitle(thread)}`}
                    >
                      <span
                        className="opsmind-thread-button__icon"
                        aria-hidden="true"
                      >
                        <MessageSquare className="size-3.5" />
                      </span>
                      <span className="opsmind-thread-button__body">
                        <span className="opsmind-thread-button__title">
                          {threadTitle(thread)}
                        </span>
                        <span className="opsmind-thread-button__meta">
                          <span
                            className={cn(
                              'opsmind-thread-status',
                              statusTone(thread.status),
                            )}
                          >
                            {statusLabels[thread.status] ?? '进行中'}
                          </span>
                          <span className="opsmind-thread-time">
                            <Clock3 className="size-3" aria-hidden="true" />
                            {formatThreadTime(thread.updatedAt)}
                          </span>
                        </span>
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            )}
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="opsmind-sidebar__footer">
        <div className="opsmind-readonly-note">
          <span className="opsmind-readonly-note__dot" aria-hidden="true" />
          <div>
            <strong>只读演示环境</strong>
            <span>仅查询与分析，不执行变更</span>
          </div>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
