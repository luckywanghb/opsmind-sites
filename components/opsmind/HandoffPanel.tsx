'use client';

/**
 * MVP2.1 结构化交接卡片。
 *
 * 分节展示交接材料（问题/影响对象/已确认事实含来源/已做步骤与观察/
 * 未知项/建议下一步），支持一键复制纯文本与导出 Markdown；用户补充
 * 单独成节编辑，明确不作为系统证据。状态只表达「已生成交接材料」，
 * 未接外部渠道，绝不出现「已提交/已转派成功」类表述。
 */

import { useMemo, useState } from 'react';
import {
  Check,
  ClipboardCopy,
  Download,
  LoaderCircle,
  PencilLine,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  handoffToMarkdown,
  handoffToPlainText,
} from '@/lib/agent/handoff/render';
import { type UiHandoffDocument, updateHandoffSupplement } from '@/lib/ui-api';

const FACT_SOURCE_LABELS: Record<string, string> = {
  SYSTEM_EVIDENCE: '系统证据',
  USER_OBSERVATION: '用户观察',
  UNVERIFIED: '未验证',
};

const OUTCOME_LABELS: Record<string, string> = {
  EFFECTIVE: '有效',
  INEFFECTIVE: '未达成',
  UNCLEAR: '不清楚',
  UNABLE: '无法执行',
};

function factSourceNote(
  fact: UiHandoffDocument['confirmedFacts'][number],
): string {
  const parts: string[] = [];
  if (fact.evidenceId) parts.push(`证据 ${fact.evidenceId}`);
  if (fact.runId) parts.push(`Run ${fact.runId}`);
  if (fact.stepIndex !== null) parts.push(`排查步骤 ${fact.stepIndex}`);
  return parts.join(' · ');
}

function factSourceTone(source: string): string {
  if (source === 'SYSTEM_EVIDENCE') return 'is-system';
  if (source === 'USER_OBSERVATION') return 'is-user';
  return 'is-unverified';
}

