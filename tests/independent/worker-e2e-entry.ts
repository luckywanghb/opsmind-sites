import type { D1Database } from '@cloudflare/workers-types';

import {
  MockModelProvider,
  ModelGateway,
  defaultRoutes,
} from '../../lib/agent/model';
import { ToolRegistry, defaultToolRegistrations } from '../../lib/agent/tools';
import type { JsonObject, OwnerIdentity } from '../../lib/agent/types';
import { errorResponse } from '../../lib/server/api';
import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import {
  executeChat,
  type SiteEnvironment,
  type SiteRuntime,
} from '../../lib/server/runtime';
import { publicRun, publicThreadDetail } from '../../lib/server/projections';

interface WorkerEnv {
  DB: D1Database;
}

type RecordValue = Record<string, unknown>;

const OWNER: OwnerIdentity = {
  userId: 'independent-worker-owner',
  email: 'independent-worker@example.invalid',
  displayName: 'Independent Worker owner',
};

const ENVIRONMENT: SiteEnvironment = {
  OPSMIND_BUILD_SHA: '821b0bf74eca9d03eb6eaeeb1a777b6888b7a30e',
  OPSMIND_APP_VERSION: 'opsmind-independent-worker-test',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function understanding(entities: RecordValue = {}): RecordValue {
  return {
    primary_intent: 'WORKFLOW_ISSUE',
    request_type: 'CHECK_STATUS',
    symptom: null,
    entities,
    risk_signal: 'NONE',
    uncertainty: null,
  };
}

function workOrderResponses(): unknown[] {
  return [
    understanding({ work_order_id: 'WO20260001' }),
    {
      action: 'SEARCH',
      goal: '查询当前工单状态',
      rationale: 'independent worker structured decision',
    },
    {
      selected_tool: 'work_order_query',
      arguments: { work_order_id: 'WO20260001' },
      expected_resolution: 'read work_order_query',
    },
    {
      evidence_sufficient: true,
      summary: 'independent worker structured review',
      confirmed_facts: [],
      unresolved_questions: [],
      recommended_action: 'REPLY',
    },
    {
      action: 'REPLY',
      goal: '返回工单来源字段',
      rationale: 'independent worker structured decision',
    },
    {
      terminal_mode: 'REPLY',
      presentation_intent: 'FACTS',
      evidence_references: [
        { evidence_id: 'E1', path: 'status' },
        { evidence_id: 'E1', path: 'current_node' },
        { evidence_id: 'E1', path: 'current_handler' },
        { evidence_id: 'E1', path: 'waiting_hours' },
        { evidence_id: 'E1', path: 'abnormal' },
      ],
      limitation: 'NONE',
      clarification_target: 'GENERIC',
    },
  ];
}

function askUserResponses(): unknown[] {
  return [
    understanding(),
    {
      action: 'ASK_USER',
      goal: '请补充工单编号',
      rationale: 'independent worker needs the source identifier',
    },
    {
      terminal_mode: 'ASK_USER',
      presentation_intent: 'CLARIFICATION',
      evidence_references: [],
      limitation: 'NONE',
      clarification_target: 'IDENTIFIER',
    },
  ];
}

function runtimeFor(db: D1Database, responses: unknown[]): SiteRuntime {
  const provider = new MockModelProvider(responses);
  const routes = defaultRoutes('structured-test');
  routes.CHEAP = {
    provider: 'independent-worker-test-only',
    model: 'structured-test',
  };
  routes.STRONG = routes.CHEAP;
  routes.FALLBACK = routes.CHEAP;
  return {
    gateway: new ModelGateway({
      routes,
      providers: { 'independent-worker-test-only': provider },
    }),
    toolRegistry: new ToolRegistry(defaultToolRegistrations()),
    repositories: {
      conversations: new D1ConversationRepository(db),
      runs: new D1RunRepository(db),
    },
    environment: ENVIRONMENT,
  };
}

function sourceContext(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as JsonObject;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error(`${field} is required`);
  return value;
}

async function migrate(request: Request, env: WorkerEnv): Promise<Response> {
  const payload = (await request.json()) as RecordValue;
  if (!Array.isArray(payload.statements))
    return json({ error: 'statements are required' }, 422);
  for (const statement of payload.statements) {
    if (typeof statement !== 'string' || !statement.trim())
      return json({ error: 'invalid statement' }, 422);
    await env.DB.prepare(statement).run();
  }
  return json({ applied: payload.statements.length });
}

async function runChat(request: Request, env: WorkerEnv): Promise<Response> {
  const payload = (await request.json()) as RecordValue;
  const requestId = text(payload.request_id, 'request_id');
  const runId = text(payload.run_id, 'run_id');
  const threadId = text(payload.thread_id, 'thread_id');
  const message = text(payload.message, 'message');
  const turn = payload.turn === 'ask_user' ? 'ask_user' : 'work_order';
  const runtime = runtimeFor(
    env.DB,
    turn === 'ask_user' ? askUserResponses() : workOrderResponses(),
  );
  const result = await executeChat(
    runtime,
    OWNER,
    { message, threadId, runId, sourceContext: sourceContext(payload.source_context) },
    requestId,
    runId,
    threadId,
  );
  return json(result);
}

async function readRun(request: Request, env: WorkerEnv): Promise<Response> {
  const payload = (await request.json()) as RecordValue;
  const runId = text(payload.run_id, 'run_id');
  const run = await new D1RunRepository(env.DB).getRun({
    runId,
    userId: OWNER.userId,
  });
  return run ? json(publicRun(run)) : json({ error: 'RUN_NOT_FOUND' }, 404);
}

async function readThread(request: Request, env: WorkerEnv): Promise<Response> {
  const payload = (await request.json()) as RecordValue;
  const threadId = text(payload.thread_id, 'thread_id');
  const thread = await new D1ConversationRepository(env.DB).getThread({
    threadId,
    userId: OWNER.userId,
  });
  return thread
    ? json(publicThreadDetail(thread))
    : json({ error: 'CONVERSATION_NOT_FOUND' }, 404);
}

const worker = {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const requestId =
      request.headers.get('x-independent-request-id') ??
      'independent-worker-request';
    try {
      if (
        url.pathname === '/__independent/migrate' &&
        request.method === 'POST'
      )
        return await migrate(request, env);
      if (url.pathname === '/__independent/chat' && request.method === 'POST')
        return await runChat(request, env);
      if (url.pathname === '/__independent/run' && request.method === 'POST')
        return await readRun(request, env);
      if (url.pathname === '/__independent/thread' && request.method === 'POST')
        return await readThread(request, env);
      return json({ error: 'NOT_FOUND' }, 404);
    } catch (error) {
      return errorResponse(error, requestId);
    }
  },
};

export default worker;
