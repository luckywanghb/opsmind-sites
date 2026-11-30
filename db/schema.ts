import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

/**
 * D1 is the authoritative store for both the run and conversation domains.
 *
 * The two metadata tables intentionally remain independent.  They let a
 * future migration change one domain without pretending that run and
 * conversation terminal writes form one cross-domain transaction.
 */

export const schemaMetadata = sqliteTable('schema_metadata', {
  key: text('key').primaryKey().notNull(),
  value: text('value').notNull(),
});

export const agentRuns = sqliteTable(
  'agent_runs',
  {
    runId: text('run_id').primaryKey().notNull(),
    requestId: text('request_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    threadId: text('thread_id'),
    lifecycleStatus: text('lifecycle_status').notNull(),
    agentTerminalStatus: text('agent_terminal_status'),
    inputMessage: text('input_message').notNull(),
    sourceContextJson: text('source_context_json').notNull(),
    understandingJson: text('understanding_json'),
    decisionJson: text('decision_json'),
    finalReply: text('final_reply'),
    handoffJson: text('handoff_json'),
    startedAt: text('started_at').notNull(),
    completedAt: text('completed_at'),
    durationMs: real('duration_ms'),
    errorCode: text('error_code'),
    runtimeMetadataJson: text('runtime_metadata_json').notNull(),
  },
  (table) => [
    unique('agent_runs_request_id_unique').on(table.requestId),
    index('agent_runs_owner_started_idx').on(
      table.ownerUserId,
      table.startedAt,
    ),
    index('agent_runs_owner_thread_idx').on(table.ownerUserId, table.threadId),
    check(
      'agent_runs_lifecycle_status_check',
      sql`${table.lifecycleStatus} in ('STARTED', 'SUCCEEDED', 'FAILED')`,
    ),
  ],
);

export const runSteps = sqliteTable(
  'run_steps',
  {
    runId: text('run_id').notNull(),
    sequence: integer('sequence').notNull(),
    node: text('node').notNull(),
    task: text('task').notNull(),
    profile: text('profile').notNull(),
    status: text('status').notNull(),
    summary: text('summary').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.sequence] }),
    foreignKey({
      columns: [table.runId],
      foreignColumns: [agentRuns.runId],
      name: 'run_steps_run_id_fk',
    }).onDelete('cascade'),
    check('run_steps_sequence_check', sql`${table.sequence} >= 0`),
    check(
      'run_steps_status_check',
      sql`${table.status} in ('completed', 'failed', 'blocked')`,
    ),
  ],
);

export const evidenceRecords = sqliteTable(
  'evidence_records',
  {
    runId: text('run_id').notNull(),
    sequence: integer('sequence').notNull(),
    evidenceId: text('evidence_id').notNull(),
    evidenceJson: text('evidence_json').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.sequence] }),
    unique('evidence_records_run_evidence_unique').on(
      table.runId,
      table.evidenceId,
    ),
    foreignKey({
      columns: [table.runId],
      foreignColumns: [agentRuns.runId],
      name: 'evidence_records_run_id_fk',
    }).onDelete('cascade'),
    check('evidence_records_sequence_check', sql`${table.sequence} >= 0`),
  ],
);

export const conversationSchemaMetadata = sqliteTable(
  'conversation_schema_metadata',
  {
    key: text('key').primaryKey().notNull(),
    value: text('value').notNull(),
  },
);

export const conversationThreads = sqliteTable(
  'conversation_threads',
  {
    threadId: text('thread_id').primaryKey().notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    status: text('status').notNull(),
    originalQuery: text('original_query').notNull(),
    previousResolutionStatus: text('previous_resolution_status').notNull(),
    latestRunId: text('latest_run_id').notNull(),
    turnCount: integer('turn_count').notNull(),
    revision: integer('revision').notNull(),
    activeRunId: text('active_run_id'),
  },
  (table) => [
    index('conversation_threads_owner_updated_idx').on(
      table.ownerUserId,
      table.updatedAt,
    ),
    check(
      'conversation_threads_turn_count_check',
      sql`${table.turnCount} >= 0`,
    ),
    check('conversation_threads_revision_check', sql`${table.revision} >= 0`),
    check(
      'conversation_threads_status_check',
      sql`${table.status} in ('ACTIVE', 'WAITING_USER', 'RESOLVED', 'TRANSFERRED', 'CLOSED')`,
    ),
    check(
      'conversation_threads_resolution_check',
      sql`${table.previousResolutionStatus} in ('UNKNOWN', 'UNRESOLVED', 'PARTIALLY_RESOLVED', 'RESOLVED')`,
    ),
  ],
);

export const conversationTurns = sqliteTable(
  'conversation_turns',
  {
    turnId: text('turn_id').primaryKey().notNull(),
    threadId: text('thread_id').notNull(),
    sequence: integer('sequence').notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    requestId: text('request_id').notNull(),
    runId: text('run_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    unique('conversation_turns_thread_sequence_unique').on(
      table.threadId,
      table.sequence,
    ),
    foreignKey({
      columns: [table.threadId],
      foreignColumns: [conversationThreads.threadId],
      name: 'conversation_turns_thread_id_fk',
    }).onDelete('cascade'),
    check('conversation_turns_sequence_check', sql`${table.sequence} >= 1`),
    check(
      'conversation_turns_role_check',
      sql`${table.role} in ('USER', 'ASSISTANT')`,
    ),
  ],
);

