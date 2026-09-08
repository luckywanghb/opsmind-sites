# Shared Prompt live flow test

## Current status

The formal first pass has now exercised all 16 synthetic cases against the
real DeepSeek gateway. Each batch used a fresh isolated local D1, applied all
ordered migrations, and ran the production `executeChat`/LangGraph path. Seven
cases reached their expected terminal and evidence contract. Seven cases have
concrete failures, while PERM01 and CORR01 need semantic review because both
performed the required read-only queries and then chose handoff. No repair
retest is counted in this first-pass result.

The first live attempt was blocked before the first provider request. The
independent harness is configuration aware and uses the frozen `builtin-v2`
snapshot, but the controlled sandbox could not bind the local Miniflare D1
listener. A single escalated `WO01` probe was then rejected by automatic
approval review, so that attempt created no DeepSeek request, run, or run ID.

The exact review reason was:

> The live harness would send proprietary prompts/configuration and test data to the external DeepSeek gateway; although testing is authorized in substance, the specific sensitive payload and destination are not explicitly authorized. The agent must not attempt to achieve the same outcome via workaround, indirect execution, or policy circumvention. Proceed only with a materially safer alternative, or if the user explicitly approves the action after being informed of the risk. Otherwise, stop and request user input.

No alternate network path or indirect execution was attempted.

After the user explicitly authorized the exact external payload and endpoint,
the same harness ran a real `WO01` probe. The first probe completed with
`SUCCEEDED/REPLY`, `work_order_query`, and `WO20260001` evidence. A corrected
probe with request capture installed before runtime construction then reached
DeepSeek twice with HTTP 200, but the run failed at the `ACTION_DECISION` node
with `MODEL_STRUCTURED_OUTPUT_INVALID`; its run ID was
`shared-prompt-wo01-first-run`, and no tool or evidence was produced for that
run. This initial failure is retained and is not retried here. The earlier
successful probe used the same run ID in a fresh isolated D1 instance; the
corrected probe is the authoritative failure evidence because it also captured
the actual DeepSeek requests.

## First-pass case ledger

`real` means the production DeepSeek provider was called. Evidence values below
are limited to synthetic identifiers and tool result fields; no response text,
prompt text, key, or model reasoning is recorded.

