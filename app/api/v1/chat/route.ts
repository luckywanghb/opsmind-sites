import {
  errorInfo,
  errorResponse,
  logApiFailure,
  newRequestId,
  newRunId,
  newThreadId,
  parseChatInput,
  successResponse,
} from '@/lib/server/api';
import { requireOwner } from '@/lib/server/auth';
import { resolveActiveSnapshotOrFallback } from '@/lib/server/config/active-snapshot';
import { buildSiteRuntime, executeChat } from '@/lib/server/runtime';
import { siteEnvironment, siteRepositories } from '@/lib/server/site-bindings';
import { noStore } from '../_response';

export const runtime = 'edge';

function wantsEventStream(request: Request): boolean {
  return (request.headers.get('accept') ?? '').includes('text/event-stream');
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const owner = requireOwner(request);
    const input = await parseChatInput(request);
    const threadId = input.threadId ?? newThreadId();
    const environment = siteEnvironment();
    const repositories = siteRepositories();
    const configuration = repositories.config
      ? await resolveActiveSnapshotOrFallback(repositories.config, owner.userId, requestId)
      : undefined;
    const runId = input.runId ?? newRunId();
    if (!wantsEventStream(request)) {
      const result = await executeChat(
        buildSiteRuntime(environment, repositories, configuration, { ownerUserId: owner.userId }),
        owner,
        input,
        requestId,
        runId,
        threadId,
      );
      return noStore(successResponse(result, requestId));
    }
    // Stream node-level progress as Server-Sent Events so the chat UI can show
    // which step the run is on while the model works.  The final `result`
    // event carries the exact payload of the non-streaming response; an
    // `error` event carries the normalized error body.
    const encoder = new TextEncoder();
    // Some edge proxies hold very small SSE chunks until the response closes.
    // A comment frame is ignored by the client parser but makes each event
    // large enough to flush through those buffering thresholds immediately.
    const flushPadding = `: ${' '.repeat(2048)}\n\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(
              `event: ${event}\ndata: ${JSON.stringify(data)}\n\n${flushPadding}`,
            ),
          );
        };
        // Do not return the execution promise from `start`. Hosted runtimes may
        // wait for that promise to settle before exposing queued chunks, which
        // collapses all progress updates into the final response.
        void (async () => {
          try {
            const result = await executeChat(
              buildSiteRuntime(environment, repositories, configuration, { ownerUserId: owner.userId }),
              owner,
              input,
              requestId,
              runId,
              threadId,
              { onProgress: (event) => send('progress', event) },
            );
            send('result', result);
          } catch (error) {
            const info = errorInfo(error, requestId);
            logApiFailure(requestId, error, info.status);
            send('error', info.body);
          } finally {
            controller.close();
          }
        })();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        'content-encoding': 'identity',
        'x-accel-buffering': 'no',
        'x-request-id': requestId,
      },
    });
  } catch (error) {
    return noStore(errorResponse(error, requestId));
  }
}
