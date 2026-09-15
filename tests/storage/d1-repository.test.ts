import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { getPlatformProxy } from 'wrangler';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import { D1ConversationRepository } from '../../lib/server/persistence/conversations';
import { RunDataIntegrityError } from '../../lib/server/persistence/errors';
import { D1RunRepository } from '../../lib/server/persistence/runs';
import {
  canonicalStoredEvidence,
  canonicalStoredRun,
  canonicalStoredStep,
  type StoredRow,
} from '../../lib/server/persistence/validation';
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

function terminalRun(
  runId: string,
  requestId: string,
  stepCount: number,
  evidenceCount: number,
): RunRecord {
  const initial = startedRun(runId, requestId);
  const completedAt = new Date().toISOString();
  return {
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
    decision: { action: 'REPLY', goal: 'persist result', rationale: 'test' },
    finalReply: '已完成',
    handoff: { required: false, summary: null, document: null },
    steps: Array.from({ length: stepCount }, (_, sequence) => ({
      sequence,
      node: `node-${sequence}`,
      task: 'ACTION_DECISION' as const,
      profile: 'HARNESS' as const,
      status: 'completed' as const,
      summary: `step-${sequence}`,
    })),
    evidence: Array.from({ length: evidenceCount }, (_, sequence) => ({
      evidenceId: `E${sequence + 1}`,
      source: 'storage-test',
      summary: `evidence-${sequence}`,
      keyFields: { sequence },
      metadata: { fixture: 'd1' },
      artifactRef: null,
      timestamp: completedAt,
    })),
    completedAt,
    durationMs: 1,
  };
}

void test('Miniflare D1 exposes five compound terms and 100 variables per statement', async () => {
  await withD1(async (db) => {
    const compound = (terms: number) =>
      Array.from({ length: terms }, () => 'SELECT 1').join(' UNION ALL ');
    await db.prepare(compound(5)).run();
    await assert.rejects(
      db.prepare(compound(6)).run(),
      /too many terms in compound SELECT/i,
    );

    const variables = (count: number) =>
      db
        .prepare(
          `SELECT ${Array.from({ length: count }, () => '?').join(', ')}`,
        )
        .bind(...Array.from({ length: count }, () => 1))
        .run();
    await variables(100);
    await assert.rejects(variables(101), /too many SQL variables/i);
  });
});

void test('D1 run finalization persists seven steps and multiple evidence rows atomically', async () => {
  await withD1(async (db) => {
    const repository = new D1RunRepository(db);
    const initial = startedRun('run-seven-steps', 'request-seven-steps');
    const terminal = terminalRun(initial.runId, initial.requestId, 7, 3);
    await repository.createStarted(initial);
    await repository.finalizeSucceeded({ run: terminal });

    const stored = await repository.getRun({
      runId: initial.runId,
      userId: initial.ownerUserId,
    });
    assert.ok(stored);
    assert.equal(stored.lifecycleStatus, 'SUCCEEDED');
    assert.deepEqual(
      stored.steps.map((step) => step.sequence),
      [0, 1, 2, 3, 4, 5, 6],
    );
    assert.deepEqual(
      stored.evidence.map((item) => item.evidenceId),
      ['E1', 'E2', 'E3'],
    );
  });
});

void test('D1 run detail reads the parent and child rows in one batch', async () => {
  await withD1(async (db) => {
    const initial = startedRun('run-detail-read-batch', 'request-detail-read-batch');
    await new D1RunRepository(db).createStarted(initial);
    await new D1RunRepository(db).finalizeSucceeded({ run: terminalRun(initial.runId, initial.requestId, 2, 2) });

    let batchCount = 0;
    const originalBatch = db.batch.bind(db);
    const observedDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'batch') {
          return (statements: D1PreparedStatement[]) => {
            batchCount += 1;
            return originalBatch(statements);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    }) as D1Database;

    const stored = await new D1RunRepository(observedDb).getRun({
      runId: initial.runId,
      userId: initial.ownerUserId,
    });
    assert.ok(stored);
    assert.equal(stored.steps.length, 2);
    assert.equal(stored.evidence.length, 2);
    assert.equal(batchCount, 1);
  });
});

