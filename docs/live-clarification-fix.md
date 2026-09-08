# Live clarification compatibility fix

Date: 2026-09-08

## Root causes

The first `ASK_USER` run could fail at `generate_clarification` with
`MODEL_STRUCTURED_OUTPUT_INVALID` and the safe diagnostic
`GroundedResponsePlanOutput/schema_mismatch`. A controlled real-provider
reproduction showed that the response object had the expected five fields and
an empty `evidence_references` array, but the model intermittently returned
`limitation: "IDENTIFIER"`. `IDENTIFIER` is a value from
`clarification_target`, not from `GROUNDING_LIMITATIONS`. The strict parser
correctly rejected that value; relaxing it would weaken the grounding
boundary.

The Worker had a separate transport failure. `DeepSeekProvider` called an
injected `globalThis.fetch` as `this.options.fetchFn(...)`. Workerd treated the
provider options object as the native fetch receiver and raised an illegal
invocation before the request was sent. This was normalized as
`MODEL_INVOCATION_FAILED`.

## Minimal changes

- `groundedPlanMessages` now includes the exact allowed values for both
  `limitation` and `clarification_target`. For `ASK_USER`, it explicitly maps
  missing current-run evidence to `EVIDENCE_INSUFFICIENT` and tells the model
  not to copy the target into the limitation field.
- `DeepSeekProvider` copies `fetchFn` to a local variable before invoking it,
  so the provider options object is never used as the native fetch receiver.
- Strict parser and grounding validation remain unchanged and continue to
  reject cross-field enum values and invalid evidence references.

## Targeted verification

- Before the prompt change, direct real-provider calls for the frozen
  clarification state reproduced the cross-field `limitation` value.
- After the prompt change, 10/10 direct real-provider calls returned a plan
  accepted by `parseGroundedPlan(..., "ASK_USER")`; no invalid limitation was
  observed. The probe held the API key in memory and emitted only field-level
  classifications.
- `tests/parity/model-contract.test.ts` passes 3/3. It checks the explicit
  enum prompt contract, preserves strict rejection of `limitation: "IDENTIFIER"`,
  and verifies that the injected fetch is called without a provider-options
  receiver.
- TypeScript check and targeted `oxlint` for the changed source and test pass.

The default-fetch Worker rerun remains part of the parent/tester integration
evidence; no Site or deployment operation is performed by this fix.
