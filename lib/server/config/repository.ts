import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import {
  CONFIG_CONTRACT_VERSION,
  CONFIG_SNAPSHOT_SCHEMA_VERSION,
  DEEPSEEK_MODEL_IDS,
  type ConfigActionResponse,
  type ConfigDraft,
  type ConfigDraftContent,
  type ConfigDraftWriteRequest,
  type ConfigKnowledgeDocuments,
  type ConfigReadResponse,
  type ConfigSnapshot,
  type ConfigVersionSummary,
  type ConfigVersionResponse,
  type FeedbackCreateRequest,
  type FeedbackListResponse,
  type FeedbackRecord,
  type FeedbackUpdateRequest,
} from '@/lib/config/contracts';
import { isRecord } from '@/lib/agent/types';
import { MAX_CONVERSATION_IDENTITY_LENGTH } from '@/lib/server/persistence/contracts';
import {
  assertChangesSql,
  d1ChangeCount,
  isCasAssertionFailure,
  isConstraintFailure,
  isUniqueConstraintFailure,
  prepare,
  runD1Batch,
  runD1ReadBatch,
  type D1Db,
} from '@/lib/server/persistence/d1';
import {
  ConfigError,
  ConfigPersistenceError,
  ConfigRevisionConflictError,
  ConfigValidationError,
  ConfigVersionNotFoundError,
  FeedbackConflictError,
  FeedbackNotFoundError,
  FeedbackPersistenceError,
  FeedbackRunNotFoundError,
  FeedbackValidationError,
} from './errors';
import {
  builtinSnapshot,
  BUILTIN_V3_CONFIG_VERSION_ID,
  BUILTIN_CONFIG_VERSION_IDS,
  type BuiltinConfigVersionId,
  contentFromSnapshot,
  draftFromSnapshot,
  isBuiltinConfigVersionId,
} from './defaults';
import {
  canonicalClassification,
  canonicalDraft,
  canonicalDraftContent,
  canonicalExpectedResult,
  canonicalNote,
  canonicalSnapshot,
  cloneDraftContent,
  cloneSnapshot,
} from './validation';

const MAX_ID_LENGTH = 128;
const MAX_LIMIT = 100;
const CONFIG_DRAFT_ASSERT_COLUMNS = ['owner_user_id', 'revision', 'draft_json', 'updated_at'];
const LEGACY_PERSISTED_PROMPT_TASKS = [
  'REQUEST_UNDERSTANDING',
  'ACTION_DECISION',
  'TOOL_SELECTION',
  'TOOL_RESULT_REVIEW',
  'CLARIFICATION',
  'RESPONSE_GENERATION',
  'HANDOFF_GENERATION',
] as const;

type Row = Record<string, unknown>;

function ownerId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_CONVERSATION_IDENTITY_LENGTH) {
    throw new ConfigValidationError('owner identity is invalid');
  }
  return value.trim();
}

function identifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_ID_LENGTH) {
    throw new ConfigValidationError(`${field} is invalid`);
  }
  return value.trim();
}

function expectedRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ConfigValidationError('expectedRevision is invalid');
  }
  return value;
}

function limit(value: unknown): number {
  if (value === undefined) return 50;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw new ConfigValidationError('limit is invalid');
  }
  return value;
}

