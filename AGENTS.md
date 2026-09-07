# OpsMind Sites MVP1

## User-authorized scope
All-Sites hosted read-only synthetic enterprise operations Agent. Owner-only demonstration. Real model driven free text, clarification continuity, evidence-grounded answers, durable conversation and run history. No external Python backend. No prompt/model/knowledge editing UI until MVP1.1. No production enterprise data or writes. Do not copy uncommitted P1-012 work.

## Governance (latest user decision)
- PM / Architect: gpt-6-astra medium, user-controlled scheduling.
- Developer: gpt-5.6-luna max.
- Independent Tester: gpt-5.6-luna max, fresh context after product freeze.
- Reviewer: gpt-6-astra low.
- Delivery Reporter: gpt-5.6-luna max, evidence normalization only.
- Escalation Architect: gpt-6-astra low.
New role agents use fresh context (`fork_turns=none`) and explicit file ownership. No silent fallback. Record requested model/effort from dispatch; do not invent actual model attestation from self-description.
All subsequent product implementation and fixes are delegated to Luna / Max. Astra / Low is reserved for the already specified review and substantive escalation roles; it is not an alternate developer for ordinary complexity or workload. Parent coordinates scope, evidence, and hosting.

## Implementation
- Existing Python accepted main behavior is baseline; migration differences must be explicit in ADR.
- Model handles understanding/actions/tool selection/review. Code handles typed validation, bounded loop, allowed read-only tools, persistence, access and evidence rendering.
- No case-phrase branching or prewritten answers posing as live model outputs.
- Facts must bind to validated current-run evidence. Prior conversation is context, not new current-state evidence.
- D1 for authoritative history. No runtime CREATE TABLE. Schema in db/schema.ts, generated migrations.
- Secrets server-side only; never write keys/tokens to source, browser bundles, git or logs.
- Parent controls hosting manifest, Sites registration, credentials, environment and publication. Developer roles may edit only their assigned source files, as explicitly authorized by user multi-agent development instruction.
- Do not merge or publish without valid independent verification and required architecture/user decisions.

## Visual direction
Clean Chinese operations workspace, near-white content and cool gray navigation, dark ink typography, one restrained blue accent. Chat is primary; conversation list at left and collapsible execution inspector at right. No marketing hero or decorative image. Subtle panel/message entry transitions and focus/hover states, respecting reduced motion.

## Reference artifacts
- ../research/mvp-release-plan.md (user-approved version order; all-Sites choice)
- ../research/MVP1-GOVERNANCE.md
- ../research/code-progress-review.md
- ../research/mvp1-migration-contract.md (pending Developer contract audit)

## Status honesty
Build pass is not live model pass. Unconfigured model returns a clear error, never a mock success. Registered Site is not a deployed Site. Each report states exactly which checks ran and what remains.
