/**
 * M12B-01: regression runner configuration injection.
 *
 * Covers:
 * - default (no configuration) keeps the 1.2a builtin behavior and identity;
 * - an injected snapshot drives the ToolRegistry knowledge documents, the
 *   recorded config identity and the route model labels;
 * - the CLI rejects an invalid --config snapshot file with an actionable
 *   setup error (exit code 2).
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';

import type { D1Database } from '@cloudflare/workers-types';

import {
  runRegressionSuite,
  type EvalSuite,
  type SelftestScript,
} from '../../lib/eval/runner';
import type { ConfigSnapshot } from '../../lib/config/contracts';
import { BUILTIN_CONFIG_VERSION_ID, builtinSnapshot, canonicalSnapshot } from '../../lib/server/config';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Loopback-free D1 harness backed by node:sqlite. The sandbox used for this
 * task forbids loopback listeners (miniflare fails with listen EPERM), and
 * the assertions here target configuration injection, not D1 engine behavior.
 * The real miniflare path stays authoritative: tests/regression/selftest-e2e
 * keeps exercising it and must be re-run with privileges by the parent task.
 *
 * Only the D1 surface used by the repositories is implemented:
 * prepare().bind() + run()/all()/first(), and batch() (executed inside one
 * SQLite transaction, matching D1's atomic batch semantics).
 */
type Binding = string | number | bigint | null;

interface ShimStatement {
  bind(...bindings: unknown[]): ShimStatement;
  run(): Promise<{ success: true; meta: { changes: number | bigint } }>;
  all<T>(): Promise<{ success: true; results: T[] }>;
  first<T>(): Promise<T | null>;
}

function coerceBinding(value: unknown): Binding {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'string') return value;
  throw new Error(`d1 shim received an unsupported binding type: ${typeof value}`);
}

function shimStatement(db: DatabaseSync, sql: string, bindings: unknown[]): ShimStatement {
  const args = () => bindings.map(coerceBinding);
  return {
    bind: (...next: unknown[]) => shimStatement(db, sql, next),
    run: async () => {
      const result = db.prepare(sql).run(...args());
      return { success: true, meta: { changes: result.changes } };
    },
    all: async <T>() => ({ success: true as const, results: db.prepare(sql).all(...args()) as T[] }),
    first: async <T>() => ((db.prepare(sql).get(...args()) as T | undefined) ?? null),
  };
}

