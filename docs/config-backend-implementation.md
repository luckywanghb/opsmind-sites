# MVP1.1 backend configuration implementation

2026-09-08

The backend keeps one owner scoped mutable draft and immutable published
snapshots in D1. `lib/config/contracts.ts` is the shared camelCase contract
used by the settings UI and the route handlers. The snapshot contains the
knowledge document set, one business instruction for every `ModelTask`, and
the three allowlisted DeepSeek routes. Credentials and provider URLs remain
server environment concerns.

The incremental migrations are `drizzle/0001_fair_lilandra.sql` and
`drizzle/0002_mushy_omega_flight.sql`; neither rewrites migration 0000.
Migration 0001 adds `config_drafts`, `config_versions`, `config_active`, and
`run_feedback`. Migration 0002 adds `config_preview_snapshots`.
`config_drafts.revision` is the optimistic
concurrency token. Draft writes use an owner and revision CAS. Publish first
consumes the expected draft revision, inserts a new immutable version, and
updates the owner pointer in one D1 batch. Restore copies an earlier version
into a new draft revision and new published snapshot, recording
`restoredFromVersionId`; the source row is never modified. Two requests using
the same publish revision therefore produce one success and one
`CONFIG_REVISION_CONFLICT`.

The routes are:

- `GET /api/v1/config` returns the active snapshot, draft, version summaries,
  and `allowedModels`.
- `PUT /api/v1/config` accepts `expectedRevision`, `knowledgeDocuments`,
  `prompts`, and `routes`.
- `POST /api/v1/config` accepts `publish` or `restore` with an expected
  revision; restore also requires `versionId`.
- `GET /api/v1/config/versions/[versionId]` returns one owner-visible
  immutable snapshot. This includes persisted preview snapshots when the
  caller supplies their owner-scoped preview ID; `builtin-v1` is the current
  built-in release and is readable as the unconfigured baseline.
- `POST /api/v1/config/preview` runs one bounded real Agent call against a
  selected draft revision, published version, or persisted preview version.
  The draft content is persisted in `config_preview_snapshots` before the
  Agent starts, so a later draft save or a failed preview cannot erase the
  tested configuration. It creates a fresh thread and run with `preview=true`,
  and never changes the active pointer or an unrelated conversation. Preview
  rows are intentionally excluded from the published `versions` list.
- `GET/POST /api/v1/feedback` lists or records feedback for an owner-owned
  run. `GET/PATCH /api/v1/feedback/[feedbackId]` reads or updates one sample.

The production chat route reads the active snapshot once before constructing
the runtime. The snapshot's documents are passed to
`defaultToolRegistrations({ knowledgeDocuments })`; its business instructions
are added to the corresponding graph node prompt; and its allowlisted route
models are used by the gateway. `FALLBACK` remains an allowlisted reserved
configuration slot in MVP1.1; the graph does not silently retry failed calls
through it. Run metadata records the snapshot and version
IDs, per-profile model IDs, draft revision when applicable, and the preview
flag before the run is created, so failed model or persistence paths retain
configuration provenance. Unconfigured test runtimes retain the legacy
default-tool and CHEAP-profile composition for existing parity tests.

The current built-in identifier is declared as `BUILTIN_CONFIG_VERSION_ID`.
When the built-in documents, prompts, or routes are intentionally changed, the
identifier must be bumped so a later default cannot reuse `builtin-v1` while
claiming to be the same immutable content.

Validation rejects unknown fields, duplicate document IDs, invalid or
non-allowlisted models, missing ModelTask prompts, oversized content, and
non-finite source context. Knowledge content is stored as normalized text and
the contract leaves rendering escaped/plain-text to the UI; no server route
renders unsanitized HTML.

Targeted verification completed:

- `npx tsc --noEmit --pretty false`
- scoped `npx oxlint` over configuration, runtime, route, schema, and backend
  test files
- `node --import tsx --test tests/config/backend.test.ts` (5/5, isolated
  `persist:false` Miniflare D1)
- `node --import tsx --test tests/parity/model-contract.test.ts
  tests/runtime/failure-trace.test.ts tests/api/*.test.ts` (14/14)

The full Worker build and independent combined acceptance remain coordinated
by the parent task after the UI and scenario changes settle.
