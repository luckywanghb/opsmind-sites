import {
  errorResponse,
  newRequestId,
  parsePathId,
  successResponse,
} from '@/lib/server/api';
import { CONFIG_CONTRACT_VERSION } from '@/lib/config/contracts';
import { requireOwner } from '@/lib/server/auth';
import { siteRepositories } from '@/lib/server/site-bindings';
import { ApiError } from '@/lib/server/api';
import { parseFeedbackUpdateRequest } from '@/lib/server/config/api';
import { FeedbackNotFoundError } from '@/lib/server/config';
import { noStore } from '../../_response';

export const runtime = 'edge';

export async function GET(
  request: Request,
  context: { params: Promise<{ feedbackId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const feedback = siteRepositories().feedback;
    if (!feedback) throw new ApiError(503, 'FEEDBACK_PERSISTENCE_UNAVAILABLE', 'OpsMind 反馈存储暂不可用。');
    const { feedbackId } = await context.params;
    const result = await feedback.get(owner.userId, parsePathId(feedbackId, 'feedbackId'));
    if (!result) throw new FeedbackNotFoundError();
    return noStore(successResponse({ contractVersion: CONFIG_CONTRACT_VERSION, feedback: result }, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ feedbackId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const feedback = siteRepositories().feedback;
    if (!feedback) throw new ApiError(503, 'FEEDBACK_PERSISTENCE_UNAVAILABLE', 'OpsMind 反馈存储暂不可用。');
    const { feedbackId } = await context.params;
    const input = await parseFeedbackUpdateRequest(request);
    const result = await feedback.update(owner.userId, parsePathId(feedbackId, 'feedbackId'), input);
    return noStore(successResponse({ contractVersion: CONFIG_CONTRACT_VERSION, feedback: result }, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