function generatedId(prefix: string): string {
  const cryptoApi = globalThis.crypto as Crypto & { randomUUID?: () => string };
  if (typeof cryptoApi?.randomUUID === 'function') return `${prefix}-${cryptoApi.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function now(): string {
  return new Date().toISOString();
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') throw new ConfigPersistenceError();
  try {
    return JSON.parse(value);
  } catch {
    throw new ConfigPersistenceError();
  }
}

/**
 * MVP2.0 added SOP_STEP_DECISION to the editable prompt map after some
 * owners already had revision-zero drafts or published snapshots persisted.
 * Those records have exactly the former seven prompt keys. Accept that one
 * known storage evolution by filling only the new node from the current
 * builtin; all other shape and value checks still run through the strict
 * canonical validators below. Request payloads never use this helper.
 */
function normalizeLegacyPersistedPromptShape(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value.prompts) || Object.prototype.hasOwnProperty.call(value.prompts, 'SOP_STEP_DECISION')) {
    return value;
  }
  const promptKeys = Object.keys(value.prompts).sort();
  const expectedKeys = [...LEGACY_PERSISTED_PROMPT_TASKS].sort();
  if (promptKeys.length !== expectedKeys.length || promptKeys.some((key, index) => key !== expectedKeys[index])) {
    return value;
  }
  return {
    ...value,
    prompts: {
      ...value.prompts,
      SOP_STEP_DECISION: builtinSnapshot(BUILTIN_V3_CONFIG_VERSION_ID).prompts.SOP_STEP_DECISION,
    },
  };
}

function rowString(row: Row, field: string): string {
  const value = row[field];
  if (typeof value !== 'string') throw new ConfigPersistenceError();
  return value;
}

function rowNumber(row: Row, field: string): number {
  const value = row[field];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new ConfigPersistenceError();
  return value;
}

async function firstRow(db: D1Db, sql: string, bindings: unknown[]): Promise<Row | null> {
  try {
    const result = await prepare(db, sql, bindings).first<Row>();
    return result ?? null;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigPersistenceError();
  }
}

async function allRows(db: D1Db, sql: string, bindings: unknown[]): Promise<Row[]> {
  try {
    const result = await prepare(db, sql, bindings).all<Row>();
    if ((result as { success?: boolean }).success === false || !Array.isArray(result.results)) throw new Error('D1 read failed');
    return result.results;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigPersistenceError();
  }
}

function snapshotFromRow(row: Row): ConfigSnapshot {
  try {
    const snapshot = canonicalSnapshot(normalizeLegacyPersistedPromptShape(parseJson(row.snapshot_json)));
    if (
      snapshot.versionId !== rowString(row, 'version_id') ||
      snapshot.snapshotId !== rowString(row, 'snapshot_id') ||
      snapshot.schemaVersion !== rowNumber(row, 'schema_version')
    ) throw new Error('snapshot identity mismatch');
    return snapshot;
  } catch (error) {
    if (error instanceof ConfigPersistenceError) throw error;
    throw new ConfigPersistenceError();
  }
}

function previewSnapshotFromRow(row: Row): ConfigVersionEntry {
  try {
    const snapshot = canonicalSnapshot(normalizeLegacyPersistedPromptShape(parseJson(row.snapshot_json)));
    if (
      snapshot.versionId !== rowString(row, 'preview_id') ||
      snapshot.snapshotId !== rowString(row, 'snapshot_id') ||
      snapshot.createdAt !== rowString(row, 'created_at')
    ) throw new Error('preview snapshot identity mismatch');
    return {
      snapshot,
      preview: true,
      draftRevision: rowNumber(row, 'draft_revision'),
    };
  } catch (error) {
    if (error instanceof ConfigPersistenceError) throw error;
    throw new ConfigPersistenceError();
  }
}

function draftFromRow(row: Row): ConfigDraft {
  try {
    return {
      ...canonicalDraft({
        ...(canonicalDraftContent(normalizeLegacyPersistedPromptShape(parseJson(row.draft_json))) as ConfigDraftContent),
        revision: rowNumber(row, 'revision'),
        updatedAt: rowString(row, 'updated_at'),
      }),
    };
  } catch (error) {
    if (error instanceof ConfigError) throw new ConfigPersistenceError();
    throw new ConfigPersistenceError();
  }
}

function versionSummary(row: Row, activeVersionId: string): ConfigVersionSummary {
  try {
    const versionId = rowString(row, 'version_id');
    const snapshotId = rowString(row, 'snapshot_id');
    const schemaVersion = rowNumber(row, 'schema_version');
    const createdAt = rowString(row, 'created_at');
    const publishedAt = rowString(row, 'published_at');
    const restoredFromVersionId = row.restored_from_version_id === null || row.restored_from_version_id === undefined
      ? null
      : rowString(row, 'restored_from_version_id');
    if (
      !versionId.trim() || versionId.length > MAX_ID_LENGTH ||
      !snapshotId.trim() || snapshotId.length > MAX_ID_LENGTH ||
      schemaVersion !== CONFIG_SNAPSHOT_SCHEMA_VERSION ||
      !createdAt.trim() || createdAt.length > 128 ||
      !publishedAt.trim() || publishedAt.length > 128 ||
      (restoredFromVersionId !== null && (!restoredFromVersionId.trim() || restoredFromVersionId.length > MAX_ID_LENGTH))
    ) throw new Error('invalid version summary');
    return {
      versionId,
      snapshotId,
      schemaVersion: CONFIG_SNAPSHOT_SCHEMA_VERSION,
      createdAt,
      publishedAt,
      restoredFromVersionId,
      isActive: versionId === activeVersionId,
    };
  } catch {
    throw new ConfigPersistenceError();
  }
}

function summaryForBuiltin(versionId: BuiltinConfigVersionId, activeVersionId: string): ConfigVersionSummary {
  const snapshot = builtinSnapshot(versionId);
  return {
    versionId: snapshot.versionId,
    snapshotId: snapshot.snapshotId,
    schemaVersion: snapshot.schemaVersion,
    createdAt: snapshot.createdAt,
    publishedAt: snapshot.publishedAt,
    restoredFromVersionId: snapshot.restoredFromVersionId,
    isActive: activeVersionId === snapshot.versionId,
  };
}

function summaryForSnapshot(snapshot: ConfigSnapshot, isActive: boolean): ConfigVersionSummary {
  return {
    versionId: snapshot.versionId,
    snapshotId: snapshot.snapshotId,
    schemaVersion: snapshot.schemaVersion,
    createdAt: snapshot.createdAt,
    publishedAt: snapshot.publishedAt,
    restoredFromVersionId: snapshot.restoredFromVersionId,
    isActive,
  };
}

export interface ConfigVersionEntry {
  snapshot: ConfigSnapshot;
  preview: boolean;
  draftRevision: number | null;
}

function draftContentFromRow(row: Row): ConfigDraftContent {
  const draft = draftFromRow(row);
  return cloneDraftContent(draft);
}

function snapshotForContent(
  content: ConfigDraftContent,
  versionId: string,
  restoredFromVersionId: string | null = null,
  timestamp = now(),
): ConfigSnapshot {
  const canonical = canonicalDraftContent(content);
  return {
    ...canonical,
    knowledgeDocuments: canonical.knowledgeDocuments as ConfigKnowledgeDocuments,
    snapshotId: versionId,
    versionId,
    schemaVersion: CONFIG_SNAPSHOT_SCHEMA_VERSION,
    createdAt: timestamp,
    publishedAt: timestamp,
    restoredFromVersionId,
  };
}

export interface ConfigRepository {
  read(ownerUserId: string): Promise<ConfigReadResponse>;
  getActiveSnapshot(ownerUserId: string): Promise<ConfigSnapshot>;
  getVersionEntry(ownerUserId: string, versionId: string): Promise<ConfigVersionEntry | null>;
  getVersion(ownerUserId: string, versionId: string): Promise<ConfigSnapshot | null>;
  getVersionResponse(ownerUserId: string, versionId: string): Promise<ConfigVersionResponse | null>;
  resolveDraft(ownerUserId: string, revision?: number): Promise<{ content: ConfigDraftContent; revision: number }>;
  resolvePreview(ownerUserId: string, revision?: number): Promise<{ snapshot: ConfigSnapshot; draftRevision: number }>;
  saveDraft(ownerUserId: string, input: ConfigDraftWriteRequest): Promise<ConfigDraft>;
  publish(ownerUserId: string, expected: number): Promise<ConfigActionResponse>;
  restore(ownerUserId: string, expected: number, versionId: string): Promise<ConfigActionResponse>;
}

export class D1ConfigRepository implements ConfigRepository {
  readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  private async activeSnapshot(owner: string): Promise<{ snapshot: ConfigSnapshot; versionId: string }> {
    let rows: unknown[][];
    try {
      // Publish writes the pointer and immutable version in one batch. Read
      // both in one D1 batch as well, so a request cannot observe a new
      // pointer before the pointed-to snapshot is visible.
      rows = await runD1ReadBatch(this.db, [
        prepare(
          this.db,
          `SELECT version_id FROM config_active WHERE owner_user_id = ?`,
          [owner],
        ),
        prepare(
          this.db,
          `SELECT versions.*
           FROM config_active AS active
           JOIN config_versions AS versions
             ON versions.owner_user_id = active.owner_user_id
            AND versions.version_id = active.version_id
           WHERE active.owner_user_id = ?`,
          [owner],
        ),
      ]);
    } catch {
      throw new ConfigPersistenceError();
    }
    const activeRow = (rows[0]?.[0] as Row | undefined) ?? null;
    if (!activeRow) {
      const snapshot = builtinSnapshot();
      return { snapshot, versionId: snapshot.versionId };
    }
    const versionId = identifier(activeRow.version_id, 'active version');
    const versionRows = rows[1] ?? [];
    const versionRow = versionRows.length === 1 ? (versionRows[0] as Row) : null;
    if (!versionRow) throw new ConfigPersistenceError();
    return { snapshot: snapshotFromRow(versionRow), versionId };
  }

  async read(ownerUserId: string): Promise<ConfigReadResponse> {
    const owner = ownerId(ownerUserId);
    const activeEntry = await this.activeSnapshot(owner);
    const active = activeEntry.snapshot;
    const activeVersionId = activeEntry.versionId;
    const draftRow = await firstRow(
      this.db,
      `SELECT * FROM config_drafts WHERE owner_user_id = ?`,
      [owner],
    );
    const draft = draftRow
      ? draftFromRow(draftRow)
      : draftFromSnapshot(active, 0, null);
    const versionRows = await allRows(
      this.db,
      `SELECT version_id, snapshot_id, schema_version, created_at, published_at, restored_from_version_id
       FROM config_versions WHERE owner_user_id = ? ORDER BY published_at DESC, version_id DESC LIMIT ?`,
      [owner, MAX_LIMIT],
    );
    const versions = [
      ...BUILTIN_CONFIG_VERSION_IDS.map((versionId) => summaryForBuiltin(versionId, activeVersionId)),
      ...versionRows.map((row) => versionSummary(row, activeVersionId)),
    ];
    return {
      contractVersion: CONFIG_CONTRACT_VERSION,
      active: cloneSnapshot(active),
      draft,
      versions,
      allowedModels: DEEPSEEK_MODEL_IDS,
    };
  }

  async getActiveSnapshot(ownerUserId: string): Promise<ConfigSnapshot> {
    const owner = ownerId(ownerUserId);
    return (await this.activeSnapshot(owner)).snapshot;
  }

  async getVersionEntry(ownerUserId: string, versionId: string): Promise<ConfigVersionEntry | null> {
    const owner = ownerId(ownerUserId);
    const version = identifier(versionId, 'versionId');
    if (isBuiltinConfigVersionId(version)) {
      return { snapshot: builtinSnapshot(version), preview: false, draftRevision: null };
    }
    const row = await firstRow(
      this.db,
      `SELECT * FROM config_versions WHERE owner_user_id = ? AND version_id = ?`,
      [owner, version],
    );
    if (row) return { snapshot: snapshotFromRow(row), preview: false, draftRevision: null };
    const previewRow = await firstRow(
      this.db,
      `SELECT * FROM config_preview_snapshots WHERE owner_user_id = ? AND preview_id = ?`,
      [owner, version],
    );
    if (!previewRow) return null;
    return previewSnapshotFromRow(previewRow);
  }

  async getVersion(ownerUserId: string, versionId: string): Promise<ConfigSnapshot | null> {
    const entry = await this.getVersionEntry(ownerUserId, versionId);
    return entry?.snapshot ?? null;
  }

  async getVersionResponse(ownerUserId: string, versionId: string): Promise<ConfigVersionResponse | null> {
    const entry = await this.getVersionEntry(ownerUserId, versionId);
    return entry ? { contractVersion: CONFIG_CONTRACT_VERSION, version: entry.snapshot } : null;
  }

  private async getPublishedVersion(owner: string, versionId: string): Promise<ConfigSnapshot | null> {
    const version = identifier(versionId, 'versionId');
    if (isBuiltinConfigVersionId(version)) return builtinSnapshot(version);
    const row = await firstRow(
      this.db,
      `SELECT * FROM config_versions WHERE owner_user_id = ? AND version_id = ?`,
      [owner, version],
    );
    return row ? snapshotFromRow(row) : null;
  }

  private async draftRow(owner: string): Promise<Row | null> {
    return firstRow(this.db, `SELECT * FROM config_drafts WHERE owner_user_id = ?`, [owner]);
  }

  private async ensureDraft(ownerUserId: string): Promise<Row> {
    const owner = ownerId(ownerUserId);
    const existing = await this.draftRow(owner);
    if (existing) return existing;
    const active = await this.getActiveSnapshot(owner);
    const content = contentFromSnapshot(active);
    const timestamp = now();
    try {
      const result = await prepare(
        this.db,
        `INSERT INTO config_drafts (owner_user_id, revision, draft_json, updated_at) VALUES (?, 0, ?, ?)`,
        [owner, JSON.stringify(content), timestamp],
      ).run();
      if (d1ChangeCount(result) !== 1) throw new ConfigPersistenceError();
    } catch (error) {
      if (error instanceof ConfigError) {
        if (!(error instanceof ConfigPersistenceError)) throw error;
      } else if (!isUniqueConstraintFailure(error)) {
        throw new ConfigPersistenceError();
      }
      // Another request may have initialized the owner in the meantime.
    }
    const row = await this.draftRow(owner);
    if (!row) throw new ConfigPersistenceError();
    return row;
  }

  async resolveDraft(ownerUserId: string, revision?: number): Promise<{ content: ConfigDraftContent; revision: number }> {
    const owner = ownerId(ownerUserId);
    const row = await this.ensureDraft(owner);
    const draft = draftFromRow(row);
    if (revision !== undefined && expectedRevision(revision) !== draft.revision) throw new ConfigRevisionConflictError();
    return { content: draftContentFromRow(row), revision: draft.revision };
  }

  async resolvePreview(ownerUserId: string, revision?: number): Promise<{ snapshot: ConfigSnapshot; draftRevision: number }> {
    const resolved = await this.resolveDraft(ownerUserId, revision);
    const previewId = generatedId('cfg-preview');
    const snapshot = snapshotForContent(resolved.content, previewId, null, now());
    await this.persistPreviewSnapshot(ownerId(ownerUserId), snapshot, resolved.revision);
    return { snapshot, draftRevision: resolved.revision };
  }

  private async persistPreviewSnapshot(owner: string, snapshot: ConfigSnapshot, draftRevision: number): Promise<void> {
    try {
      const result = await prepare(
        this.db,
        `INSERT INTO config_preview_snapshots (preview_id, owner_user_id, snapshot_id, snapshot_json, draft_revision, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [snapshot.versionId, owner, snapshot.snapshotId, JSON.stringify(snapshot), draftRevision, snapshot.createdAt],
      ).run();
      if (d1ChangeCount(result) !== 1) throw new ConfigPersistenceError();
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      if (isUniqueConstraintFailure(error)) throw new ConfigPersistenceError();
      throw new ConfigPersistenceError();
    }
  }

  async saveDraft(ownerUserId: string, input: ConfigDraftWriteRequest): Promise<ConfigDraft> {
    const owner = ownerId(ownerUserId);
    const expected = expectedRevision(input.expectedRevision);
    const content = canonicalDraftContent({
      knowledgeDocuments: input.knowledgeDocuments,
      prompts: input.prompts,
      routes: input.routes,
    });
    await this.ensureDraft(owner);
    const timestamp = now();
    try {
      const result = await prepare(
        this.db,
        `UPDATE config_drafts SET revision = revision + 1, draft_json = ?, updated_at = ? WHERE owner_user_id = ? AND revision = ?`,
        [JSON.stringify(content), timestamp, owner, expected],
      ).run();
      if (d1ChangeCount(result) !== 1) throw new ConfigRevisionConflictError();
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigPersistenceError();
    }
    return {
      ...content,
      revision: expected + 1,
      updatedAt: timestamp,
    };
  }

  async publish(ownerUserId: string, expected: number): Promise<ConfigActionResponse> {
    const owner = ownerId(ownerUserId);
    const revision = expectedRevision(expected);
    const draftRow = await this.ensureDraft(owner);
    const draft = draftFromRow(draftRow);
    if (draft.revision !== revision) throw new ConfigRevisionConflictError();
    const versionId = generatedId('cfg-version');
    const snapshot = snapshotForContent(draftContentFromRow(draftRow), versionId);
    await this.publishSnapshot(owner, revision, snapshot);
    return this.actionResponse(owner, snapshot, revision + 1, snapshot.publishedAt);
  }

  async restore(ownerUserId: string, expected: number, versionId: string): Promise<ConfigActionResponse> {
    const owner = ownerId(ownerUserId);
    const revision = expectedRevision(expected);
    const source = await this.getPublishedVersion(owner, versionId);
    if (!source) throw new ConfigVersionNotFoundError();
    const draftRow = await this.ensureDraft(owner);
    const draft = draftFromRow(draftRow);
    if (draft.revision !== revision) throw new ConfigRevisionConflictError();
    const nextRevision = revision + 1;
    const timestamp = now();
    const content = contentFromSnapshot(source);
    const snapshot = snapshotForContent(content, generatedId('cfg-version'), source.versionId, timestamp);
    const statements: D1PreparedStatement[] = [
      prepare(
        this.db,
        `UPDATE config_drafts SET revision = ?, draft_json = ?, updated_at = ? WHERE owner_user_id = ? AND revision = ?`,
        [nextRevision, JSON.stringify(content), timestamp, owner, revision],
      ),
      prepare(this.db, assertChangesSql('config_drafts', CONFIG_DRAFT_ASSERT_COLUMNS), [1]),
      prepare(
        this.db,
        `INSERT INTO config_versions (version_id, owner_user_id, snapshot_id, schema_version, snapshot_json, created_at, published_at, restored_from_version_id)
         SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM config_drafts WHERE owner_user_id = ? AND revision = ?)`,
        [
          snapshot.versionId,
          owner,
          snapshot.snapshotId,
          snapshot.schemaVersion,
          JSON.stringify(snapshot),
          snapshot.createdAt,
          snapshot.publishedAt,
          snapshot.restoredFromVersionId,
          owner,
          nextRevision,
        ],
      ),
      prepare(this.db, assertChangesSql('config_drafts', CONFIG_DRAFT_ASSERT_COLUMNS), [1]),
      prepare(
        this.db,
        `INSERT INTO config_active (owner_user_id, version_id, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(owner_user_id) DO UPDATE SET version_id = excluded.version_id, updated_at = excluded.updated_at`,
        [owner, snapshot.versionId, timestamp],
      ),
    ];
    try {
      await runD1Batch(this.db, statements);
    } catch (error) {
      if (isCasAssertionFailure(error)) throw new ConfigRevisionConflictError();
      if (isConstraintFailure(error)) throw new ConfigPersistenceError();
      throw new ConfigPersistenceError();
    }
    return this.actionResponse(owner, snapshot, nextRevision, timestamp);
  }

  private async publishSnapshot(owner: string, revision: number, snapshot: ConfigSnapshot): Promise<void> {
    const nextRevision = revision + 1;
    const timestamp = snapshot.publishedAt;
    const statements: D1PreparedStatement[] = [
      prepare(
        this.db,
        `UPDATE config_drafts SET revision = ?, updated_at = ? WHERE owner_user_id = ? AND revision = ?`,
        [nextRevision, timestamp, owner, revision],
      ),
      prepare(this.db, assertChangesSql('config_drafts', CONFIG_DRAFT_ASSERT_COLUMNS), [1]),
      prepare(
        this.db,
        `INSERT INTO config_versions (version_id, owner_user_id, snapshot_id, schema_version, snapshot_json, created_at, published_at, restored_from_version_id)
         SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM config_drafts WHERE owner_user_id = ? AND revision = ?)`,
        [
          snapshot.versionId,
          owner,
          snapshot.snapshotId,
          snapshot.schemaVersion,
          JSON.stringify(snapshot),
          snapshot.createdAt,
          snapshot.publishedAt,
          snapshot.restoredFromVersionId,
          owner,
          nextRevision,
        ],
      ),
      prepare(this.db, assertChangesSql('config_drafts', CONFIG_DRAFT_ASSERT_COLUMNS), [1]),
      prepare(
        this.db,
        `INSERT INTO config_active (owner_user_id, version_id, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(owner_user_id) DO UPDATE SET version_id = excluded.version_id, updated_at = excluded.updated_at`,
        [owner, snapshot.versionId, timestamp],
      ),
    ];
    try {
      await runD1Batch(this.db, statements);
    } catch (error) {
      if (isCasAssertionFailure(error)) throw new ConfigRevisionConflictError();
      if (isUniqueConstraintFailure(error)) throw new ConfigPersistenceError();
      if (isConstraintFailure(error)) throw new ConfigPersistenceError();
      throw new ConfigPersistenceError();
    }
  }

  private async actionResponse(
    owner: string,
    acceptedSnapshot: ConfigSnapshot,
    acceptedRevision: number,
    acceptedUpdatedAt: string,
  ): Promise<ConfigActionResponse> {
    const result = await this.read(owner);
    const acceptedSummary = summaryForSnapshot(acceptedSnapshot, true);
    const versions = result.versions.some((version) => version.versionId === acceptedSnapshot.versionId)
      ? result.versions.map((version) => ({
          ...version,
          isActive: version.versionId === acceptedSnapshot.versionId,
        }))
      : [...result.versions.map((version) => ({ ...version, isActive: false })), acceptedSummary];
    return {
      contractVersion: result.contractVersion,
      // Keep the operation's accepted pair stable if another request writes
      // immediately after this batch commits. The refreshed version list is
      // useful for navigation, while active/draft identify this operation.
      active: cloneSnapshot(acceptedSnapshot),
      draft: draftFromSnapshot(acceptedSnapshot, acceptedRevision, acceptedUpdatedAt),
      versions,
    };
  }
}

