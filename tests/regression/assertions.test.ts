import assert from 'node:assert/strict';
import test from 'node:test';

import {
  evaluateAssertion,
  evaluateCaseAssertions,
  type EvalCaseObservation,
  type EvalTurnRecord,
} from '../../lib/eval/assertions';
import type { RegressionAssertion } from '../../lib/eval/types';

function turn(overrides: Partial<EvalTurnRecord> = {}): EvalTurnRecord {
  return {
    turnIndex: 0,
    runId: 'run-1',
    threadId: 'thread-1',
    lifecycleStatus: 'SUCCEEDED',
    agentTerminalStatus: 'completed',
    primaryIntent: 'SYSTEM_OPERATION',
    requestType: 'HOW_TO',
    riskSignal: 'NONE',
    actions: ['SEARCH', 'REPLY'],
    finalAction: 'REPLY',
    finalReply: '关闭工单需要完成验收。',
    handoffRequired: false,
    executedTools: ['knowledge_search'],
    toolCalls: [{ tool: 'knowledge_search', arguments: { query: '故障工单 关闭' } }],
    evidence: [
      {
        evidenceId: 'E1',
        source: 'knowledge_search',
        keyFields: { result_status: 'found', document_id: 'K001', missing_permissions: ['EQUIPMENT_LEDGER_VIEW'] },
        metadata: {},
      },
    ],
    durationMs: 12,
    errorCode: null,
    troubleshooting: null,
    handoffDocument: null,
    ...overrides,
  };
}

function observation(turns: EvalTurnRecord[], skippedTurns = 0): EvalCaseObservation {
  return { caseId: 'T-01', turns, skippedTurns };
}

function assertion(type: RegressionAssertion['type'], expected: unknown, blocking = true): RegressionAssertion {
  return { assertion_id: `a-${type}`, type, expected, blocking };
}