void test('D1 run detail avoids the parent-child visibility race from the legacy reader', async () => {
  await withD1(async (db) => {
    const initial = startedRun('run-detail-visibility-race', 'request-detail-visibility-race');
    const terminal = terminalRun(initial.runId, initial.requestId, 2, 2);
    const repository = new D1RunRepository(db);
    await repository.createStarted(initial);

    // Model the old firstRow + two allRows sequence. A finalize can commit
    // between those independent reads, leaving a STARTED parent next to
    // terminal child rows; canonical storage validation correctly rejects the
    // mixed record as RUN_DATA_INTEGRITY_ERROR.
    const parent = await db
      .prepare('SELECT * FROM agent_runs WHERE run_id = ? AND owner_user_id = ?')
      .bind(initial.runId, initial.ownerUserId)
      .first<StoredRow>();
    assert.ok(parent);
    await repository.finalizeSucceeded({ run: terminal });
    const [stepResult, evidenceResult] = await Promise.all([
      db
        .prepare('SELECT sequence, node, task, profile, status, summary FROM run_steps WHERE run_id = ? ORDER BY sequence ASC')
        .bind(initial.runId)
        .all<StoredRow>(),
      db
        .prepare('SELECT sequence, evidence_id, evidence_json FROM evidence_records WHERE run_id = ? ORDER BY sequence ASC')
        .bind(initial.runId)
        .all<StoredRow>(),
    ]);
    assert.throws(
      () => canonicalStoredRun(
        parent,
        stepResult.results.map(canonicalStoredStep),
        evidenceResult.results.map(canonicalStoredEvidence),
      ),
      (error: unknown) => error instanceof RunDataIntegrityError,
    );

    // The batch reader observes the committed terminal parent and both child
    // collections together, so the same interleaving is now a valid detail.
    const stored = await repository.getRun({
      runId: initial.runId,
      userId: initial.ownerUserId,
    });
    assert.ok(stored);
    assert.equal(stored.lifecycleStatus, 'SUCCEEDED');
    assert.equal(stored.steps.length, 2);
    assert.equal(stored.evidence.length, 2);
  });
});

void test('D1 run finalization handles the maximum accepted trace and evidence sizes', async () => {
  await withD1(async (db) => {
    const repository = new D1RunRepository(db);
    const initial = startedRun(
      'run-maximum-children',
      'request-maximum-children',
    );
    const terminal = terminalRun(initial.runId, initial.requestId, 100, 50);
    await repository.createStarted(initial);
    await repository.finalizeSucceeded({ run: terminal });

    const counts = await Promise.all([
      db
        .prepare('SELECT count(*) AS count FROM run_steps WHERE run_id = ?')
        .bind(initial.runId)
        .first<{ count: number }>(),
      db
        .prepare(
          'SELECT count(*) AS count FROM evidence_records WHERE run_id = ?',
        )
        .bind(initial.runId)
        .first<{ count: number }>(),
    ]);
    assert.equal(counts[0]?.count, 100);
    assert.equal(counts[1]?.count, 50);
  });
});

void test('D1 run finalization rolls back every child when a later evidence insert fails', async () => {
  await withD1(async (db) => {
    await db
      .prepare(
        `CREATE TRIGGER inject_late_evidence_failure
         AFTER INSERT ON evidence_records
         WHEN NEW.sequence = 1
         BEGIN SELECT RAISE(ABORT, 'injected late evidence failure'); END`,
      )
      .run();
    const repository = new D1RunRepository(db);
    const initial = startedRun(
      'run-late-evidence-failure',
      'request-late-evidence-failure',
    );
    const terminal = terminalRun(initial.runId, initial.requestId, 7, 3);
    await repository.createStarted(initial);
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
      .bind(initial.runId)
      .first<{ lifecycle_status: string; understanding_json: string | null }>();
    assert.deepEqual(run, {
      lifecycle_status: 'STARTED',
      understanding_json: null,
    });
    const counts = await Promise.all([
      db
        .prepare('SELECT count(*) AS count FROM run_steps WHERE run_id = ?')
        .bind(initial.runId)
        .first<{ count: number }>(),
      db
        .prepare(
          'SELECT count(*) AS count FROM evidence_records WHERE run_id = ?',
        )
        .bind(initial.runId)
        .first<{ count: number }>(),
    ]);
    assert.equal(counts[0]?.count, 0);
    assert.equal(counts[1]?.count, 0);
  });
});

