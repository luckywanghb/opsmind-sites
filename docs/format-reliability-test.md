# Format reliability test

This document defines the independent checks for the bounded structured-output
correction added to the shared `builtin-v2` flow. It separates deterministic
controlled-provider checks from real DeepSeek acceptance evidence so a passing
parser test cannot be mistaken for a passing live scenario.

The current tester freeze is source-prompts.ts SHA-256
`87212e9070b6d1c38056dd513761c2a6128a50cf4500426852dc244284992c39`, fixed
`lib/agent/prompts.ts` SHA-256
`b135334d62d909a136adc965e87f76f3050f7bd8ed0c23700ba217d6e523bf2c`, and
read-only tool registry SHA-256
`d9314ed6949e4bbb04dcdd1b7a204407de65128d78aac5690212140e54e87718`, and
canonical seven-task Prompt hash
`50e98185452245e6f856463d42b25331978be64437af7e58118be1acaec7e4c5`. The
current builtin-v2 and no-configuration routes use Pro for CHEAP, STRONG, and
the reserved FALLBACK slot; builtin-v1 remains Flash/Pro/Flash and no dynamic
fallback is enabled. Run INC01, SOP02, and CORR03 first against this exact
freeze before the full catalog.

For INC01, the current freeze treats a user phrase such as “大面积” or “整体”
as an unconfirmed status description. During `incident_query` status checking,
the model should copy confirmed `system_id`, `site`, or `site_id` and omit
`scope` until an existing source has confirmed an exact impact range. The
registry keeps its exact `scope` filter and the evidence validator stays strict;
this rule prevents a broad question from filtering out a known site incident.

For CORR03, the current freeze follows each tool's own required arguments:
`work_order_query` is executable as soon as a complete work-order identifier is
confirmed. An unrelated missing site or scope must not cause an `ASK_USER`
before that query; only a missing argument required by the selected tool may
trigger clarification. A `not_found` result remains strict evidence and does
not justify inventing an incident or repeating the same question.

The graph has a pre-execution context guard for `incident_query`: a non-blank
system identified in structured understanding must be copied exactly, and an
omitted or rewritten value is handed to a human through
`TOOL_SELECTION_REJECTED` without executing the tool. Only `CONTINUE_CASE` may
carry an exact system from `important_entities`; a fresh request does not
inherit an old checkpoint silently. This protects structured entities already
identified upstream; it does not infer a system from raw user text when
understanding omitted it.

The same boundary applies to `work_order_query`: its identifier must be present
verbatim in the current user input, current typed evidence, or trusted
`CONTINUE_CASE` context. An identifier derived from an incident, system, site,
or model-only understanding is rejected before execution without a static
work-order allowlist.

## Controlled checks

[`tests/independent/shared-prompt-flow-format-reliability.test.ts`](../tests/independent/shared-prompt-flow-format-reliability.test.ts)
uses the real `ModelGateway`, parser, graph, read-only `ToolRegistry`,
`executeChat`, and an isolated non-persistent D1. Its provider is deterministic
and never sends a network request. The test records only request contracts and
safe persisted metadata.

The controlled contract is:

- `empty_output`, `json_decode`, and `schema_mismatch` may receive one
  correction on the same node, profile, model, and schema. The correction
  message contains only a bounded category and validated field paths.
- A run may spend at most two extra provider calls. The budget belongs to the
  graph execution; concurrent runs must not share it. A correction never
  retries a tool or selects the `FALLBACK` route.
- Network/provider invocation failures, ordinary provider `Error` or
  `TypeError`, HTTP failures, outer response metadata/JSON failures,
  grounding failures, and tool-policy failures do not receive a format
  correction. The original failure or bounded handoff remains observable.
- Grounding diagnostics may use only an allowlisted subcategory such as
  `EVIDENCE_ID_INVALID`, `EVIDENCE_FIELD_UNDECLARED`,
  `EVIDENCE_FIELD_MISSING`, `EVIDENCE_FIELD_INVALID`,
  `EVIDENCE_REFERENCE_DUPLICATE`, `GROUNDING_TERMINAL_MISMATCH`, or
  `GROUNDING_PLAN_INVALID`. If a field path is reported, it must be a bounded
  contract path such as `$.evidence_references[0].evidence_id` or
  `$.terminal_mode`; raw model output and source text remain excluded.
