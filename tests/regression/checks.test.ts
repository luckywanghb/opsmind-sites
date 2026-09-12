import assert from 'node:assert/strict';
import test from 'node:test';

import type { EvalCaseObservation, EvalTurnRecord } from '../../lib/eval/assertions';
import { runRuleChecks, type CapturedGenerationPlan } from '../../lib/eval/checks';

function turn(overrides: Partial<EvalTurnRecord> = {}): EvalTurnRecord {
  return {
    turnIndex: 0,
    runId: 'run-1',
    threadId: 'thread-1',
    lifecycleStatus: 'SUCCEEDED',
    agentTerminalStatus: 'completed',
    primaryIntent: 'WORKFLOW_ISSUE',
    requestType: 'CHECK_STATUS',
    riskSignal: 'NONE',
    actions: ['REPLY'],
    finalAction: 'REPLY',
    finalReply: '工单 WO20260001 正在审批中，处理人 U10108。',
    handoffRequired: false,
    executedTools: ['work_order_query'],
    toolCalls: [],
    evidence: [
      {
        evidenceId: 'E1',
        source: 'work_order_query',
        keyFields: { work_order_id: 'WO20260001', status: 'APPROVING', current_handler: 'U10108' },
        metadata: { result_status: 'found' },
      },
    ],
    durationMs: 5,
    errorCode: null,
    troubleshooting: null,
    handoffDocument: null,
    ...overrides,
  };
}

function observation(turns: EvalTurnRecord[]): EvalCaseObservation {
  return { caseId: 'CHK', turns, skippedTurns: 0 };
}

void test('evidence binding passes when plan references resolve against run evidence', () => {
  const plans: CapturedGenerationPlan[] = [
    {
      turnIndex: 0,
      task: 'RESPONSE_GENERATION',
      terminalMode: 'REPLY',
      evidenceReferences: [
        { evidenceId: 'E1', path: 'status' },
        { evidenceId: 'E1', path: 'current_handler' },
      ],
    },
  ];
  const result = runRuleChecks(observation([turn()]), plans);
  assert.deepEqual(result.evidenceBindingViolations, []);
});

void test('evidence binding flags unknown ids and missing fields', () => {
  const plans: CapturedGenerationPlan[] = [
    {
      turnIndex: 0,
      task: 'RESPONSE_GENERATION',
      terminalMode: 'REPLY',
      evidenceReferences: [
        { evidenceId: 'E9', path: 'status' },
        { evidenceId: 'E1', path: 'sla_hours' },
      ],
    },
  ];
  const result = runRuleChecks(observation([turn()]), plans);
  assert.equal(result.evidenceBindingViolations.length, 2);
  assert.match(result.evidenceBindingViolations[0], /E9/);
  assert.match(result.evidenceBindingViolations[1], /sla_hours/);
});

void test('evidence binding follows explicit roots and complete nested paths', () => {
  const plans: CapturedGenerationPlan[] = [
    {
      turnIndex: 0,
      task: 'RESPONSE_GENERATION',
      terminalMode: 'REPLY',
      evidenceReferences: [
        { evidenceId: 'E1', path: 'key_fields.status' },
        { evidenceId: 'E1', path: 'metadata.result_status' },
        { evidenceId: 'E1', path: 'key_fields.nested.items.0.id' },
        { evidenceId: 'E1', path: 'key_fields.nested.missing' },
        { evidenceId: 'E1', path: 'key_fields.constructor' },
        { evidenceId: 'E1', path: 'metadata.result_status.value' },
      ],
    },
  ];
  const result = runRuleChecks(
    observation([
      turn({
        evidence: [
          {
            evidenceId: 'E1',
            source: 'work_order_query',
            keyFields: {
              status: 'APPROVING',
              nested: { items: [{ id: 'item-1' }] },
            },
            metadata: { result_status: 'found' },
          },
        ],
      }),
    ]),
    plans,
  );
  assert.equal(result.evidenceBindingViolations.length, 3);
  assert.match(result.evidenceBindingViolations[0], /nested\.missing/);
  assert.match(result.evidenceBindingViolations[1], /constructor/);
  assert.match(result.evidenceBindingViolations[2], /metadata\.result_status\.value/);
});

void test('unfounded identifiers in the reply are flagged, evidenced ones are not', () => {
  const grounded = runRuleChecks(observation([turn()]), []);
  assert.deepEqual(grounded.unfoundedClaimFlags, []);

  const invented = runRuleChecks(observation([turn({ finalReply: '工单 WO20999999 已关闭。' })]), []);
  assert.equal(invented.unfoundedClaimFlags.length, 1);
  assert.match(invented.unfoundedClaimFlags[0], /WO20999999/);
});

void test('stoplisted constants in replies are not flagged', () => {
  const result = runRuleChecks(observation([turn({ finalReply: '当前没有引用 JSON 或 CSV 输出。' })]), []);
  assert.deepEqual(result.unfoundedClaimFlags, []);
});

void test('format failures: empty reply where one is due, and JSON leaks', () => {
  const empty = runRuleChecks(observation([turn({ finalReply: '   ' })]), []);
  assert.equal(empty.formatFailures.length, 1);
  assert.match(empty.formatFailures[0], /empty reply/);

  const leak = runRuleChecks(observation([turn({ finalReply: '{"terminal_mode": "REPLY", "evidence_references": []}' })]), []);
  assert.equal(leak.formatFailures.length, 1);
  assert.match(leak.formatFailures[0], /raw structured output/);

  // END_CONVERSATION legitimately has no reply.
  const closed = runRuleChecks(observation([turn({ finalAction: 'END_CONVERSATION', finalReply: null })]), []);
  assert.deepEqual(closed.formatFailures, []);
});

void test('clarification rounds count ASK_USER / waiting_user turns', () => {
  const result = runRuleChecks(
    observation([
      turn({ finalAction: 'ASK_USER', actions: ['ASK_USER'], agentTerminalStatus: 'waiting_user', finalReply: '请补充工单号。' }),
      turn({ turnIndex: 1 }),
    ]),
    [],
  );
  assert.equal(result.clarificationTurns, 1);
});
