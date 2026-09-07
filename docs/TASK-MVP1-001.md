# TASK-MVP1-001 — All-Sites launch foundation

Status: CODE_READY_AWAITING_PROVIDER_AND_DEPLOYMENT (product freeze: `910ffefa9fa3e7b79221f6e9b72ae02eb575f85c`; real provider, hosted validation and deployment pending).

## Outcome
Target: an owner can access a private Sites-hosted OpsMind workspace and send free text through a real model-driven read-only loop with persisted, inspectable results. Sites owns frontend, runtime and D1; no external Python application server.

## Baseline and scope
- Accepted Python reference: main 65abbe51df908e4166c100776170e5cc26ba4e73.
- Preserve existing model-first semantics, typed tools, review, current-run evidence and grounded output.
- Existing tool fixtures: work_order_query, permission_query, incident_query, knowledge_search.
- Uncommitted P1-012 logs are not part of migration baseline.
- User agreed MVP1 owner-only presentation; Prompt/knowledge/model management follows MVP1.
- Free text stays available; example inputs are not supported-input whitelist.

## Source ownership
- Parent: Site registration, hosting/env credentials, integration planning and release.
- Developer runtime: first produce ../research/mvp1-migration-contract.md, then assigned modules.
- Developer storage: db/** and lib/server/persistence/**; coordinate repository interfaces with runtime developer.
- Developer UI: app/page.tsx, app/layout.tsx, app/globals.css, components/opsmind, lib/ui-api.ts.
- Tester: new context after product code freeze; test-only changes/report.
- Reviewer: new context after independent test.
- Reporter: normalize exact artifact/test/state evidence.

## Acceptance
- Worker-compatible successful production build, migrations validated for D1.
- Site owner identity protects persistent API access; untrusted body fields do not establish identity.
- Health is process status only; real model validation separate.
- DeepSeek key server-side only, no bundle/source/git leakage.
- Real user input -> model understanding/decision/tool/review -> grounded response.
- Current-run evidence references validated; missing/no evidence is not a fabricated success.
- D1 persists user/assistant turns, ordered run trace and evidence; refresh/restart preserves reads.
- History selection maps to correct per-turn Run. Failed runs visible with safe error and retry handling.
- Model missing/timeouts return honest errors, never mock fallback.
- Fresh independent Tester, Reviewer and Reporter evidence; role model dispatch recorded.
- User-confirmed substantive migration tradeoffs documented in ADR before claiming parity.

## Not yet accepted
At product freeze `910ffefa…`, the fresh independent rerun passed `55/55`: API 7, parity 13, Node composition 15, Worker HTTP 2, runtime failure trace 4, storage 10, and UI recovery 4. TypeScript check and `npm run build` also passed. The Worker HTTP cases execute the real service graph and D1 repositories in isolated Miniflare, with a test-only structured provider; they do not validate the built Vinext application route or DeepSeek transport. The reviewer targeted re-review closed both scoped UI P2 findings.

Real DeepSeek validation has not run because the key is unavailable and not configured; hosted owner-auth, saved/deployed Site state, and a real deployed query are pending. Parent-observed local HTTP checks (anonymous `401`, signed-in empty `/threads` `200`, missing-key chat `502` without mock output) are supplemental local evidence, not hosted proof. Code and independent verification are complete for handoff to real integration, but MVP1 is not published or fully complete.
