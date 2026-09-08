import {
  errorResponse,
  newRequestId,
  successResponse,
} from '@/lib/server/api';
import { CONFIG_CONTRACT_VERSION } from '@/lib/config/contracts';
import { requireOwner } from '@/lib/server/auth';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../_response';
import {
  parseConfigActionRequest,
  parseConfigDraftWriteRequest,
} from '@/lib/server/config/api';
import { ApiError } from '@/lib/server/api';

export const runtime = 'edge';

function repository() {
  const config = siteRepositories().config;
  if (!config) throw new ApiError(503, 'CONFIG_PERSISTENCE_UNAVAILABLE', 'OpsMind 配置存储暂不可用。');
  return config;
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const result = await repository().read(owner.userId);
    return noStore(successResponse(result, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}

export async function PUT(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const input = await parseConfigDraftWriteRequest(request);
    const draft = await repository().saveDraft(owner.userId, input);
    return noStore(successResponse({ contractVersion: CONFIG_CONTRACT_VERSION, draft }, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const input = await parseConfigActionRequest(request);
    const config = repository();
    const result = input.action === 'publish'
      ? await config.publish(owner.userId, input.expectedRevision)
      : await config.restore(owner.userId, input.expectedRevision, input.versionId as string);
    return noStore(successResponse(result, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
