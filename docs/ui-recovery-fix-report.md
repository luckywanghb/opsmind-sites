# MVP1 UI recovery fix report

Date: 2026-09-08
Product freeze: `910ffefa9fa3e7b79221f6e9b72ae02eb575f85c`

This change addresses the two P2 findings in `docs/reviewer-report.md`.

## Changes

- Restoring a thread selects its persisted `latest_run_id`. If that field is
  absent, the UI falls back to the newest persisted turn with a `run_id`,
  regardless of whether that turn is USER or ASSISTANT. This keeps a failed
  USER-only run and a closed USER-only run inspectable without treating the
  absence of an ASSISTANT turn as proof of failure.
- Every persisted USER turn with a `run_id` now has a Run Inspector entry. The
  action is labelled as a failed run only when the transient request error or
  loaded Run lifecycle says `FAILED`; otherwise it remains a generic Run
  details action.
- Run-detail writes and failed-response recovery use a conversation generation
  plus the originating thread id. Navigation, new conversations and new
  sends advance the generation. A delayed recovery result therefore cannot
  reactivate an old thread, rewrite a different thread's USER turn, or add an
  old run-detail error to the current view. The recovered thread id is adopted
  only for the original new-thread request, or when it matches the existing
  thread.
- Retry still calls the existing `sendChat` path, so it creates a new run and
  new USER turn under the current D1 conversation contract.

## Deterministic verification

The focused UI correlation tests are in
`tests/ui/recovery-guards.test.ts` and cover:

- failed history containing only a USER turn;
- fallback selection of the newest USER turn rather than an older ASSISTANT
  turn;
- a closed USER-only run remaining selectable without a failure inference;
- invalidation of delayed recovery after navigation or reopening.

Commands run from the repository root:

```text
npx tsx --test tests/ui/recovery-guards.test.ts
npx tsc --noEmit --pretty false --incremental false
```

Both commands passed in the developer task. The fresh independent rerun at the
product freeze also passed the four UI recovery guards as part of 55/55, and
the targeted reviewer re-review closed both scoped P2 findings. No browser,
DOM, screenshot or hosted-auth interaction check was run; real-provider and
deployment gates remain pending.
