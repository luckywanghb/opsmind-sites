import {
  errorResponse,
  newRequestId,
  parsePathId,
  notFoundResponse,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { publicSimulatedWorkOrder, publicThreadDetail } from '@/lib/server/projections';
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
    const threadId = parsePathId((await context.params).threadId, 'thread_id');
    const { conversations, workOrders } = siteRepositories();
    const detail = await conversations.getThread({
      threadId,
      userId: owner.userId,
    });
    if (!detail)
      return noStore(notFoundResponse(requestId, 'CONVERSATION_NOT_FOUND'));
    const workOrder = await workOrders?.getByThreadId({ ownerUserId: owner.userId, threadId });
    return noStore(successResponse({
      ...publicThreadDetail(detail),
      work_order: workOrder ? publicSimulatedWorkOrder(workOrder) : null,
    }, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