function feedbackId(value: unknown): string {
  return identifier(value, 'feedbackId');
}

function feedbackRow(row: Row): FeedbackRecord {
  if (
    typeof row.feedback_id !== 'string' ||
    typeof row.run_id !== 'string' ||
    typeof row.owner_user_id !== 'string' ||
    typeof row.expected_result !== 'string' ||
    typeof row.created_at !== 'string' ||
    typeof row.updated_at !== 'string'
  ) throw new FeedbackPersistenceError();
  try {
    return {
      feedbackId: feedbackId(row.feedback_id),
      runId: identifier(row.run_id, 'runId'),
      classification: canonicalClassification(row.classification),
      expectedResult: canonicalExpectedResult(row.expected_result),
      note: canonicalNote(row.note),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  } catch (error) {
    if (error instanceof FeedbackPersistenceError) throw error;
    throw new FeedbackPersistenceError();
  }
}

export interface FeedbackRepository {
  list(ownerUserId: string, requestedLimit?: number): Promise<FeedbackListResponse>;
  get(ownerUserId: string, feedbackId: string): Promise<FeedbackRecord | null>;
  create(ownerUserId: string, input: FeedbackCreateRequest): Promise<FeedbackRecord>;
  update(ownerUserId: string, feedbackId: string, input: FeedbackUpdateRequest): Promise<FeedbackRecord>;
}

export class D1FeedbackRepository implements FeedbackRepository {
  readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  private owner(value: unknown): string {
    if (typeof value !== 'string' || !value.trim() || value.length > MAX_CONVERSATION_IDENTITY_LENGTH) throw new FeedbackValidationError('owner identity is invalid');
    return value.trim();
  }

  async list(ownerUserId: string, requestedLimit?: number): Promise<FeedbackListResponse> {
    const owner = this.owner(ownerUserId);
    const rows = await allRowsFeedback(
      this.db,
      `SELECT * FROM run_feedback WHERE owner_user_id = ? ORDER BY created_at DESC, feedback_id DESC LIMIT ?`,
      [owner, limit(requestedLimit)],
    );
    return { contractVersion: CONFIG_CONTRACT_VERSION, feedback: rows.map(feedbackRow) };
  }

  async get(ownerUserId: string, value: string): Promise<FeedbackRecord | null> {
    const owner = this.owner(ownerUserId);
    const idValue = feedbackId(value);
    const row = await firstRowFeedback(this.db, `SELECT * FROM run_feedback WHERE owner_user_id = ? AND feedback_id = ?`, [owner, idValue]);
    return row ? feedbackRow(row) : null;
  }

  async create(ownerUserId: string, input: FeedbackCreateRequest): Promise<FeedbackRecord> {
    const owner = this.owner(ownerUserId);
    const run = identifier(input.runId, 'runId');
    const classification = canonicalClassification(input.classification);
    const expectedResult = canonicalExpectedResult(input.expectedResult);
    const note = canonicalNote(input.note);
    const runRow = await firstRowFeedback(this.db, `SELECT run_id FROM agent_runs WHERE run_id = ? AND owner_user_id = ?`, [run, owner]);
    if (!runRow) throw new FeedbackRunNotFoundError();
    const idValue = generatedId('feedback');
    const timestamp = new Date().toISOString();
    try {
      const result = await prepare(
        this.db,
        `INSERT INTO run_feedback (feedback_id, run_id, owner_user_id, classification, expected_result, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [idValue, run, owner, classification, expectedResult, note, timestamp, timestamp],
      ).run();
      if (d1ChangeCount(result) !== 1) throw new FeedbackPersistenceError();
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      if (isUniqueConstraintFailure(error)) throw new FeedbackConflictError();
      throw new FeedbackPersistenceError();
    }
    const row = await firstRowFeedback(this.db, `SELECT * FROM run_feedback WHERE owner_user_id = ? AND feedback_id = ?`, [owner, idValue]);
    if (!row) throw new FeedbackPersistenceError();
    return feedbackRow(row);
  }

  async update(ownerUserId: string, value: string, input: FeedbackUpdateRequest): Promise<FeedbackRecord> {
    const owner = this.owner(ownerUserId);
    const idValue = feedbackId(value);
    const existingRow = await firstRowFeedback(this.db, `SELECT * FROM run_feedback WHERE owner_user_id = ? AND feedback_id = ?`, [owner, idValue]);
    if (!existingRow) throw new FeedbackNotFoundError();
    const existing = feedbackRow(existingRow);
    const classification = input.classification === undefined ? existing.classification : canonicalClassification(input.classification);
    const expectedResult = input.expectedResult === undefined ? existing.expectedResult : canonicalExpectedResult(input.expectedResult);
    const note = input.note === undefined ? existing.note : canonicalNote(input.note);
    const timestamp = new Date().toISOString();
    try {
      const result = await prepare(
        this.db,
        `UPDATE run_feedback SET classification = ?, expected_result = ?, note = ?, updated_at = ? WHERE owner_user_id = ? AND feedback_id = ?`,
        [classification, expectedResult, note, timestamp, owner, idValue],
      ).run();
      if (d1ChangeCount(result) !== 1) throw new FeedbackNotFoundError();
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new FeedbackPersistenceError();
    }
    const row = await firstRowFeedback(this.db, `SELECT * FROM run_feedback WHERE owner_user_id = ? AND feedback_id = ?`, [owner, idValue]);
    if (!row) throw new FeedbackPersistenceError();
    return feedbackRow(row);
  }
}

async function firstRowFeedback(db: D1Db, sql: string, bindings: unknown[]): Promise<Row | null> {
  try {
    const row = await prepare(db, sql, bindings).first<Row>();
    return row ?? null;
  } catch {
    throw new FeedbackPersistenceError();
  }
}

async function allRowsFeedback(db: D1Db, sql: string, bindings: unknown[]): Promise<Row[]> {
  try {
    const result = await prepare(db, sql, bindings).all<Row>();
    if ((result as { success?: boolean }).success === false || !Array.isArray(result.results)) throw new Error('D1 read failed');
    return result.results;
  } catch {
    throw new FeedbackPersistenceError();
  }
}

export type { ConfigDraft, ConfigDraftContent, ConfigSnapshot };
