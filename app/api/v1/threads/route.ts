import {
  errorResponse,
  newRequestId,
  parseLimit,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { publicThread } from '@/lib/server/projections';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../_response';

export const runtime = 'edge';

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const threads = await siteRepositories().conversations.listThreads({
      userId: owner.userId,
      limit: parseLimit(request),
    });
    return noStore(successResponse(threads.map(publicThread), requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
