# MVP1 backend implementation

Status: implementation complete for the assigned backend scope; independent
Worker/D1 and real-provider verification remains a release gate.

The implementation records the requested developer dispatch as
`gpt-5.6-luna` with `max` reasoning. No runtime attestation is claimed here;
the actual model identity is unavailable to this task. The separate LangGraph
Worker probe reported a successful HTTP 200 invocation and is documented in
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
ADR-008. A failed graph keeps the USER turn, finalizes a failed Run with one
safe step beginning at sequence 0, and releases the conversation claim. A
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

## Verification recorded during implementation

- `npx tsc --noEmit`: passed.
- `node --import tsx --test tests/parity/*.test.ts`: 13 passed.
- Manual graph/runtime smoke: successful found work-order run rendered the
  expected evidence fields and persisted `work_order_id`; call order was
  `createStarted`, `beginRun`, `finalizeSucceeded`, `completeRun`.
- Manual model-failure smoke: failed Run used sequence `0`, conversation
  failure released the claim, and the request surfaced
  `MODEL_INVOCATION_FAILED` with HTTP 502.
- `npm run build`: passed and emitted all six API routes plus the app route.

These checks do not claim a configured DeepSeek query, actual D1 execution,
concurrent-request behavior, authentication through the hosted platform, or
deployment. Those checks belong to the fresh independent tester and must be
run against the frozen source state. P1-012 dirty log files and capability
changes were not copied.
