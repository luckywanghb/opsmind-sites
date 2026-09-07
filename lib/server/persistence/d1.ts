import type {
  D1Database,
  D1PreparedStatement,
} from '@cloudflare/workers-types';

import { PersistenceError } from './errors';

export type D1Db = D1Database;

export interface D1ResultLike {
  success?: boolean;
  meta?: {
    changes?: number;
    rows_read?: number;
    rows_written?: number;
    [key: string]: unknown;
  };
  results?: unknown[];
}

export class D1BatchError extends PersistenceError {
  readonly constraintFailure: boolean;
  readonly casAssertionFailure: boolean;

  constructor(constraintFailure = false, casAssertionFailure = false) {
    super('D1_BATCH_FAILED', 'D1 persistence batch failed');
    this.name = 'D1BatchError';
    this.constraintFailure = constraintFailure;
    this.casAssertionFailure = casAssertionFailure;
  }
}

export function d1ChangeCount(result: unknown): number {
  const candidate = result as D1ResultLike | null;
  const changes = candidate?.meta?.changes;
  if (
    typeof changes !== 'number' ||
    !Number.isSafeInteger(changes) ||
    changes < 0
  ) {
    throw new D1BatchError();
  }
  return changes;
}

export function assertD1BatchSucceeded(
  results: unknown[],
  expectedCount: number,
): void {
  if (!Array.isArray(results) || results.length !== expectedCount) {
    throw new D1BatchError();
  }
  for (const result of results) {
    const candidate = result as D1ResultLike | null;
    if (candidate?.success === false) throw new D1BatchError();
  }
}

export async function runD1Batch(
  db: D1Db,
  statements: D1PreparedStatement[],
): Promise<unknown[]> {
  try {
    const results = await db.batch(statements);
    assertD1BatchSucceeded(results as unknown[], statements.length);
    return results as unknown[];
  } catch (error) {
    if (error instanceof D1BatchError) throw error;
    throw new D1BatchError(
      isConstraintFailure(error),
      isCasAssertionFailure(error),
    );
  }
}

/**
 * Build one guarded INSERT ... SELECT for a bounded set of child rows.
 * Every row is selected through the same owner/run/lifecycle predicate.  A
 * caller follows the statement with `assertChangesSql`; if a CAS update did
 * not match, the assertion intentionally violates a NOT NULL constraint and
 * D1 rolls the whole batch back.
 */
export function guardedChildInsertSql(options: {
  table: 'run_steps' | 'evidence_records' | 'conversation_turns';
  columns: string[];
  rows: unknown[][];
  ownerColumn: 'owner_user_id';
  ownerUserId: string;
  parentIdColumn: 'run_id' | 'thread_id';
  parentId: string;
  activeRunId?: string;
  revision?: number;
  lifecycleStatus?: string;
}): { sql: string; bindings: unknown[] } {
  if (options.rows.length === 0)
    throw new Error('guarded child insert needs a row');
  const predicates = [
    `parent.${options.parentIdColumn} = ?`,
    `parent.${options.ownerColumn} = ?`,
  ];
  const predicateBindings: unknown[] = [options.parentId, options.ownerUserId];
  if (options.activeRunId !== undefined) {
    predicates.push('parent.active_run_id = ?');
    predicateBindings.push(options.activeRunId);
  }
  if (options.revision !== undefined) {
    predicates.push('parent.revision = ?');
    predicateBindings.push(options.revision);
  }
  if (options.lifecycleStatus !== undefined) {
    predicates.push('parent.lifecycle_status = ?');
    predicateBindings.push(options.lifecycleStatus);
  }
  const rowSelects: string[] = [];
  const bindings: unknown[] = [];
  for (const row of options.rows) {
    if (row.length !== options.columns.length)
      throw new Error('child row shape mismatch');
    rowSelects.push(
      `SELECT ${options.columns.map(() => '?').join(', ')}` +
        ` FROM ${options.parentIdColumn === 'run_id' ? 'agent_runs' : 'conversation_threads'} parent` +
        ` WHERE ${predicates.join(' AND ')}`,
    );
    bindings.push(...row, ...predicateBindings);
  }
  return {
    sql: `INSERT INTO ${options.table} (${options.columns.join(', ')}) ${rowSelects.join(' UNION ALL ')}`,
    bindings,
  };
}

/**
 * This assertion is deliberately only reachable when the preceding guarded
 * write changed the wrong number of rows.  It is a SQL failure (rather than a
 * JavaScript post-batch exception), so D1 rolls back earlier statements in
 * the same batch.  It uses an existing table; no runtime schema is created.
 */
export function assertChangesSql(
  table:
    | 'run_steps'
    | 'evidence_records'
    | 'conversation_turns'
    | 'conversation_checkpoints',
  columns: string[],
): string {
  // Use a named CHECK violation as the assertion marker.  This lets callers
  // distinguish a deliberate CAS rollback from an injected/real D1 failure,
  // while still keeping the assertion entirely inside the D1 batch.
  const values: Record<typeof table, string[]> = {
    run_steps: [
      "'__opsmind_cas_assertion__'",
      '0',
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
      "''",
    ],
    evidence_records: [
      "'__opsmind_cas_assertion__'",
      '-1',
      "'__opsmind_cas_assertion__'",
      "'{}'",
    ],
    conversation_turns: [
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
      '1',
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
      "'__opsmind_cas_assertion__'",
    ],
    conversation_checkpoints: [
      "'__opsmind_cas_assertion__'",
      '0',
      "'{}'",
      "'__opsmind_cas_assertion__'",
    ],
  };
  return `INSERT INTO ${table} (${columns.join(', ')}) SELECT ${values[table].join(', ')} WHERE changes() <> ?`;
}

export function prepare(
  db: D1Db,
  sql: string,
  bindings: unknown[] = [],
): D1PreparedStatement {
  return db.prepare(sql).bind(...bindings);
}

export function isConstraintFailure(error: unknown): boolean {
  if (error instanceof D1BatchError) return error.constraintFailure;
  const message = String(error).toLowerCase();
  return (
    message.includes('constraint') ||
    message.includes('unique') ||
    message.includes('not null') ||
    message.includes('foreign key')
  );
}

export function isCasAssertionFailure(error: unknown): boolean {
  if (error instanceof D1BatchError) return error.casAssertionFailure;
  const message = String(error).toLowerCase();
  return (
    message.includes('run_steps_status_check') ||
    message.includes('evidence_records_sequence_check') ||
    message.includes('conversation_turns_role_check') ||
    message.includes('conversation_checkpoints_revision_check')
  );
}
