# TASK-MVP1-001 — All-Sites launch foundation

Status: PRIVATELY_DEPLOYED_OWNER_ACCEPTANCE_PENDING (product freeze: `0a02881635e33f1976af3719c821fe637d1483d7`; version 3 succeeded; 58/58, real Worker and build passed; owner online query unverified).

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
At `49226`, the test suite passed `58/58`, with TypeScript check and `npm run build` also passing. Default real Worker work-order, `ASK_USER`, continuation and D1 flows passed. The final freeze `0a028…` completes all prompt contracts after a Node structure-enumeration failure; Astra reviewer passed `3/3`, and the Tester’s final verification of this freeze is still in progress.

The provider key is configured server-side and source/dist scanning found zero leakage. Sites version 2 is privately deployed at [opsmind version 2](https://opsmind.wanghb0108907915.chatgpt.site); the final Sites version 3 and owner’s actual online query remain pending. Code is ready for handoff, but MVP1 is not fully complete until the final Tester evidence and version 3 release state are recorded.