void test('concurrent D1 finalization yields one success and no partial child set', async () => {
  await withD1(async (db) => {
    const repository = new D1RunRepository(db);
    const initial = startedRun('run-finalize-race', 'request-finalize-race');
    const terminal = terminalRun(initial.runId, initial.requestId, 7, 3);
    await repository.createStarted(initial);
    const outcomes = await Promise.all(
      [1, 2].map(() =>
        repository
          .finalizeSucceeded({ run: terminal })
          .then(() => 'ok')
          .catch((error: { code?: string }) => error.code),
      ),
    );
    assert.equal(outcomes.filter((value) => value === 'ok').length, 1);
    assert.equal(
      outcomes.filter((value) => value === 'RUN_STATE_CONFLICT').length,
      1,
    );
    const stored = await repository.getRun({
      runId: initial.runId,
      userId: initial.ownerUserId,
    });
    assert.ok(stored);
    assert.equal(stored.lifecycleStatus, 'SUCCEEDED');
    assert.equal(stored.steps.length, 7);
    assert.equal(stored.evidence.length, 3);
  });
});

void test('terminal parent CAS blocks children after a prior no-child finalization', async () => {
  await withD1(async (db) => {
    const repository = new D1RunRepository(db);
    const initial = startedRun('run-parent-cas', 'request-parent-cas');
    const firstTerminal = terminalRun(initial.runId, initial.requestId, 0, 0);
    const secondTerminal = terminalRun(initial.runId, initial.requestId, 7, 3);
    await repository.createStarted(initial);
    await repository.finalizeSucceeded({ run: firstTerminal });
    await assert.rejects(
      repository.finalizeSucceeded({ run: secondTerminal }),
      (error: { code?: string }) => error.code === 'RUN_STATE_CONFLICT',
    );
    const stored = await repository.getRun({
      runId: initial.runId,
      userId: initial.ownerUserId,
    });
    assert.ok(stored);
    assert.equal(stored.lifecycleStatus, 'SUCCEEDED');
    assert.equal(stored.steps.length, 0);
    assert.equal(stored.evidence.length, 0);
  });
});

void test('generic initial run storage failure is not reported as a duplicate', async () => {
  await withD1(async (db) => {
    await db
      .prepare(
        `CREATE TRIGGER inject_initial_run_storage_failure
         BEFORE INSERT ON agent_runs
         BEGIN SELECT RAISE(ABORT, 'generic initial run storage failure'); END`,
      )
      .run();
    const repository = new D1RunRepository(db);
    await assert.rejects(
      repository.createStarted(
        startedRun('run-initial-failure', 'request-initial-failure'),
      ),
      (error: { code?: string }) =>
        error.code === 'RUN_PERSISTENCE_UNAVAILABLE',
    );
  });
});

void test('generic initial conversation storage failure is not reported as not found', async () => {
  await withD1(async (db) => {
    await db
      .prepare(
        `CREATE TRIGGER inject_initial_conversation_storage_failure
         BEFORE INSERT ON conversation_threads
         BEGIN SELECT RAISE(ABORT, 'generic initial conversation storage failure'); END`,
      )
      .run();
    const repository = new D1ConversationRepository(db);
    await assert.rejects(
      repository.beginRun({
        threadId: 'thread-initial-failure',
        userId: 'owner-a',
        message: '查询状态',
        requestId: 'request-initial-conversation-failure',
        runId: 'run-initial-conversation-failure',
      }),
      (error: { code?: string }) =>
        error.code === 'CONVERSATION_PERSISTENCE_UNAVAILABLE',
    );
  });
});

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
      handoff: { required: false, summary: null, document: null },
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

void test('D1 listThreads excludes threads whose latest run is a preview run', async () => {
  await withD1(async (db) => {
    const conversations = new D1ConversationRepository(db);
    const runs = new D1RunRepository(db);

    await conversations.beginRun({
      threadId: 'thread-production',
      userId: 'owner-a',
      message: '生产查询',
      requestId: 'request-production',
      runId: 'run-production',
    });
    await runs.createStarted({
      ...startedRun('run-production', 'request-production'),
      threadId: 'thread-production',
      runtimeMetadata: { preview: 'false' },
    });

    await conversations.beginRun({
      threadId: 'thread-preview',
      userId: 'owner-a',
      message: 'preview 查询',
      requestId: 'request-preview',
      runId: 'run-preview',
    });
    await runs.createStarted({
      ...startedRun('run-preview', 'request-preview'),
      threadId: 'thread-preview',
      runtimeMetadata: { preview: 'true' },
    });

    const threads = await conversations.listThreads({
      userId: 'owner-a',
      limit: 10,
    });
    const ids = threads.map((thread) => thread.threadId);
    assert.ok(
      ids.includes('thread-production'),
      'production thread stays listed',
    );
    assert.ok(!ids.includes('thread-preview'), 'preview thread is filtered');
  });
});
