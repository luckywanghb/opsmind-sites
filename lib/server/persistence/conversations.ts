import type {
  D1Database,
  D1PreparedStatement,
} from '@cloudflare/workers-types';

import {
  CONVERSATION_STATUSES,
  MAX_THREAD_ID_LENGTH,
  RECENT_TURN_LIMIT,
  RESOLUTION_STATUSES,
  type ConversationContextSnapshot,
  type ConversationTurnContext,
  type HandoffDocument,
  type RecentCheckpoint,
} from '@/lib/agent/types';
import { applyHandoffSupplement } from '@/lib/agent/handoff/build';
import {
  MAX_CONVERSATION_CONTENT_LENGTH,
  MAX_CONVERSATION_IDENTITY_LENGTH,
  MAX_CONVERSATION_ID_LENGTH,
  type BeginRunInput,
  type CompleteRunInput,
  type ConversationLease,
  type ConversationRepository,
  type ConversationThreadDetail,
  type ConversationThreadRecord,
  type ConversationTurnRecord,
  type ThreadGetInput,
  type ThreadListInput,
  type UpdateHandoffSupplementInput,
} from './contracts';
import {
  ConversationConflictError,
  ConversationDataIntegrityError,
  ConversationIdentityConflictError,
  ConversationNotFoundError,
  ConversationPersistenceError,
} from './errors';
import {
  assertChangesSql,
  d1ChangeCount,
  guardedChildInsertSql,
  isCasAssertionFailure,
  isConstraintFailure,
  isUniqueConstraintFailure,
  prepare,
  runD1Batch,
  type D1Db,
} from './d1';
import {
  canonicalCheckpoint,
  canonicalConversationThread,
  canonicalConversationTurn,
  canonicalHandoffDocument,
  parseStoredJson,
} from './validation';

const MAX_LIMIT = 100;
const MAX_CHECKPOINT_BYTES = 64 * 1024;
const ASSERT_TURN_COLUMNS = [
  'turn_id',
  'thread_id',
  'sequence',
  'role',
  'content',
  'request_id',
  'run_id',
  'created_at',
];
const CHECKPOINT_COLUMNS = [
  'thread_id',
  'revision',
  'checkpoint_json',
  'updated_at',
];

type Row = Record<string, unknown>;

