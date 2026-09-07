import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { build } from 'esbuild';
import { Miniflare, NoOpLog } from 'miniflare';

type JsonRecord = Record<string, unknown>;

const PROJECT_ROOT = resolve('.');
const WORKER_ENTRY = resolve('tests/independent/worker-e2e-entry.ts');

async function startWorker(): Promise<{
  baseUrl: string;
  dispose: () => Promise<void>;
}> {
  const tempRoot = await mkdtemp(join(tmpdir(), 'opsmind-independent-worker-'));
  const bundlePath = join(tempRoot, 'worker.mjs');
  await build({
    absWorkingDir: PROJECT_ROOT,
    entryPoints: [WORKER_ENTRY],
    outfile: bundlePath,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    packages: 'bundle',
    alias: { '@': PROJECT_ROOT },
    mainFields: ['module', 'main'],
    external: ['node:*'],
    logLevel: 'silent',
  });

  const miniflare = new Miniflare({
    modules: true,
    scriptPath: bundlePath,
    modulesRoot: tempRoot,
    compatibilityDate: '2026-05-15',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { DB: 'opsmind-independent-worker-http' },
    d1Persist: join(tempRoot, 'd1'),
    host: '127.0.0.1',
    port: 0,
    log: new NoOpLog(),
  });
  const baseUrl = String(await miniflare.ready);
  return {
    baseUrl,
    dispose: async () => {
      await miniflare.dispose();
      await rm(tempRoot, { recursive: true, force: true });
    },
  };
}

async function post(
  baseUrl: string,
  path: string,
  body: JsonRecord,
): Promise<{
  response: Response;
  body: JsonRecord;
}> {
  const response = await fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { response, body: (await response.json()) as JsonRecord };
}

async function applyMigration(baseUrl: string): Promise<void> {
  const migration = await readFile('drizzle/0000_many_cloak.sql', 'utf8');
  const statements = migration
    .split('--> statement-breakpoint')
    .map((item) => item.trim())
    .filter(Boolean);
  const result = await post(baseUrl, '/__independent/migrate', { statements });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.applied, statements.length);
}

function traceNodes(value: unknown): string[] {
  assert.ok(Array.isArray(value));
  return value.map((step) => {
    assert.ok(step && typeof step === 'object');
    return String((step as JsonRecord).node);
  });
}

function firstEvidenceField(evidence: JsonRecord[], field: string): unknown {
  const item = evidence[0];
  assert.ok(item);
  const fields = item.key_fields;
  assert.ok(fields && typeof fields === 'object' && !Array.isArray(fields));
  return (fields as JsonRecord)[field];
}