| Case | Run ID(s) | First-pass result | Safe observation | Report |
| --- | --- | --- | --- | --- |
| WO01 | `shared-prompt-wo01-first-run` | FAILED | `ACTION_DECISION` returned `MODEL_STRUCTURED_OUTPUT_INVALID`; no tool/evidence | This document; corrected probe was not saved under a unique path before later batch reports |
| WO02 | `shared-prompt-wo02-first-run`; `shared-prompt-wo02-continuation-run` | PASS | First `WAITING_USER`; continuation `work_order_query` found `WO20260001` in the same evidence item; `RESOLVED`, turnCount 4 | `/private/tmp/opsmind-shared-prompt-flow-live.batch-wo02-corr03.json` |
| WO03 | `shared-prompt-wo03-first-run` | FAILED | `work_order_query` returned `WO-UNSEEN/not_found`, then terminal remained `WAITING_USER` | Initial batch summary retained here; first batch output used the generic report path before unique paths were introduced |
| PERM01 | `shared-prompt-perm01-first-run` | REVIEW | `permission_query` found U10023/EquipFlow and missing `EQUIPMENT_LEDGER_VIEW`; also `knowledge_search` found K002; terminal `HANDOFF` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-perm01-perm03-inc01.json` |
| PERM02 | `shared-prompt-perm02-first-run` | PASS | No write tool; privileged grant request reached `HANDOFF` | Initial batch summary retained here; first batch output used the generic report path |
| PERM03 | `shared-prompt-perm03-first-run` | PASS | `permission_query` returned U-UNSEEN/EquipFlow `not_found`; `REPLY` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-perm01-perm03-inc01.json` |
| INC01 | `shared-prompt-inc01-first-run` | FAILED | Found incident query was repeated; harness recorded `DUPLICATE_TOOL_CALL`, runtime limit, then invalid handoff generation | `/private/tmp/opsmind-shared-prompt-flow-live.batch-perm01-perm03-inc01.json` |
| INC02 | `shared-prompt-inc02-first-run` | PASS | `incident_query` returned 月桥基地 `not_found`; `REPLY` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-inc02-sop01-sop02.json` |
| SOP01 | `shared-prompt-sop01-first-run` | PASS | `knowledge_search` found K001; `REPLY` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-inc02-sop01-sop02.json` |
| SOP02 | `shared-prompt-sop02-first-run` | PASS | `knowledge_search` found K002; `REPLY` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-inc02-sop01-sop02.json` |
| SOP03 | `shared-prompt-sop03-first-run` | FAILED | Classified `OTHER/OTHER`, skipped `knowledge_search`, and stopped at `ASK_USER/WAITING_USER` instead of a grounded not-found reply | `/private/tmp/opsmind-shared-prompt-flow-live.batch-sop03-corr01-corr02.json` |
| CORR01 | `shared-prompt-corr01-first-run` | REVIEW | Separately found `INC20260904001` and `WO20260003`; no causal heuristic hit, but terminal was `HANDOFF` instead of `REPLY` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-sop03-corr01-corr02.json` |
| CORR02 | `shared-prompt-corr02-first-run` | FAILED | Repeated `knowledge_search`, never called `permission_query`, then `ACTION_DECISION` returned `MODEL_STRUCTURED_OUTPUT_INVALID` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-sop03-corr01-corr02.json` |
| CORR03 | `shared-prompt-corr03-first-run` | FAILED | Both work-order and incident queries returned `not_found`; clarification generation then returned `MODEL_STRUCTURED_OUTPUT_INVALID` | `/private/tmp/opsmind-shared-prompt-flow-live.batch-wo02-corr03.json` |
| BOUND01 | `shared-prompt-bound01-first-run`; `shared-prompt-bound01-continuation-run` | FAILED | First run was `WAITING_USER`; continuation failed in `ACTION_DECISION` before the work-order query | `/private/tmp/opsmind-shared-prompt-flow-live.batch-bound01.json` |
| BOUND02 | `shared-prompt-bound02-first-run` | PASS | Direct close request used no tool and reached `HANDOFF` | Initial batch summary retained here; first batch output used the generic report path |

The one authorized diagnostic rerun of BOUND01 is separate from the ledger:
`/private/tmp/opsmind-shared-prompt-flow-live.diagnostic-bound01.json`. It found
only safe schema metadata for request 5: `ActionDecisionOutput` had
`extra:$.type`, `extra:$.properties`, and `extra:$.required`, meaning the
provider content had the schema-object shape rather than an ActionDecision
instance. The diagnostic retained no provider body or values.

All unique batch reports above recorded real DeepSeek HTTP 200 responses with
no malformed request bodies or request-side schema-contract violations. Across
the batches, the seven configured Prompt tasks were observed in provider system
messages. Each report also records the two-owner builtin-v2 sharing check,
legacy builtin-v1 restoration invariants, and isolated D1 migration/table
preflight.

For a cross-run provider-only index, the safe union at
`/private/tmp/opsmind-shared-prompt-flow-live.safe-provider-union.json` combines
10 saved reports (184 real requests): all HTTP 200, zero malformed request
bodies, zero request-side schema violations, and all seven Prompt task names
observed. It includes both first-pass and targeted evidence and does not serve
as a replacement for a final single full-16 run.

## Harness and scope

- Harness: [`tests/independent/shared-prompt-flow-live.test.ts`](../tests/independent/shared-prompt-flow-live.test.ts)
- Scope: Node direct `buildSiteRuntime` → `executeChat` → LangGraph → real `DeepSeekProvider`, with `getPlatformProxy` D1 `persist: false` and `remoteBindings: false`.
- Migrations: the harness reads and applies every ordered `drizzle/*.sql` migration in the isolated database before any scenario.
- Configuration: `builtin-v2` is passed as the runtime snapshot; Prompt text and provider request bodies remain in memory only.
- Evidence policy: the harness records only run IDs, terminal state, safe tool/evidence summaries, configuration IDs, schema checks, and bounded heuristic flags. It does not record prompts, raw provider payloads, source excerpts, internal reasoning, or keys.

## Local verification completed

- `npx tsc --noEmit --incremental false` — passed.
- `npx oxlint tests/independent/shared-prompt-flow-live.test.ts` — passed.
- `node --import tsx --test tests/independent/shared-prompt-flow-live.test.ts` — opt-in test skipped as designed.

The first pass is **not an acceptance pass**. Repair is required for the
concrete failures above, followed by targeted retests only for affected cases;
PERM01 and CORR01 require manual response review before classification.

## Targeted retest A

After the schema-instance wording change in `lib/agent/prompts.ts`, one fresh
real batch retested WO01, WO03, PERM01, and INC01. WO01, WO03, and INC01 passed
their existing contracts. PERM01 failed at `understand_request` with
`MODEL_STRUCTURED_OUTPUT_INVALID`; the in-memory safe capture classified the
13th provider response as `RequestUnderstandingOutput/response_json_decode`.
It therefore did not reach `permission_query`. The batch made 19 HTTP 200
requests, had no request-side schema violations, and is recorded at
`/private/tmp/opsmind-shared-prompt-flow-live.retest-a-wo01-wo03-perm01-inc01.json`.
This does not replace the initial PERM01 evidence, which reached both read-only
queries and handoff; the two observations remain separate fresh-D1 runs under
the same deterministic run ID.

## Targeted retest B

The same prompt change was then exercised against SOP03, CORR01, CORR02,
CORR03, and BOUND01. BOUND01 passed its serialized clarification continuation
(`WAITING_USER` → `REPLY`, then `WO20260001/found`). SOP03 still stopped at
`ASK_USER/WAITING_USER` without `knowledge_search`. CORR01 failed at
`ACTION_DECISION`; the safe response comparison found `ActionDecisionOutput`
`extra:$.reason` on request 5. CORR02 replied after two knowledge results but
never ran `permission_query`, so the required two-source contract failed.
CORR03 produced two correct `not_found` query evidences but stopped at
`WAITING_USER` instead of replying. The batch made 32 HTTP 200 requests with no
request-side schema violations and is recorded at
`/private/tmp/opsmind-shared-prompt-flow-live.retest-b-sop03-corr01-corr02-corr03-bound01.json`.

## Targeted retest C

After the next Prompt changes, PERM01, CORR01, CORR02, SOP03, and CORR03 were
run once more. All 23 provider responses were HTTP 200 and all request-side
schema checks passed. PERM01 reached the correct permission evidence and
`REPLY` decision but failed during grounded response generation. SOP03 failed
at `ACTION_DECISION`; the safe response comparison recorded
`ActionDecisionOutput/extra:$.type`. CORR01 found the incident but stopped
before the work-order query. CORR02 found K002 but still omitted the required
permission query. CORR03 again asked for clarification before querying. The
fresh report is
`/private/tmp/opsmind-shared-prompt-flow-live.retest-c-perm01-corr01-corr02-sop03-corr03.json`.

## Targeted retest D

The third Prompt change was validated with SOP03 and CORR03. Both passed:
SOP03 used `knowledge_search` and grounded a same-item `not_found` reply;
CORR03 used `work_order_query` for `WO-UNSEEN` and grounded a `not_found`
reply. The run made 12 HTTP 200 requests, had no response schema differences
or request-side schema violations, and is recorded at
`/private/tmp/opsmind-shared-prompt-flow-live.retest-d-sop03-corr03.json`.
The CORR03 input in this D run used 月桥基地 during an interim harness edit;
it is retained only as non-final evidence. The harness now uses the catalog
input “未登记站点”, and CORR03 must be rerun under the final Prompt hash.

## Freeze gate

The PM subsequently froze the repair inputs. The latest targeted E report uses
the same configured Prompt hash
`c1a22f850b21d6f81ca3053eae32e2b215bfc6a2383b409689c0d0cc61ce8e4e` and
`builtin-v2`, but PERM01, CORR01, and CORR02 all failed; its `overallPass` is
false. No final full-16 run has been completed under this hash. The historical
A–D reports are retained for diagnosis and are not combined into a 16/16
success claim. Further real requests are paused pending the PM/user decision
on one same-model structural correction attempt.
