import type {
  D1Database,
  D1PreparedStatement,
} from '@cloudflare/workers-types';

import { MAX_THREAD_ID_LENGTH, type RunRecord } from '@/lib/agent/types';
import {
  MAX_CONVERSATION_IDENTITY_LENGTH,
  MAX_CONVERSATION_ID_LENGTH,
  MAX_RUN_ERROR_CODE_LENGTH,
  type RunGetInput,
  type RunListInput,
  type RunRecordSummary,
  type RunRepository,
} from './contracts';
import {
  IncompatibleRunSchemaError,
  RunAlreadyExistsError,
  RunDataIntegrityError,
  RunPersistenceError,
  RunStateConflictError,
} from './errors';
import {
  assertChangesSql,
  d1ChangeCount,
  guardedChildInsertStatements,
  isCasAssertionFailure,
  isConstraintFailure,
  isUniqueConstraintFailure,
  prepare,
  runD1Batch,
  runD1ReadBatch,
  type D1Db,
} from './d1';
import {
  canonicalRun,
  canonicalStoredEvidence,
  canonicalStoredRun,
  canonicalStoredStep,
  runJson,
  validateProgressEventsJson,
  type StoredRow,
} from './validation';

const MAX_LIMIT = 100;
const RUN_STEP_COLUMNS = [
  'run_id',
  'sequence',
  'node',
  'task',
  'profile',
  'status',
  'summary',
];
const EVIDENCE_COLUMNS = ['run_id', 'sequence', 'evidence_id', 'evidence_json'];
const ASSERT_STEP_COLUMNS = RUN_STEP_COLUMNS;
const ASSERT_EVIDENCE_COLUMNS = EVIDENCE_COLUMNS;

async function allRows(
  db: D1Db,
  query: string,
  bindings: unknown[],
): Promise<StoredRow[]> {
  try {
    const result = await prepare(db, query, bindings).all<StoredRow>();
    if (
      (result as { success?: boolean }).success === false ||
      !Array.isArray(result.results)
    ) {
      throw new Error('D1 read failed');
    }
    return result.results;
  } catch {
    throw new RunPersistenceError();
  }
}

function inputString(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new RunDataIntegrityError(`run ${field} is invalid`);
  }
  return value;
}

function limitValue(value: unknown): number {
  const limit = value === undefined ? 50 : value;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_LIMIT
  ) {
    throw new RunDataIntegrityError('run limit is invalid');
  }
  return limit;
}

function safeBatchFailure(error: unknown): never {
  if (error instanceof RunPersistenceError) throw error;
  throw new RunPersistenceError();
}

function rowChanges(results: unknown[], index: number, expected: number): void {
  const count = d1ChangeCount(results[index]);
  if (count !== expected) throw new RunStateConflictError();
}

function summaryFromRow(row: StoredRow): RunRecordSummary {
  try {
    const lifecycle = row.lifecycle_status;
    if (
      lifecycle !== 'STARTED' &&
      lifecycle !== 'SUCCEEDED' &&
      lifecycle !== 'FAILED'
    ) {
      throw new Error('invalid lifecycle');
    }
    const threadId =
      row.thread_id === null || row.thread_id === undefined
        ? null
        : inputString(row.thread_id, 'threadId', MAX_THREAD_ID_LENGTH);
    const runId = inputString(row.run_id, 'runId', MAX_CONVERSATION_ID_LENGTH);
    const requestId = inputString(
      row.request_id,
      'requestId',
      MAX_CONVERSATION_ID_LENGTH,
    );
    const ownerUserId = inputString(
      row.owner_user_id,
      'ownerUserId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
    );
    const startedAt = inputString(row.started_at, 'startedAt', 64);
    const completedAt =
      row.completed_at === null || row.completed_at === undefined
        ? null
        : inputString(row.completed_at, 'completedAt', 64);
    const durationMs =
      row.duration_ms === null || row.duration_ms === undefined
        ? null
        : typeof row.duration_ms === 'number' &&
            Number.isFinite(row.duration_ms) &&
            row.duration_ms >= 0
          ? row.duration_ms
          : (() => {
              throw new Error('invalid duration');
            })();
    const terminal =
      row.agent_terminal_status === null ||
      row.agent_terminal_status === undefined
        ? null
        : inputString(row.agent_terminal_status, 'agentTerminalStatus', 64);
    const errorCode =
      row.error_code === null || row.error_code === undefined
        ? null
        : inputString(row.error_code, 'errorCode', MAX_RUN_ERROR_CODE_LENGTH);
    if (
      lifecycle === 'STARTED' &&
      (terminal || completedAt || durationMs !== null || errorCode)
    ) {
      throw new Error('STARTED row has terminal fields');
    }
    if (
      lifecycle === 'SUCCEEDED' &&
      (!terminal || !completedAt || durationMs === null || errorCode)
    ) {
      throw new Error('SUCCEEDED row has invalid fields');
    }
    if (
      lifecycle === 'FAILED' &&
      (!completedAt || durationMs === null || !errorCode || terminal)
    ) {
      throw new Error('FAILED row has invalid fields');
    }
    return {
      runId,
      requestId,
      threadId,
      ownerUserId,
      lifecycleStatus: lifecycle,
      agentTerminalStatus: terminal,
      startedAt,
      completedAt,
      durationMs,
      errorCode,
    };
  } catch (error) {
    if (error instanceof RunDataIntegrityError) throw error;
    throw new RunDataIntegrityError(
      'stored run summary failed typed validation',
    );
  }
}

