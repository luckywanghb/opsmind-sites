import {
  errorResponse,
  newRequestId,
  parsePathId,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { siteRepositories } from '@/lib/server/site-bindings';
import { ApiError } from '@/lib/server/api';
import { ConfigVersionNotFoundError } from '@/lib/server/config';
import { noStore } from '../../../_response';

export const runtime = 'edge';

export async function GET(
  request: Request,
  context: { params: Promise<{ versionId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const config = siteRepositories().config;
    if (!config) throw new ApiError(503, 'CONFIG_PERSISTENCE_UNAVAILABLE', 'OpsMind 配置存储暂不可用。');
    const { versionId } = await context.params;
    const result = await config.getVersionResponse(owner.userId, parsePathId(versionId, 'versionId'));
    if (!result) throw new ConfigVersionNotFoundError();
    return noStore(successResponse(result, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