function id(): string {
  const maybeCrypto = globalThis.crypto as Crypto & {
    randomUUID?: () => string;
  };
  if (typeof maybeCrypto?.randomUUID === 'function')
    return maybeCrypto.randomUUID();
  return `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function inputString(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new ConversationDataIntegrityError(
      `conversation ${field} is invalid`,
    );
  }
  return value;
}

function optionalSiteId(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return inputString(
    value,
    'site identity',
    MAX_CONVERSATION_IDENTITY_LENGTH,
  ).trim();
}

function limitValue(value: unknown): number {
  const limit = value === undefined ? 50 : value;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_LIMIT
  ) {
    throw new ConversationDataIntegrityError('conversation limit is invalid');
  }
  return limit;
}

function recentLimitValue(value: unknown): number {
  const limit = value === undefined ? RECENT_TURN_LIMIT : value;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 0 ||
    limit > RECENT_TURN_LIMIT
  ) {
    throw new ConversationDataIntegrityError('recent turn limit is invalid');
  }
  return limit;
}

function safeBatchFailure(error: unknown): never {
  if (error instanceof ConversationPersistenceError) throw error;
  throw new ConversationPersistenceError();
}

function rowChanges(results: unknown[], index: number, expected: number): void {
  const count = d1ChangeCount(results[index]);
  if (count !== expected) throw new ConversationConflictError();
}

async function firstRow(
  db: D1Db,
  query: string,
  bindings: unknown[],
): Promise<Row | null> {
  try {
    const result = await prepare(db, query, bindings).first<Row>();
    return result ?? null;
  } catch {
    throw new ConversationPersistenceError();
  }
}

async function allRows(
  db: D1Db,
  query: string,
  bindings: unknown[],
): Promise<Row[]> {
  try {
    const result = await prepare(db, query, bindings).all<Row>();
    if (
      (result as { success?: boolean }).success === false ||
      !Array.isArray(result.results)
    ) {
      throw new Error('D1 read failed');
    }
    return result.results;
  } catch {
    throw new ConversationPersistenceError();
  }
}

function threadFromRow(row: Row): ConversationThreadRecord {
  return canonicalConversationThread(row);
}

function turnFromRow(row: Row): ConversationTurnRecord {
  return canonicalConversationTurn(row);
}

function checkpointFromRow(row: Row | null): RecentCheckpoint | null {
  if (!row) return null;
  const parsed = parseStoredJson(row.checkpoint_json, 'checkpoint_json');
  try {
    return canonicalCheckpoint(parsed);
  } catch {
    throw new ConversationDataIntegrityError(
      'stored checkpoint failed typed validation',
    );
  }
}

function assertTurnOrdering(
  thread: ConversationThreadRecord,
  turns: ConversationTurnRecord[],
): void {
  if (turns.length !== thread.turnCount) {
    throw new ConversationDataIntegrityError(
      'conversation turn count is inconsistent',
    );
  }
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (turn.threadId !== thread.threadId || turn.sequence !== index + 1) {
      throw new ConversationDataIntegrityError(
        'conversation turn ordering is invalid',
      );
    }
  }
}

function snapshot(
  thread: ConversationThreadRecord,
  checkpoint: RecentCheckpoint | null,
  turns: ConversationTurnRecord[],
): ConversationContextSnapshot {
  const recentTurns: ConversationTurnContext[] = turns.map((turn) => ({
    role: turn.role,
    content: turn.content,
  }));
  return { threadId: thread.threadId, checkpoint, recentTurns };
}

export class D1ConversationRepository implements ConversationRepository {
  readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  async beginRun(input: BeginRunInput): Promise<ConversationLease> {
    const threadId = inputString(
      input.threadId,
      'threadId',
      MAX_THREAD_ID_LENGTH,
    );
    const userId = inputString(
      input.userId,
      'userId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
    );
    const message = inputString(
      input.message,
      'message',
      MAX_CONVERSATION_CONTENT_LENGTH,
    );
    const requestId = inputString(
      input.requestId,
      'requestId',
      MAX_CONVERSATION_ID_LENGTH,
    );
    const runId = inputString(input.runId, 'runId', MAX_CONVERSATION_ID_LENGTH);
    const siteId = optionalSiteId(input.siteId);
    const recentTurnLimit = recentLimitValue(input.recentTurnLimit);
    const existingRow = await firstRow(
      this.db,
      `SELECT * FROM conversation_threads
       WHERE thread_id = ? AND owner_user_id = ?`,
      [threadId, userId],
    );
    const now = nowIso();

    if (!existingRow) {
      return this.beginNewThread({
        threadId,
        userId,
        message,
        requestId,
        runId,
        siteId,
        now,
      });
    }

    const existing = threadFromRow(existingRow);
    if (existing.activeRunId !== null) {
      throw new ConversationConflictError();
    }
    const checkpointRow = await firstRow(
      this.db,
      `SELECT checkpoint_json, revision, updated_at
       FROM conversation_checkpoints WHERE thread_id = ?`,
      [threadId],
    );
    const checkpoint = checkpointFromRow(checkpointRow);
    if (checkpoint?.siteId && siteId && checkpoint.siteId !== siteId) {
      throw new ConversationIdentityConflictError();
    }
    const recentRows = await allRows(
      this.db,
      `SELECT * FROM conversation_turns
       WHERE thread_id = ? ORDER BY sequence DESC LIMIT ?`,
      [threadId, recentTurnLimit],
    );
    const recentTurns = recentRows.map(turnFromRow).reverse();
    if (recentTurns.some((turn) => turn.threadId !== threadId)) {
      throw new ConversationDataIntegrityError(
        'recent turns belong to another thread',
      );
    }
    const sequence = existing.turnCount + 1;
    const revision = existing.revision + 1;
    const turn = [
      id(),
      threadId,
      sequence,
      'USER',
      message,
      requestId,
      runId,
      now,
    ];
    const child = guardedChildInsertSql({
      table: 'conversation_turns',
      columns: ASSERT_TURN_COLUMNS,
      rows: [turn],
      ownerColumn: 'owner_user_id',
      ownerUserId: userId,
      parentIdColumn: 'thread_id',
      parentId: threadId,
      activeRunId: runId,
      revision,
    });
    const statements: D1PreparedStatement[] = [
      prepare(
        this.db,
        `UPDATE conversation_threads
         SET updated_at = ?, latest_run_id = ?, turn_count = ?,
             revision = ?, active_run_id = ?
         WHERE thread_id = ? AND owner_user_id = ?
           AND active_run_id IS NULL AND revision = ? AND turn_count = ?`,
        [
          now,
          runId,
          sequence,
          revision,
          runId,
          threadId,
          userId,
          existing.revision,
          existing.turnCount,
        ],
      ),
      prepare(this.db, child.sql, child.bindings),
      prepare(
        this.db,
        assertChangesSql('conversation_turns', ASSERT_TURN_COLUMNS),
        [1],
      ),
    ];
    try {
      const results = await runD1Batch(this.db, statements);
      rowChanges(results, 0, 1);
      rowChanges(results, 1, 1);
      return {
        threadId,
        ownerUserId: userId,
        requestId,
        runId,
        revision,
        userTurnSequence: sequence,
        context: snapshot(existing, checkpoint, recentTurns),
      };
    } catch (error) {
      if (error instanceof ConversationConflictError) throw error;
      if (isCasAssertionFailure(error)) throw new ConversationConflictError();
      if (isConstraintFailure(error)) throw new ConversationPersistenceError();
      safeBatchFailure(error);
    }
  }

  private async beginNewThread(input: {
    threadId: string;
    userId: string;
    message: string;
    requestId: string;
    runId: string;
    siteId: string | null;
    now: string;
  }): Promise<ConversationLease> {
    const turn = [
      id(),
      input.threadId,
      1,
      'USER',
      input.message,
      input.requestId,
      input.runId,
      input.now,
    ];
    const child = guardedChildInsertSql({
      table: 'conversation_turns',
      columns: ASSERT_TURN_COLUMNS,
      rows: [turn],
      ownerColumn: 'owner_user_id',
      ownerUserId: input.userId,
      parentIdColumn: 'thread_id',
      parentId: input.threadId,
      activeRunId: input.runId,
      revision: 1,
    });
    const statements: D1PreparedStatement[] = [
      prepare(
        this.db,
        `INSERT INTO conversation_threads (
           thread_id, owner_user_id, created_at, updated_at, status,
           original_query, previous_resolution_status, latest_run_id,
           turn_count, revision, active_run_id
         ) VALUES (?, ?, ?, ?, 'ACTIVE', ?, 'UNKNOWN', ?, 1, 1, ?)`,
        [
          input.threadId,
          input.userId,
          input.now,
          input.now,
          input.message,
          input.runId,
          input.runId,
        ],
      ),
      prepare(this.db, child.sql, child.bindings),
      prepare(
        this.db,
        assertChangesSql('conversation_turns', ASSERT_TURN_COLUMNS),
        [1],
      ),
    ];
    try {
      const results = await runD1Batch(this.db, statements);
      rowChanges(results, 0, 1);
      rowChanges(results, 1, 1);
      const thread: ConversationThreadRecord = {
        threadId: input.threadId,
        ownerUserId: input.userId,
        createdAt: input.now,
        updatedAt: input.now,
        status: 'ACTIVE',
        originalQuery: input.message,
        previousResolutionStatus: 'UNKNOWN',
        latestRunId: input.runId,
        turnCount: 1,
        revision: 1,
        activeRunId: input.runId,
      };
      return {
        threadId: input.threadId,
        ownerUserId: input.userId,
        requestId: input.requestId,
        runId: input.runId,
        revision: 1,
        userTurnSequence: 1,
        context: snapshot(thread, null, []),
      };
    } catch (error) {
      if (error instanceof ConversationConflictError) throw error;
      // A colliding thread may belong to another owner.  Return the same
      // sanitized not-found outcome so the caller cannot probe ownership.
      if (isUniqueConstraintFailure(error)) {
        const collision = await firstRow(
          this.db,
          `SELECT owner_user_id FROM conversation_threads WHERE thread_id = ?`,
          [input.threadId],
        );
        if (collision?.owner_user_id === input.userId) {
          throw new ConversationConflictError();
        }
        throw new ConversationNotFoundError();
      }
      safeBatchFailure(error);
    }
  }

  async completeRun(
    lease: ConversationLease,
    input: CompleteRunInput,
  ): Promise<ConversationThreadRecord> {
    const canonicalLease = this.validateLease(lease);
    let checkpoint: RecentCheckpoint;
    try {
      checkpoint = canonicalCheckpoint(input.checkpoint);
    } catch {
      throw new ConversationDataIntegrityError(
        'conversation checkpoint failed typed validation',
      );
    }
    if (
      checkpoint.threadId !== canonicalLease.threadId ||
      checkpoint.latestRunId !== canonicalLease.runId ||
      checkpoint.revision !== canonicalLease.revision + 1
    ) {
      throw new ConversationConflictError();
    }
    if (
      input.status === undefined ||
      input.previousResolutionStatus === undefined
    ) {
      throw new ConversationDataIntegrityError(
        'conversation terminal fields are missing',
      );
    }
    if (
      !CONVERSATION_STATUSES.includes(input.status) ||
      !RESOLUTION_STATUSES.includes(input.previousResolutionStatus)
    ) {
      throw new ConversationDataIntegrityError(
        'conversation terminal fields are invalid',
      );
    }
    const assistantContent = input.assistantContent;
    if (
      assistantContent !== null &&
      (typeof assistantContent !== 'string' ||
        !assistantContent.trim() ||
        assistantContent.length > MAX_CONVERSATION_CONTENT_LENGTH)
    ) {
      throw new ConversationDataIntegrityError('assistant content is invalid');
    }
    const existingRow = await firstRow(
      this.db,
      `SELECT * FROM conversation_threads
       WHERE thread_id = ? AND owner_user_id = ?`,
      [canonicalLease.threadId, canonicalLease.ownerUserId],
    );
    if (!existingRow) throw new ConversationConflictError();
    const existing = threadFromRow(existingRow);
    if (
      existing.revision !== canonicalLease.revision ||
      existing.activeRunId !== canonicalLease.runId ||
      existing.turnCount !== canonicalLease.userTurnSequence
    ) {
      throw new ConversationConflictError();
    }
    const previousCheckpointRow = await firstRow(
      this.db,
      `SELECT checkpoint_json FROM conversation_checkpoints WHERE thread_id = ?`,
      [canonicalLease.threadId],
    );
    const previousCheckpoint = checkpointFromRow(previousCheckpointRow);
    if (
      previousCheckpoint?.siteId &&
      checkpoint.siteId &&
      previousCheckpoint.siteId !== checkpoint.siteId
    ) {
      throw new ConversationIdentityConflictError();
    }
    const expectedRevision = canonicalLease.revision + 1;
    const expectedTurnCount =
      canonicalLease.userTurnSequence + (assistantContent === null ? 0 : 1);
    const statements: D1PreparedStatement[] = [];
    const expectedMutationIndexes: number[] = [];
    if (assistantContent !== null) {
      const child = guardedChildInsertSql({
        table: 'conversation_turns',
        columns: ASSERT_TURN_COLUMNS,
        rows: [
          [
            id(),
            canonicalLease.threadId,
            expectedTurnCount,
            'ASSISTANT',
            assistantContent,
            canonicalLease.requestId,
            canonicalLease.runId,
            checkpoint.updatedAt,
          ],
        ],
        ownerColumn: 'owner_user_id',
        ownerUserId: canonicalLease.ownerUserId,
        parentIdColumn: 'thread_id',
        parentId: canonicalLease.threadId,
        activeRunId: canonicalLease.runId,
        revision: canonicalLease.revision,
      });
      statements.push(prepare(this.db, child.sql, child.bindings));
      expectedMutationIndexes.push(statements.length - 1);
      statements.push(
        prepare(
          this.db,
          assertChangesSql('conversation_turns', ASSERT_TURN_COLUMNS),
          [1],
        ),
      );
    }
    const checkpointJson = JSON.stringify(checkpoint);
    if (
      new TextEncoder().encode(checkpointJson).byteLength > MAX_CHECKPOINT_BYTES
    ) {
      throw new ConversationDataIntegrityError(
        'checkpoint exceeds its size budget',
      );
    }
    statements.push(
      prepare(
        this.db,
        `INSERT INTO conversation_checkpoints (
           thread_id, revision, checkpoint_json, updated_at
         )
         SELECT ?, ?, ?, ? FROM (SELECT 1) marker
         WHERE EXISTS (
           SELECT 1 FROM conversation_threads parent
           WHERE parent.thread_id = ? AND parent.owner_user_id = ?
             AND parent.active_run_id = ? AND parent.revision = ?
             AND parent.turn_count = ?
         )
         ON CONFLICT(thread_id) DO UPDATE SET
           revision = excluded.revision,
           checkpoint_json = excluded.checkpoint_json,
           updated_at = excluded.updated_at`,
        [
          canonicalLease.threadId,
          expectedRevision,
          checkpointJson,
          checkpoint.updatedAt,
          canonicalLease.threadId,
          canonicalLease.ownerUserId,
          canonicalLease.runId,
          canonicalLease.revision,
          canonicalLease.userTurnSequence,
        ],
      ),
    );
    expectedMutationIndexes.push(statements.length - 1);
    statements.push(
      prepare(
        this.db,
        assertChangesSql('conversation_checkpoints', CHECKPOINT_COLUMNS),
        [1],
      ),
    );
    statements.push(
      prepare(
        this.db,
        `UPDATE conversation_threads
         SET updated_at = ?, status = ?, previous_resolution_status = ?,
             turn_count = ?, revision = ?, active_run_id = NULL
         WHERE thread_id = ? AND owner_user_id = ? AND active_run_id = ?
           AND revision = ? AND turn_count = ?
           AND EXISTS (
             SELECT 1 FROM conversation_checkpoints checkpoint
             WHERE checkpoint.thread_id = ? AND checkpoint.revision = ?
           )`,
        [
          checkpoint.updatedAt,
          input.status,
          input.previousResolutionStatus,
          expectedTurnCount,
          expectedRevision,
          canonicalLease.threadId,
          canonicalLease.ownerUserId,
          canonicalLease.runId,
          canonicalLease.revision,
          canonicalLease.userTurnSequence,
          canonicalLease.threadId,
          expectedRevision,
        ],
      ),
    );
    expectedMutationIndexes.push(statements.length - 1);
    statements.push(
      prepare(
        this.db,
        assertChangesSql('conversation_turns', ASSERT_TURN_COLUMNS),
        [1],
      ),
    );
    try {
      const results = await runD1Batch(this.db, statements);
      for (const index of expectedMutationIndexes)
        rowChanges(results, index, 1);
      return {
        ...existing,
        updatedAt: checkpoint.updatedAt,
        status: input.status,
        previousResolutionStatus: input.previousResolutionStatus,
        turnCount: expectedTurnCount,
        revision: expectedRevision,
        activeRunId: null,
      };
    } catch (error) {
      if (error instanceof ConversationConflictError) throw error;
      if (isCasAssertionFailure(error)) throw new ConversationConflictError();
      if (isConstraintFailure(error)) throw new ConversationPersistenceError();
      safeBatchFailure(error);
    }
  }

  async failRun(lease: ConversationLease): Promise<ConversationThreadRecord> {
    const canonicalLease = this.validateLease(lease);
    const now = nowIso();
    const statements: D1PreparedStatement[] = [
      prepare(
        this.db,
        `UPDATE conversation_threads
         SET updated_at = ?, revision = ?, active_run_id = NULL
         WHERE thread_id = ? AND owner_user_id = ? AND active_run_id = ?
           AND revision = ? AND turn_count = ?`,
        [
          now,
          canonicalLease.revision + 1,
          canonicalLease.threadId,
          canonicalLease.ownerUserId,
          canonicalLease.runId,
          canonicalLease.revision,
          canonicalLease.userTurnSequence,
        ],
      ),
      prepare(
        this.db,
        assertChangesSql('conversation_turns', ASSERT_TURN_COLUMNS),
        [1],
      ),
    ];
    try {
      const results = await runD1Batch(this.db, statements);
      rowChanges(results, 0, 1);
      const existingRow = await firstRow(
        this.db,
        `SELECT * FROM conversation_threads
         WHERE thread_id = ? AND owner_user_id = ?`,
        [canonicalLease.threadId, canonicalLease.ownerUserId],
      );
      if (!existingRow) throw new ConversationConflictError();
      return threadFromRow(existingRow);
    } catch (error) {
      if (error instanceof ConversationConflictError) throw error;
      if (isCasAssertionFailure(error)) throw new ConversationConflictError();
      if (isConstraintFailure(error)) throw new ConversationPersistenceError();
      safeBatchFailure(error);
    }
  }

  /**
   * MVP2.1: 用户补充修订交接材料。只合并 userSupplement 字段（用户修改不
   * 升级为系统证据），系统生成部分原样保留；run 持有线程租约时拒绝，未
   * 生成交接材料时诚实 404。checkpoint revision 语义与 Run 租约绑定，本
   * 方法不改动 revision（详见交付记录偏离说明）。
   */
  async updateHandoffSupplement(
    input: UpdateHandoffSupplementInput,
  ): Promise<HandoffDocument> {
    const threadId = inputString(
      input.threadId,
      'threadId',
      MAX_CONVERSATION_ID_LENGTH,
    );
    const userId = inputString(input.userId, 'userId', 256);
    const threadRow = await firstRow(
      this.db,
      `SELECT * FROM conversation_threads
       WHERE thread_id = ? AND owner_user_id = ?`,
      [threadId, userId],
    );
    if (!threadRow) throw new ConversationNotFoundError();
    const thread = threadFromRow(threadRow);
    if (thread.activeRunId) throw new ConversationConflictError();
    const checkpointRow = await firstRow(
      this.db,
      `SELECT checkpoint_json FROM conversation_checkpoints WHERE thread_id = ?`,
      [threadId],
    );
    const checkpoint = checkpointFromRow(checkpointRow);
    if (!checkpoint?.handoff) {
      throw new ConversationNotFoundError('handoff material has not been generated');
    }
    const now = nowIso();
    const updated = applyHandoffSupplement(checkpoint.handoff, input.fields, now);
    // 持久化层强校验装订完整性（来源绑定不被用户补充破坏）。
    const canonical = canonicalHandoffDocument(updated);
    const nextCheckpoint: RecentCheckpoint = {
      ...checkpoint,
      handoff: canonical,
      updatedAt: now,
    };
    const checkpointJson = JSON.stringify(nextCheckpoint);
    if (
      new TextEncoder().encode(checkpointJson).byteLength > MAX_CHECKPOINT_BYTES
    ) {
      throw new ConversationDataIntegrityError(
        'checkpoint exceeds its size budget',
      );
    }
    const statements: D1PreparedStatement[] = [
      prepare(
        this.db,
        `UPDATE conversation_checkpoints
         SET checkpoint_json = ?, updated_at = ?
         WHERE thread_id = ? AND revision = ?`,
        [checkpointJson, now, threadId, checkpoint.revision],
      ),
      prepare(
        this.db,
        assertChangesSql('conversation_checkpoints', CHECKPOINT_COLUMNS),
        [1],
      ),
      prepare(
        this.db,
        `UPDATE conversation_threads
         SET updated_at = ?
         WHERE thread_id = ? AND owner_user_id = ? AND active_run_id IS NULL`,
        [now, threadId, userId],
      ),
    ];
    try {
      const results = await runD1Batch(this.db, statements);
      rowChanges(results, 0, 1);
      rowChanges(results, 2, 1);
      return canonical;
    } catch (error) {
      if (error instanceof ConversationConflictError) throw error;
      if (isCasAssertionFailure(error)) throw new ConversationConflictError();
      if (isConstraintFailure(error)) throw new ConversationPersistenceError();
      safeBatchFailure(error);
    }
  }

  async get(input: ThreadGetInput): Promise<ConversationThreadDetail | null> {
    return this.getThread(input);
  }

  async getThread(
    input: ThreadGetInput,
  ): Promise<ConversationThreadDetail | null> {
    const threadId = inputString(
      input.threadId,
      'threadId',
      MAX_THREAD_ID_LENGTH,
    );
    const userId = inputString(
      input.userId,
      'userId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
    );
    const row = await firstRow(
      this.db,
      `SELECT * FROM conversation_threads
       WHERE thread_id = ? AND owner_user_id = ?`,
      [threadId, userId],
    );
    if (!row) return null;
    const thread = threadFromRow(row);
    const [turnRows, checkpointRow] = await Promise.all([
      allRows(
        this.db,
        `SELECT * FROM conversation_turns
         WHERE thread_id = ? ORDER BY sequence ASC`,
        [threadId],
      ),
      firstRow(
        this.db,
        `SELECT checkpoint_json FROM conversation_checkpoints WHERE thread_id = ?`,
        [threadId],
      ),
    ]);
    const turns = turnRows.map(turnFromRow);
    assertTurnOrdering(thread, turns);
    const checkpoint = checkpointFromRow(checkpointRow);
    if (checkpoint && checkpoint.threadId !== threadId) {
      throw new ConversationDataIntegrityError(
        'checkpoint belongs to another thread',
      );
    }
    return { thread, turns, checkpoint };
  }

  async list(input: ThreadListInput): Promise<ConversationThreadRecord[]> {
    return this.listThreads(input);
  }

  async listThreads(
    input: ThreadListInput,
  ): Promise<ConversationThreadRecord[]> {
    const userId = inputString(
      input.userId,
      'userId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
    );
    const limit = limitValue(input.limit);
    const rows = await allRows(
      this.db,
      `SELECT thread.* FROM conversation_threads thread
       WHERE thread.owner_user_id = ?
         AND NOT EXISTS (
           SELECT 1 FROM agent_runs preview_run
           WHERE preview_run.run_id = thread.latest_run_id
             AND json_extract(preview_run.runtime_metadata_json, '$.preview') = 'true'
         )
       ORDER BY thread.updated_at DESC, thread.thread_id DESC LIMIT ?`,
      [userId, limit],
    );
    return rows.map(threadFromRow);
  }

  private validateLease(value: ConversationLease): ConversationLease {
    if (!value || typeof value !== 'object')
      throw new ConversationConflictError();
    const lease = value as ConversationLease;
    const threadId = inputString(
      lease.threadId,
      'threadId',
      MAX_THREAD_ID_LENGTH,
    );
    const ownerUserId = inputString(
      lease.ownerUserId,
      'userId',
      MAX_CONVERSATION_IDENTITY_LENGTH,
    );
    const requestId = inputString(
      lease.requestId,
      'requestId',
      MAX_CONVERSATION_ID_LENGTH,
    );
    const runId = inputString(lease.runId, 'runId', MAX_CONVERSATION_ID_LENGTH);
    if (
      typeof lease.revision !== 'number' ||
      !Number.isSafeInteger(lease.revision) ||
      lease.revision < 1 ||
      typeof lease.userTurnSequence !== 'number' ||
      !Number.isSafeInteger(lease.userTurnSequence) ||
      lease.userTurnSequence < 1
    ) {
      throw new ConversationConflictError();
    }
    return {
      threadId,
      ownerUserId,
      requestId,
      runId,
      revision: lease.revision,
      userTurnSequence: lease.userTurnSequence,
      context: lease.context,
    };
  }
}

export const D1ConversationStore = D1ConversationRepository;

export type {
  BeginRunInput,
  CompleteRunInput,
  ConversationLease,
  ConversationRepository,
  ConversationThreadDetail,
  ConversationThreadRecord,
  ConversationTurnRecord,
};

export {
  ConversationConflictError,
  ConversationDataIntegrityError,
  ConversationIdentityConflictError,
  ConversationNotFoundError,
  ConversationPersistenceError,
};
