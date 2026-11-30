import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { normalizeSimulatedWorkOrder } from '../../lib/ui-api';

const chatSourceUrl = new URL(
  '../../components/opsmind/ChatWorkspace.tsx',
  import.meta.url,
);
const settingsSourceUrl = new URL(
  '../../components/settings/SettingsWorkspace.tsx',
  import.meta.url,
);
const runInspectorSourceUrl = new URL(
  '../../components/opsmind/RunInspector.tsx',
  import.meta.url,
);
const handoffPanelSourceUrl = new URL(
  '../../components/opsmind/HandoffPanel.tsx',
  import.meta.url,
);

async function readSource(url: URL): Promise<string> {
  return readFile(url, 'utf8');
}

void test('home settings entrypoints use native anchors with tab deep links', async () => {
  const source = await readSource(chatSourceUrl);

  assert.match(source, /<nav className="opsmind-settings-nav"/u);
  assert.match(source, /href="\/settings\?tab=knowledge"/u);
  assert.match(source, /href="\/settings\?tab=prompts"/u);
  assert.match(source, /href="\/settings\?tab=models"/u);
  assert.doesNotMatch(source, /from 'next\/link'/u);
});

void test('scenario picker rotates three input-only examples without touching composer state', async () => {
  const source = await readSource(chatSourceUrl);

  assert.match(source, /const SCENARIO_PAGE_SIZE = 3/u);
  assert.match(source, /setInterval\([\s\S]*SCENARIO_ROTATION_DELAY_MS/u);
  assert.match(source, /setScenarioPhase\('fading-out'\)/u);
  assert.match(source, /setScenarioPhase\('fading-in'\)/u);
  assert.match(source, /aria-label="上一组场景"/u);
  assert.match(source, /aria-label="下一组场景"/u);
  assert.match(
    source,
    /aria-label=\{scenarioPaused \? '继续自动轮换' : '暂停自动轮换'\}/u,
  );
  assert.match(
    source,
    /onClick=\{\(\) => handleScenarioPrompt\(example\.query\)\}/u,
  );
  assert.match(source, /prefers-reduced-motion: reduce/u);
  assert.match(source, /scenarioHoveredRef = useRef\(false\)/u);
  assert.match(source, /scenarioFocusedRef = useRef\(false\)/u);
  assert.match(source, /scenarioHovered \|\| scenarioFocused/u);
  assert.match(source, /cancelScenarioTransition\(\);\n\s+return;/u);
  assert.match(
    source,
    /if \(manual\) \{[\s\S]*cancelScenarioTransition\(\);[\s\S]*setScenarioPage/u,
  );
  assert.match(source, /scenarioPausedRef\.current/u);
  assert.match(
    source,
    /addEventListener\('pointerleave', handlePointerLeave\)/u,
  );
  assert.match(source, /addEventListener\('focusout', handleFocusOut\)/u);
});

void test('settings sub-navigation keeps client draft state while exposing browser fallback URLs', async () => {
  const source = await readSource(settingsSourceUrl);

  assert.match(
    source,
    /function settingsSectionHref\(section: SettingsSection\)/u,
  );
  assert.match(source, /<a\n\s+href=\{href\}/u);
  assert.match(
    source,
    /event\.preventDefault\(\);\n\s+setSection\(item\.id\);/u,
  );
  assert.match(source, /window\.history\.replaceState\(null, '', href\)/u);
  assert.match(source, /id: 'experiments',[\s\S]*label: '配置试验'/u);
  assert.match(source, /用于试验/u);
  assert.doesNotMatch(source, /void onUseForExperiment/u);
  assert.match(source, /配置试验与 A \/ B\s+比较为只读预览/u);
  assert.doesNotMatch(source, /暂缓开放/u);
  assert.match(source, /普通运行会使用当前已发布配置/u);
});

void test('featured demo cards, missing UI labels, and prior-run handoff badge are wired', async () => {
  const [chat, settings, inspector, handoff] = await Promise.all([
    readSource(chatSourceUrl),
    readSource(settingsSourceUrl),
    readSource(runInspectorSourceUrl),
    readSource(handoffPanelSourceUrl),
  ]);

  assert.match(chat, /const FEATURED_DEMO_CASES: readonly FeaturedDemoCase\[\]/u);
  assert.match(chat, /className="opsmind-featured-cases"/u);
  assert.match(chat, /onClick=\{\(\) => onPrompt\(item\.query\)\}/u);
  assert.match(settings, /SOP_STEP_DECISION:\s*'排查步骤决策'/u);
  assert.match(inspector, /SOP_GUIDE:\s*'分步排查'/u);
  assert.match(handoff, /系统证据（前序轮次）/u);
});

void test('simulated work order client normalizer and HandoffPanel HITL flow are wired', async () => {
  const parsed = normalizeSimulatedWorkOrder({
    work_order_id: 'WO-SIM-4F8A2C',
    thread_id: 'thread-1',
    handoff_id: 'handoff-1',
    status: 'PENDING',
    current_node: '值班台待分派',
    current_handler: 'U-ONCALL-01',
    problem_summary: '台账导出失败',
    impact_objects: ['U10023', 'EquipFlow'],
    created_at: '2026-11-29T04:30:00.000Z',
    updated_at: '2026-11-29T04:30:00.000Z',
  });
  assert.deepEqual(parsed, {
    workOrderId: 'WO-SIM-4F8A2C',
    threadId: 'thread-1',
    handoffId: 'handoff-1',
    status: 'PENDING',
    currentNode: '值班台待分派',
    currentHandler: 'U-ONCALL-01',
    problemSummary: '台账导出失败',
    impactObjects: ['U10023', 'EquipFlow'],
    createdAt: '2026-11-29T04:30:00.000Z',
    updatedAt: '2026-11-29T04:30:00.000Z',
  });
  assert.equal(normalizeSimulatedWorkOrder(null), null);
  assert.equal(normalizeSimulatedWorkOrder({ status: 'PENDING' }), null);

  const [chat, handoff] = await Promise.all([
    readSource(chatSourceUrl),
    readSource(handoffPanelSourceUrl),
  ]);
  assert.match(handoff, /创建模拟工单/u);
  assert.match(handoff, /确认提交模拟工单/u);
  assert.match(handoff, /`wo-\$\{handoff\.handoffId\}`/u);
  assert.match(handoff, /transitionWorkOrder\('IN_PROGRESS'\)/u);
  assert.match(handoff, /transitionWorkOrder\('PENDING_ACCEPTANCE'\)/u);
  assert.match(handoff, /transitionWorkOrder\('CLOSED'\)/u);
  assert.match(handoff, /在对话中查此工单/u);
  assert.match(chat, /workOrder=\{simulatedWorkOrder\}/u);
  assert.match(chat, /onQueryWorkOrder=\{\(prompt\) => \{/u);
});
