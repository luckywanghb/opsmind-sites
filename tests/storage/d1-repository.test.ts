import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { getPlatformProxy } from 'wrangler';
import type { D1Database } from '@cloudflare/workers-types';

import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import type { RunRecord } from '../../lib/agent/types';

async function withD1<T>(fn: (db: D1Database) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'dist/server/wrangler.json',
    persist: false,
    remoteBindings: false,
  });
  try {
    const db = proxy.env.DB;
    const migration = await readFile('drizzle/0000_many_cloak.sql', 'utf8');
    for (const statement of migration
      .split('--> statement-breakpoint')
      .map((item) => item.trim())
      .filter(Boolean)) {
      await db.prepare(statement).run();
    }
    return await fn(db);
  } finally {
    await proxy.dispose();
  }
}

function startedRun(runId: string, requestId: string): RunRecord {
  return {
    runId,
    requestId,
    threadId: `thread-${runId}`,
    ownerUserId: 'owner-a',
    lifecycleStatus: 'STARTED',
    agentTerminalStatus: null,
    inputMessage: '查询状态',
    sourceContext: { channel: 'test', userId: 'spoofed', siteId: null },
    understanding: null,
    decision: null,
    finalReply: null,
    handoff: null,
    steps: [],
    evidence: [],
    startedAt: new Date().toISOString(),
    completedAt: null,
    durationMs: null,
    errorCode: null,
    runtimeMetadata: { app_version: 'storage-test' },
  };
}

void test('D1 claim CAS preserves one USER turn under a competing request', async () => {
  await withD1(async (db) => {
    const repository = new D1ConversationRepository(db);
    const outcomes = await Promise.all(
      ['a', 'b'].map((suffix) =>
        repository
          .beginRun({
            threadId: 'thread-race',
            userId: 'owner-a',
            message: suffix,
            requestId: `request-${suffix}`,
            runId: `run-${suffix}`,
          })
          .then(() => 'ok')
          .catch((error: { code?: string }) => error.code),
      ),
    );
    assert.equal(outcomes.filter((value) => value === 'ok').length, 1);
    assert.equal(
      outcomes.filter((value) => value === 'CONVERSATION_CONFLICT').length,
      1,
    );
    const detail = await repository.getThread({
      threadId: 'thread-race',
      userId: 'owner-a',
    });
    assert.equal(detail?.turns.length, 1);
    assert.equal(detail?.turns[0]?.role, 'USER');
  });
});

void test('D1 terminal child failure rolls back parent and children', async () => {
  await withD1(async (db) => {
    await db
      .prepare(
        `CREATE TRIGGER inject_run_step_failure
         AFTER INSERT ON run_steps
         BEGIN SELECT RAISE(ABORT, 'injected storage failure'); END`,
      )
      .run();
    const repository = new D1RunRepository(db);
    const initial = startedRun('run-injection', 'request-injection');
    await repository.createStarted(initial);
    const terminal: RunRecord = {
      ...initial,
      lifecycleStatus: 'SUCCEEDED',
      agentTerminalStatus: 'completed',
      understanding: {
        primaryIntent: 'SYSTEM_OPERATION',
        requestType: 'CHECK_STATUS',
        symptom: null,
        entities: {},
        riskSignal: 'NONE',
        uncertainty: null,
      },
      decision: { action: 'REPLY', goal: 'status', rationale: 'source' },
      finalReply: 'source',
      handoff: { required: false, summary: null },
      steps: [
        {
          sequence: 0,
          node: 'inspect',
          task: 'ACTION_DECISION',
          profile: 'HARNESS',
          status: 'completed',
          summary: 'source',
        },
      ],
      completedAt: new Date().toISOString(),
      durationMs: 1,
    };
    await assert.rejects(
      repository.finalizeSucceeded({ run: terminal }),
      (error: { code?: string }) =>
        error.code === 'RUN_PERSISTENCE_UNAVAILABLE',
    );
    const run = await db
      .prepare(
        `SELECT lifecycle_status, understanding_json
         FROM agent_runs WHERE run_id = ?`,
      )
      .bind('run-injection')
      .first<{ lifecycle_status: string; understanding_json: string | null }>();
    const steps = await db
      .prepare('SELECT count(*) AS count FROM run_steps WHERE run_id = ?')
      .bind('run-injection')
      .first<{ count: number }>();
    assert.deepEqual(run, {
      lifecycle_status: 'STARTED',
      understanding_json: null,
    });
    assert.equal(steps?.count, 0);
  });
});