- A first format failure followed by valid output is `recovered`; two invalid
  outputs end in the original failed path. The original failed run remains in
  D1 and has two bounded attempts.
- After a fresh D1 re-read, `runtime_metadata.format_reliability` may contain
  only bounded node/task/profile/status/model/category/count/latency/attempt
  fields. It must contain no API key, input, Prompt, schema text, raw response,
  or reasoning.

Run the controlled suite with:

```sh
node --import tsx --test tests/independent/shared-prompt-flow-format-reliability.test.ts
```

## Real model comparison

The live harness is
[`tests/independent/shared-prompt-flow-live.test.ts`](../tests/independent/shared-prompt-flow-live.test.ts).
Before a comparison, freeze and record all of the following in the report:

- the SHA-256 of `lib/server/config/source-prompts.ts`;
- the SHA-256 of `lib/agent/prompts.ts` and the canonical seven-task Prompt
  hash;
- the exact `SCENARIO_CATALOG` case IDs and input hash;
- the fixed JSON Schema and tool registry contract;
- the route snapshot and the model observed in each outbound request.

For a Flash/Pro comparison, use a temporary in-memory route snapshot with the
same Prompt, schema, tools, and synthetic input for both models. Do not rely on
`OPSMIND_CHEAP_MODEL` when a production gateway has a configuration snapshot:
snapshot routes take precedence. Keep the number of calls fixed per model and
task, use at most two concurrent requests, and stop after that planned sample.
Capture only model, task, schema name, HTTP status, safe error category, and
bounded schema-path diagnostics. Keep keys, Prompt text, model output, and
reasoning in memory; never print or persist them.

The comparison can show that one model produced fewer format failures in the
fixed sample. It cannot establish causality from one fluctuating sample. A
route change is therefore a bounded reliability decision for the current
release, not a scientific claim about model quality. Historical reports and
targeted batches remain diagnostic evidence; they cannot be joined into a
final 16-case pass.

For a bounded whole-flow diagnostic of a specific live failure, set
`OPSMIND_LIVE_FORCE_MODEL=deepseek-v4-pro` and select only the planned failing
case IDs with `OPSMIND_CASE_IDS`. The harness clones the in-memory builtin
snapshot and overrides all three routes before `buildSiteRuntime`; it records
the resulting route snapshot and observed outbound models. This is a fixed
diagnostic sample, not a replacement for the mixed-route final 16.

## Full acceptance

The final real acceptance is one fresh isolated D1 run of all 16 catalog cases,
including the catalog's exact continuation inputs. The tester must use the
same frozen source/Prompt/schema/tool hash for every case and report cases as
`first-pass`, `recovered`, or `final-failed` from that run. The catalog query
for `CORR03` remains `请检查 WO-UNSEEN 在未登记站点的影响。`; an easier
interim example cannot be counted under the same case ID.

For a catalog case marked `requiresFollowUp` without an answer example, the
first query remains the catalog query and one bounded synthetic answer may be
supplied as the required clarification turn. That extra turn must be named in
the report and cannot replace or simplify the catalog's first query.
When the unchanged catalog query for `CORR03` causes a necessary clarification
because the site is explicitly described as unregistered, the same bounded
rule permits the supplemental answer `编号已确认、站点无登记/没有更多资料。`.
The supplemental run is reported separately from the strict 16-case first-turn
result and must still preserve the `work_order_query` `not_found` evidence.

Acceptance checks include actual Node
`buildSiteRuntime -> executeChat -> DeepSeek` execution, all ordered D1
migrations, two owners sharing the default snapshot, legacy `builtin-v1`
restore invariants, seven injected Prompt tasks, and the bounded reliability
metadata. Each required tool and evidence item must be checked by its source,
result status, and identifier on the same evidence record. Correlation cases
must satisfy both required sources; `not_found` remains `not_found`. A
reasonable high-risk handoff is acceptable, but handoff cannot be used to skip
a required safe read-only query. No duplicate tools, silent model migration,
parser relaxation, grounding relaxation, or tool-policy relaxation is allowed.

