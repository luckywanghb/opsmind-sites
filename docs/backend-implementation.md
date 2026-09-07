# MVP1 backend implementation

Status: implementation complete for the assigned backend scope. Independent
Node/D1 and full-service Worker HTTP verification passed at the product freeze;
real-provider, built Vinext route, hosted-auth and deployment verification remain
release gates.

The implementation records the requested developer dispatch as
`gpt-5.6-luna` with `max` reasoning. No runtime attestation is claimed here;
the actual model identity is unavailable to this task. The independent Worker
HTTP cases exercised `executeChat`, the LangGraph graph, the four tools and D1
repositories in isolated Miniflare with a test-only structured provider. The
separate minimal LangGraph probe remains documented in
`docs/worker-probe-result.md`.

## Runtime boundary

`lib/agent/graph.ts` keeps the accepted named topology:

```text
understand_request → decide_action
SEARCH → select_tool → execute_tool → review_tool_result → decide_action
ASK_USER → generate_clarification
REPLY → generate_response
TRANSFER_HUMAN / runtime_limit → generate_handoff
END_CONVERSATION → close_conversation
```

The graph is built per run with a copied tool registry. It enforces the
accepted limits of eight decision rounds, twelve tool calls, two retries and
30 second tool execution timeouts. LangGraph receives an explicit recursion
limit of 64, leaving bounded room for the node triplets without replacing the
business limits.

`lib/agent/model.ts` sends each typed node task to the server-side DeepSeek
Responses API. Structured output is parsed against task-specific schemas.
Missing configuration, provider failures and invalid structured output surface
as sanitized model errors. Production composition never installs the test
mock provider.

`lib/agent/tools.ts` contains the four accepted read-only capabilities:
`work_order_query`, `permission_query`, `incident_query`, and
`knowledge_search`. Fixtures and the bounded lexical K001–K004 corpus are
kept in the registry. `lib/agent/grounding.ts` allocates stable per-run
evidence IDs, revalidates typed payloads, checks metadata status consistency,
rejects stale/forged paths, and renders deterministic source-qualified text.

## Request and persistence boundary

`lib/server/auth.ts` requires both trusted platform headers
`oai-authenticated-user-id` and `oai-authenticated-user-email`. Client
`user_id` values are ignored. `lib/server/runtime.ts` composes the owner
identity, restores only the typed checkpoint and six recent turns, and restores
an omitted site scope from the owner-scoped checkpoint.

Each chat request creates a new request, run and (when needed) thread ID. The
authoritative write order is:

```text
Run STARTED → conversation claim + USER turn → model graph
→ Run terminal batch → assistant turn + checkpoint + claim release
```

The two terminal writes remain separate guarded D1 batches as accepted by
ADR-008. A failed graph keeps the USER turn, retains known safe trace events,
records a sanitized failure step with the known failed node (starting at
sequence 0 when no prior event exists), and releases the conversation claim. A
successful Run stores lowercase public terminal statuses (`completed`,
`waiting_user`, `transferred`, `closed`, or `decision_ready`) while the
conversation retains its typed internal status. The implementation does not
automatically recover interrupted STARTED claims.

The persistence implementation is in `lib/server/persistence/` and the
migration-managed schema is in `db/` with SQL under `drizzle/`. Child inserts
use the same owner, active-run, revision or lifecycle predicates as their
parent mutation; no runtime schema creation is used.

## HTTP surface

The route surface is:

- `GET /api/v1/health`
- `POST /api/v1/chat`
- `GET /api/v1/threads`
- `GET /api/v1/threads/{thread_id}`
- `GET /api/v1/runs`
- `GET /api/v1/runs/{run_id}`

Chat responses expose typed understanding and decision projections, safe trace
steps, deterministic current-run evidence, grounded reply text and optional
handoff data. Thread and Run reads are owner-scoped and return safe snake-case
projections; private records are represented as the same not-found response for
foreign owners.

## Verification recorded during implementation and independent rerun

- `npx tsc --noEmit`: passed.
- `node --import tsx --test tests/parity/*.test.ts`: 13 passed.
- Manual graph/runtime smoke: successful found work-order run rendered the
  expected evidence fields and persisted `work_order_id`; call order was
  `createStarted`, `beginRun`, `finalizeSucceeded`, `completeRun`.
- Manual model-failure smoke: failed Run used sequence `0`, conversation
  failure released the claim, and the request surfaced
  `MODEL_INVOCATION_FAILED` with HTTP 502.
- `npm run build`: passed and emitted all six API routes plus the app route.
- At product freeze `910ffefa…`, the fresh independent combined suite passed
  55/55: API 7, parity 13, Node composition 15, Worker HTTP 2, runtime failure
  trace 4, storage 10, and UI recovery 4. The final TypeScript check and
  `npm run build` also passed.
- The independent Worker HTTP cases used a test-only provider and an isolated
  Miniflare Worker. They do not prove the built Vinext application route or a
  real DeepSeek response.

No configured DeepSeek query, hosted private-auth flow, saved/deployed Site, or
real deployment query is evidenced here. Parent-observed local HTTP checks are
supplemental and do not establish hosted proof. Interrupted STARTED claims do
not automatically recover in MVP1. P1-012 dirty log files and capability
changes were not copied.