async function withD1<T>(fn: (db: D1Database) => Promise<T>): Promise<T> {
  const db = new DatabaseSync(':memory:');
  try {
    const migration = await readFile('drizzle/0000_many_cloak.sql', 'utf8');
    for (const statement of migration
      .split('--> statement-breakpoint')
      .map((item) => item.trim())
      .filter(Boolean)) {
      db.exec(statement);
    }
    const shim = {
      prepare: (sql: string) => shimStatement(db, sql, []),
      batch: async (statements: ShimStatement[]) => {
        db.exec('BEGIN');
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          db.exec('COMMIT');
          return results;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    };
    return await fn(shim as unknown as D1Database);
  } finally {
    db.close();
  }
}

const MARKER_DOCUMENT_ID = 'KINJ-MARKER-01';

/** A suite whose only case searches knowledge for a token sequence that only
 * exists in the injected marker document. */
function markerSuite(): EvalSuite {
  return {
    schema_version: 1,
    suite_id: 'opsmind-regression',
    suite_version: 'config-injection-0.1',
    cases: [
      {
        case_id: 'CI-01',
        title: '注入知识文档可被检索',
        turns: [{ message: '独角鲸标记巡检规程是什么？' }],
        assertions: [
          { assertion_id: 'intent', type: 'intent_in', expected: ['SYSTEM_OPERATION'], blocking: true },
          { assertion_id: 'tool', type: 'required_tool_used', expected: ['knowledge_search'], blocking: true },
          {
            assertion_id: 'result',
            type: 'evidence_field_equals',
            expected: { source: 'knowledge_search', field: 'result_status', value: 'found' },
            blocking: true,
          },
          {
            assertion_id: 'document',
            type: 'evidence_field_equals',
            expected: { source: 'knowledge_search', field: 'document_id', value: MARKER_DOCUMENT_ID },
            blocking: true,
          },
        ],
      },
    ],
  };
}

function markerScript(options: { expectFound: boolean }): SelftestScript {
  return {
    'CI-01': [
      [
        {
          primary_intent: 'SYSTEM_OPERATION',
          request_type: 'HOW_TO',
          symptom: null,
          entities: {},
          risk_signal: 'NONE',
          uncertainty: null,
        },
        { action: 'SEARCH', goal: '检索独角鲸标记巡检规程', rationale: 'config-injection scripted decision' },
        {
          selected_tool: 'knowledge_search',
          arguments: { query: '独角鲸标记巡检规程' },
          expected_resolution: '读取注入的知识文档',
        },
        {
          evidence_sufficient: true,
          summary: 'config-injection scripted review',
          confirmed_facts: [],
          unresolved_questions: [],
          recommended_action: 'REPLY',
        },
        { action: 'REPLY', goal: '返回知识来源字段', rationale: 'config-injection scripted decision' },
        {
          terminal_mode: 'REPLY',
          presentation_intent: 'FACTS',
          // A not_found payload carries only result_status; referencing
          // document_id there would fail structured-output validation for a
          // reason unrelated to injection, so the default-run script keeps
          // its evidence references to fields that always exist.
          evidence_references: options.expectFound
            ? [
                { evidence_id: 'E1', path: 'result_status' },
                { evidence_id: 'E1', path: 'document_id' },
                { evidence_id: 'E1', path: 'title' },
              ]
            : [{ evidence_id: 'E1', path: 'result_status' }],
          limitation: 'NONE',
          clarification_target: 'GENERIC',
        },
      ],
    ],
  };
}

/** Canonicalizes an injected snapshot through the same validator the CLI uses. */
function injectedSnapshot(): ConfigSnapshot {
  const base = builtinSnapshot();
  return canonicalSnapshot(
    JSON.parse(
      JSON.stringify({
        ...base,
        snapshotId: 'snap-injection-01',
        versionId: 'ver-injection-01',
        knowledgeDocuments: [
          {
            documentId: MARKER_DOCUMENT_ID,
            title: '独角鲸标记巡检规程',
            systemId: 'EquipFlow',
            documentType: 'SOP',
            version: '9.9',
            updatedAt: '2026-09-10',
            status: 'ACTIVE',
            content:
              '# 独角鲸标记巡检规程\n\n独角鲸标记巡检仅用于配置注入回归：巡检员按标记清单逐项核对独角鲸标记。\n\n## 步骤\n\n进入巡检台账，选择独角鲸标记巡检模板，逐项确认后提交。',
          },
        ],
        routes: {
          CHEAP: { profile: 'CHEAP', provider: 'deepseek', model: 'deepseek-v4-flash' },
          STRONG: { profile: 'STRONG', provider: 'deepseek', model: 'deepseek-v4-flash' },
          FALLBACK: { profile: 'FALLBACK', provider: 'deepseek', model: 'deepseek-v4-flash' },
        },
      }),
    ),
  );
}

function runMarkerSuite(configuration?: ConfigSnapshot) {
  return runRegressionSuite({
    suite: markerSuite(),
    mode: 'selftest',
    script: markerScript({ expectFound: Boolean(configuration) }),
    withDatabase: withD1,
    idPrefix: 'eval-config-injection',
    configuration,
  });
}

void test('default run keeps the 1.2a builtin behavior and config identity', async () => {
  const result = await runMarkerSuite();
  const item = result.cases[0];
  // The marker document is not part of the builtin knowledge snapshot, so the
  // case fails honestly instead of silently passing.
  assert.equal(item.passed, false);
  assert.equal(item.error, null);
  assert.equal(item.configIdentity.configuration_version_id, BUILTIN_CONFIG_VERSION_ID);
  assert.equal(item.configIdentity.configuration_snapshot_id, BUILTIN_CONFIG_VERSION_ID);
  // Without configuration the route labels keep the 1.2a fallback value.
  assert.equal(item.configIdentity.cheap_profile, 'deepseek');
  assert.equal(item.configIdentity.strong_profile, 'deepseek');
});

void test('injected snapshot drives knowledge documents, identity and route labels', async () => {
  const snapshot = injectedSnapshot();
  const result = await runMarkerSuite(snapshot);
  const item = result.cases[0];
  assert.equal(item.error, null);
  assert.equal(item.passed, true);
  // The injected marker document is visible to the knowledge tool.
  const documentOutcome = item.evaluation.blocking.find(
    (outcome) => outcome.type === 'evidence_field_equals' && outcome.assertionId === 'document',
  );
  assert.ok(documentOutcome);
  assert.equal(documentOutcome.passed, true);
  // The run records the injected snapshot identity automatically.
  assert.equal(item.configIdentity.configuration_snapshot_id, snapshot.snapshotId);
  assert.equal(item.configIdentity.configuration_version_id, snapshot.versionId);
  // Route model names come from configuration.routes as identity labels.
  assert.equal(item.configIdentity.cheap_profile, 'deepseek-v4-flash');
  assert.equal(item.configIdentity.strong_profile, 'deepseek-v4-flash');
  assert.equal(item.configIdentity.fallback_profile, 'deepseek-v4-flash');
  // The actual provider call chain stays the scripted mock (no usage reported).
  assert.equal(item.usage, null);
});

void test('CLI rejects an invalid --config snapshot with an actionable setup error', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'opsmind-config-injection-'));
  try {
    const notJson = path.join(dir, 'not-json.json');
    await writeFile(notJson, '{ this is not json');
    const notSnapshot = path.join(dir, 'not-snapshot.json');
    await writeFile(notSnapshot, JSON.stringify({ hello: 'world' }));

    for (const file of [notJson, notSnapshot]) {
      let code = 0;
      let stderr = '';
      try {
        await execFileAsync(
          process.execPath,
          [
            '--import',
            'tsx',
            path.join(repoRoot, 'scripts/regression/run.ts'),
            '--suite',
            path.join(repoRoot, 'scripts/regression/fixtures/selftest-suite.json'),
            '--mode',
            'selftest',
            '--script',
            path.join(repoRoot, 'scripts/regression/fixtures/selftest-script.json'),
            '--config',
            file,
            '--out',
            path.join(dir, 'out'),
          ],
          { cwd: repoRoot },
        );
      } catch (error) {
        code = (error as { code?: number }).code ?? -1;
        stderr = String((error as { stderr?: string }).stderr ?? '');
      }
      assert.equal(code, 2, `CLI must exit 2 for ${file}`);
      assert.match(stderr, /invalid configuration snapshot/, 'error must name the config file problem');
      assert.match(stderr, new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'error must identify the file path');
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
