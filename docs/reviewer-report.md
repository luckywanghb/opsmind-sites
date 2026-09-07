# OpsMind MVP1 Reviewer report

Date: 2026-09-08. Product freeze: `821b0bf74eca9d03eb6eaeeb1a777b6888b7a30e`. Role requested by dispatch: gpt-6-astra / low, fresh context; this records the request, not runtime model attestation. Review only; no product, test, package, credentials or deployment changes.

## Decision

**Tested core code review passes for entry into real integration. No new P0/P1 code blocker found in the reviewed scope. Release conditions remain unmet.** The 49/49 independent result is Node application graph plus real isolated Miniflare D1, not the full application executing inside a Worker. A real configured DeepSeek run, full Worker application composition, hosted owner authentication/private deployment, and browser acceptance must still pass. Two P2 UI defects below should be corrected and browser-verified to meet the existing UI release gate. This is not approval to describe MVP1 as deployed or real-model verified.

I read AGENTS.md, independent-test-report.md, MVP1-RELEASE-GATES.md, dependency-review-input.md, storage-fix-report.md, ADR-008 and the migration contract. I inspected graph/model/tools/grounding/state/prompts, runtime composition, D1 repositories and guards, API/auth/projections and UI correlation code. Accepted Python comparisons used read-only `git show` at `65abbe51df908e4166c100776170e5cc26ba4e73` (graph topology/routing, grounding stable IDs and typed references, conversation restoration/service and Responses provider transport); no dirty P1-012 implementation was used. The known C09 log gap is preserved, not counted as implemented.

Reviewer rerun: `node --import tsx --test tests/api/*.test.ts tests/parity/*.test.ts tests/runtime/*.test.ts` — **24/24 passed**, exit 0. The 49/49 combined suite, tsc and build passes are attributed to the independent tester; I did not rerun Worker/D1, build, browser or live-provider tests. UI findings are source-demonstrated paths with deterministic reproduction instructions, not claimed browser observations.

## Code findings

### P0 / P1

None newly identified. This statement is limited to inspected code and available evidence, not an assertion that missing integration gates will pass.

### P2 — failed history loses its failure status and Run entry after reopening

- Path: `components/opsmind/ChatWorkspace.tsx:416-422`, `UserTurn` (failure link requires transient `turn.error`), and `lib/ui-api.ts:normalizeTurn`.
- Reproduce: with a configured provider, cause a model invocation or later structured-output failure after the USER turn has been stored. The immediate UI shows the error and failure Run. Refresh/reopen that thread. `openThread` restores only plain persisted turns and chooses the latest ASSISTANT Run; the failed USER turn has no `error` property and therefore no Run link. If the thread contains only a failed run, no Run is selected at all. With an older successful answer, the inspector selects that older answer instead of exposing the newer failed execution.
- Impact: durable API failure information exists, but the history UI hides it. This misses the stated “failures remain visible” gate and makes historical failure diagnosis unavailable through the normal UI.
- Recommendation: expose inspection for every persisted USER turn with a runId, and restore a failure/status indicator by reading associated Run state (at minimum the latest Run); keep each turn's own runId. Do not manufacture an ASSISTANT turn for a failed execution. Verify failure-only and success-then-failure histories after refresh.

### P2 — delayed failure Run lookup can switch the user back to an old thread

- Path: `components/opsmind/ChatWorkspace.tsx:569-579` and `:582-584`.
- Reproduce: delay the GET for a failed Run, let the POST error return, then select another history thread or create a new conversation while the Run GET is pending. `sending` has already become false. On GET completion, its unguarded callback executes `setActiveThreadId(detail.threadId)` even though the user navigated elsewhere. `detailRequestRef` protects `openThread` but is not checked here.
- Impact: activeThreadId can refer to the failed thread while the currently displayed turns belong to a different/new thread. A subsequent send may append to the wrong conversation. This is a UI continuity/correlation defect, not an owner-isolation bypass.
- Recommendation: fence this callback with a conversation/request generation token, invalidated on navigation and new sends; avoid changing activeThreadId after the user has left the originating context. Browser-test delayed failed-run retrieval followed by navigation and send.

