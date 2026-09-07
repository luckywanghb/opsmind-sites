import {
  errorResponse,
  newRequestId,
  notFoundResponse,
  parsePathId,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { publicRun } from '@/lib/server/projections';
import { siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../../_response';

export const runtime = 'edge';

export async function GET(
  request: Request,
  context: { params: Promise<{ runId: string }> },
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const { runId } = await context.params;
    const run = await siteRepositories().runs.getRun({
      runId: parsePathId(runId, 'run_id'),
      userId: owner.userId,
    });
    if (!run) return noStore(notFoundResponse(requestId, 'RUN_NOT_FOUND'));
    return noStore(successResponse(publicRun(run), requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
