# MVP1 API implementation

The Sites API is implemented under `app/api/v1/` and runs in the Vinext edge
runtime. The health route is process level: it returns
`{"status":"ok","service":"opsmind"}` without reading the model provider or
D1. All API responses include `X-Request-ID`; private JSON responses also use
`Cache-Control: no-store`.

## Routes

| Method and route | Behavior |
| --- | --- |
| `GET /api/v1/health` | Process health only; no sign-in required. |
| `POST /api/v1/chat` | Resolves the owner, validates the strict snake_case request, builds the request-scoped production runtime from `cloudflare:workers`, and executes a fresh bounded run. |
| `GET /api/v1/threads?limit=50` | Returns newest-first owner-scoped thread summaries. `limit` is 1–100, default 50. |
| `GET /api/v1/threads/{thread_id}` | Returns an owner-scoped thread, contiguous ordered turns, and the safe typed checkpoint. |
| `GET /api/v1/runs?limit=50` | Returns newest-first owner-scoped run summaries. `limit` is 1–100, default 50. |
| `GET /api/v1/runs/{run_id}` | Returns the safe persisted run projection, including typed understanding, decision, trace, evidence, terminal state, timing, and runtime metadata. |

Private routes call `requireOwner(request)` before resolving repositories or
invoking the runtime. Repositories receive the resolved owner ID in every
lookup, so a foreign thread or run has the same sanitized not-found outcome as
an unknown ID. `source_context.user_id` is not used as authority; the runtime
rewrites the effective owner before persistence.

The chat request accepts only `message`, `thread_id`, and `source_context`.
Messages are bounded to 8,000 characters and reject blank or format-control-only
input. Unknown fields, malformed IDs, invalid limits, non-finite JSON, and
non-object source context return `REQUEST_VALIDATION_FAILED` without creating a
run. Missing provider configuration and provider/structured-output failures are
returned as sanitized model errors; no mock provider is composed into the
production route.

The list routes return JSON arrays to match the original API contract. Detail
and chat projections use snake_case field names consumed by `lib/ui-api.ts`.
They do not include prompts, chain-of-thought, raw provider/tool payloads,
credentials, arbitrary client context, or private source paths.

## Error boundary

Errors are normalized by `lib/server/api.ts` into the common envelope:

```json
{
  "error": {
    "code": "STABLE_CODE",
    "message": "sanitized message",
    "request_id": "request-id",
    "run_id": "optional-run-id"
  }
}
```

The route handlers catch normalized failures and preserve `run_id` only when a
run was safely started. The runtime persists a failed run before returning a
post-start model failure. An invalid request and an initial persistence failure
do not claim a successful run.

## Verification

Pure API boundary and projection tests can run locally without credentials or
a D1 binding:

```text
node --import tsx --test tests/api/*.test.ts tests/parity/*.test.ts
npm run build
```

These checks cover request validation, limits, error sanitization, health
behavior, snake_case projections, and leakage-resistant fields. They do not
claim a real Cloudflare Worker invocation, real DeepSeek request, D1 migration,
or deployed Site pass. Those checks remain release-gate evidence and must be
run against the built Worker with the configured Site bindings.
