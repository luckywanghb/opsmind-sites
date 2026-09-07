# ADR-008 — Sites runtime migration proposal

Status: selected implementation path within the user's authorized all-Sites migration, 2026-09-07. Parent selected the behavior-preserving path after the Worker probe succeeded; this is not evidence of completed parity or publication readiness. Escalation Architect dispatch requested gpt-6-astra / low; no runtime model attestation is claimed.

The local Worker probe passed with LangGraph 1.4.14, core 1.2.9 and Zod 4.5.4; see `worker-probe-result.md` for commands and runtime limitations. No alternate runner or new product behavior is approved by this decision.

## Recommended decision

Port the accepted Python behavior to TypeScript on the existing Sites Vinext Worker scaffold, using JavaScript LangGraph with the same named nodes, conditional edges, state boundaries, and loop counters. Replace only the runtime, validation, provider transport, and persistence adapters. Do not replace the graph with a generic chat completion, canned scenario router, or newly designed agent. Preserve application-level conversation restoration outside the graph; no LangGraph checkpointer or interrupt/resume is needed for ordinary clarification.

First verify a minimal JavaScript StateGraph import/build/invocation in the actual Worker build before expanding the port. LangGraph documents the JavaScript graph API, but that alone does not establish compatibility of the selected package version with this Sites bundle. If this probe fails, report the concrete dependency failure to PM; a small explicit state-machine runner preserving every edge is the fallback proposal, not a silent architectural substitution. [JavaScript Graph API](https://docs.langchain.com/oss/javascript/langgraph/graph-api).

## Behavioral invariants

- The model selects understanding, action, tool/arguments, review, and structured response plan. Code validates, enforces read-only policy and budgets, and renders the plan from validated current-run evidence.
- ASK_USER ends one run. A subsequent message starts a new request/run on the same thread, restoring only the bounded typed checkpoint and six recent turns. Historical evidence never becomes new evidence.
- Keep the accepted four read-only tools and accepted knowledge corpus/retrieval semantics. The working tree's log_search and related P1-012 changes are excluded. Do not copy the dirty ARCHITECTURE.md tool list as the release baseline.
- Preserve the grounded renderer. It resolves stable evidence IDs and declared field paths, revalidates typed tool payloads, rejects missing/duplicate/invalid references and terminal-mode mismatches, escapes source text, and renders source-qualified Chinese text. Free text input and real model execution do not imply arbitrary freeform factual output. Polishing this renderer into unconstrained model prose would change the safety contract and is not part of migration.

## D1 adaptation

Keep RunRepository and ConversationRepository concepts outside graph nodes. Use migration-managed schema and parameterized statements; no runtime CREATE TABLE or Python SQLite connection/BEGIN IMMEDIATE assumptions.

D1 batch provides transactional rollback when a statement fails. A conditional UPDATE matching zero rows is not a SQL failure: checking affected rows after a batch cannot undo already committed child inserts. Every claim/turn/checkpoint mutation must therefore be guarded in SQL by the same active_run_id and revision (including INSERT ... SELECT predicates), with uniqueness constraints on run identity and (thread_id, sequence). Validate affected-row results before proceeding. Exercise competing requests against the actual D1 adapter. [D1 database API, batch](https://developers.cloudflare.com/d1/worker-api/d1-database/).

Do not use a module-global mutex as ownership authority across Worker instances. Atomically claim the thread and append the USER turn; execute the model only after the durable claim/start succeeds. Preserve monotonically ordered turn sequence and reject competing ownership as CONVERSATION_CONFLICT. Ensure reads after writes use the primary or an appropriate D1 session if replication is enabled.

Preserve the two accepted terminal boundaries initially: (1) run terminal state + safe steps + evidence in one batch; (2) assistant turn + checkpoint + claim release in another guarded batch. Return success only after both succeed. If the second fails, run detail can show a completed execution while the chat request reports persistence failure; do not fabricate a stored assistant turn. This is already an accepted ADR-005 limitation. Combining these into one transaction is possible but not necessary for minimal parity and requires explicit ADR revision and failure-injection coverage.

Initial-write failure prevents model execution; terminal-write failure prevents a success response. Retain USER turns on failure, do not advance checkpoints, keep normalized error codes, and exclude prompts, raw provider/tool payloads, exception text and credentials from persisted/public output.

Completed history must survive Worker replacement. A killed in-flight run is distinct: existing ADRs permit stranded STARTED/active claims and do not promise execution resume. For MVP, retain that boundary with a documented operator recovery procedure and safe error display; never clear a possibly live claim on every request. If PM interprets the release-plan restart requirement as automatic continuation of interrupted runs, that is an additional product decision and requires a bounded lease/fencing recovery design before claiming it works.

## Release verification and decisions

Required evidence: Worker graph probe; real model free-text query; every promised scenario and natural paraphrases; clarification continuation after refresh; current-evidence reacquisition; exact selected-answer/run correlation; no unauthorized API access; concurrent same-thread rejection; start and each terminal persistence fault; durable completed history after replacement. Build pass is not real-model pass. API-field inventory belongs to the parallel migration-contract audit.

No essential new user question blocks this preservation path: all-Sites, owner-only, real model, history and deferred configuration are already decided. PM can proceed with parity migration. Ask only if proposing a semantic deviation: automatic recovery of interrupted runs rather than completed-history restoration, or freeform response prose rather than the accepted renderer. Neither should be introduced as an assumed MVP feature.

## Baseline references

- ../../research/mvp-release-plan.md — authorized version order and all-Sites selection.
- ../AGENTS.md — scope, governance, evidence and migration rules.
- ../../opsmind-p1-012/docs/adr/ADR-003-agent-run-persistence.md — lifecycle, atomic run finalization, fail-closed projection.
- ../../opsmind-p1-012/docs/adr/ADR-005-conversation-persistence-and-context-continuity.md — restoration limits, ownership, separate terminal transactions and deferred crash recovery.
- ../../opsmind-p1-012/src/opsmind/agent/graph.py — authoritative routing and bounded execution.
- ../../opsmind-p1-012/src/opsmind/agent/grounding.py — authoritative evidence validation and rendering.
- Reference checkout HEAD observed: 9c5b88d74c646d0b8a34977ae2d58ceb5ea5d573. ARCHITECTURE.md and log-related files are dirty; use committed accepted baseline artifacts when extracting implementation.
