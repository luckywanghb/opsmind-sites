# D1 child-write fix report

## Problem

Worker Miniflare D1 rejects the previous `guardedChildInsertSql` when a run
contains seven trace steps. The old statement repeated a guarded `SELECT` for
each row with `UNION ALL`, and the terminal run write consequently failed with
`SQLITE_ERROR: too many terms in compound SELECT`. The runtime returned
`RUN_PERSISTENCE_UNAVAILABLE` even though the model and tool execution had
completed.

## Verified D1 limits

The probe used the real `getPlatformProxy` D1 binding configured by
`dist/server/wrangler.json`, with a fresh non-persistent database:

| Probe                                    | Result                              |
| ---------------------------------------- | ----------------------------------- |
| `SELECT 1 UNION ALL ...` with 1–5 terms  | succeeds                            |
| Same compound SELECT with 6 terms        | `too many terms in compound SELECT` |
| One statement with 1–100 bound variables | succeeds                            |
| One statement with 101 bound variables   | `too many SQL variables`            |

The accepted persistence bounds are 100 trace steps and 50 evidence items.
At those bounds, one terminal batch contains 301 statements: the parent
update plus one guarded insert and one `changes() = 1` assertion per child
row. Each run-step insert has 10 bound variables and each evidence insert has
7, below the verified 100-variable statement limit. Miniflare accepted the
full 301-statement batch.

## Fix

`guardedChildInsertSql` now emits a single-row guarded `INSERT ... SELECT`,
and `guardedChildInsertStatements` expands a child collection into those
single-row statements. `D1RunRepository.finalize` first asserts the guarded
parent update, then interleaves each child insert with its affected-row
assertion and submits the complete parent, trace, and evidence mutation in
one D1 batch. This preserves the owner,
lifecycle, and active-run/revision guards and keeps a late SQL failure inside
the same transaction, so D1 rolls back the parent and every earlier child.

Initial run/thread collision handling now recognizes only explicit SQLite
`PRIMARYKEY`/`UNIQUE` failures. A trigger `RAISE(ABORT, ...)` is reported by
SQLite as `SQLITE_CONSTRAINT_TRIGGER`; it remains a persistence-unavailable
error instead of being misreported as `RUN_ALREADY_EXISTS` or
`CONVERSATION_NOT_FOUND`. A duplicate child key during concurrent finalization
is normalized to `RUN_STATE_CONFLICT`.

## Verification

Commands run from the repository root:

```text
npx tsc --noEmit --pretty false --incremental false
npx oxlint lib/server/persistence/d1.ts lib/server/persistence/runs.ts lib/server/persistence/conversations.ts tests/storage/d1-repository.test.ts
npx oxfmt --check lib/server/persistence/d1.ts lib/server/persistence/runs.ts lib/server/persistence/conversations.ts tests/storage/d1-repository.test.ts docs/storage-fix-report.md
npx tsx --test tests/storage/d1-repository.test.ts
npx tsx --test tests/independent/runtime-d1-composition.test.ts
```

The type check and lint passed. The formatted-file check passed after the
formatter was applied. The storage suite passed all 10 tests, covering the D1
limits, seven steps with multiple evidence rows, 100 steps plus 50 evidence
items, parent CAS after a no-child terminal write, late-child rollback,
concurrent finalization, claim CAS, generic initial-write classification, and
injected terminal rollback.

The independent suite reached 10 passing tests out of 13. Its three remaining
failures are non-persistence assertions outside this fix: the work-order
renderer assertion expects `abnormal=false` while the returned text contains
`源异常标记=false`; the clarification continuation assertion fails at line
501; and the later structured-failure case receives only the failed
`agent_runtime` trace entry instead of the expected prior trace. The
independent test file and product graph/UI files were left unchanged.

## Scope and risk

Changed files are `lib/server/persistence/d1.ts`,
`lib/server/persistence/runs.ts`, the authorized initial-write classification
call site in `lib/server/persistence/conversations.ts`,
`tests/storage/d1-repository.test.ts`, and this report. No schema, migration,
package, model, or UI file changed. The implementation intentionally keeps
one D1 batch through the maximum accepted run size; splitting it into separate
batches would weaken rollback atomicity and was not used.
