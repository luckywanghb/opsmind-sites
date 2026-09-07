# TASK-MVP1-001 — All-Sites launch foundation

Status: INDEPENDENT_TESTING (development scopes frozen at `0ca92d01bbeea8b0d093dfdbb11370edeb9430e5`; deployment and real model validation pending).

## Outcome
Owner can access a private Sites-hosted OpsMind workspace and send free text through a real model-driven read-only loop with persisted, inspectable results. Sites owns frontend, runtime and D1; no external Python application server.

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
Development evidence: Worker graph probe passed; API/parity 20 cases passed; D1 storage 2 cases passed; typecheck and build passed. Independent Tester is now rerunning and extending verification in a fresh context. Real DeepSeek validation has not run because the key has not been configured. Registered Site remains unpublished. Do not report MVP1 complete until the release gates pass.