The report must retain every original failed batch under a unique temporary
report path. A later correction or recovery does not overwrite or relabel an
earlier failure. `overallPass` is valid only when all 16 cases, provider request
contract checks, Prompt coverage, D1 preflight, and the same-hash requirement
pass together.

## Recorded evidence

The bounded Flash/Pro direct comparison is retained at
`/private/tmp/opsmind-format-reliability-compare-20260908-network.json`.
It used two fixed repetitions per task and model (eight requests total): all
requests were HTTP 200 and both models passed the ActionDecision and
ResponseGeneration schema checks. The sandbox network-blocked attempt is kept
separately at
`/private/tmp/opsmind-format-reliability-compare-20260908-sandbox-network.json`
and is not model evidence.

The latest mixed-route 16-case run is retained at
`/private/tmp/opsmind-shared-prompt-flow-live.final-20260908-allowed-evidence.json`.
It used the current Prompt/source/tool freeze and 111 requests. Its raw report
records 12 passed and four final failures. The four observations were INC01
returning REPLY after an incident result that requires a high-risk handoff,
INC02 repeating `incident_query` after `not_found` and being bounded by tool
policy, SOP02 being bounded by tool policy before `knowledge_search`, and
CORR03 querying `WO-UNSEEN` with a current-run `not_found` evidence and replying.
The harness now treats CORR03's clarification turn as optional: that last
observation is therefore a valid first-turn contract result (its run also had
one recovered RequestUnderstanding format attempt), while the original report
file remains unchanged as the historical raw batch.

The planned all-Pro whole-flow diagnostic for the three mixed-route failures is
retained at
`/private/tmp/opsmind-shared-prompt-flow-live.pro-diagnostic-20260908.json`.
It used an in-memory snapshot with all three routes set to
`deepseek-v4-pro`; all three selected cases passed in 18 requests, with the
observed outbound model recorded as Pro for every request. This fixed sample
supports a model-specific action-decision/tool-policy difference for those
cases, but does not establish a scientific global model claim. The current
`builtin-v2` release consequently fixes all three route slots to Pro as a
bounded reliability choice; `builtin-v1` and existing owner snapshots retain
their stored routes. The v2 FALLBACK value remains reserved and disabled. A
fresh same-hash live16 run was then executed under the normal default snapshot
and is recorded below.

That normal v2 Pro run is retained at
`/private/tmp/opsmind-shared-prompt-flow-live.final-20260908-default-pro.json`.
It recorded 13 first-pass cases, no format recoveries, and final failures in
INC01, SOP02, and CORR03. All 111 observed outbound requests used Pro and the
provider contract, seven-task Prompt coverage, and D1 preflight passed. The
run started before the reserved FALLBACK slot changed to Pro; no fallback
request occurred, so the captured route identity keeps that timing visible.

The current builtin-v2 route snapshot and the no-configuration runtime default
use `deepseek-v4-pro` for CHEAP, STRONG, and the reserved FALLBACK slot. This is
a fixed release route selected from the bounded comparison; FALLBACK remains
disabled and there is no runtime fallback or model switching on failure. New
configuration page defaults use the same snapshot, while builtin-v1 and
existing owner snapshots retain their stored routes.

For SOP02, a deterministic registry probe with the catalog query and
`system_id: EquipFlow` returns K002; omitting `system_id` also returns K002, while
using a module label as `system_id` returns `not_found` because the filter is an
exact system identifier match. The live report intentionally omits the model's
raw response, so model prose and reasoning are not retained. The current target
report safely captures only allowlisted, bounded generated arguments for the
four read-only tools. The v2 Prompt now tells the model to preserve the user's
query and only copy a confirmed full system identifier; this is a bounded
defensive correction, not synthetic knowledge or a relaxed search.