## Core assessment

- **Model driven:** `lib/agent/graph.ts` invokes structured model tasks for understanding, decisions, selection, review and terminal plans. SEARCH/ASK_USER/REPLY/HANDOFF/CLOSE routes preserve the accepted topology; bounded tool/round/retry and graph budgets remain. No case-phrase decision table or production mock fallback is composed. MockModelProvider is present in the shared model source but production composition explicitly constructs DeepSeekProvider only.
- **Typed read-only boundary:** the registry has exactly work_order_query, permission_query, incident_query and knowledge_search. Requests and responses are validated and writes rejected. Deterministic synthetic values and lexical bundled knowledge are deliberate accepted tool data, not fabricated live model results.
- **Grounding/continuity:** a fresh state starts with empty evidence; six recent turns and typed checkpoint facts/entities provide context. Terminal plans contain enums plus references, not unconstrained factual prose. The renderer revalidates tool payloads and field paths, checks duplicated result_status, rejects missing/invalid/old references, escapes source text and emits fixed limitations. Historical/review prose is not an evidence source. Stable evidence-ID repair is also present in the accepted Python implementation.
- **Run/Conversation:** model invocation follows durable Run start and conversation claim/USER append. Terminal Run children are guarded one-row inserts with in-batch `changes()` assertions; D1 rollback remains real SQL rollback. Conversation assistant/checkpoint/release mutations retain owner, active_run_id and revision guards. Success is returned only after both accepted terminal batches succeed. A conversation terminal failure can leave a SUCCEEDED Run without assistant/checkpoint; that is the explicit accepted two-boundary behavior, surfaced as persistence error. Failed model runs retain USER and sanitized failure steps. Interrupted/failed-storage stranded claims remain an operator-recovery limitation, not an automatic-resume promise.
- **Failure trace:** known safe events and typed node diagnostics are allowlisted; no exception message, raw provider response, prompt or arbitrary error property is copied to the failure projection. The reviewer regression rerun covers late failure preservation and raw-payload sentinel rejection.
- **Access:** routes require server-supplied Sites identity before data/model access; authenticated identity replaces body user_id. Repository reads/claims are owner-scoped. This relies on the Sites ingress stripping/replacing authenticated headers and private publication restricting access to the owner. The application does not independently validate an arbitrary inbound header's authenticity or maintain an owner allowlist; hosted ingress/access tests remain mandatory. Local helper/header tests alone cannot prove that trust boundary.
- **UI successful turns:** API projection and normalization preserve per-turn run_id; assistant clicks pass that runId; Run responses are validated against the requested ID. The two failure-path gaps above remain.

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

1. Execute the **full application graph + actual D1 repositories + provider transport inside the Sites Worker**. Minimal graph probe and Node+Miniflare composition are complementary but insufficient. Verify terminal writes, failure handling and replacement reads on that runtime.
2. Configure the server-side real key and run DeepSeek free-text/paraphrase scenarios, clarification after refresh and current evidence reacquisition. Verify missing key, timeout and malformed responses remain honest/sanitized. Current `/responses`/schema/model compatibility has no live pass. Do not use mocked structured provider tests as a substitute.
3. Validate hosted private owner login, anonymous denial, forged inbound identity headers, foreign owner IDs and body user_id spoofing at the actual ingress. Confirm private owner visibility and a deployed owner query.
4. Fix/verify the two P2 history UI paths, check selected answer/Run correlation after refresh, failure visibility and narrow-screen usability in a real browser.
5. Record exact pushed source/build/saved version and terminal successful private deployment; scan source/client output/persisted diagnostic surfaces without printing secrets. Document safe operator handling of stranded runs; do not reset possibly live claims.

Parent's local logged-in threads HTTP 200 `[]` and missing-key chat HTTP 502 are useful honest negative checks, but are neither independent hosted-auth nor real-provider passes. No new PM/user product decision is necessary to continue the already authorized all-Sites integration. Escalate only if proposing a semantic change to the accepted renderer, tool set, owner scope or interrupted-run recovery behavior.
