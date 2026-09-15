import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DeepSeekProvider,
  MODEL_SCHEMAS,
  parseGroundedPlan,
  type ModelMessage,
  type ModelRequest,
} from '../../lib/agent/model';
import {
  decisionMessages,
  groundedPlanMessages,
  reviewMessages,
  toolSelectionMessages,
  understandingMessages,
} from '../../lib/agent/prompts';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import {
  AGENT_ACTIONS,
  CLARIFICATION_TARGETS,
  GROUNDING_LIMITATIONS,
  PRESENTATION_INTENTS,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  RISK_SIGNALS,
  createInitialState,
  type OpsAgentState,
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

type PromptPayload = {
  output_shape: Record<string, string>;
  schema_rules: string[];
  /** MVP2.0 路由修复：ACTION_DECISION 携带 SOP 目录与排查会话状态。 */
  sop_routing?: {
    active_session: unknown;
    available_sop_documents: Array<{
      sop_document_id: string;
      version: string;
      title: string;
      problem_description: string;
    }>;
  };
};

function promptState(): OpsAgentState {
  return createInitialState({
    threadId: 'model-contract-thread',
    message: '我的工单提交失败了，请帮我看看。',
    identity: IDENTITY,
  });
}

function promptPayload(messages: ModelMessage[]): PromptPayload {
  const systemMessage = messages.find((message) => message.role === 'system');
  assert.ok(systemMessage);
  assert.match(systemMessage.content, /independent schema_rules contract/);
  const userMessage = messages.find((message) => message.role === 'user');
  assert.ok(userMessage);
  const payload = JSON.parse(userMessage.content) as PromptPayload;
  assert.ok(Array.isArray(payload.schema_rules));
  return payload;
}

function hasSchemaRule(payload: PromptPayload, fragment: string): boolean {
  return payload.schema_rules.some((rule) => rule.includes(fragment));
}

function clarificationRequest(): ModelRequest {
  const state = promptState();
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

void test('each model prompt carries explicit enum rules separate from output shape', () => {
  const state = promptState();
  const registry = new ToolRegistry(defaultToolRegistrations());
  const failedExecution = {
    toolName: 'work_order_query',
    status: 'failed' as const,
    output: null,
    errorCode: 'TOOL_SELECTION_REJECTED',
    errorMessage: null,
  };

  const understanding = promptPayload(understandingMessages(state));
  assert.deepEqual(understanding.output_shape, {
    primary_intent: 'string enum',
    request_type: 'string enum',
    symptom: 'short string or null',
    entities: 'finite JSON object',
    risk_signal: 'string enum',
    uncertainty: 'short string or null',
  });
  assert.ok(hasSchemaRule(understanding, PRIMARY_INTENTS.join(' | ')));
  assert.ok(hasSchemaRule(understanding, REQUEST_TYPES.join(' | ')));
  assert.ok(hasSchemaRule(understanding, RISK_SIGNALS.join(' | ')));

  const decision = promptPayload(decisionMessages(state, registry));
  const decisionSystem = decisionMessages(state, registry).find((message) => message.role === 'system');
  assert.ok(decisionSystem);
  assert.match(decisionSystem.content, /Safety and capability take precedence over ordinary lookup routing/);
  assert.match(decisionSystem.content, /choose TRANSFER_HUMAN immediately/);
  assert.ok(hasSchemaRule(decision, AGENT_ACTIONS.join(' | ')));
  // MVP2.0 路由修复：ACTION_DECISION 输入必须携带 SOP 目录与排查会话
  // 状态，schema_rules 必须解释 SOP_GUIDE / 交接转人工 / 日志证据的
  // 选择时机，否则 live 模型在排查/交接路由上不可靠。
  assert.ok(decision.sop_routing, 'decision payload carries sop_routing');
  assert.equal(decision.sop_routing.active_session, null);
  const catalog = decision.sop_routing.available_sop_documents;
  assert.ok(Array.isArray(catalog) && catalog.length >= 3, 'active SOP catalog is exposed');
  for (const doc of catalog) {
    assert.ok(doc.sop_document_id && doc.title && doc.problem_description);
  }
  assert.ok(hasSchemaRule(decision, 'SOP_GUIDE'));
  assert.ok(hasSchemaRule(decision, 'TRANSFER_HUMAN'));
  assert.ok(hasSchemaRule(decision, 'log_query'));

  const toolSelection = promptPayload(toolSelectionMessages(state, registry));
  assert.ok(hasSchemaRule(toolSelection, registry.names().join(' | ')));

  const review = promptPayload(
    reviewMessages(state, failedExecution, registry),
  );
  assert.ok(hasSchemaRule(review, AGENT_ACTIONS.join(' | ')));

  const clarification = promptPayload(
    groundedPlanMessages(state, 'ASK_USER', registry),
  );
  assert.equal(clarification.output_shape.limitation, 'string enum');
  assert.equal(clarification.output_shape.clarification_target, 'string enum');
  assert.ok(hasSchemaRule(clarification, GROUNDING_LIMITATIONS.join(' | ')));
  assert.ok(hasSchemaRule(clarification, CLARIFICATION_TARGETS.join(' | ')));
  assert.ok(hasSchemaRule(clarification, 'separate scalar fields'));
  assert.ok(hasSchemaRule(clarification, 'EVIDENCE_INSUFFICIENT'));

  const response = promptPayload(
    groundedPlanMessages(state, 'REPLY', registry),
  );
  assert.ok(hasSchemaRule(response, PRESENTATION_INTENTS.join(' | ')));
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
