import {
  ApiError,
  errorResponse,
  newRequestId,
  parsePathId,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { publicHandoff } from '@/lib/server/projections';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../../../_response';

export const runtime = 'edge';

const MAX_SUPPLEMENT_FIELD_LENGTH = 1_000;
const ALLOWED_FIELDS = new Set([
  'impact_scope',
  'contact',
  'expected_by',
  'notes',
]);

function supplementField(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', `${field} 必须是字符串或 null。`);
  }
  if (value.length > MAX_SUPPLEMENT_FIELD_LENGTH) {
    throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', `${field} 超过长度限制。`);
  }
  return value.trim() ? value.trim() : null;
}

/**
 * MVP2.1 用户补充修订交接材料。只允许更新用户补充字段（影响范围/联系
 * 方式/期望时限/备注）；系统生成摘要只读，用户修改不会升级为系统证据。
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ threadId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const { threadId } = await context.params;
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求格式无法识别。');
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求必须是 JSON 对象。');
    }
    const record = payload as Record<string, unknown>;
    if (Object.keys(record).some((key) => !ALLOWED_FIELDS.has(key))) {
      throw new ApiError(422, 'REQUEST_VALIDATION_FAILED', '请求包含不支持的字段。');
    }
    const conversations = siteRepositories().conversations;
    if (!conversations.updateHandoffSupplement) {
      throw new ApiError(500, 'HANDOFF_UPDATE_UNAVAILABLE', '当前运行环境不支持修订交接材料。');
    }
    const document = await conversations.updateHandoffSupplement({
      threadId: parsePathId(threadId, 'thread_id'),
      userId: owner.userId,
      fields: {
        impactScope: supplementField(record.impact_scope, 'impact_scope'),
        contact: supplementField(record.contact, 'contact'),
        expectedBy: supplementField(record.expected_by, 'expected_by'),
        notes: supplementField(record.notes, 'notes'),
      },
    });
    return noStore(successResponse({ handoff: publicHandoff(document) }, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
