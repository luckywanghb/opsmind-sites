import {
  errorResponse,
  newRequestId,
  newRunId,
  newThreadId,
  successResponse,
  type ChatInput,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { siteEnvironment, siteRepositories } from '@/lib/server/site-bindings';
import { buildSiteRuntime, executeChat } from '@/lib/server/runtime';
import { ApiError } from '@/lib/server/api';
import { ConfigVersionNotFoundError } from '@/lib/server/config';
import { parseConfigPreviewRequest } from '@/lib/server/config/api';
import { CONFIG_CONTRACT_VERSION, type ConfigSnapshot } from '@/lib/config/contracts';
import { noStore } from '../../_response';

export const runtime = 'edge';

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const input = await parseConfigPreviewRequest(request);
    const repositories = siteRepositories();
    const config = repositories.config;
    if (!config) throw new ApiError(503, 'CONFIG_PERSISTENCE_UNAVAILABLE', 'OpsMind 配置存储暂不可用。');
    let snapshot: ConfigSnapshot;
    let draftRevision: number | null = null;
    if (input.versionId !== undefined) {
      const version = await config.getVersionEntry(owner.userId, input.versionId);
      if (!version) throw new ConfigVersionNotFoundError();
      snapshot = version.snapshot;
      draftRevision = version.preview ? version.draftRevision : null;
    } else {
      const resolved = await config.resolvePreview(owner.userId, input.draftRevision);
      snapshot = resolved.snapshot;
      draftRevision = resolved.draftRevision;
    }
    const threadId = newThreadId();
    const runId = newRunId();
    const chatInput: ChatInput = {
      message: input.message,
      threadId,
      runId,
      sourceContext: (input.sourceContext ?? {}) as ChatInput['sourceContext'],
    };
    const result = await executeChat(
      buildSiteRuntime(siteEnvironment(), repositories, snapshot, { preview: true, draftRevision }),
      owner,
      chatInput,
      requestId,
      runId,
      threadId,
    );
    return noStore(successResponse({
      contractVersion: CONFIG_CONTRACT_VERSION,
      preview: true,
      runId,
      threadId,
      configuration: {
        snapshotId: snapshot.snapshotId,
        versionId: snapshot.versionId,
        draftRevision,
      },
      result,
    }, requestId));
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
