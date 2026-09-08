import {
  errorResponse,
  newRequestId,
  newRunId,
  newThreadId,
  parseChatInput,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { buildSiteRuntime, executeChat } from '@/lib/server/runtime';
import { siteEnvironment, siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../_response';

export const runtime = 'edge';

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const input = await parseChatInput(request);
    const threadId = input.threadId ?? newThreadId();
    const environment = siteEnvironment();
    const repositories = siteRepositories();
    const configuration = repositories.config
      ? await repositories.config.getActiveSnapshot(owner.userId)
      : undefined;
    const result = await executeChat(
      buildSiteRuntime(environment, repositories, configuration),
      owner,
      input,
      requestId,
      newRunId(),
      threadId,
    );
    return noStore(successResponse(result, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