function downloadMarkdown(handoff: UiHandoffDocument): void {
  const blob = new Blob([handoffToMarkdown(handoff)], {
    type: 'text/markdown;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `opsmind-handoff-${handoff.handoffId.slice(0, 8)}.md`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function HandoffPanel({
  handoff,
  onSupplementSaved,
}: {
  handoff: UiHandoffDocument;
  onSupplementSaved?: (document: UiHandoffDocument) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [impactScope, setImpactScope] = useState(
    handoff.userSupplement?.impactScope ?? '',
  );
  const [contact, setContact] = useState(handoff.userSupplement?.contact ?? '');
  const [expectedBy, setExpectedBy] = useState(
    handoff.userSupplement?.expectedBy ?? '',
  );
  const [notes, setNotes] = useState(handoff.userSupplement?.notes ?? '');

  const plainText = useMemo(() => handoffToPlainText(handoff), [handoff]);
  const hasSupplement = Boolean(
    handoff.userSupplement &&
    (handoff.userSupplement.impactScope ||
      handoff.userSupplement.contact ||
      handoff.userSupplement.expectedBy ||
      handoff.userSupplement.notes),
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainText);
      setError(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('复制失败，请手动选择文本复制。');
    }
  };

  const saveSupplement = async () => {
    if (!handoff.threadId) {
      setError('当前材料缺少会话标识，无法保存补充。');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await updateHandoffSupplement(handoff.threadId, {
        impactScope,
        contact,
        expectedBy,
        notes,
      });
      onSupplementSaved?.(updated);
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '补充保存失败。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <aside className="opsmind-handoffcard" aria-label="交接材料">
      <div className="opsmind-handoffcard__head">
        <div className="opsmind-handoffcard__title-group">
          <span className="opsmind-handoffcard__badge">已生成交接材料</span>
          <strong>结构化交接</strong>
          <span
            className="opsmind-handoffcard__meta"
            title={`Run ${handoff.runId}`}
          >
            {handoff.createdAt.slice(0, 16).replace('T', ' ')} · Run{' '}
            {handoff.runId.slice(0, 12)}…
          </span>
        </div>
        <div className="opsmind-handoffcard__head-actions">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void copy()}
          >
            {copied ? (
              <Check aria-hidden="true" />
            ) : (
              <ClipboardCopy aria-hidden="true" />
            )}
            {copied ? '已复制' : '复制'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => downloadMarkdown(handoff)}
          >
            <Download aria-hidden="true" />
            导出 Markdown
          </Button>
        </div>
      </div>
      <p className="opsmind-handoffcard__honesty">
        材料已生成并保存在本会话中；未对接外部工单渠道，尚未提交给任何系统。问题也未被标记为已解决。
      </p>

      <section className="opsmind-handoffcard__section">
        <h3>问题描述</h3>
        <p>{handoff.problemDescription}</p>
        {handoff.impactObjects.length > 0 && (
          <p className="opsmind-handoffcard__impact">
            影响对象：{handoff.impactObjects.join('、')}
          </p>
        )}
      </section>

      <section className="opsmind-handoffcard__section">
        <h3>已确认事实（含来源）</h3>
        {handoff.confirmedFacts.length > 0 ? (
          <ul>
            {handoff.confirmedFacts.map((fact, index) => (
              <li key={`fact-${index}`}>
                <span className="opsmind-handoffcard__statement">
                  {fact.statement}
                </span>
                <span
                  className={`opsmind-handoffcard__source ${factSourceTone(fact.source)}`}
                >
                  {FACT_SOURCE_LABELS[fact.source] ?? fact.source}
                  {fact.source === 'USER_OBSERVATION' ? '（未经系统验证）' : ''}
                  {factSourceNote(fact) ? ` · ${factSourceNote(fact)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p>暂无系统确认事实。</p>
        )}
      </section>

      <section className="opsmind-handoffcard__section">
        <h3>已做排查步骤与你的观察</h3>
        {handoff.stepsTaken.length > 0 ? (
          <ul>
            {handoff.stepsTaken.map((step, index) => (
              <li key={`step-${index}`}>
                <span className="opsmind-handoffcard__statement">
                  步骤 {step.stepIndex}：{step.title}
                  {step.observationOutcome
                    ? `——结果：${OUTCOME_LABELS[step.observationOutcome] ?? step.observationOutcome}`
                    : ''}
                </span>
                {step.observationText && (
                  <span className="opsmind-handoffcard__source">
                    你的反馈：「{step.observationText}
                    」（用户观察，未经系统验证）
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>无排查步骤记录。</p>
        )}
      </section>

      <section className="opsmind-handoffcard__section">
        <h3>仍未知</h3>
        {handoff.unknowns.length > 0 ? (
          <ul>
            {handoff.unknowns.map((item, index) => (
              <li key={`unknown-${index}`}>{item}</li>
            ))}
          </ul>
        ) : (
          <p>无额外未确认项。</p>
        )}
      </section>

      <section className="opsmind-handoffcard__section">
        <h3>建议下一步</h3>
        {handoff.suggestedNextSteps.length > 0 ? (
          <ul>
            {handoff.suggestedNextSteps.map((item, index) => (
              <li key={`next-${index}`}>{item}</li>
            ))}
          </ul>
        ) : (
          <p>由接手人结合现场情况决定。</p>
        )}
      </section>

      <section className="opsmind-handoffcard__section opsmind-handoffcard__section--supplement">
        <h3>
          你的补充
          <span className="opsmind-handoffcard__source">
            你自己提供，未经系统验证，不作为系统证据
          </span>
        </h3>
        {editing ? (
          <div className="opsmind-handoffcard__supplement-form">
            <label>
              影响范围
              <input
                value={impactScope}
                onChange={(event) => setImpactScope(event.target.value)}
                maxLength={500}
                placeholder="例如：影响华东区 3 个门店的日报"
              />
            </label>
            <label>
              联系方式
              <input
                value={contact}
                onChange={(event) => setContact(event.target.value)}
                maxLength={500}
                placeholder="接手人如何联系你"
              />
            </label>
            <label>
              期望时限
              <input
                value={expectedBy}
                onChange={(event) => setExpectedBy(event.target.value)}
                maxLength={500}
                placeholder="例如：今天 18:00 前"
              />
            </label>
            <label>
              备注
              <textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={1000}
                rows={2}
                placeholder="其他想告诉接手人的信息"
              />
            </label>
            <div className="opsmind-handoffcard__supplement-actions">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveSupplement()}
                disabled={saving}
              >
                {saving ? (
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                ) : null}
                保存补充
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setEditing(false)}
                disabled={saving}
              >
                取消
              </Button>
            </div>
          </div>
        ) : (
          <div>
            {hasSupplement ? (
              <ul>
                {handoff.userSupplement?.impactScope && (
                  <li>影响范围：{handoff.userSupplement.impactScope}</li>
                )}
                {handoff.userSupplement?.contact && (
                  <li>联系方式：{handoff.userSupplement.contact}</li>
                )}
                {handoff.userSupplement?.expectedBy && (
                  <li>期望时限：{handoff.userSupplement.expectedBy}</li>
                )}
                {handoff.userSupplement?.notes && (
                  <li>备注：{handoff.userSupplement.notes}</li>
                )}
              </ul>
            ) : (
              <p>还没有补充；点击「补充」添加影响范围、联系方式或期望时限。</p>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setEditing(true)}
            >
              <PencilLine aria-hidden="true" />
              补充
            </Button>
          </div>
        )}
        {error && (
          <p className="opsmind-handoffcard__error" role="alert">
            {error}
          </p>
        )}
      </section>
    </aside>
  );
}
