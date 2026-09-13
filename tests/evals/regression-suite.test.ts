import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  SuiteValidationError,
  loadRegressionSuite,
  parseSuiteJson,
  validateEvalSuite,
} from '../../lib/eval/suite';
import { REGRESSION_ASSERTION_TYPES } from '../../lib/eval/types';
import { SCENARIO_CASES, getScenarioCase } from '../../lib/scenarios';

const SUITE_URL = new URL('../../evals/regression-v1.json', import.meta.url);
const SUITE_V2_URL = new URL('../../evals/regression-v2.json', import.meta.url);
const GOLDEN_URL = new URL('../../evals/golden-v0.3.json', import.meta.url);

function loadSuiteData(): unknown {
  return parseSuiteJson(readFileSync(SUITE_URL, 'utf8'));
}

function loadSuiteV2Data(): unknown {
  return parseSuiteJson(readFileSync(SUITE_V2_URL, 'utf8'));
}

void test('regression suite loads with the frozen v1 header and valid structure', () => {
  const suite = loadRegressionSuite(loadSuiteData());
  assert.equal(suite.schema_version, 1);
  assert.equal(suite.suite_id, 'opsmind-regression');
  assert.equal(suite.suite_version, '1.0');
  assert.ok(suite.description.trim().length > 0);
  assert.equal(
    new Set(suite.cases.map((item) => item.case_id)).size,
    suite.cases.length,
    'case_id must be unique',
  );
});

void test('all 16 catalog scenarios are covered exactly once via scenario origins', () => {
  const suite = loadRegressionSuite(loadSuiteData());
  const scenarioCases = suite.cases.filter(
    (item) => item.origin.kind === 'scenario',
  );
  assert.equal(scenarioCases.length, SCENARIO_CASES.length);
  assert.equal(SCENARIO_CASES.length, 16);
  assert.deepEqual(
    new Set(
      scenarioCases.map((item) =>
        item.origin.kind === 'scenario' ? item.origin.scenarioId : '',
      ),
    ),
    new Set(SCENARIO_CASES.map((scenario) => scenario.id)),
  );
});

void test('scenario cases preserve catalog examples as turns (multi-example = multi-turn)', () => {
  const suite = loadRegressionSuite(loadSuiteData());
  for (const item of suite.cases) {
    if (item.origin.kind !== 'scenario') continue;
    const scenario = getScenarioCase(item.origin.scenarioId);
    assert.ok(scenario, `${item.case_id} references a real catalog scenario`);
    assert.deepEqual(
      item.turns.map((turn) => turn.message),
      scenario.examples.map((example) => example.query),
      `${item.case_id} turns must equal catalog example queries in order`,
    );
  }
});

void test('suite composition: 16 scenario + at least 4 failure + 8 paraphrase', () => {
  const suite = loadRegressionSuite(loadSuiteData());
  const counts = { scenario: 0, failure: 0, paraphrase: 0, feedback: 0 };
  for (const item of suite.cases) counts[item.origin.kind] += 1;
  assert.equal(counts.scenario, 16);
  assert.ok(counts.failure >= 4, `failure samples: ${counts.failure}`);
  assert.equal(counts.paraphrase, 8);
  assert.equal(counts.feedback, 0, 'feedback samples are referenced, not stored');
  assert.ok(suite.cases.length >= 28);
});

void test('every case freezes expected_behavior and uses only supported assertion types', () => {
  const suite = loadRegressionSuite(loadSuiteData());
  const supported = new Set<string>(REGRESSION_ASSERTION_TYPES);
  // MVP1.2a 冻结 16 种；MVP2.0 新增 3 种排查断言（sop_status_in /
  // sop_step_recorded / sop_version_locked）。
  assert.equal(REGRESSION_ASSERTION_TYPES.length, 22);
  for (const item of suite.cases) {
    assert.ok(
      item.expected_behavior.trim().length > 0,
      `${item.case_id} must freeze expected_behavior before any run`,
    );
    assert.ok(item.turns.length >= 1, `${item.case_id} needs turns`);
    assert.ok(item.assertions.length >= 1, `${item.case_id} needs assertions`);
    for (const assertion of item.assertions) {
      assert.ok(
        supported.has(assertion.type),
        `${item.case_id}/${assertion.assertion_id} uses unsupported type ${assertion.type}`,
      );
      assert.equal(typeof assertion.blocking, 'boolean');
    }
  }
});

void test('failure samples reference the four known D1 failure behaviors', () => {
  const suite = loadRegressionSuite(loadSuiteData());
  const failures = suite.cases.filter((item) => item.origin.kind === 'failure');
  assert.ok(failures.length >= 4);
  for (const item of failures) {
    assert.equal(item.origin.kind, 'failure');
    assert.ok(
      item.origin.reference.includes('mvp111-st03'),
      `${item.case_id} must reference the ST-03 failure report`,
    );
  }
});