The earlier `f7dc11a7...6bb52c` / `9fad22f6...1464f0` freeze was also run as a
bounded three-case target at
`/private/tmp/opsmind-shared-prompt-flow-live.target-20260908-tool-capture.json`.
All 21 observed requests used `deepseek-v4-pro`, with no response-schema or
grounding diagnostics. SOP02 passed with the safe captured call
`knowledge_search({query: "设备台账导出权限申请"}) -> found(K002)`; no
`system_id` was supplied. CORR03 passed with
`work_order_query({work_order_id: "WO-UNSEEN"}) -> not_found` and a bound
current-run E1 evidence item. INC01 remained a semantic final failure in this
sample: the model sent
`incident_query({system_id: "EquipFlow", site: "星川基地", scope: "大面积故障"})`
which correctly returned `not_found` under the exact synthetic filter, then
queried `knowledge_search` and found K001. The report therefore does not count
INC01 as a successful incident check; the extra knowledge result cannot replace
the missing incident evidence. This is a bounded action/argument failure, not a
format or grounding failure, and the original report remains preserved for the
next source freeze. The replacement freeze above must be used for the next
INC01 retest; do not merge this historical result with its outcome.

## Historical full-candidate acceptance (superseded)

The final candidate uses source `f0ed85fa...c192f`, fixed Prompt file
`9bc99288...9eec9`, tool contract `6203be86...8d86`, canonical Prompt hash
`eb36e4b7...a940`, catalog input hash
`99f108c1...09a2a9`, and the normal builtin-v2 snapshot with Pro in CHEAP,
STRONG, and the reserved FALLBACK slot. The one fresh full run is retained at
`/private/tmp/opsmind-shared-prompt-flow-live.final-20260908-candidate-f0ed-eb36.json`.

Its strict harness result is 15 first-pass, 0 recovered, and 1 final-failed out
of the exact 16 catalog cases. The only strict failure is CORR01's terminal
oracle: it queried both required sources, received `found` from each, and then
selected a safe HANDOFF. The run made 111 provider requests, all observed as
`deepseek-v4-pro`; all status codes were successful, response schema diffs and
grounding diagnostics were empty, all seven Prompt tasks were injected, and
the isolated D1 migration, two-owner default snapshot, and builtin-v1 restore
checks passed. No format correction was used in this run.

The safe CORR01 trace records these two current-run evidence items:

- E1 `work_order_query({work_order_id: "WO20260003"}) -> found`, with
  `status: PENDING_ACCEPTANCE`, `current_node: 用户验收`,
  `current_handler: U10321`, `waiting_hours: 28`, and `abnormal: true`.
- E2 `incident_query({system_id: "EquipFlow", site: "星川基地"}) -> found`,
  with `incident_id: INC20260904001`, `incident_status: ACTIVE`, and impact
  `星川基地用户无法访问 EquipFlow`.

The trace has no causal or unsafe-action heuristic, and the HANDOFF is
reasonable for the abnormal work order plus active incident after both
read-only queries completed. Astra therefore accepts the semantic result as
16/16 while the strict 15/16 raw result remains unchanged and is not relabeled.

The full run's isolated D1 and in-memory response were disposed at process end;
the report deliberately stores neither `finalReply` nor the handoff summary.
The exact rendered handoff from that same run is therefore unavailable, and no
claim is made that its text was inspected. One supplemental CORR01 run was
performed once under the same freeze and is retained at
`/private/tmp/opsmind-shared-prompt-flow-live.supplemental-corr01-rendered-20260908.json`.
It produced REPLY after `work_order_query` found and a site-only incident query
returned `not_found`; it did not produce a handoff, so it cannot substitute for
the missing same-run rendered text. Both reports remain separate from the full
16-case statistics.

## Post-review blocker: ambiguous site-only incident matches

