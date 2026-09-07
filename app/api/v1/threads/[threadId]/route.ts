import {
  errorResponse,
  newRequestId,
  parsePathId,
  notFoundResponse,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { publicThreadDetail } from '@/lib/server/projections';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../../_response';

export const runtime = 'edge';

export async function GET(
  request: Request,
  context: { params: Promise<{ threadId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const { threadId } = await context.params;
    const detail = await siteRepositories().conversations.getThread({
      threadId: parsePathId(threadId, 'thread_id'),
      userId: owner.userId,
    });
    if (!detail)
      return noStore(notFoundResponse(requestId, 'CONVERSATION_NOT_FOUND'));
    return noStore(successResponse(publicThreadDetail(detail), requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
