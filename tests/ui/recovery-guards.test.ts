import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isCurrentConversationView,
  selectLatestRunId,
  type UiThreadSummary,
  type UiTurn,
} from '../../lib/ui-api';

function turn(sequence: number, role: UiTurn['role'], runId: string): UiTurn {
  return {
    turnId: `turn-${sequence}`,
    threadId: 'thread-history',
    sequence,
    role,
    content: `content-${sequence}`,
    requestId: `request-${sequence}`,
    runId,
    createdAt: new Date(sequence * 1000).toISOString(),
  };
}

function thread(
  latestRunId: string | null,
): Pick<UiThreadSummary, 'latestRunId'> {
  return { latestRunId };
}

void test('history restoration keeps the persisted latest failed USER run selectable', () => {
  const turns = [turn(1, 'user', 'run-failed')];

  assert.equal(selectLatestRunId(thread('run-failed'), turns), 'run-failed');
});

void test('restoration fallback uses the newest persisted turn regardless of role', () => {
  const turns = [
    turn(1, 'user', 'run-old'),
    turn(2, 'assistant', 'run-old'),
    turn(3, 'user', 'run-latest-failed'),
  ];

  assert.equal(selectLatestRunId(thread(null), turns), 'run-latest-failed');
});

void test('a user-only closed run remains selectable without inferring failure', () => {
  const turns = [turn(1, 'user', 'run-closed')];

  assert.equal(selectLatestRunId(thread(null), turns), 'run-closed');
});

void test('delayed recovery is invalid after navigation or reopening a thread', () => {
  const recoveryView = { generation: 7, threadId: 'thread-failed' };

  assert.equal(
    isCurrentConversationView(recoveryView, {
      generation: 7,
      threadId: 'thread-failed',
    }),
    true,
  );
  assert.equal(
    isCurrentConversationView(recoveryView, {
      generation: 8,
      threadId: 'thread-failed',
    }),
    false,
  );
  assert.equal(
    isCurrentConversationView(recoveryView, {
      generation: 8,
      threadId: 'thread-other',
    }),
    false,
  );
  assert.equal(
    isCurrentConversationView(recoveryView, {
      generation: 8,
      threadId: null,
    }),
    false,
  );
});