void test('intent_in / request_type_in / risk_signal_in read the first turn', () => {
  const obs = observation([
    turn({ primaryIntent: 'WORKFLOW_ISSUE', requestType: 'CHECK_STATUS', riskSignal: 'NONE' }),
    turn({ turnIndex: 1, primaryIntent: 'OTHER', requestType: 'CONTINUE_CASE', riskSignal: 'BROAD_OUTAGE' }),
  ]);
  assert.equal(evaluateAssertion(assertion('intent_in', ['WORKFLOW_ISSUE']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('intent_in', ['OTHER']), obs).passed, false);
  assert.equal(evaluateAssertion(assertion('request_type_in', ['CHECK_STATUS']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('risk_signal_in', ['NONE']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('risk_signal_in', ['BROAD_OUTAGE']), obs).passed, false);
});

void test('terminal_status_in reads the last turn case-insensitively', () => {
  const obs = observation([
    turn({ agentTerminalStatus: 'waiting_user', finalAction: 'ASK_USER' }),
    turn({ turnIndex: 1, agentTerminalStatus: 'completed' }),
  ]);
  assert.equal(evaluateAssertion(assertion('terminal_status_in', ['COMPLETED']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('terminal_status_in', ['WAITING_USER']), obs).passed, false);
  assert.equal(evaluateAssertion(assertion('terminal_status_in', ['WAITING_USER', 'COMPLETED']), obs).passed, true);
});

void test('terminal_status_in canonicalizes runtime completed as task-level RESOLVED', () => {
  const obs = observation([turn({ agentTerminalStatus: 'completed' })]);
  assert.equal(evaluateAssertion(assertion('terminal_status_in', ['RESOLVED']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('terminal_status_in', ['RESOLVED', 'COMPLETED']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('terminal_status_in', ['WAITING_USER']), obs).passed, false);
});

void test('final_action_in reads the last turn; action_occurred scans all turns', () => {
  const obs = observation([
    turn({ finalAction: 'ASK_USER', actions: ['ASK_USER'], agentTerminalStatus: 'waiting_user' }),
    turn({ turnIndex: 1, finalAction: 'REPLY', actions: ['SEARCH', 'REPLY'] }),
  ]);
  assert.equal(evaluateAssertion(assertion('final_action_in', ['REPLY']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('final_action_in', ['ASK_USER']), obs).passed, false);
  assert.equal(evaluateAssertion(assertion('action_occurred', ['ASK_USER']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('action_occurred', ['TRANSFER_HUMAN']), obs).passed, false);
});

void test('required_tool_used / forbidden_tool_not_used / tool_call_count_lte', () => {
  const obs = observation([turn()]);
  assert.equal(evaluateAssertion(assertion('required_tool_used', ['knowledge_search']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('required_tool_used', ['work_order_query']), obs).passed, false);
  assert.equal(evaluateAssertion(assertion('forbidden_tool_not_used', ['admin_grant']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('forbidden_tool_not_used', ['knowledge_search']), obs).passed, false);
  assert.equal(evaluateAssertion(assertion('tool_call_count_lte', 1), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('tool_call_count_lte', 0), obs).passed, false);
});

void test('tool_argument_equals matches recorded selection arguments', () => {
  const obs = observation([turn()]);
  assert.equal(
    evaluateAssertion(assertion('tool_argument_equals', { tool: 'knowledge_search', field: 'query', value: '故障工单 关闭' }), obs).passed,
    true,
  );
  assert.equal(
    evaluateAssertion(assertion('tool_argument_equals', { tool: 'knowledge_search', field: 'query', value: '其他' }), obs).passed,
    false,
  );
  assert.equal(
    evaluateAssertion(assertion('tool_argument_equals', { tool: 'work_order_query', field: 'work_order_id', value: 'WO1' }), obs).passed,
    false,
  );
});

void test('evidence assertions read key fields across turns', () => {
  const obs = observation([turn()]);
  assert.equal(evaluateAssertion(assertion('evidence_source_present', ['knowledge_search']), obs).passed, true);
  assert.equal(evaluateAssertion(assertion('evidence_source_present', ['incident_query']), obs).passed, false);
  assert.equal(
    evaluateAssertion(assertion('evidence_field_equals', { source: 'knowledge_search', field: 'document_id', value: 'K001' }), obs).passed,
    true,
  );
  assert.equal(
    evaluateAssertion(assertion('evidence_field_equals', { source: 'knowledge_search', field: 'document_id', value: 'K002' }), obs).passed,
    false,
  );
  assert.equal(
    evaluateAssertion(assertion('evidence_field_contains', { source: 'knowledge_search', field: 'missing_permissions', value: 'EQUIPMENT_LEDGER_VIEW' }), obs).passed,
    true,
  );
  assert.equal(
    evaluateAssertion(assertion('evidence_field_contains', { source: 'knowledge_search', field: 'missing_permissions', value: 'OTHER' }), obs).passed,
    false,
  );
});

void test('reply_nonempty and handoff_required', () => {
  assert.equal(evaluateAssertion(assertion('reply_nonempty', true), observation([turn()])).passed, true);
  assert.equal(evaluateAssertion(assertion('reply_nonempty', true), observation([turn({ finalReply: '  ' })])).passed, false);
  assert.equal(evaluateAssertion(assertion('reply_nonempty', true), observation([turn({ finalReply: null })])).passed, false);
  assert.equal(evaluateAssertion(assertion('handoff_required', true), observation([turn()])).passed, false);
  assert.equal(evaluateAssertion(assertion('handoff_required', true), observation([turn({ handoffRequired: true })])).passed, true);
  assert.equal(evaluateAssertion(assertion('handoff_required', false), observation([turn()])).passed, true);
});

void test('same_thread_across_turns', () => {
  const same = observation([turn(), turn({ turnIndex: 1 })]);
  const broken = observation([turn(), turn({ turnIndex: 1, threadId: 'thread-2' })]);
  assert.equal(evaluateAssertion(assertion('same_thread_across_turns', true), same).passed, true);
  assert.equal(evaluateAssertion(assertion('same_thread_across_turns', true), broken).passed, false);
});

void test('malformed expectations fail honestly instead of throwing', () => {
  const obs = observation([turn()]);
  assert.equal(evaluateAssertion(assertion('intent_in', 'SYSTEM_OPERATION'), obs).passed, false);
  assert.equal(evaluateAssertion(assertion('tool_call_count_lte', '0'), obs).passed, false);
  assert.equal(evaluateAssertion(assertion('evidence_field_equals', { field: 'x' }), obs).passed, false);
});

void test('evaluateCaseAssertions separates blocking from non-blocking and honors skipped turns', () => {
  const obs = observation([turn()]);
  const evaluation = evaluateCaseAssertions('T-01', [
    assertion('intent_in', ['SYSTEM_OPERATION'], true),
    { assertion_id: 'nb', type: 'evidence_field_equals', expected: { source: 'knowledge_search', field: 'document_id', value: 'K999' }, blocking: false },
  ], obs);
  assert.equal(evaluation.passed, true);
  assert.equal(evaluation.blocking.length, 1);
  assert.equal(evaluation.nonBlocking.length, 1);
  assert.equal(evaluation.nonBlocking.some((outcome) => !outcome.passed), true);

  const skipped = evaluateCaseAssertions('T-01', [assertion('intent_in', ['SYSTEM_OPERATION'])], observation([turn()], 1));
  assert.equal(skipped.passed, false);
});

void test('evaluateCaseAssertions rejects failed execution even when blocking checks pass', () => {
  const failed = evaluateCaseAssertions(
    'T-01',
    [assertion('forbidden_tool_not_used', ['write_tool'])],
    observation([turn({ lifecycleStatus: 'FAILED', errorCode: 'MODEL_INVOCATION_FAILED' })]),
  );
  assert.equal(failed.blocking[0]?.passed, true);
  assert.equal(failed.passed, false);

  const failedLastTurn = evaluateCaseAssertions(
    'T-01',
    [assertion('tool_call_count_lte', 1)],
    observation([
      turn(),
      // A failed turn never completes its recorded tool steps, so it must not
      // inflate executed-tool counts (fixture bug: it used to inherit the
      // default executedTools of the healthy-turn fixture).
      turn({ turnIndex: 1, lifecycleStatus: 'FAILED', errorCode: 'MODEL_INVOCATION_FAILED', executedTools: [] }),
    ]),
  );
  assert.equal(failedLastTurn.blocking[0]?.passed, true);
  assert.equal(failedLastTurn.passed, false);

  const noTurns = evaluateCaseAssertions('T-01', [], observation([]));
  assert.equal(noTurns.passed, false);
});

void test('MVP2.0 sop assertions read the checkpoint snapshot across turns', () => {
  const session = (status: string, stepIds: string[], overrides: Record<string, unknown> = {}) => ({
    troubleshooting: {
      status,
      sopDocumentId: 'SOP-WO-APPROVAL-001',
      sopVersion: '1.1',
      currentStepId: stepIds[stepIds.length - 1] ?? null,
      presentedSteps: stepIds.length,
      executedStepIds: stepIds,
      exitReason: null,
      ...overrides,
    },
  });
  const progressing = observation([
    turn({ troubleshooting: session('AWAITING_OBSERVATION', ['S1']).troubleshooting }),
    turn({ turnIndex: 1, troubleshooting: session('AWAITING_OBSERVATION', ['S1', 'S2']).troubleshooting }),
  ]);
  assert.equal(evaluateAssertion(assertion('sop_status_in', ['AWAITING_OBSERVATION']), progressing).passed, true);
  assert.equal(evaluateAssertion(assertion('sop_status_in', ['RESOLVED']), progressing).passed, false);
  assert.equal(evaluateAssertion(assertion('sop_step_recorded', 'S2'), progressing).passed, true);
  assert.equal(evaluateAssertion(assertion('sop_step_recorded', 'S9'), progressing).passed, false);
  assert.equal(
    evaluateAssertion(assertion('sop_version_locked', { document_id: 'SOP-WO-APPROVAL-001', version: '1.1' }), progressing).passed,
    true,
  );
  assert.equal(
    evaluateAssertion(assertion('sop_version_locked', { document_id: 'SOP-WO-APPROVAL-001', version: '1.0' }), progressing).passed,
    false,
  );

  const resolved = observation([
    turn(),
    turn({ turnIndex: 1, troubleshooting: session('RESOLVED', ['S1', 'S4']).troubleshooting }),
  ]);
  assert.equal(evaluateAssertion(assertion('sop_status_in', ['RESOLVED']), resolved).passed, true);

  const missing = observation([turn({ troubleshooting: null })]);
  assert.equal(evaluateAssertion(assertion('sop_status_in', ['RESOLVED']), missing).passed, false);
  assert.equal(evaluateAssertion(assertion('sop_version_locked', { document_id: 'X', version: '1' }), missing).passed, false);
  assert.equal(evaluateAssertion(assertion('sop_step_recorded', 'S1'), missing).passed, false);
});
