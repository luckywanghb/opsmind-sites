import { isRecord } from '@/lib/agent/types';
import {
  ApiError,
  errorResponse,
  newRequestId,
  notFoundResponse,
  parsePathId,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { publicSimulatedWorkOrder } from '@/lib/server/projections';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../../../_response';

export const runtime = 'edge';

export async function POST(
  request: Request,
  context: { params: Promise<{ threadId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const threadId = parsePathId((await context.params).threadId, 'thread_id');
    const payload: unknown = await request.json().catch(() => {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求格式无法识别。');
    });
    if (!isRecord(payload)) {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求必须是 JSON 对象。');
    }
    if (Object.keys(payload).some((key) => key !== 'client_request_id')) {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求包含不支持的字段。');
    }
    const clientRequestId = payload.client_request_id ?? null;
    if (clientRequestId !== null && (
      typeof clientRequestId !== 'string' || !clientRequestId.trim() || clientRequestId.length > 256
    )) {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'client_request_id 无效。');
    }

    const { conversations, workOrders } = siteRepositories();
    const detail = await conversations.getThread({ userId: owner.userId, threadId });
    if (!detail) return noStore(notFoundResponse(requestId, 'CONVERSATION_NOT_FOUND'));
    const handoff = detail.checkpoint?.handoff;
    if (!handoff) {
      throw new ApiError(409, 'HANDOFF_REQUIRED', '请先生成交接材料。');
    }
    if (!workOrders) {
      throw new ApiError(503, 'WORK_ORDER_PERSISTENCE_UNAVAILABLE', 'OpsMind 工单存储暂不可用。');
    }
    const { workOrder, created } = await workOrders.createFromHandoff({
      ownerUserId: owner.userId,
      threadId,
      handoff,
      clientRequestId,
    });
    return noStore(successResponse({ work_order: publicSimulatedWorkOrder(workOrder), created }, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
