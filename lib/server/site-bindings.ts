import { env } from 'cloudflare:workers';
import type { D1Database } from '@cloudflare/workers-types';

import { ApiError } from './api';
import { D1ConversationRepository } from './persistence/conversations';
import { D1RunRepository } from './persistence/runs';
import { D1SimulatedWorkOrderRepository } from './persistence/work-orders';
import { D1ConfigRepository, D1FeedbackRepository } from './config';
import type { SiteEnvironment, SiteRepositories } from './runtime';

/**
 * Resolve the platform bindings at request time.  Keeping this lookup out of
 * module initialization makes local route imports deterministic and avoids
 * treating an absent binding as a successfully configured application.
 */
export function siteRepositories(): SiteRepositories {
  const database = (env as unknown as { DB?: D1Database }).DB;
  if (!database) {
    throw new ApiError(503, 'RUN_PERSISTENCE_UNAVAILABLE', 'OpsMind 数据存储暂不可用。');
  }
  return {
    conversations: new D1ConversationRepository(database),
    runs: new D1RunRepository(database),
    workOrders: new D1SimulatedWorkOrderRepository(database),
    config: new D1ConfigRepository(database),
    feedback: new D1FeedbackRepository(database),
  };
}

export function siteEnvironment(): SiteEnvironment {
  return env as unknown as SiteEnvironment;
}
