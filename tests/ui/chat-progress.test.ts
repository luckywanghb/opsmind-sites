import assert from 'node:assert/strict';
import test from 'node:test';

import { reduceProgressEvent, type UiProgressStep } from '../../lib/ui-api';

void test('started appends an active step with a Chinese node label', () => {
  const steps = reduceProgressEvent([], {
    node: 'understand_request',
    phase: 'started',
    detail: null,
  });
  assert.deepEqual(steps, [
    {
      key: 'understand_request#1',
      node: 'understand_request',
      label: '意图识别',
      detail: null,
      status: 'active',
    },
  ]);
});

void test('completed resolves the matching active step and labels tool details', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'select_tool',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'select_tool',
    phase: 'completed',
    detail: 'work_order_query',
  });
  assert.equal(steps[0].status, 'done');
  assert.equal(steps[0].detail, '工单查询');
});

void test('decide_action completion shows a friendly action label', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'completed',
    detail: 'SEARCH',
  });
  assert.equal(steps[0].detail, '决定调用工具查询');
});

void test('repeated loop nodes append one entry per round', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'completed',
    detail: 'SEARCH',
  });
  steps = reduceProgressEvent(steps, {
    node: 'decide_action',
    phase: 'started',
    detail: null,
  });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].status, 'done');
  assert.equal(steps[1].status, 'active');
  assert.equal(steps[1].key, 'decide_action#2');
});

void test('failed marks the active step as failed', () => {
  let steps: UiProgressStep[] = [];
  steps = reduceProgressEvent(steps, {
    node: 'generate_response',
    phase: 'started',
    detail: null,
  });
  steps = reduceProgressEvent(steps, {
    node: 'generate_response',
    phase: 'failed',
    detail: null,
  });
  assert.equal(steps[0].status, 'failed');
});

void test('completion without an active step leaves the list unchanged', () => {
  const steps = reduceProgressEvent([], {
    node: 'execute_tool',
    phase: 'completed',
    detail: 'incident_query',
  });
  assert.deepEqual(steps, []);
});