export class D1RunRepository implements RunRepository {
  readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  async createStarted(run: RunRecord): Promise<void> {
    const canonical = canonicalRun(run, 'STARTED');
    const projection = runJson(canonical, 'STARTED');
    try {
      const result = await prepare(
        this.db,
        `INSERT INTO agent_runs (
           run_id, request_id, owner_user_id, thread_id, lifecycle_status,
           agent_terminal_status, input_message, source_context_json,
           understanding_json, decision_json, final_reply, handoff_json,
           started_at, completed_at, duration_ms, error_code,
           runtime_metadata_json
         ) VALUES (?, ?, ?, ?, 'STARTED', NULL, ?, ?, NULL, NULL, NULL, NULL,
                   ?, NULL, NULL, NULL, ?)`,
        [
          canonical.runId,
          canonical.requestId,
          canonical.ownerUserId,
          canonical.threadId,
          canonical.inputMessage,
          projection.sourceContextJson,
          canonical.startedAt,
          projection.runtimeMetadataJson,
        ],
      ).run();
      rowChanges([result], 0, 1);
    } catch (error) {
      if (error instanceof RunPersistenceError) throw error;
      if (isUniqueConstraintFailure(error)) throw new RunAlreadyExistsError();
      throw new RunPersistenceError();
    }
  }

  async updateProgress(input: { runId: string; userId: string; eventsJson: string }): Promise<void> {
    try {
      validateProgressEventsJson(input.eventsJson);
      const result = await prepare(
        this.db,
        `UPDATE agent_runs
         SET runtime_metadata_json = json_set(runtime_metadata_json, '$.progress_events', ?)
         WHERE run_id = ? AND owner_user_id = ? AND lifecycle_status = 'STARTED'`,
        [input.eventsJson, input.runId, input.userId],
      ).run();
      rowChanges([result], 0, 1);
    } catch (error) {
      if (error instanceof RunPersistenceError) throw error;
      throw new RunPersistenceError();
    }
  }

  async finalizeSucceeded(input: { run: RunRecord }): Promise<void> {
    await this.finalize(input.run, 'SUCCEEDED');
  }

  async finalizeFailed(input: { run: RunRecord }): Promise<void> {
    await this.finalize(input.run, 'FAILED');
  }

  private async finalize(
    value: RunRecord,
    lifecycle: 'SUCCEEDED' | 'FAILED',
  ): Promise<void> {
    const projection = runJson(value, lifecycle);
    const canonical = projection.run;
    const statements: D1PreparedStatement[] = [
      prepare(
        this.db,
        `UPDATE agent_runs
         SET lifecycle_status = ?, agent_terminal_status = ?,
             understanding_json = ?, decision_json = ?, final_reply = ?,
             handoff_json = ?, completed_at = ?, duration_ms = ?,
             error_code = ?, runtime_metadata_json = ?
         WHERE run_id = ? AND owner_user_id = ? AND lifecycle_status = 'STARTED'`,
        [
          lifecycle,
          canonical.agentTerminalStatus,
          projection.understandingJson,
          projection.decisionJson,
          canonical.finalReply,
          projection.handoffJson,
          canonical.completedAt,
          canonical.durationMs,
          canonical.errorCode,
          projection.runtimeMetadataJson,
          canonical.runId,
          canonical.ownerUserId,
        ],
      ),
    ];
    const mutations: Array<{ index: number; expected: number }> = [
      { index: 0, expected: 1 },
    ];
    // A terminal parent update that matches zero rows is still a successful
    // SQLite statement.  Assert its CAS result inside the same batch before
    // any child can observe an already-terminal parent and insert new rows.
    statements.push(
      prepare(this.db, assertChangesSql('run_steps', ASSERT_STEP_COLUMNS), [1]),
    );
    if (canonical.steps.length > 0) {
      const childStatements = guardedChildInsertStatements({
        table: 'run_steps',
        columns: RUN_STEP_COLUMNS,
        rows: canonical.steps.map((step) => [
          canonical.runId,
          step.sequence,
          step.node,
          step.task,
          step.profile,
          step.status,
          step.summary,
        ]),
        ownerColumn: 'owner_user_id',
        ownerUserId: canonical.ownerUserId,
        parentIdColumn: 'run_id',
        parentId: canonical.runId,
        lifecycleStatus: lifecycle,
      });
      for (const child of childStatements) {
        statements.push(prepare(this.db, child.sql, child.bindings));
        mutations.push({ index: statements.length - 1, expected: 1 });
        statements.push(
          prepare(
            this.db,
            assertChangesSql('run_steps', ASSERT_STEP_COLUMNS),
            [1],
          ),
        );
      }
    }
    if (canonical.evidence.length > 0) {
      const childStatements = guardedChildInsertStatements({
        table: 'evidence_records',
        columns: EVIDENCE_COLUMNS,
        rows: canonical.evidence.map((item, sequence) => [
          canonical.runId,
          sequence,
          item.evidenceId,
          JSON.stringify(item),
        ]),
        ownerColumn: 'owner_user_id',
        ownerUserId: canonical.ownerUserId,
        parentIdColumn: 'run_id',
        parentId: canonical.runId,
        lifecycleStatus: lifecycle,
      });
      for (const child of childStatements) {
        statements.push(prepare(this.db, child.sql, child.bindings));
        mutations.push({ index: statements.length - 1, expected: 1 });
        statements.push(
          prepare(
            this.db,
            assertChangesSql('evidence_records', ASSERT_EVIDENCE_COLUMNS),
            [1],
          ),
        );
      }
    }
    try {
      const results = await runD1Batch(this.db, statements);
      for (const mutation of mutations)
        rowChanges(results, mutation.index, mutation.expected);
    } catch (error) {
      if (error instanceof RunStateConflictError) throw error;
      if (isCasAssertionFailure(error)) throw new RunStateConflictError();
      if (isUniqueConstraintFailure(error)) throw new RunStateConflictError();
      if (isConstraintFailure(error)) throw new RunPersistenceError();
      safeBatchFailure(error);
    }
  }

