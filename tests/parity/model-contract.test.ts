import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DeepSeekProvider,
  MODEL_SCHEMAS,
  parseGroundedPlan,
  type ModelRequest,
} from '../../lib/agent/model';
import { groundedPlanMessages } from '../../lib/agent/prompts';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import {
  CLARIFICATION_TARGETS,
  GROUNDING_LIMITATIONS,
  createInitialState,
} from '../../lib/agent/types';

const IDENTITY = {
  userId: 'model-contract-owner',
  email: 'model-contract@example.invalid',
  displayName: 'Model contract owner',
  siteId: null,
  department: null,
  roles: [],
  sourceContext: { channel: 'model-contract', user_id: 'model-contract-owner' },
};

function clarificationRequest(): ModelRequest {
  const state = createInitialState({
    threadId: 'model-contract-thread',
    message: '我的工单提交失败了，请帮我看看。',
    identity: IDENTITY,
  });
  return {
    task: 'CLARIFICATION',
    profile: 'CHEAP',
    messages: groundedPlanMessages(
      {
        ...state,
        understanding: {
          ...state.understanding,
          primaryIntent: 'WORKFLOW_ISSUE',
          requestType: 'DIAGNOSE',
          symptom: '工单提交失败',
        },
        decision: {
          action: 'ASK_USER',
          goal: '请补充工单编号',
          rationale: '需要用户提供可查询的对象标识',
        },
      },
      'ASK_USER',
      new ToolRegistry(defaultToolRegistrations()),
    ),
    schemaName: MODEL_SCHEMAS.CLARIFICATION.name,
    schema: MODEL_SCHEMAS.CLARIFICATION.schema,
  };
}

void test('ASK_USER prompt enumerates distinct limitation and clarification target values', () => {
  const request = clarificationRequest();
  const userMessage = request.messages.find(
    (message) => message.role === 'user',
  );
  assert.ok(userMessage);
  const payload = JSON.parse(userMessage.content) as {
    output_shape: {
      limitation: { allowed_values: string[]; rule: string };
      clarification_target: { allowed_values: string[]; rule: string };
    };
  };

  assert.deepEqual(
    payload.output_shape.limitation.allowed_values,
    GROUNDING_LIMITATIONS,
  );
  assert.match(payload.output_shape.limitation.rule, /EVIDENCE_INSUFFICIENT/);
  assert.match(
    payload.output_shape.limitation.rule,
    /never copy clarification_target/,
  );
  assert.deepEqual(
    payload.output_shape.clarification_target.allowed_values,
    CLARIFICATION_TARGETS,
  );
  assert.match(
    payload.output_shape.clarification_target.rule,
    /only in clarification_target/,
  );
});

void test('strict clarification parsing rejects a clarification target used as a limitation', () => {
  assert.throws(
    () =>
      parseGroundedPlan(
        {
          terminal_mode: 'ASK_USER',
          presentation_intent: 'CLARIFICATION',
          evidence_references: [],
          limitation: 'IDENTIFIER',
          clarification_target: 'IDENTIFIER',
        },
        'ASK_USER',
      ),
    (error: unknown) =>
      error instanceof Error &&
      error.message === 'limitation has an unsupported value',
  );
});

void test('DeepSeek provider calls an injected fetch without binding the provider options as receiver', async () => {
  let receiverIsUndefined = false;
  const fetchFn: typeof fetch = function (this: unknown) {
    receiverIsUndefined = this === undefined;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            terminal_mode: 'ASK_USER',
            presentation_intent: 'CLARIFICATION',
            evidence_references: [],
            limitation: 'EVIDENCE_INSUFFICIENT',
            clarification_target: 'IDENTIFIER',
          }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  };
  const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchFn });
  const invocation = await provider.invokeStructured(
    clarificationRequest(),
    'deepseek-v4-flash',
  );

  assert.equal(receiverIsUndefined, true);
  assert.equal(
    (invocation.value as { limitation?: unknown }).limitation,
    'EVIDENCE_INSUFFICIENT',
  );
});
