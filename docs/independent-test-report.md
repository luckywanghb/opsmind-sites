# MVP1 Independent Test Report

Date: 2026-09-08

Code freeze verified: `0a02881635e33f1976af3719c821fe637d1483d7`

Prior baseline used for defect discovery: `0ca92d01bbeea8b0d093dfdbb11370edeb9430e5`

This report is based on an independent rerun at the frozen code commit. It does
not use the developer reports as pass evidence. The initial independent run
reproduced a D1 `too many terms in compound SELECT` failure in a seven-step
work-order finalization and misclassification of generic trigger failures.
The final commit was rerun after those fixes, together with the failure-trace,
UI projection, UI recovery, Worker fetch binding, and structured-prompt fixes.

## Commands and results

All commands ran from the repository root.

| Command                                                                                                                                                              | Exit | Result                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---: | ------------------------------------------------------------------------------------------------------------------- |
| `npx tsc --noEmit --pretty false --incremental false`                                                                                                                |    0 | TypeScript check passed                                                                                             |
| `npm run build`                                                                                                                                                      |    0 | Vinext client, server, RSC, client, and SSR stages passed; all app/API routes emitted                               |
| `if rg -q '^DEEPSEEK_API_KEY=[^[:space:]]' .dev.vars 2>/dev/null; then echo DEEPSEEK_API_KEY_CONFIGURED; else echo DEEPSEEK_API_KEY_MISSING; fi`                    |    0 | Key presence check returned `DEEPSEEK_API_KEY_CONFIGURED`; the value was never printed                            |
| `node --import tsx --test tests/independent/worker-http.test.ts`                                                                                                     |    0 | **2/2 passed** through an isolated Miniflare Worker HTTP entrypoint                                                 |
| `node --import tsx --test tests/api/*.test.ts tests/parity/*.test.ts tests/storage/*.test.ts tests/runtime/*.test.ts tests/independent/*.test.ts tests/ui/*.test.ts` |    0 | **58/58 passed** after the live-provider transport and prompt fixes                                                |
| `set -a; source .dev.vars; set +a; ./node_modules/.bin/tsx /private/tmp/opsmind-live-node-graph.mts`                                                                  |    1 | Real Node graph reached `generate_response` after six completed nodes, then returned `MODEL_STRUCTURED_OUTPUT_INVALID` |
| `set -a; source .dev.vars; set +a; ./node_modules/.bin/tsx /private/tmp/opsmind-live-node-clarification.mts`                                                          |    1 | Real Node ASK_USER first run reached `WAITING_USER`; continuation reached `select_tool` then returned `MODEL_STRUCTURED_OUTPUT_INVALID` |
| `set -a; source .dev.vars; set +a; node /private/tmp/opsmind-live-provider-run.mjs`                                                                                   |    0 | Default production provider inside an isolated Worker passed work-order, ASK_USER, continuation, and D1 rereads at this SHA |
| `npx oxlint tests/independent/runtime-d1-composition.test.ts tests/runtime/failure-trace.test.ts tests/storage/d1-repository.test.ts`                                |    0 | New/changed test files lint clean                                                                                   |
| `npx oxlint tests/parity/model-contract.test.ts lib/agent/model.ts lib/agent/prompts.ts`                                                                             |    0 | Model transport and structured-prompt files lint clean                                                            |
| `npx oxlint tests/independent/worker-http.test.ts tests/independent/worker-e2e-entry.ts`                                                                             |    0 | Full Worker test entry and HTTP test lint clean                                                                     |
| `npx oxfmt --check tests/independent/worker-http.test.ts tests/independent/worker-e2e-entry.ts`                                                                      |    0 | Full Worker test entry and HTTP test format clean                                                                   |
| `npx oxfmt --check tests/independent/runtime-d1-composition.test.ts tests/runtime/failure-trace.test.ts tests/storage/d1-repository.test.ts`                         |    1 | Only `tests/runtime/failure-trace.test.ts` has formatting findings; no test execution impact                        |
| `npx oxfmt --check tests/parity/model-contract.test.ts lib/agent/model.ts lib/agent/prompts.ts`                                                                       |    1 | The two product files have formatting findings; the new model-contract test is clean                              |
| `npx oxlint tests/independent/*.ts tests/runtime/*.ts tests/storage/*.ts tests/ui/*.ts`                                                                              |    0 | All independent, runtime, storage, and UI test files lint clean                                                     |
| `npx oxlint .`                                                                                                                                                       |    1 | Findings are listed below; all are in unchanged generic UI scaffold files                                           |
| `npx oxfmt --check .`                                                                                                                                                |    1 | 23 repository files reported formatting differences; this is a repository hygiene result, not a failed runtime test |
| `git diff --check HEAD^ HEAD`                                                                                                                                        |    1 | Markdown hardbreak whitespace remains in this release commit; no runtime impact                                     |

The combined test count is:

- API: 7 passed.
- Parity: 16 passed, including the three model transport and structured-prompt checks added at the final SHA.
- Independent LangGraph/D1 composition: 15 Node tests plus 2 Worker HTTP tests passed.
- Failure-trace runtime regression: 4 passed.
- Storage regression: 10 passed.
- UI recovery guards: 4 passed.

The D1 suites required loopback binding. The sandbox attempt received
`listen EPERM`; the commands were rerun with approved escalated loopback
execution, and the final exit was 0. The Node D1 tests use Wrangler
`getPlatformProxy` with `persist: false`, apply the migration to an isolated
database, and dispose it after each case. The Worker HTTP tests use a fresh
temporary Miniflare `d1Persist` directory, apply the same migration through a
test-only Worker endpoint, and dispose the Worker and directory after each
case. Neither path uses the demonstration DB.

## Real-provider integration

The key presence check passed without exposing its value. Temporary live
harnesses under `/private/tmp` were used only for this independent run and were
not added to the repository. They used the actual `DeepSeekProvider`,
`ModelGateway`, LangGraph graph, registered tools, and an isolated D1-backed
Miniflare Worker; no production mock provider or mock switch was used.

At the final SHA, the default production provider inside the Worker passed a
real work-order request with HTTP 200, `completed`/`RESOLVED` status, one
evidence item, and seven completed graph nodes. The missing-identifier request
returned HTTP 200 `waiting_user` with three completed nodes and no evidence.
The continuation on the same thread returned HTTP 200 `completed`/`RESOLVED`
with one evidence item and seven completed nodes. Fresh Worker requests read
the persisted records: the first run was `SUCCEEDED`, the first thread became
`RESOLVED` with two turns, and the continuation run was `SUCCEEDED` with
`latest_run_id` and checkpoint `latest_run_id` set to the continuation run.
The Worker binding check returned `configured=true`; an unauthenticated GET to
the DeepSeek host returned HTTP 401, showing outbound fetch reachability.

At the prior SHA, before the Worker fetch fix, the same default Worker application path returned
502 `MODEL_INVOCATION_FAILED` with no trace, while the test-only arrow fetch
wrapper completed six real DeepSeek POSTs with HTTP 200. A separate safe
receiver probe showed that calling a Worker native fetch stored as an object
method raised `TypeError`. The final SHA extracts the fetch function before
calling it, and the model-contract test covers that receiver behavior.

The default Node live probes provide narrower historical evidence from the
prior SHA. One real normal-flow attempt reached the tool and review nodes, then failed at
`generate_response` with `MODEL_STRUCTURED_OUTPUT_INVALID`; one real
`ASK_USER` attempt returned `WAITING_USER`, but its continuation failed at
`select_tool` with the same safe error category. Earlier test-only wrapper
diagnostics completed an ASK_USER continuation, and the final default Worker
run completed both flows. These Node failures are recorded as observed live
model-output variability and are not converted into a blanket provider pass or
a confirmed deterministic product defect.

## Independent coverage

The independent structured provider is composed only inside test code through
`MockModelProvider`; no production mock switch or mock fallback was added. The
production composition negative case confirms that `buildProductionGateway({})`
returns `MODEL_INVOCATION_FAILED` when the provider key is absent.

The real Node LangGraph graph and real Miniflare D1 combination passed:

- C01, C03, C05, C06, C10, C11, C12, and C13 behavior, using structured
  provider responses and registered read-only tools. C06 asks for the missing
  identifier without searching. C12 uses a second `CONTINUE_CASE` run on the
  same thread and reacquires current work-order evidence instead of reusing
  the prior permission evidence.
- `CLOSED` and `HANDOFF` terminal outcomes with durable run and conversation
  state.
- Failed model invocation retaining the USER turn and leaving a queryable
  FAILED run. A later response-generation schema failure retains every safe
  SEARCH/tool/review event and appends `generate_response` as the failed node.
- Initial Run insert failure before any model call, initial conversation insert
  failure before any model call, run terminal child failure rollback, and
  conversation terminal checkpoint failure rollback.
- Same-thread competition: one success, one `CONVERSATION_CONFLICT`, one
  durable USER turn for the successful run, and released claims.
- Owner-scoped reads/lists, authenticated owner replacement of a spoofed body
  `user_id`, fresh repository instances reading completed history, and private
  auth boundary behavior for missing identity (`401`).
- Snake_case public Run/Thread projections, no provider payload exposure, and
  every projected conversation turn retaining its own `run_id`. The UI
  normalization path was exercised without a browser or DOM.

C09 was not treated as a pass. The golden fixture remains unchanged and keeps
the documented `LOG_SEARCH_NOT_IMPLEMENTED` gap; `log_search` is not in the
four-tool registry.