void test('golden-v0.3 loads through the same core validator (single runner coverage)', () => {
  const golden = validateEvalSuite(
    parseSuiteJson(readFileSync(GOLDEN_URL, 'utf8')),
  );
  assert.equal(golden.schema_version, 1);
  assert.equal(golden.suite_id, 'opsmind-golden');
  assert.ok(golden.cases.length >= 1);
  const supported = new Set<string>(REGRESSION_ASSERTION_TYPES);
  for (const item of golden.cases) {
    for (const assertion of item.assertions) {
      assert.ok(supported.has(assertion.type));
    }
  }
});

void test('loader rejects structurally invalid suites with readable issues', () => {
  type MutableSuite = { cases: Record<string, unknown>[] } &
    Record<string, unknown>;
  const valid = loadRegressionSuite(loadSuiteData());
  const clone = (): MutableSuite =>
    JSON.parse(JSON.stringify(valid)) as MutableSuite;

  const badType = clone();
  badType.cases[0] = {
    ...badType.cases[0],
    assertions: [
      {
        assertion_id: 'x',
        type: 'not_a_real_assertion',
        blocking: true,
      },
    ],
  };
  assert.throws(() => loadRegressionSuite(badType), SuiteValidationError);

  const duplicateId = clone();
  duplicateId.cases[1].case_id = duplicateId.cases[0].case_id;
  assert.throws(() => loadRegressionSuite(duplicateId), SuiteValidationError);

  const unknownScenario = clone();
  unknownScenario.cases[0].origin = {
    kind: 'scenario',
    scenarioId: 'M102-NOPE-99',
  };
  assert.throws(() => loadRegressionSuite(unknownScenario), SuiteValidationError);

  const missingBehavior = clone();
  delete missingBehavior.cases[0].expected_behavior;
  assert.throws(() => loadRegressionSuite(missingBehavior), SuiteValidationError);

  const emptyTurns = clone();
  emptyTurns.cases[0].turns = [];
  assert.throws(() => loadRegressionSuite(emptyTurns), SuiteValidationError);

  const wrongHeader = clone();
  wrongHeader.suite_id = 'opsmind-golden';
  assert.throws(() => loadRegressionSuite(wrongHeader), SuiteValidationError);

  const badTurnIndex = clone();
  badTurnIndex.cases[0].assertions = [
    {
      assertion_id: 'x',
      type: 'reply_nonempty',
      expected: true,
      blocking: true,
      turn_index: 9,
    },
  ];
  assert.throws(() => loadRegressionSuite(badTurnIndex), SuiteValidationError);

  assert.throws(() => parseSuiteJson('{not json'), SuiteValidationError);
});

void test('regression-v2 keeps every frozen v1 case and adds MVP2.0 sop cases', () => {
  const v1 = loadRegressionSuite(loadSuiteData());
  const v2 = loadRegressionSuite(loadSuiteV2Data());
  assert.equal(v2.suite_version, '2.2');
  const v1Ids = new Set(v1.cases.map((item) => item.case_id));
  const v2Ids = new Set(v2.cases.map((item) => item.case_id));
  for (const id of v1Ids) {
    assert.ok(v2Ids.has(id), `v2 must keep frozen v1 case ${id}`);
  }
  const sopCases = v2.cases.filter((item) => item.case_id.startsWith('M20-SOP'));
  assert.ok(sopCases.length >= 5, 'v2 must cover the MVP2.0 paths');
  for (const item of sopCases) {
    assert.ok(
      item.assertions.some((entry) => entry.type.startsWith('sop_')),
      `${item.case_id} must assert on the troubleshooting session`,
    );
  }

  const handoffCases = v2.cases.filter((item) =>
    item.case_id.startsWith('M21-HANDOFF'),
  );
  assert.ok(handoffCases.length >= 3, 'v2.1 must cover the MVP2.1 handoff paths');
  for (const item of handoffCases) {
    assert.ok(
      item.assertions.some((entry) => entry.type.startsWith('handoff_')),
      `${item.case_id} must assert on the structured handoff document`,
    );
  }

  const logCases = v2.cases.filter((item) => item.case_id.startsWith('M22-LOG'));
  assert.equal(logCases.length, 5, 'v2.2 must cover the five MVP2.2 log paths');
  for (const item of logCases) {
    assert.ok(
      item.assertions.some(
        (entry) =>
          entry.type === 'required_tool_used' &&
          Array.isArray(entry.expected) &&
          entry.expected.includes('log_query'),
      ),
      `${item.case_id} must require log_query`,
    );
  }
});
