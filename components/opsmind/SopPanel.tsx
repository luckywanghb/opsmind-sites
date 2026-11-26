'use client';

/**
 * MVP2.0 分步 SOP 排查面板。
 *
 * 数据来自服务端投影（锁定的 SOP 版本解析出的当前步骤），刷新/重进后
 * 从会话 checkpoint 恢复。快捷反馈只是替你输入一句自然语言用户观察，
 * 推进判断仍由真实模型决策 + 代码状态机完成。
 */

import {
  Check,
  CirclePause,
  CirclePlay,
  ClipboardList,
  LoaderCircle,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  SOP_EXIT_REASON_LABELS,
  SOP_STATUS_LABELS,
  type UiTroubleshooting,
} from '@/lib/ui-api';
import { cn } from '@/lib/utils';

const TERMINAL_STATUSES = new Set(['RESOLVED', 'EXITED_UNRESOLVED', 'ABORTED']);

function statusClass(status: string): string {
  switch (status) {
    case 'RESOLVED':
      return 'is-resolved';
    case 'PAUSED':
      return 'is-paused';
    case 'EXITED_UNRESOLVED':
    case 'ABORTED':
      return 'is-ended';
    default:
      return 'is-active';
  }
}

export function SopPanel({
  session,
  sending,
  onSend,
}: {
  session: UiTroubleshooting;
  sending: boolean;
  onSend: (message: string) => void;
}) {
  const terminal = TERMINAL_STATUSES.has(session.status);
  const step = session.currentStep;
  const statusLabel = SOP_STATUS_LABELS[session.status] ?? session.status;

  // MVP2.1: 未解决结束时允许一键请求生成交接材料（其余终态只读）。
  const canRequestHandoff = session.status === 'EXITED_UNRESOLVED';
  const send = (message: string) => {
    if (sending || (terminal && !canRequestHandoff)) return;
    onSend(message);
  };

  if (terminal) {
    return (
      <aside
        className={cn(
          'opsmind-sop',
          'opsmind-sop--terminal',
          statusClass(session.status),
        )}
        aria-label="排查会话状态"
      >
        <div className="opsmind-sop__head">
          <span className="opsmind-sop__badge">{statusLabel}</span>
          <strong>{session.title}</strong>
          <span className="opsmind-sop__version">
            {session.sopDocumentId} v{session.sopVersion}
          </span>
        </div>
        {session.exitReason && (
          <p className="opsmind-sop__note">
            {SOP_EXIT_REASON_LABELS[session.exitReason] ?? session.exitReason}
            {session.status === 'EXITED_UNRESOLVED'
              ? '；已生成未解决小结，问题未被标记为已解决。'
              : '；排查记录已保留。'}
          </p>
        )}
        {canRequestHandoff && (
          <div className="opsmind-sop__actions">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={sending}
              onClick={() => send('生成交接单')}
            >
              {sending ? (
                <LoaderCircle className="animate-spin" aria-hidden="true" />
              ) : (
                <ClipboardList aria-hidden="true" />
              )}
              生成交接单
            </Button>
            <p className="opsmind-sop__hint">
              将小结整理为结构化交接材料（带来源、可复制可导出）；仅生成材料，不会提交给外部渠道。
            </p>
          </div>
        )}
      </aside>
    );
  }

  return (
    <aside
      className={cn('opsmind-sop', statusClass(session.status))}
      aria-label="分步排查"
    >
      <div className="opsmind-sop__head">
        <span className="opsmind-sop__badge">{statusLabel}</span>
        <strong>{session.title}</strong>
        <span className="opsmind-sop__version">
          {session.sopDocumentId} v{session.sopVersion}
        </span>
        {session.status === 'PAUSED' ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={sending}
            onClick={() => send('继续排查')}
          >
            {sending ? (
              <LoaderCircle className="animate-spin" aria-hidden="true" />
            ) : (
              <CirclePlay aria-hidden="true" />
            )}
            继续排查
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={sending}
            onClick={() => send('暂停排查')}
          >
            <CirclePause aria-hidden="true" />
            暂停
          </Button>
        )}
      </div>

      {session.status === 'PAUSED' ? (
        <p className="opsmind-sop__note">
          排查已暂停，记录保留；点击「继续排查」回到当前步骤。
        </p>
      ) : step ? (
        <div className="opsmind-sop__step">
          <div className="opsmind-sop__step-header">
            <p className="opsmind-sop__step-meta">
              步骤 {step.index}/{step.total} · {step.title}
            </p>
            <div className="opsmind-sop__progress" aria-hidden="true">
              <span
                style={{
                  width: `${Math.min(100, Math.max(8, Math.round((step.index / Math.max(1, step.total)) * 100)))}%`,
                }}
              />
            </div>
          </div>
          <p className="opsmind-sop__step-instruction">{step.instruction}</p>
          <p className="opsmind-sop__step-expected">
            <Check className="size-3.5 shrink-0" aria-hidden="true" />
            <span>预期观察：{step.expectedObservation}</span>
          </p>
          <div className="opsmind-sop__actions">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="opsmind-sop__action opsmind-sop__action--done"
              disabled={sending}
              onClick={() => send(`这一步已完成：${step.title}`)}
            >
              已完成
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="opsmind-sop__action opsmind-sop__action--issue"
              disabled={sending}
              onClick={() => send(`执行后问题仍然存在：${step.title}`)}
            >
              问题仍在
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="opsmind-sop__action opsmind-sop__action--unable"
              disabled={sending}
              onClick={() => send(`这一步我无法操作：${step.title}`)}
            >
              无法执行
            </Button>
          </div>
          <p className="opsmind-sop__hint">
            也可以直接描述执行结果；反馈会标记为你的观察，不会当作系统已验证事实。
          </p>
        </div>
      ) : (
        <p className="opsmind-sop__note">
          当前步骤暂时无法呈现，请直接在下方描述你的问题。
        </p>
      )}
    </aside>
  );
}
