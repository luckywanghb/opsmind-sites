import assert from 'node:assert/strict';
import test from 'node:test';

import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import {
  SCENARIO_CASES,
  SCENARIO_CATALOG,
  SCENARIO_CATEGORIES,
  SCENARIO_OUTCOMES,
  getScenarioCase,
  listScenarios,
} from '../../lib/scenarios';

void test('MVP1.0.2 catalog exports six categories and 12-18 representative cases', () => {
  assert.deepEqual(SCENARIO_CATALOG.categories, SCENARIO_CATEGORIES);
  assert.equal(SCENARIO_CATALOG.schemaVersion, 1);
  assert.ok(SCENARIO_CASES.length >= 12 && SCENARIO_CASES.length <= 18);
  assert.equal(
    new Set(SCENARIO_CASES.map((scenario) => scenario.id)).size,
    SCENARIO_CASES.length,
  );
  assert.deepEqual(
    new Set(SCENARIO_CASES.map((scenario) => scenario.category)),
    new Set(SCENARIO_CATEGORIES),
  );
  for (const category of SCENARIO_CATEGORIES) {
    assert.ok(listScenarios(category).length >= 2, category);
  }
});

void test('scenario examples contain only user queries and never canned answers', () => {
  const acceptedToolNames = new Set(
    defaultToolRegistrations().map((item) => item.spec.name),
  );
  const outcomes = new Set(SCENARIO_OUTCOMES);
  const observedOutcomes = new Set<string>();

  for (const scenario of SCENARIO_CASES) {
    assert.ok(scenario.title.trim());
    assert.ok(scenario.description.trim());
    assert.ok(scenario.examples.length >= 1);
    assert.ok(outcomes.has(scenario.acceptance.outcome));
    observedOutcomes.add(scenario.acceptance.outcome);
    for (const example of scenario.examples) {
      assert.deepEqual(Object.keys(example), ['query']);
      assert.ok(example.query.trim());
      assert.equal(Object.hasOwn(example, 'answer'), false);
      assert.equal(Object.hasOwn(example, 'response'), false);
      assert.equal(Object.hasOwn(example, 'expectedReply'), false);
    }
    for (const tool of scenario.acceptance.requiredTools) {
      assert.ok(
        acceptedToolNames.has(tool),
        `${scenario.id} references unknown tool ${tool}`,
      );
    }
    if (scenario.acceptance.turnCount !== undefined) {
      assert.ok(scenario.acceptance.turnCount >= 1);
    }
  }

  assert.deepEqual(observedOutcomes, new Set(SCENARIO_OUTCOMES));
});

void test('catalog lookup returns immutable acceptance metadata for UI and evaluators', () => {
  const scenario = getScenarioCase('M102-CORR-02');
  assert.ok(scenario);
  assert.equal(scenario.category, 'CORRELATED_INVESTIGATION');
  assert.deepEqual(scenario.acceptance.requiredTools, [
    'permission_query',
    'knowledge_search',
  ]);
  assert.equal(getScenarioCase('M102-DOES-NOT-EXIST'), undefined);

  const names = new ToolRegistry(defaultToolRegistrations()).names();
  assert.deepEqual(names, [
    'work_order_query',
    'permission_query',
    'incident_query',
    'knowledge_search',
    'log_query',
  ]);
});
