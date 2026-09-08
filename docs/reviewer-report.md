# OpsMind MVP1 Reviewer report

Date: 2026-09-08. Original reviewed freeze: `821b0bf74eca9d03eb6eaeeb1a777b6888b7a30e`. Targeted UI re-review freeze: `910ffefa9fa3e7b79221f6e9b72ae02eb575f85c`. Role requested by dispatch: gpt-6-astra / low, fresh context; this records the request, not runtime model attestation. Review only; no product, test, package, credentials or deployment changes.

## Decision

**Code review passes for real integration and release preparation. No unresolved P0/P1 or scoped P2 code finding remains. Release conditions remain unmet.** The two previously reported P2 UI paths are corrected at the new freeze, based on targeted source review and 4/4 focused helper tests. Core conclusions from the original review remain unchanged. Independent evidence now includes the real full service graph and real D1 inside Miniflare Worker HTTP execution (2/2, test-only provider). Real DeepSeek transport/output, built Vinext route and hosted ingress/private deployment validation remain incomplete. Final independent tsc/build/combined-suite rerun for the new freeze is in progress at this report update; it must be recorded before delivery claims.

Browser/DOM/screenshot/click and narrow-screen interaction checks were not performed. They are explicitly unverified limits, not a newly imposed browser-automation or user-approval gate; the user has not requested browser QA and the applicable Sites workflow restricts it. This does not substitute for fixing known UI defects.

I read AGENTS.md, independent-test-report.md, MVP1-RELEASE-GATES.md, dependency-review-input.md, storage-fix-report.md, ADR-008 and the migration contract. I inspected graph/model/tools/grounding/state/prompts, runtime composition, D1 repositories and guards, API/auth/projections and UI correlation code. Accepted Python comparisons used read-only `git show` at `65abbe51df908e4166c100776170e5cc26ba4e73` (graph topology/routing, grounding stable IDs and typed references, conversation restoration/service and Responses provider transport); no dirty P1-012 implementation was used. The known C09 log gap is preserved, not counted as implemented.

Reviewer rerun: `node --import tsx --test tests/api/*.test.ts tests/parity/*.test.ts tests/runtime/*.test.ts` — **24/24 passed**, exit 0. The 49/49 combined suite, tsc and build passes are attributed to the independent tester; I did not rerun Worker/D1, build, browser or live-provider tests. UI findings are source-demonstrated paths with deterministic reproduction instructions, not claimed browser observations.

## Code findings

### P0 / P1

None newly identified. This statement is limited to inspected code and available evidence, not an assertion that missing integration gates will pass.

### Closed P2 — failed history lost its failure status and Run entry

Original path: ChatWorkspace history restoration selected only an ASSISTANT Run and UserTurn inspection required transient `turn.error`. A failed USER-only history therefore lost its failure Run entry after refresh.

At `910ffefa…`, `components/opsmind/ChatWorkspace.tsx:466` uses `selectLatestRunId`: the persisted `latest_run_id` wins, with a fallback to the highest-sequence persisted turn of either role. `UserTurn` at lines 280–306 exposes inspection whenever that turn has runId, and derives the failed label from transient error or loaded FAILED lifecycle. A USER-only CLOSED run is not inferred to have failed. Clicking an older USER turn still loads its own Run, so history remains inspectable even when its status has not yet been loaded. **Closed by source review and focused deterministic coverage**, without claiming a rendered browser pass.

### Closed P2 — delayed failure Run lookup could reactivate an old thread

Original path: the failed POST handler launched an unguarded Run GET, then released `sending`; navigation before the GET resolved allowed its callback to replace the current activeThreadId.

At `910ffefa…`, `components/opsmind/ChatWorkspace.tsx:648` checks the captured conversation generation/thread view again before adoption. Navigation, new conversation and each new send increment the generation; activeThreadIdRef is synchronously updated by activateThread. Existing-thread recovery additionally rejects a different returned thread ID. Run-detail success, failure and loading updates are similarly fenced in loadRun; old POST completion is checked before writing turns. The send-finally guard only clears the originating active send. These checks cover the originally reported delayed callback after navigation/reopening/new send, including a request originating from a null/new thread. **Closed by source review and focused helper coverage.**

Targeted reviewer command: `node --import tsx --test tests/ui/recovery-guards.test.ts` — **4/4 passed**, exit 0. Tests exercise latest failed USER Run selection, newest-turn fallback, CLOSED selection without failure inference, and view invalidation. They are helper-level tests, not mounted React event tests; the component's calls and guards were checked directly in source. No broader product or dependency changes were requested in this re-review.

## Core assessment