export const conversationCheckpoints = sqliteTable(
  'conversation_checkpoints',
  {
    threadId: text('thread_id').primaryKey().notNull(),
    revision: integer('revision').notNull(),
    checkpointJson: text('checkpoint_json').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.threadId],
      foreignColumns: [conversationThreads.threadId],
      name: 'conversation_checkpoints_thread_id_fk',
    }).onDelete('cascade'),
    check(
      'conversation_checkpoints_revision_check',
      sql`${table.revision} >= 1`,
    ),
  ],
);

/** Owner scoped, mutable draft configuration. Published snapshots never use this row. */
export const configDrafts = sqliteTable(
  'config_drafts',
  {
    ownerUserId: text('owner_user_id').primaryKey().notNull(),
    revision: integer('revision').notNull(),
    draftJson: text('draft_json').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('config_drafts_revision_check', sql`${table.revision} >= 0`),
  ],
);

/** Immutable owner scoped configuration snapshots. A row is inserted for every publish/restore. */
export const configVersions = sqliteTable(
  'config_versions',
  {
    versionId: text('version_id').primaryKey().notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    snapshotId: text('snapshot_id').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
    createdAt: text('created_at').notNull(),
    publishedAt: text('published_at').notNull(),
    restoredFromVersionId: text('restored_from_version_id'),
  },
  (table) => [
    unique('config_versions_owner_snapshot_unique').on(
      table.ownerUserId,
      table.snapshotId,
    ),
    index('config_versions_owner_published_idx').on(
      table.ownerUserId,
      table.publishedAt,
    ),
    check('config_versions_schema_version_check', sql`${table.schemaVersion} = 1`),
  ],
);

/** Immutable owner scoped snapshots created by a draft preview. */
export const configPreviewSnapshots = sqliteTable(
  'config_preview_snapshots',
  {
    previewId: text('preview_id').primaryKey().notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    snapshotId: text('snapshot_id').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
    draftRevision: integer('draft_revision').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    unique('config_preview_snapshots_owner_snapshot_unique').on(
      table.ownerUserId,
      table.snapshotId,
    ),
    index('config_preview_snapshots_owner_created_idx').on(
      table.ownerUserId,
      table.createdAt,
    ),
    check(
      'config_preview_snapshots_revision_check',
      sql`${table.draftRevision} >= 0`,
    ),
  ],
);

/** One owner scoped pointer to the active immutable version. */
export const configActive = sqliteTable(
  'config_active',
  {
    ownerUserId: text('owner_user_id').primaryKey().notNull(),
    versionId: text('version_id').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('config_active_version_idx').on(table.versionId),
  ],
);

/** Human feedback attached to an owner-owned run, suitable for regression samples. */
export const runFeedback = sqliteTable(
  'run_feedback',
  {
    feedbackId: text('feedback_id').primaryKey().notNull(),
    runId: text('run_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    classification: text('classification').notNull(),
    expectedResult: text('expected_result').notNull(),
    note: text('note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('run_feedback_owner_run_unique').on(table.ownerUserId, table.runId),
    index('run_feedback_owner_created_idx').on(table.ownerUserId, table.createdAt),
    check(
      'run_feedback_classification_check',
      sql`${table.classification} in ('INCORRECT', 'INCOMPLETE', 'UNSUPPORTED', 'WRONG_TOOL', 'WRONG_ROUTING', 'OTHER')`,
    ),
  ],
);

export const simulatedWorkOrders = sqliteTable(
  'simulated_work_orders',
  {
    workOrderId: text('work_order_id').primaryKey().notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    threadId: text('thread_id').notNull(),
    handoffId: text('handoff_id').notNull(),
    clientRequestId: text('client_request_id'),
    status: text('status').notNull(),
    currentNode: text('current_node').notNull(),
    currentHandler: text('current_handler').notNull(),
    problemSummary: text('problem_summary').notNull(),
    impactObjectsJson: text('impact_objects_json').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('simulated_work_orders_owner_handoff_unique').on(
      table.ownerUserId,
      table.handoffId,
    ),
    index('simulated_work_orders_owner_thread_idx').on(
      table.ownerUserId,
      table.threadId,
    ),
    check(
      'simulated_work_orders_status_check',
      sql`${table.status} in ('PENDING', 'IN_PROGRESS', 'PENDING_ACCEPTANCE', 'CLOSED')`,
    ),
  ],
);

export const schema = {
  schemaMetadata,
  agentRuns,
  runSteps,
  evidenceRecords,
  conversationSchemaMetadata,
  conversationThreads,
  conversationTurns,
  conversationCheckpoints,
  configDrafts,
  configVersions,
  configPreviewSnapshots,
  configActive,
  runFeedback,
  simulatedWorkOrders,
};