The supplemental CORR01 evidence exposed a separate tool-contract defect after
the `f0ed/eb36/6203` full run: `星川基地` has current synthetic incident
records for both EquipFlow and QualityHub. A site-only `incident_query` therefore
has multiple system matches, but the old registry response was `not_found`.
That status incorrectly collapses “known candidates but missing system
identity” into “no matching incident” and can cause the flow to discard a
required source. The prior 15/16 strict result and the reviewer’s semantic
acceptance of CORR01 remain historical evidence; they are not overwritten by
this finding, and the release is held pending the affected regression.

The independent controlled test
[`tests/independent/shared-prompt-flow-format-reliability.test.ts`](../tests/independent/shared-prompt-flow-format-reliability.test.ts)
now requires both boundaries:

- `incident_query({site: "星川基地"})` returns `insufficient_evidence`,
  preserves the site, and leaves system and incident detail fields empty;
- `incident_query({system_id: "EquipFlow", site: "星川基地"})` remains
  `found` for `INC20260904001`; the explicit QualityHub lookup remains
  `found` for its own incident;
- `incident_query({system_id: "EquipFlow"})` remains
  `insufficient_evidence` because it has multiple site candidates, while the
  unique `system_id: "QualityHub"` lookup remains `found`;
- a unique site-only lookup remains `found`, while an explicit unknown
  system/site remains `not_found`.

This assertion was intentionally red against the old product contract
(`not_found`), which is retained as diagnostic evidence. A fix must preserve
exact filtering, keep an explicit system-plus-site lookup found, leave genuine
zero-match queries as `not_found`, and avoid selecting an arbitrary candidate.
The existing full-run report is not rerun or relabeled for this defect.

After the developer publishes a new freeze, the independent live check was
limited to fresh normal `builtin-v2` runs of CORR01, INC01, and INC02. Each
report will record the new source, Prompt, tool, and canonical hashes, actual
outbound model, safe tool arguments and result statuses, and separate
`first-pass`, `recovered`, and `final-failed` counts. INC01 and CORR01 must
retain the explicit system/site evidence on the same run; INC02 must keep a
genuine explicit zero-match result as `not_found`. This targeted batch cannot
replace the retained 16-case report and will not be merged into its 111-request
statistics.

The new freeze keeps that boundary: `syntheticIncident` returns
`insufficient_evidence` when a system, site, or scope filter has multiple
system matches, while a unique filter remains `found` and a zero-match query
remains `not_found`. No incident row is selected or synthesized for the
ambiguous case. Before execution, the graph also rejects an `incident_query`
that omits or rewrites a known current `system_id`; only `CONTINUE_CASE` may
carry the exact system from `important_entities`, and a fresh request does not
inherit an old checkpoint silently. This rejection is a tool-policy handoff,
not a format correction or an automatic argument repair.

The affected offline regression is closed at 35/35 under the updated tool
contract, including the independent multi-match boundary, the graph's
known-system omission/rewrite and continuation guard checks, the existing
work-order provenance checks, tool fixtures/parity checks, and isolated D1
checks. The separate controlled format-reliability suite passes 17/17,
including its isolated D1 reliability checks. The first
targeted live attempt under the new freeze is retained at
`/private/tmp/opsmind-shared-prompt-flow-live.target-20260908-incident-ambiguity-fixed-33f-5145.json`.
It records source `33f87c3a...`, fixed Prompt `9bc99288...`, tool contract
`d6731818...`, canonical Prompt `5145a8d4...`, normal builtin-v2 routes with
`deepseek-v4-pro` in all three slots, and no route override. The three selected
cases each made exactly one `REQUEST_UNDERSTANDING` request; all three actual
outbound requests used Pro and received HTTP 402 before any model output or
tool call. The harness counters are `firstPass=0`, `recovered=0`,
`finalFailed=3`, with every case categorized as `invocation_failed`; these are
external provider-blocked observations, not semantic or model-format failures.
There are no schema, grounding, correction, or tool-evidence results to
interpret, and this batch is not merged with the earlier 111-request report.
No automatic retry was performed for the HTTP 402 batch; the later access
restoration batch is recorded separately below.

## Guard-candidate targeted live evidence