- **Model driven:** `lib/agent/graph.ts` invokes structured model tasks for understanding, decisions, selection, review and terminal plans. SEARCH/ASK_USER/REPLY/HANDOFF/CLOSE routes preserve the accepted topology; bounded tool/round/retry and graph budgets remain. No case-phrase decision table or production mock fallback is composed. MockModelProvider is present in the shared model source but production composition explicitly constructs DeepSeekProvider only.
- **Typed read-only boundary:** the registry has exactly work_order_query, permission_query, incident_query and knowledge_search. Requests and responses are validated and writes rejected. Deterministic synthetic values and lexical bundled knowledge are deliberate accepted tool data, not fabricated live model results.
- **Grounding/continuity:** a fresh state starts with empty evidence; six recent turns and typed checkpoint facts/entities provide context. Terminal plans contain enums plus references, not unconstrained factual prose. The renderer revalidates tool payloads and field paths, checks duplicated result_status, rejects missing/invalid/old references, escapes source text and emits fixed limitations. Historical/review prose is not an evidence source. Stable evidence-ID repair is also present in the accepted Python implementation.
- **Run/Conversation:** model invocation follows durable Run start and conversation claim/USER append. Terminal Run children are guarded one-row inserts with in-batch `changes()` assertions; D1 rollback remains real SQL rollback. Conversation assistant/checkpoint/release mutations retain owner, active_run_id and revision guards. Success is returned only after both accepted terminal batches succeed. A conversation terminal failure can leave a SUCCEEDED Run without assistant/checkpoint; that is the explicit accepted two-boundary behavior, surfaced as persistence error. Failed model runs retain USER and sanitized failure steps. Interrupted/failed-storage stranded claims remain an operator-recovery limitation, not an automatic-resume promise.
- **Failure trace:** known safe events and typed node diagnostics are allowlisted; no exception message, raw provider response, prompt or arbitrary error property is copied to the failure projection. The reviewer regression rerun covers late failure preservation and raw-payload sentinel rejection.
- **Access:** routes require server-supplied Sites identity before data/model access; authenticated identity replaces body user_id. Repository reads/claims are owner-scoped. This relies on the Sites ingress stripping/replacing authenticated headers and private publication restricting access to the owner. The application does not independently validate an arbitrary inbound header's authenticity or maintain an owner allowlist; hosted ingress/access tests remain mandatory. Local helper/header tests alone cannot prove that trust boundary.
- **UI successful turns:** API projection and normalization preserve per-turn run_id; assistant clicks pass that runId; Run responses are validated against the requested ID. The two failure-path gaps above are closed in the targeted re-review.

## Dependency reachability review

Inspected frozen audit artifact `/private/tmp/opsmind-audit-frozen.json`, installed source and `npm ls image-size undici ws --all --omit=dev`. There are **five high package entries, four dependency families** (vinext is a propagated image-size finding), not an audit-clean tree. React/React DOM/RSC are exact 19.2.8 and the former RSC advisory is absent from this audit artifact. I did not claim a fresh registry audit.

| Entry | Reachability assessment for this MVP | Disposition |
|---|---|---|
| image-size 2.0.2 / vinext beta.5 | `node_modules/vinext/dist/server/metadata-route-build-data.js` reads local metadata route files with fs.readFileSync, then imageSize. ICNS/JXL/HEIF infinite-loop findings require parsing hostile image bytes. No application upload/image parsing endpoint was found. | No demonstrated remote production path; build input must remain repository-controlled. Targeted patch when compatible, and reassess if arbitrary images are accepted. |
| undici 7.24.8 | Installed via shadcn → dotenvx; shadcn also has 7.29.1. Product provider uses Worker global fetch, without this package's SOCKS agents, cache interceptors or WebSocket client. No application import was found. | No demonstrated affected runtime path; track CLI dependency maintenance separately. |
| ws 8.18.0 | Actual dynamic import is `@langchain/core/node_modules/langsmith/dist/sandbox/ws_execute.js`. This is LangSmith sandbox WebSocket execution; application code invokes neither LangSmith sandbox nor WebSocket endpoints. Ordinary LangGraph presence does not establish that parser's reachability. | No demonstrated current attack path. Reassess before enabling sandbox/WebSocket features; do not label the package patched. |
| Vite 8.0.13 | Audit findings concern Windows UNC/alternate development paths. Current development is macOS; deployment target is a Worker, not a Windows Vite dev server. | Not a blocker for these observed platforms. Reassess on Windows or changed dev exposure. |

No blanket dependency upgrade or unrelated scaffold lint cleanup is required by this review. These are bounded reachability conclusions, not proof that all transitive code is secure; preserve the residual audit findings in delivery evidence.

## Remaining release hard gates (missing validation, not discovered code defects)

1. Full service-graph Worker execution is now independently evidenced: two HTTP cases execute executeChat, LangGraph, tools and D1 repositories inside Miniflare Worker and read history via later requests. The provider is test-only structured data. The **built Vinext application route and real provider transport** still require integration evidence; the Worker service harness must not be described as that production-route/provider pass. Record the final independent rerun for the new freeze.
2. Configure the server-side real key and run DeepSeek free-text/paraphrase scenarios, clarification after refresh and current evidence reacquisition. Verify missing key, timeout and malformed responses remain honest/sanitized. Current `/responses`/schema/model compatibility has no live pass. Do not use mocked structured provider tests as a substitute.
3. Validate hosted private owner login, anonymous denial, forged inbound identity headers, foreign owner IDs and body user_id spoofing at the actual ingress. Confirm private owner visibility and a deployed owner query.
4. The two known P2 UI paths are fixed with the targeted evidence above. Preserve the absence of browser/DOM/narrow-screen verification as a delivery limitation; do not add a requirement to request new browser-automation approval.
5. Record exact pushed source/build/saved version and terminal successful private deployment; scan source/client output/persisted diagnostic surfaces without printing secrets. Document safe operator handling of stranded runs; do not reset possibly live claims.