The two `FULL_WORKER` cases use the test-only Worker entrypoint in
`tests/independent/worker-e2e-entry.ts`. Wrangler's Miniflare runtime invokes
the real bundled service modules inside Worker execution: `executeChat`, the
LangGraph `runAgentWithTrace` graph, registered read-only tools, and D1-backed
Run/Conversation repositories. The HTTP test then creates fresh repositories
inside later Worker requests to read the durable Run and Thread records. One
case completes the full work-order flow; the other performs `ASK_USER`, sends
a continuation on the same thread, and asserts current-run evidence is
reacquired. The provider is a structured test-only queue inside that Worker
entrypoint; this validates Worker execution and D1 persistence but does not
validate DeepSeek transport or a production model response. The test-only
endpoint supplies a fixed synthetic owner identity, so it is not auth or
hosted-cookie evidence.

## Status and limitations

Observed functional blockers at the frozen SHA:

- P0: none in the tested scope.
- P1: none in the tested final Worker path. The compound SELECT, generic trigger
  classification, truthful failure trace, UI `owner_user_id` recognition, and
  Worker native-fetch receiver defects found during independent testing are
  fixed and covered by the final rerun. The final commit's four UI recovery
  guards and three model-contract checks also pass. Two narrower default Node
  live probes still returned safe schema-validation failures after reaching
  the graph's tool/review stages; those observations are recorded above and
  are not counted as a deterministic blocker because the final default Worker
  run completed both flows. These Node observations were made before the final
  prompt-contract commit and were not rerun after the final SHA, per the
  independent test scope.
- P2: the scoped format check reports findings in `lib/agent/model.ts` and
  `lib/agent/prompts.ts`, and the earlier failure-trace test has a formatting
  finding; these are reviewer cleanup items. Full lint also has the scaffold
  findings below.

Release evidence is still incomplete and must not be described as a complete
environment pass:

- `LIVE_PROVIDER_MEASURED`: the configured DeepSeek key was checked by boolean
  only. The final default Worker run made real provider requests and completed
  the work-order and ASK_USER continuation flows with isolated D1 persistence.
  The narrower Node probes had the safe schema-validation failures described
  above, so live model reliability is only partially evidenced across runtimes.
- `VINEXT_WORKER_ROUTE_NOT_RUN`: the full service graph now runs inside an
  isolated Miniflare Worker through the test-only HTTP entrypoint described
  above. The built Vinext application route itself was not invoked in this
  independent Worker harness; the parent separately exercised the local
  dev-server route.
- `HOSTED_AUTH_OWNER_QUERY_NOT_RUN`: this tester did not use Sites tools, a
  browser, DOM/screenshot QA, hosted cookies, or private publication, and did
  not independently verify the deployed owner's private history query.
  Automatic interrupted-run recovery is outside MVP1 scope; durable
  completed-history reads through new repository instances were verified.

For context, the parent separately observed the local dev HTTP flow after
initializing the matching Wrangler persistent D1 state: the local
`/signin-with-chatgpt` cookie flow reached `/threads` with HTTP 200 and an empty
owner-scoped list, while an empty provider key returned HTTP 502
`MODEL_INVOCATION_FAILED` without a fake answer. The first local HTTP attempt
returned 503 because that dev D1 state had no tables. These are parent-observed
supplemental checks, not independent live-provider or hosted-deployment
evidence.

The full `npx oxlint .` exit-1 findings are:

- Unchanged generic scaffold files: `components/ui/button-group.tsx:32:7`
  (`prefer-tag-over-role`), `components/ui/pagination.tsx:58:9`
  (`anchor-has-content`), `components/ui/breadcrumb.tsx:66:7`
  (`prefer-tag-over-role`), `components/ui/input-group.tsx:15:7` and
  `:53:7` (`prefer-tag-over-role`), `:52:5` (`click-events-have-key-events`),
  `:52:6` (`no-noninteractive-element-interactions`),
  `hooks/use-mobile.ts:16:5` and `components/ui/carousel.tsx:98:5`
  (`react-compiler` effect state warnings), `components/ui/spinner.tsx:8:7`
  (`prefer-tag-over-role`), `components/ui/input-otp.tsx:78:7`
  (`prefer-tag-over-role`), `components/ui/label.tsx:9:5`
  (`label-has-associated-control`), `components/ui/carousel.tsx:124:9` and
  `:161:7`, `components/ui/item.tsx:12:7`, and
  `components/ui/field.tsx:79:7` (`prefer-tag-over-role`), and
  `components/ui/chart.tsx:155:20`, `:203:28`, `:302:26`
  (`restrict-template-expressions`).
- No `components/opsmind` or other OpsMind-specific product file was reported
  by this full lint invocation.

The final decision therefore has green deterministic/runtime composition
evidence and green default production-provider Worker evidence at
`0a02881635e33f1976af3719c821fe637d1483d7`. Built Vinext route, hosted owner
auth/history, browser QA, and interrupted-run recovery remain outside this
independent evidence.