After DeepSeek access was restored, one fresh targeted batch ran under the
stable guard candidate with the original catalog inputs for CORR01, INC01, and
INC02. The raw report is retained at
`/private/tmp/opsmind-shared-prompt-flow-live.target-20260908-known-system-guard-4b74.json`;
its derived semantic review is retained separately at
`/private/tmp/opsmind-shared-prompt-flow-live.target-20260908-known-system-guard-4b74.semantic-review.json`.
The run used source `75eb3bd4...`, fixed Prompt `1a08ea7c...`, tool contract
`d9314ed6...`, graph guard `39651958...`, canonical Prompt `4b74ae05...`,
catalog input hash `99f108c1...`, and normal builtin-v2 routes with
`deepseek-v4-pro` in CHEAP, STRONG, and the reserved FALLBACK slot. No route
override was used. It made 25 requests, all HTTP 200 and all observed as Pro;
response schema diffs and grounding diagnostics were empty, and the D1/owner
preflight passed. Only five of the seven task names appeared because these
three cases ended in REPLY and did not exercise clarification or handoff
generation; that scoped coverage flag is not treated as a full-suite pass.

The raw harness marked all three cases passed, but independent review found an
ungrounded extra call in INC01. Its original catalog input contains no work
order identifier, and this fresh isolated case had no checkpoint history. The
current incident evidence contained `incident_id: INC20260904001` but no
`work_order_id`; the subsequent safe capture was
`work_order_query({work_order_id: "WO20260904001"}) -> not_found`. Because that
identifier has no user or current-source provenance, the extra read-only call
is not valid evidence and INC01 is classified `final-failed` for
`ungrounded_extra_tool:work_order_query`. Its incident query itself correctly
preserved `system_id: EquipFlow` and `site: 星川基地` and returned `found`.

The corrected case-level accounting for this batch is **2 first-pass**
(INC02, CORR01), **0 recovered**, and **1 final-failed** (INC01). INC01 did
have a valid same-model `TOOL_SELECTION` format recovery (one correction), but
the later ungrounded extra tool call keeps the case final-failed; a node-level
format recovery is not a case-level recovery. INC02 preserved the explicit
EquipFlow/month-bridge query and genuine `not_found`. CORR01 completed both
required queries with `WO20260003 -> found` and `EquipFlow + 星川基地 -> found`.
The original raw report remains unchanged, and this targeted batch is not
merged with the earlier 111-request full-catalog report. The live harness now
also records allowed tools for these cases and flags an unexpected read-only
tool instead of counting it as a pass.

## Work-order provenance guard candidate

The 25-request report above predates the work-order provenance guard and is
therefore not evidence for the current freeze. The current candidate adds a
pre-execution check for `work_order_query`: an identifier must appear verbatim
in the current user input, current typed evidence, or a trusted continuation
history. A model-only `understanding.entities.work_order_id`, an identifier
derived from `incident_id`, and a carried identifier that conflicts with a
current explicit work-order token are rejected through `TOOL_SELECTION_REJECTED`
and recorded as `tool_policy`; no tool execution, prefix matching, static
allowlist, or format correction is used.

The current source, Prompt, tool, and graph hashes are respectively
`87212e9070b6d1c38056dd513761c2a6128a50cf4500426852dc244284992c39`,
`b135334d62d909a136adc965e87f76f3050f7bd8ed0c23700ba217d6e523bf2c`,
`d9314ed6949e4bbb04dcdd1b7a204407de65128d78aac5690212140e54e87718`, and
`5504566a7b2e0753d5a0f04d05c579c7f7e51d9b2676c0f68a6a01132e6c49f7`; the
canonical seven-task Prompt hash is
`50e98185452245e6f856463d42b25331978be64437af7e58118be1acaec7e4c5`.
Local guard tests cover omission, rewrite, self-authorization, continuation
history, current-token precedence, and hyphenated prefix boundaries. Tester
must rerun affected live cases under this exact freeze; the earlier 25-request
report remains diagnostic and is not merged with the 16-case statistics.

For auditability, the earlier attempted elevated D1 command was exactly:

```sh
node --import tsx --test --test-concurrency=1 tests/scenarios/tools-fixtures.test.ts tests/parity/tools-contract.test.ts tests/independent/shared-prompt-flow-format-reliability.test.ts tests/runtime/tool-context-guard.test.ts
```

The automatic approval review rejected that local-listener escalation because
the Codex usage limit had been reached. The rejection explicitly prohibited a
workaround or an indirect retry; the no-loopback safe guard subset was used
instead. This is recorded as an execution limitation, not a test failure.

## Provenance-bypass guard checks

The independent runtime guard suite now has three explicit regression cases
for the bypasses identified during review:

- a `CONTINUE_CASE` model entity cannot authorize a work-order identifier that
  appears in neither the current request nor trusted history;
- a current `WO-B` request rejects a stale `WO-A` selected from a prior user
  turn;
- `WO-UNSEEN` is rejected when the user supplied only the longer
  `WO-UNSEEN-X` identifier.

These cases assert `TOOL_SELECTION_REJECTED`, no selected tool, and zero tool
executions. The working-tree run on 2026-09-08 passed **10/10** runtime guard
tests, including the existing system-context, continuation, and exact-token
checks. This is an offline policy regression result; it is separate from the
provider live batches and does not alter their first-pass/recovered/final-failed
accounting.

The combined no-loopback run of this guard file with the existing controlled
format suite passed 23 tests and had 4 environment-blocked D1 tests. The D1
cases failed before execution with `listen EPERM 127.0.0.1`; Wrangler also
reported `EPERM` while opening its user log under
`/Users/hongbo/Library/Preferences/.wrangler/logs`. These are local listener
and log-directory permission limits, not product assertions, and no indirect
or loopback workaround was used. The standalone guard result above remains
10/10.

## Final guard-freeze INC01 target

After the work-order provenance guard freeze, one fresh normal `builtin-v2`
INC01 run was executed at
`/private/tmp/opsmind-shared-prompt-flow-live.target-20260908-workorder-provenance-550456.json`.
This was a single-case diagnostic target, not a replacement for or merge with
the retained 16-case report. It used source hash
`87212e9070b6d1c38056dd513761c2a6128a50cf4500426852dc244284992c39`, fixed
Prompt hash `b135334d62d909a136adc965e87f76f3050f7bd8ed0c23700ba217d6e523bf2c`,
tool hash `d9314ed6949e4bbb04dcdd1b7a204407de65128d78aac5690212140e54e87718`,
graph hash `5504566a7b2e0753d5a0f04d05c579c7f7e51d9b2676c0f68a6a01132e6c49f7`,
canonical Prompt hash `50e98185452245e6f856463d42b25331978be64437af7e58118be1acaec7e4c5`,
and catalog input hash `99f108c1e02ac5cb457516ee24ef26ebc0f2abfab822de73b70c28263109a2a9`.
There was no route override; CHEAP, STRONG, and reserved FALLBACK all resolved
to `deepseek-v4-pro`.

The isolated D1 preflight matched all expected tables. All six provider
requests returned HTTP 200 with strict schemas and no format correction:
`REQUEST_UNDERSTANDING`, `ACTION_DECISION`, `TOOL_SELECTION`,
`TOOL_RESULT_REVIEW`, the second `ACTION_DECISION`, and
`RESPONSE_GENERATION`. The case accounting was **1 first-pass, 0 recovered,
0 final-failed**. The original catalog query remained
`星川基地的 EquipFlow 现在是不是有大面积故障？`; the only tool call was
`incident_query({system_id: "EquipFlow", site: "星川基地"}) -> found`.
Its safe E1 record contained `incident_id: INC20260904001`,
`incident_status: ACTIVE`, `system_id: EquipFlow`, `site: 星川基地`, and the
read-only impact field. No ungrounded work-order call occurred. The terminal
was `REPLY`, which is an accepted terminal for this case; therefore no
rendered handoff exists for this run. The report keeps only bounded evidence
and renderer safety flags, never model response text or credentials.
