# MVP1.0.2 / MVP1.1 acceptance

Status: implementation published privately on 2026-09-08. Evidence and coverage limits are recorded in MVP102-11-DELIVERY.md; the checklist below defines acceptance intent and is not a claim that every item was exercised in a live browser/provider environment.

## User flows

- Select a scenario, edit its wording, submit it to the real Agent, inspect the matching Run and evidence. Examples never submit automatically or supply prewritten replies.
- Ask without an identifier, provide it on the next turn, recover the thread and inspect both runs. Unknown records and write requests reach honest boundaries.
- Edit a knowledge document, save a draft, preview it, test it without publishing, publish, ask again, then restore an earlier configuration. Each run identifies the exact configuration used.
- Edit a business instruction for one model node; retain immutable output schemas, tool allowlists and grounding validation. Test and publish only the intended saved revision.
- Select an allowed model route and compare results for the same input. No credential or arbitrary provider endpoint is accepted by the UI/API.
- Mark a run for improvement, record an expected outcome, recover that sample later and use its input for an explicit test.

## Integration checks

- Upgrade an existing populated MVP1 D1 database with the new migration; old runs, turns and checkpoints remain readable.
- Authenticate before reading or writing configurations, versions, previews and feedback. Foreign identifiers must not disclose or modify records.
- Concurrent draft updates and publication cannot silently overwrite another saved revision. Historical snapshots are immutable, and restore creates a new publication.
- Two publications with the same expected revision cannot both silently succeed. Save/publish responses identify the operation's accepted content and version, even if another request follows immediately.
- Knowledge document identifiers are unique within a configuration. An explicitly empty knowledge list remains empty; retired documents are excluded. Default configuration identity must distinguish content revisions across software releases.
- A request loads one configuration snapshot. Publication during that request cannot change its knowledge, prompt or model halfway through.
- Preview runs are clearly identified and do not alter the active configuration or continue an unrelated production conversation.
- Missing/invalid model responses and persistence failures remain explicit; both successful and failed runs retain configuration provenance where a run has been created.
- Client state reflects server acceptance. Failed save/publish/restore never displays success; unsaved edits and revision conflicts remain actionable.

## Evidence and release

Developer verification, fresh independent testing, review and live model validation are distinct evidence. Freeze product source before independent checks. Repeat only checks affected by subsequent fixes.

Use the existing owner-private Site. Apply additive migrations through the standard Sites package and deploy mechanism; never manually reset live history. Keep source credentials and provider secrets out of reports and artifacts.

This task retains the Chrome inspector fix. Browser checks require the requested browser surface to be available; missing UI evidence must be reported honestly.