  async get(input: RunGetInput): Promise<RunRecord | null> {
    return this.getRun(input);
  }

  async getRun(input: RunGetInput): Promise<RunRecord | null> {
    const runId = inputString(input.runId, 'runId', MAX_CONVERSATION_ID_LENGTH);
    const userId = inputString(
      input.userId,
      'ownerUserId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
    );
    let rows: unknown[][];
    try {
      // Terminal finalization commits the parent and children in one batch.
      // Read all parts at one D1 visibility point so a detail request cannot
      // observe the terminal parent before its child rows are visible.
      rows = await runD1ReadBatch(this.db, [
        prepare(
          this.db,
          `SELECT * FROM agent_runs
           WHERE run_id = ? AND owner_user_id = ?`,
          [runId, userId],
        ),
        prepare(
          this.db,
          `SELECT sequence, node, task, profile, status, summary
           FROM run_steps WHERE run_id = ? ORDER BY sequence ASC`,
          [runId],
        ),
        prepare(
          this.db,
          `SELECT sequence, evidence_id, evidence_json
           FROM evidence_records WHERE run_id = ? ORDER BY sequence ASC`,
          [runId],
        ),
      ]);
    } catch {
      throw new RunPersistenceError();
    }
    const row = (rows[0]?.[0] as StoredRow | undefined) ?? null;
    if (!row) return null;
    const stepRows = (rows[1] ?? []) as StoredRow[];
    const evidenceRows = (rows[2] ?? []) as StoredRow[];
    const steps = stepRows.map(canonicalStoredStep);
    const evidence = evidenceRows.map(canonicalStoredEvidence);
    try {
      for (let index = 0; index < steps.length; index += 1) {
        if (steps[index].sequence !== index) throw new Error('step ordering');
      }
      for (let index = 0; index < evidence.length; index += 1) {
        if (
          evidenceRows[index].sequence !== index ||
          evidenceRows[index].evidence_id !== evidence[index].evidenceId
        ) {
          throw new Error('evidence ordering');
        }
      }
      return canonicalStoredRun(row, steps, evidence);
    } catch (error) {
      if (error instanceof RunDataIntegrityError) throw error;
      throw new RunDataIntegrityError(
        'stored run detail failed typed validation',
      );
    }
  }

  async list(input: RunListInput): Promise<RunRecordSummary[]> {
    return this.listRuns(input);
  }

  async listRuns(input: RunListInput): Promise<RunRecordSummary[]> {
    const userId = inputString(
      input.userId,
      'ownerUserId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
    );
    const limit = limitValue(input.limit);
    const rows = await allRows(
      this.db,
      `SELECT run_id, request_id, owner_user_id, thread_id, lifecycle_status,
              agent_terminal_status, started_at, completed_at, duration_ms,
              error_code
       FROM agent_runs
       WHERE owner_user_id = ?
       ORDER BY started_at DESC, run_id DESC LIMIT ?`,
      [userId, limit],
    );
    return rows.map(summaryFromRow);
  }
}

export const D1RunStore = D1RunRepository;

export type {
  RunGetInput,
  RunListInput,
  RunRecordSummary,
  RunRepository,
} from './contracts';
export {
  IncompatibleRunSchemaError,
  RunAlreadyExistsError,
  RunDataIntegrityError,
  RunPersistenceError,
  RunStateConflictError,
};
