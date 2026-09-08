import {
  errorResponse,
  newRequestId,
  parseLimit,
  successResponse,
} from '@/lib/server/api';
import { CONFIG_CONTRACT_VERSION } from '@/lib/config/contracts';
import { requireOwner } from '@/lib/server/auth';
import { siteRepositories } from '@/lib/server/site-bindings';
import { ApiError } from '@/lib/server/api';
import { parseFeedbackCreateRequest } from '@/lib/server/config/api';
import { noStore } from '../_response';

export const runtime = 'edge';

function repository() {
  const feedback = siteRepositories().feedback;
  if (!feedback) throw new ApiError(503, 'FEEDBACK_PERSISTENCE_UNAVAILABLE', 'OpsMind 反馈存储暂不可用。');
  return feedback;
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const result = await repository().list(owner.userId, parseLimit(request));
    return noStore(successResponse(result, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const input = await parseFeedbackCreateRequest(request);
    const feedback = await repository().create(owner.userId, input);
    return noStore(successResponse({ contractVersion: CONFIG_CONTRACT_VERSION, feedback }, requestId, 201));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
