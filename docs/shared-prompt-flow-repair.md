# Shared Prompt flow repair

Date: 2026-09-08

The independent live harness completed its one authorized schema diagnosis
before this repair. The BOUND01 continuation reached the `ACTION_DECISION`
node and received HTTP 200, but the response had the fixed
`ActionDecisionOutput` schema shape at the top level. The safe diff was
`extra:$.type`, `extra:$.properties`, and `extra:$.required`; it was not an
action decision instance. The request used the expected JSON Schema contract,
so the strict parser correctly failed closed before any tool call.

The repair is deliberately prompt-only:

- `source-prompts.ts` now tells the action node to emit the direct
  `action`/`goal`/`rationale` instance, explicitly rejects schema metadata in
  the response, separates `request_type` values from action values, and
  distinguishes permission procedure consultation from permission mutation
  or delegated submission. It also treats a complete typed `not_found` result
  as answerable evidence and orders combined permission status/procedure
  questions as `permission_query` followed by `knowledge_search`. Correlation
  questions now require each still-missing registered source before a terminal
  decision; complete multi-source not-found queries close with source-bounded
  `REPLY`, and a complete unmatched concept can use `knowledge_search` even
  when its intent is `OTHER`.
- `prompts.ts` repeats the instance-versus-schema boundary in the shared
  system contract and the action/tool-selection/grounded node rules. Grounded
  plans also state that `limitation` and `clarification_target` remain
  independent scalar fields.

`lib/agent/model.ts` and `lib/agent/graph.ts` were not changed. Strict enums,
exact top-level keys, grounding validation, bounded loops, read-only tools,
and fail-closed behavior remain in force. No fixture, provider route, model,
fallback, or tester-owned live test was changed. Intentional `WO-UNSEEN`,
`U-UNSEEN`, and 月桥 not-found cases remain untouched.

The pre-repair source hashes were recorded before the edit:

```text
lib/server/config/source-prompts.ts  9fb435e8e205fe590b33fb449c5abe5992866c96549ed89cfbb9efe68c7252b4
lib/agent/prompts.ts                 5b6a6ea0bae000679ec31fb4fba9e35e45caf2e20b81f4aab523cd3492d1a8fa
lib/agent/model.ts                   970a3d5ac992fbed896f7eaf59438f24bc13ea308ecf203b10595b8dceee1721
lib/agent/graph.ts                   d5f0df340810700c7083dbbeb002c9c0c6b88e407af7c57de262a766ae7c4951
```

After the final prompt-only edit, the relevant hashes are:

```text
lib/server/config/source-prompts.ts  6061aaf76c3014a096fc1e1826e1963ad3dad4cd9dfc1f1fef8bdb515c45b503
lib/agent/prompts.ts                 21203cd92524c006fe60320169203eac4c82e97af0046098756ae6e1143ffc93
lib/agent/model.ts                   970a3d5ac992fbed896f7eaf59438f24bc13ea308ecf203b10595b8dceee1721
lib/agent/graph.ts                   d5f0df340810700c7083dbbeb002c9c0c6b88e407af7c57de262a766ae7c4951
```

Local validation after this edit passed `tsc --noEmit --incremental false`,
targeted `oxlint`, the seven model/config contract tests, and `git diff --check`.
The tester's real-provider retest A observed WO01, WO03, and INC01
with valid evidence and expected terminals, and retest B observed BOUND01
continuation success; remaining semantic cases were handed back for a fresh
run after this final prompt freeze.

The tester owns the next real-provider retest and will use a fresh isolated
D1 report. This agent performs only local contract checks; deployment,
hosting, production D1, and secrets remain with the PM.
