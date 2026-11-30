import { isRecord } from '@/lib/agent/types';
import {
  ApiError,
  errorResponse,
  newRequestId,
  parsePathId,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { SimulatedWorkOrderTransitionError } from '@/lib/server/persistence/work-orders';
import { publicSimulatedWorkOrder } from '@/lib/server/projections';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../../_response';

export const runtime = 'edge';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ workOrderId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const workOrderId = parsePathId((await context.params).workOrderId, 'work_order_id');
    const payload: unknown = await request.json().catch(() => {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求格式无法识别。');
    });
    if (!isRecord(payload)) {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求必须是 JSON 对象。');
    }
    if (Object.keys(payload).some((key) => key !== 'status')) {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求包含不支持的字段。');
    }
    const nextStatus = payload.status;
    if (nextStatus !== 'IN_PROGRESS' && nextStatus !== 'PENDING_ACCEPTANCE' && nextStatus !== 'CLOSED') {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', 'status 无效。');
    }

    const { workOrders } = siteRepositories();
    if (!workOrders) {
      throw new ApiError(503, 'WORK_ORDER_PERSISTENCE_UNAVAILABLE', 'OpsMind 工单存储暂不可用。');
    }
    const workOrder = await workOrders.transitionStatus({ ownerUserId: owner.userId, workOrderId, nextStatus });
    if (!workOrder) throw new ApiError(404, 'WORK_ORDER_NOT_FOUND', '模拟工单不存在。');
    return noStore(successResponse({ work_order: publicSimulatedWorkOrder(workOrder) }, requestId));
  } catch (error) {
    if (error instanceof SimulatedWorkOrderTransitionError) {
      return noStore(errorResponse(new ApiError(409, error.code, '当前模拟工单状态无法执行此流转。'), requestId));
    }
    return noStore(errorResponse(error, requestId));
  }
}
