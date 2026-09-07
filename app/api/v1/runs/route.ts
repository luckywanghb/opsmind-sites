import {
  errorResponse,
  newRequestId,
  parseLimit,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { publicRunSummary } from '@/lib/server/projections';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../_response';

export const runtime = 'edge';

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const runs = await siteRepositories().runs.listRuns({
      userId: owner.userId,
      limit: parseLimit(request),
    });
    return noStore(successResponse(runs.map(publicRunSummary), requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
