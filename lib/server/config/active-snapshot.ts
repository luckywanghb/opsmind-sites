import type { ConfigSnapshot } from '@/lib/config/contracts';

import { builtinSnapshot } from './defaults';
import type { ConfigRepository } from './repository';

/**
 * Load the owner's active configuration snapshot for a chat request.
 *
 * A stored snapshot that fails to load — for example one written by a
 * different build whose validation rules diverged, or a transient D1 read
 * failure — must not take down every new conversation. Degrade to the
 * builtin snapshot, emit a sanitized, request-correlated log record so the
 * deployment side can trace the original failure, and let the configuration
 * UI surface the underlying storage problem.
 */
export async function resolveActiveSnapshotOrFallback(
  config: ConfigRepository,
  userId: string,
  requestId: string,
): Promise<ConfigSnapshot> {
  try {
    return await config.getActiveSnapshot(userId);
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    console.warn(JSON.stringify({
      opsmind_event: 'config_snapshot_fallback',
      request_id: requestId,
      code: typeof code === 'string' ? code : 'INTERNAL_SERVER_ERROR',
    }));
    return builtinSnapshot();
  }
}
