import { ToolRegistry } from './tools';
import { CLARIFICATION_TARGETS, GROUNDING_LIMITATIONS } from './types';
import type { ModelMessage } from './model';
import type {
  GroundedTerminalMode,
  OpsAgentState,
  ToolInvocationResult,
} from './types';

// Keep prompts node-specific. The model is never asked to invent a final
// answer from a single universal instruction; each call has one typed job.

export function languageInstruction(query: string): string {
  return /[\u3400-\u9fff]/u.test(query)
    ? 'Use Simplified Chinese for user-facing natural language fields. Keep enum values, JSON keys, and tool names in English.'
    : 'Use the user language for natural language fields. Keep enum values, JSON keys, and tool names in English.';
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function baseSystem(state: OpsAgentState, role: string): string {
  return [
    'You are one bounded OpsMind node in a read-only synthetic enterprise operations Agent.',
    `Your only role in this call is ${role}.`,
    'Return only the requested JSON object. Do not include Markdown fences, commentary, or extra keys.',
    'Do not claim that a read-only query changed data, fixed a problem, granted permission, proved normality, or proved an SLA outcome.',
    languageInstruction(state.conversation.currentQuery),
  ].join('\n');
}

export function understandingMessages(state: OpsAgentState): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'request understanding') },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        original_query: state.conversation.originalQuery,
        prior_summary: state.conversation.summary,
        previous_resolution_status: state.conversation.previousResolutionStatus,
        recent_turns: state.conversation.recentTurns,
        important_entities: state.conversation.importantEntities,
        last_assistant_message: state.conversation.lastAssistantMessage,
        existing_task: state.task,
        confirmed_facts: state.facts.confirmed,
        unresolved_questions: state.facts.unresolvedQuestions,
        source_context: state.identity.sourceContext,
        output_shape: {
          primary_intent: 'one enum',
          request_type: 'one enum; use CONTINUE_CASE when this is a follow-up on the same case',
          symptom: 'short text or null',
          entities: 'finite JSON object with identifiers and scope only',
          risk_signal: 'one enum',
          uncertainty: 'short text or null',
        },
      }),
    },
  ];
}

export function decisionMessages(state: OpsAgentState, registry: ToolRegistry): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'next action decision') },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        understanding: state.understanding,
        task: state.task,
        facts: state.facts,
        current_run_evidence: state.evidence.items.map((item) => ({
          evidence_id: item.evidenceId,
          source: item.source,
          summary: item.summary,
          key_fields: item.keyFields,
          metadata: item.metadata,
        })),
        latest_tool_review: state.tool.reviewSummary,
        available_read_only_tools: registry.describe(),
        loop: state.loop,
        policy: {
          ask_user_only_for_user_suppliable_blocker: true,
          search_only_registered_tools: true,
          reply_only_from_current_run_evidence: true,
          transfer_privileged_changes_or_broad_outages: true,
        },
        output_shape: { action: 'ASK_USER | SEARCH | REPLY | TRANSFER_HUMAN | END_CONVERSATION', goal: 'bounded', rationale: 'bounded' },
      }),
    },
  ];
}

export function toolSelectionMessages(state: OpsAgentState, registry: ToolRegistry): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'read-only tool selection') },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        understanding: state.understanding,
        decision: state.decision,
        identity: { user_id: state.identity.userId, site_id: state.identity.siteId },
        current_run_evidence: state.evidence.items.map((item) => ({ evidence_id: item.evidenceId, source: item.source, key_fields: item.keyFields })),
        available_tools: registry.describe(),
        loop: state.loop,
        instruction: 'Select exactly one registered read-only tool and provide only its typed arguments. Never select a write or unregistered capability.',
        output_shape: { selected_tool: 'registered name', arguments: 'object', expected_resolution: 'bounded purpose' },
      }),
    },
  ];
}

export function reviewMessages(state: OpsAgentState, execution: ToolInvocationResult, registry: ToolRegistry): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'tool-result review') },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        task: state.task,
        decision: { action: state.decision.action, goal: state.decision.goal },
        selected_tool: state.tool.selectedTool,
        arguments: state.tool.arguments,
        expected_resolution: state.tool.expectedResolution,
        typed_result: execution.output,
        execution_status: execution.status,
        error_code: execution.errorCode,
        available_tools: registry.describe(),
        prior_evidence: state.evidence.items.map((item) => ({ evidence_id: item.evidenceId, source: item.source, key_fields: item.keyFields })),
        policy: {
          review_is_advisory: true,
          do_not_copy_raw_payloads_or_infer_unreturned_facts: true,
          duration_is_not_sla: true,
          false_flag_is_not_normality: true,
          status_is_not_progression: true,
        },
        output_shape: {
          evidence_sufficient: 'boolean',
          summary: 'bounded source-qualified review note',
          confirmed_facts: 'bounded string array',
          unresolved_questions: 'bounded string array',
          recommended_action: 'one action enum; advisory only',
        },
      }),
    },
  ];
}

export function groundedPlanMessages(
  state: OpsAgentState,
  mode: GroundedTerminalMode,
  registry: ToolRegistry,
): ModelMessage[] {
  return [
    {
      role: 'system',
      content: [
        baseSystem(state, `grounded ${mode.toLowerCase()} response plan`),
        'The plan is a control object, not a user-facing answer.',
        'Do not add message, answer, claim, prose, or inferred values.',
        'Reference only current-run evidence IDs and declared typed field paths.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        terminal_mode: mode,
        current_run_evidence: state.evidence.items.map((item) => ({
          evidence_id: item.evidenceId,
          source: item.source,
          key_fields: item.keyFields,
          metadata: item.metadata,
          field_presentations: registry.responseFields(item.source),
        })),
        available_tools: registry.describe().map((item) => ({ name: item.name, mode: item.mode })),
        output_shape: {
          terminal_mode: mode,
          presentation_intent: 'one enum appropriate to the mode',
          evidence_references: '[{evidence_id, path}]',
          limitation: {
            allowed_values: GROUNDING_LIMITATIONS,
            rule:
              mode === 'ASK_USER'
                ? 'Use EVIDENCE_INSUFFICIENT when no current-run evidence is available. This field is a limitation enum; never copy clarification_target into it.'
                : 'Choose exactly one value from allowed_values.',
          },
          clarification_target: {
            allowed_values: CLARIFICATION_TARGETS,
            rule: 'Choose the missing user-suppliable input. This value belongs only in clarification_target.',
          },
        },
      }),
    },
  ];
}

export function safeTraceSummary(value: string, max = 500): string {
  const clean = Array.from(value, (character) => {
    const codepoint = character.codePointAt(0) ?? 0;
    return codepoint <= 0x1f || codepoint === 0x7f ? ' ' : character;
  }).join('').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}