Parent's local logged-in threads HTTP 200 `[]` and missing-key chat HTTP 502 are useful honest negative checks, but are neither independent hosted-auth nor real-provider passes. No new PM/user product decision is necessary to continue the already authorized all-Sites integration. Escalate only if proposing a semantic change to the accepted renderer, tool set, owner scope or interrupted-run recovery behavior.

## Targeted provider/clarification re-review — 49226ccf

Reviewed freeze supplied by parent: `49226ccf1ed88eaaac27c353fb9216d8c45ab3f8`, minimal correction relative to `b087db3`. Scope: `lib/agent/model.ts` fetch invocation, `lib/agent/prompts.ts` terminal-plan enum guidance and `tests/parity/model-contract.test.ts`. No Git command, product edit, credentials access or Sites operation was performed in this review. Earlier review sections record earlier evidence states; this addendum supersedes the earlier blanket statement that no real-provider call has occurred.

**Targeted code review passes; no new P0/P1/P2 finding in this correction.** The change addresses the reported transport receiver defect without altering the provider protocol, and improves model guidance without weakening validation or grounding.

- `lib/agent/model.ts:450,457`: extracting `this.options.fetchFn` into a local function makes the call receiver undefined in the ES module, instead of passing the provider-options object as `this`. That directly removes the reported Workerd illegal receiver. Timeout/AbortController, request schema, response parsing and sanitized error handling remain intact. The injected function regression checks receiver behavior; it does not itself prove native Workerd fetch works.
- `lib/agent/prompts.ts:183-193`: limitation and clarification_target now expose their distinct canonical enum arrays. ASK_USER with no current-run evidence is guided to EVIDENCE_INSUFFICIENT, rather than copying IDENTIFIER into limitation. This is enum/schema guidance, not case-phrase routing or a canned answer. Strict parseGroundedPlan enum rejection and evidence validation remain unchanged. The added limitation may cause the accepted deterministic renderer to explain insufficient evidence before asking for the identifier; this is within the existing enum/renderer contract and needs no new product decision.
- Reviewer command `node --import tsx --test tests/parity/model-contract.test.ts`: **3/3 passed**, exit 0. Coverage verifies canonical enum prompt values, rejection of the cross-field IDENTIFIER value, and unbound injected-fetch receiver.

Developer-reported evidence in `docs/live-clarification-fix.md`: controlled real-provider reproduction before correction, then **10/10 direct clarification outputs accepted by the strict parser**, plus targeted tests/tsc/lint. This is useful live-provider evidence for that exact prompt/state, not reviewer-observed or proof of all scenarios, reliable future model compliance, native Worker transport or hosted deployment. Invalid future outputs must continue to fail closed.

The independent default-native-fetch Worker verification is still in progress at this addendum. Require its actual result, plus the remaining production-route/hosted ingress/deployment evidence, before claiming end-to-end readiness or deployment. No additional browser-automation or approval gate is introduced. Prior core/grounding/read-only/owner-scope conclusions remain as reviewed; this narrow correction does not reopen unrelated dependency upgrades.

## Final prompt-contract targeted review — 0a028816

Reviewed parent-supplied freeze `0a02881635e33f1976af3719c821fe637d1483d7`, scoped to the prompt/schema-guidance correction relative to `49226ccf` and its focused tests/documentation. **Pass: no new scoped P0/P1/P2 finding.** No product edits, Git commands, Sites operations or live calls were performed by Reviewer.

`lib/agent/prompts.ts` now obtains understanding, request, risk, action, presentation, limitation and clarification enums from canonical type constants, and tool names from the registry. `output_shape` contains scalar/type descriptions while the separate `schema_rules` states exact output keys, legal values and reference rules; the system instruction explicitly says neither instruction container is an output field. This removes the earlier nested-object ambiguity and cross-field enum guessing without relaxing parsers. ASK_USER and handoff prompt presentation choices remain legal subsets of the existing contract; evidence-only rendering, model action selection and the four-tool boundary remain intact.

Reviewer rerun: `node --import tsx --test tests/parity/model-contract.test.ts` — **3/3 passed**, exit 0. These are deterministic prompt/parser/receiver contract tests. Final independent native-Worker real work-order/continuation, build and combined-suite results are pending at this addendum and must be reported from actual results; no 58-test or live-flow pass is inferred here. Earlier limited direct clarification evidence does not establish reliability for every subsequent model output. Existing fail-closed behavior remains required. No scope expansion or new approval gate.
