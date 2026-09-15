import assert from 'node:assert/strict';
import test from 'node:test';

import type { ConfigSnapshot } from '../../lib/config/contracts';
import { builtinSnapshot } from '../../lib/server/config/defaults';
import { resolveActiveSnapshotOrFallback } from '../../lib/server/config/active-snapshot';
import type { ConfigRepository } from '../../lib/server/config';

function configRepositoryWith(snapshot: ConfigSnapshot | Error): ConfigRepository {
  return {
    getActiveSnapshot: async () => {
      if (snapshot instanceof Error) throw snapshot;
      return snapshot;
    },
  } as unknown as ConfigRepository;
}

void test('returns the stored active snapshot when it loads cleanly', async () => {
  const stored = builtinSnapshot();
  const resolved = await resolveActiveSnapshotOrFallback(
    configRepositoryWith(stored),
    'owner-test',
    'request-test',
  );
  assert.equal(resolved, stored);
});

void test('degrades to the builtin snapshot when the stored snapshot fails to load', async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (line: unknown) => {
    warnings.push(String(line));
  };
  try {
    const resolved = await resolveActiveSnapshotOrFallback(
      configRepositoryWith(new Error('stored snapshot is unreadable')),
      'owner-test',
      'request-test',
    );
    assert.equal(resolved.versionId, builtinSnapshot().versionId);
    assert.equal(resolved.schemaVersion, builtinSnapshot().schemaVersion);
    assert.equal(warnings.length, 1);
    const record = JSON.parse(warnings[0]) as {
      opsmind_event?: string;
      request_id?: string;
      code?: string;
    };
    assert.equal(record.opsmind_event, 'config_snapshot_fallback');
    assert.equal(record.request_id, 'request-test');
    assert.equal(record.code, 'INTERNAL_SERVER_ERROR');
  } finally {
    console.warn = originalWarn;
  }
});

void test('preserves the original error code in the fallback log record', async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (line: unknown) => {
    warnings.push(String(line));
  };
  try {
    const failure = Object.assign(new Error('storage unavailable'), {
      code: 'CONFIG_PERSISTENCE_UNAVAILABLE',
    });
    await resolveActiveSnapshotOrFallback(
      configRepositoryWith(failure),
      'owner-test',
      'request-test',
    );
    const record = JSON.parse(warnings[0]) as { code?: string };
    assert.equal(record.code, 'CONFIG_PERSISTENCE_UNAVAILABLE');
  } finally {
    console.warn = originalWarn;
  }
});
