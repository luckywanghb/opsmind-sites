import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildHandoffDocument,
  parseHandoffSummary,
} from '../../lib/agent/handoff/build';
import {
  handoffToMarkdown,
  handoffToPlainText,
  renderHandoffGeneratedMessage,
} from '../../lib/agent/handoff/render';
import type { EvidenceItem, HandoffDocument, PriorEvidenceRecord } from '../../lib/agent/types';

const NOW = '2026-09-13T08:00:00.000Z';

/** 「未提交」之外的「已提交/已转派成功」都是状态不诚实。 */
function assertNoSubmittedClaim(text: string) {
  const stripped = text.split('未提交').join('');
  assert.equal(stripped.includes('已提交'), false, 'must never claim submitted');
  assert.equal(stripped.includes('已转派成功'), false, 'must never claim dispatched');
}

function document(): HandoffDocument {
  return buildHandoffDocument({
    summary: parseHandoffSummary({
      problem_description: '设备台账导出失败，账号缺少 EQUIPMENT_LEDGER_VIEW 权限。',
      impact_objects: ['U10023', 'EquipFlow'],
      confirmed_facts: [
        { statement: '账号 U10023 缺少 EQUIPMENT_LEDGER_VIEW 权限。', evidence_id: 'E1', source: 'SYSTEM' },
        { statement: '用户表示已提交权限申请。', evidence_id: null, source: 'USER' },
      ],
      unknowns: ['权限申请审批进度未知。'],
      suggested_next_steps: ['主管审批通过后重试导出。'],
    }),
    session: null,
    evidenceItems: [{
      evidenceId: 'E1',
      source: 'permission_query',
      summary: '权限查询',
      keyFields: {},
      metadata: {},
      artifactRef: null,
      timestamp: NOW,
    } as EvidenceItem],
    runId: 'run-42',
    threadId: 'thread-h1',
    now: NOW,
    handoffId: 'handoff-test',
  });
}

function priorRunDocument(): HandoffDocument {
  return buildHandoffDocument({
    summary: parseHandoffSummary({
      problem_description: '后续轮次生成交接材料。',
      impact_objects: ['U10023'],
      confirmed_facts: [{ statement: '上一轮查询确认权限不足。', evidence_id: 'P1', source: 'SYSTEM' }],
      unknowns: [],
      suggested_next_steps: ['由接手人继续处理。'],
    }),
    session: null,
    evidenceItems: [],
    priorEvidence: [{
      evidenceId: 'E1',
      runId: 'run-1',
      source: 'permission_query',
      summary: '上一轮权限查询',
      keyFields: { user_id: 'U10023' },
      timestamp: NOW,
    } satisfies PriorEvidenceRecord],
    runId: 'run-n',
    threadId: 'thread-h1',
    now: NOW,
    handoffId: 'handoff-prior-test',
  });
}

void test('纯文本导出：分节完整、来源标注、状态诚实', () => {
  const text = handoffToPlainText(document());
  for (const section of ['一、问题描述', '二、影响对象', '三、已确认事实（含来源）', '四、已做排查步骤与你的观察', '五、仍未知', '六、建议下一步', '七、用户补充']) {
    assert.match(text, new RegExp(section.replace(/[（）]/g, '\\$&')));
  }
  assert.match(text, /系统证据 · 证据 E1 · Run run-42/);
  assert.match(text, /用户观察（未经系统验证）/);
  // 状态诚实：标题行只表达已生成材料、未提交（用户陈述里的「已提交申请」属于用户观察内容，不作状态宣称）。
  assert.match(text.split('\n')[0], /已生成材料，未提交外部渠道/);
});

void test('Markdown 导出：标题结构、用户补充单独成节、事实可追溯', () => {
  const md = handoffToMarkdown(document());
  assert.match(md, /^# OpsMind 交接材料/);
  assert.match(md, /## 已确认事实（含来源）/);
  assert.match(md, /来源：系统证据 · 证据 E1 · Run run-42/);
  assert.match(md, /## 用户补充（用户提供，未经系统验证，不作为系统证据）/);
  assert.match(md, /已生成交接材料（未提交外部渠道/);
});

void test('用户补充写入导出：与系统摘要分离且标注来源属性', () => {
  const withSupplement = {
    ...document(),
    userSupplement: {
      impactScope: '华东区全部门店',
      contact: '值班电话 8000',
      expectedBy: '今天 18:00 前',
      notes: '报错截图已发群里。',
      updatedAt: '2026-09-13T09:00:00.000Z',
    },
  };
  const text = handoffToPlainText(withSupplement);
  assert.match(text, /影响范围：华东区全部门店/);
  assert.match(text, /联系方式：值班电话 8000/);
  assert.match(text, /期望时限：今天 18:00 前/);
  const md = handoffToMarkdown(withSupplement);
  assert.match(md, /备注：报错截图已发群里。/);
});

void test('生成回执：只表达已生成交接材料，引导补充与导出', () => {
  const message = renderHandoffGeneratedMessage(document());
  assert.match(message, /已生成交接材料/);
  assert.match(message, /未提交给任何外部渠道/);
  assertNoSubmittedClaim(message);
});

void test('前序 Run 证据：纯文本与 Markdown 导出均标注前序轮次', () => {
  const prior = priorRunDocument();
  const text = handoffToPlainText(prior);
  const md = handoffToMarkdown(prior);
  assert.match(text, /系统证据（前序轮次） · 证据 E1 · Run run-1/);
  assert.match(md, /来源：系统证据（前序轮次） · 证据 E1 · Run run-1/);
});
