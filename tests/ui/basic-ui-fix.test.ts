import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const chatSourceUrl = new URL(
  '../../components/opsmind/ChatWorkspace.tsx',
  import.meta.url,
);
const settingsSourceUrl = new URL(
  '../../components/settings/SettingsWorkspace.tsx',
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
