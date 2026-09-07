# MVP1 release gates

Status: pending implementation and independent verification. This file is a release checklist, not evidence of a pass.

## Frozen source and role handoffs

All product code and fixes use Luna / Max. After implementation stabilizes, record the exact source state before dispatching a fresh Luna / Max Independent Tester. Dispatch Astra / Low Reviewer against the same state plus test evidence. Any subsequent fix invalidates affected evidence and must be rechecked. A fresh Luna / Max Delivery Reporter records the exact results and remaining limitations. Parent handles Sites secrets, source push, saved version and private publication.

## Required evidence

| Area | Observable acceptance |
|---|---|
| Runtime | Actual Sites Worker bundle builds; LangGraph invocation succeeds in Worker, not merely Node. |
| Input and model | Arbitrary natural-language input reaches configured DeepSeek; missing key, timeout and invalid structured response fail honestly with sanitized errors. Production has no mock fallback. |
| Read-only agent | Accepted four tools, deterministic fixtures and lexical knowledge retrieval; model selects actions/tools under validated schemas and bounded loops. |
| Grounding | Final factual fields resolve to validated evidence from this run. Historical evidence, model rationale and tool review prose cannot supply facts. Tampered/invalid references fail closed. |
| Continuity | ASK_USER and a later reply form separate runs on one thread; bounded context survives refresh and facts are reacquired. Completed history survives Worker replacement. |
| Persistence | Actual D1 tests cover competing same-thread requests, initial write failure, both terminal boundaries, ordered turns and owner-scoped reads. No successful response before required writes succeed. |
| UI | History selects the right conversation; each answer selects its own Run; failures remain visible; examples only fill input; narrow screens remain usable. |
| Access | Missing identity is rejected before model/data access; foreign IDs disclose no private record; supplied user_id cannot change authenticated ownership. |
| Secrets | Only ignored local environment and Sites secret storage; no key in tracked source, browser bundle, persisted runs or diagnostic output. Reports list checks, never values. |
| Deployment | Exact pushed commit is built/packaged and saved; private deployment reaches terminal success; owner can reach the published app and run a real query. |

Golden scenarios C01/C03/C05/C06/C10/C11/C12/C13 follow the migration contract. C09 remains a documented log capability gap. Test paraphrases rather than relying exclusively on fixture wording.

## Accepted limits

- Owner-operated demonstration using synthetic data; no public SaaS access, enterprise writes or P1-012 log capability.
- Interrupted executions do not automatically resume. Completed-history persistence is distinct from crash recovery; document safe operator recovery without resetting live claims.
- Run terminal persistence and conversation terminal persistence remain separate accepted boundaries; surface partial persistence honestly.
- Knowledge, Prompt and model management UI follows in MVP1.1.
- Build, deterministic tests, real-provider checks and deployment checks are separate results. A missing result must not be reported as a pass.