void test('FULL_WORKER runs the complete work-order graph through HTTP and reads durable D1 state', async () => {
  const worker = await startWorker();
  try {
    await applyMigration(worker.baseUrl);
    const result = await post(worker.baseUrl, '/__independent/chat', {
      request_id: 'worker-http-full-request',
      run_id: 'worker-http-full-run',
      thread_id: 'worker-http-full-thread',
      message: '查询 WO20260001 当前状态',
      source_context: {
        channel: 'worker-http-test',
        user_id: 'spoofed-client',
      },
      turn: 'work_order',
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.request_id, 'worker-http-full-request');
    assert.equal(result.body.run_id, 'worker-http-full-run');
    assert.equal(result.body.thread_id, 'worker-http-full-thread');
    assert.equal(result.body.status, 'completed');
    assert.equal(result.body.final_status, 'RESOLVED');
    assert.deepEqual(traceNodes(result.body.trace), [
      'understand_request',
      'decide_action',
      'select_tool',
      'execute_tool',
      'review_tool_result',
      'decide_action',
      'generate_response',
    ]);
    const evidence = result.body.evidence as JsonRecord[];
    assert.equal(evidence.length, 1);
    assert.equal(firstEvidenceField(evidence, 'current_handler'), 'U10108');
    assert.match(String(result.body.final_reply), /U10108/);

    const run = await post(worker.baseUrl, '/__independent/run', {
      run_id: 'worker-http-full-run',
    });
    assert.equal(run.response.status, 200);
    assert.equal(run.body.run_id, 'worker-http-full-run');
    assert.equal(run.body.lifecycle_status, 'SUCCEEDED');
    assert.equal(run.body.agent_terminal_status, 'completed');
    assert.equal(
      (run.body.source_context as JsonRecord).user_id,
      'independent-worker-owner',
    );
    assert.equal((run.body.evidence as JsonRecord[]).length, 1);
    assert.deepEqual(traceNodes(run.body.steps), traceNodes(result.body.trace));

    const thread = await post(worker.baseUrl, '/__independent/thread', {
      thread_id: 'worker-http-full-thread',
    });
    assert.equal(thread.response.status, 200);
    const threadRecord = thread.body.thread as JsonRecord;
    assert.equal(threadRecord.status, 'RESOLVED');
    assert.equal(threadRecord.turn_count, 2);
    assert.equal(threadRecord.latest_run_id, 'worker-http-full-run');
    const turns = thread.body.turns as JsonRecord[];
    assert.deepEqual(
      turns.map((turn) => turn.role),
      ['USER', 'ASSISTANT'],
    );
    assert.deepEqual(
      turns.map((turn) => turn.run_id),
      ['worker-http-full-run', 'worker-http-full-run'],
    );
  } finally {
    await worker.dispose();
  }
});

void test('FULL_WORKER continuation reacquires current-run evidence after ASK_USER on the same thread', async () => {
  const worker = await startWorker();
  try {
    await applyMigration(worker.baseUrl);
    const first = await post(worker.baseUrl, '/__independent/chat', {
      request_id: 'worker-http-clarify-request',
      run_id: 'worker-http-clarify-run',
      thread_id: 'worker-http-clarify-thread',
      message: '我的工单提交失败了，请帮我看看。',
      source_context: { channel: 'worker-http-test' },
      turn: 'ask_user',
    });
    assert.equal(first.response.status, 200);
    assert.equal(first.body.status, 'waiting_user');
    assert.equal(first.body.final_status, 'WAITING_USER');
    assert.equal((first.body.evidence as JsonRecord[]).length, 0);
    assert.equal((first.body.decision as JsonRecord).action, 'ASK_USER');

    const second = await post(worker.baseUrl, '/__independent/chat', {
      request_id: 'worker-http-continue-request',
      run_id: 'worker-http-continue-run',
      thread_id: 'worker-http-clarify-thread',
      message: '工单编号是 WO20260001，请继续查询当前处理人。',
      source_context: { channel: 'worker-http-test' },
      turn: 'work_order',
    });
    assert.equal(second.response.status, 200);
    assert.equal(second.body.status, 'completed');
    assert.equal(second.body.final_status, 'RESOLVED');
    const evidence = second.body.evidence as JsonRecord[];
    assert.equal(evidence.length, 1);
    assert.equal(firstEvidenceField(evidence, 'current_handler'), 'U10108');
    assert.match(String(second.body.final_reply), /U10108/);

    const firstRun = await post(worker.baseUrl, '/__independent/run', {
      run_id: 'worker-http-clarify-run',
    });
    const secondRun = await post(worker.baseUrl, '/__independent/run', {
      run_id: 'worker-http-continue-run',
    });
    assert.equal(firstRun.body.lifecycle_status, 'SUCCEEDED');
    assert.equal(firstRun.body.agent_terminal_status, 'waiting_user');
    assert.equal(secondRun.body.lifecycle_status, 'SUCCEEDED');
    assert.equal((secondRun.body.evidence as JsonRecord[]).length, 1);

    const thread = await post(worker.baseUrl, '/__independent/thread', {
      thread_id: 'worker-http-clarify-thread',
    });
    assert.equal(thread.response.status, 200);
    const threadRecord = thread.body.thread as JsonRecord;
    assert.equal(threadRecord.status, 'RESOLVED');
    assert.equal(threadRecord.turn_count, 4);
    assert.equal(threadRecord.latest_run_id, 'worker-http-continue-run');
    const turns = thread.body.turns as JsonRecord[];
    assert.deepEqual(
      turns.map((turn) => turn.role),
      ['USER', 'ASSISTANT', 'USER', 'ASSISTANT'],
    );
    assert.deepEqual(
      turns.map((turn) => turn.run_id),
      [
        'worker-http-clarify-run',
        'worker-http-clarify-run',
        'worker-http-continue-run',
        'worker-http-continue-run',
      ],
    );
    const checkpoint = thread.body.checkpoint as JsonRecord;
    assert.equal(checkpoint.latest_run_id, 'worker-http-continue-run');
    assert.equal(
      (checkpoint.important_entities as JsonRecord).work_order_id,
      'WO20260001',
    );
  } finally {
    await worker.dispose();
  }
});
