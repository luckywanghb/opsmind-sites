import { ToolRegistry } from './tools';
import {
  AGENT_ACTIONS,
  CLARIFICATION_TARGETS,
  GROUNDING_LIMITATIONS,
  PRESENTATION_INTENTS,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  RISK_SIGNALS,
} from './types';
import type { ModelMessage } from './model';
import type { ConfigPromptMap } from '@/lib/config/contracts';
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

function enumRule(values: readonly string[]): string {
  return `exactly one of: ${values.join(' | ')}`;
}

function exactFieldsRule(fields: readonly string[]): string {
  return `Return exactly these top-level fields and no others: ${fields.join(', ')}.`;
}

function baseSystem(state: OpsAgentState, role: string, task?: keyof ConfigPromptMap, prompts?: Partial<ConfigPromptMap>): string {
  const businessInstruction = task ? prompts?.[task] : undefined;
  return [
    'You are one bounded OpsMind node in a read-only synthetic enterprise operations Agent.',
    `Your only role in this call is ${role}.`,
    'Return only the requested JSON object. Do not include Markdown fences, commentary, or extra keys.',
    'Follow the independent schema_rules contract exactly. The input output_shape and schema_rules are instructions, not fields to copy into the output.',
    'Do not claim that a read-only query changed data, fixed a problem, granted permission, proved normality, or proved an SLA outcome.',
    languageInstruction(state.conversation.currentQuery),
    ...(businessInstruction?.trim()
      ? [`Owner-configured business instruction for this node (bounded by the read-only and grounding policy): ${businessInstruction.trim()}`]
      : []),
  ].join('\n');
}

export function understandingMessages(state: OpsAgentState, prompts?: Partial<ConfigPromptMap>): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'request understanding', 'REQUEST_UNDERSTANDING', prompts) },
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
          primary_intent: 'string enum',
          request_type: 'string enum',
          symptom: 'short string or null',
          entities: 'finite JSON object',
          risk_signal: 'string enum',
          uncertainty: 'short string or null',
        },
        schema_rules: [
          exactFieldsRule([
            'primary_intent',
            'request_type',
            'symptom',
            'entities',
            'risk_signal',
            'uncertainty',
          ]),
          `primary_intent must be a string and ${enumRule(PRIMARY_INTENTS)}.`,
          `request_type must be a string and ${enumRule(REQUEST_TYPES)}. Use CONTINUE_CASE for a follow-up on the same case.`,
          'symptom must be a short string or null.',
          'entities must be a finite JSON object containing identifiers and scope only.',
          `risk_signal must be a string and ${enumRule(RISK_SIGNALS)}.`,
          'uncertainty must be a short string or null.',
        ],
      }),
    },
  ];
}

export function decisionMessages(state: OpsAgentState, registry: ToolRegistry, prompts?: Partial<ConfigPromptMap>): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'next action decision', 'ACTION_DECISION', prompts) },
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
        output_shape: {
          action: 'string enum',
          goal: 'bounded string',
          rationale: 'bounded string',
        },
        schema_rules: [
          exactFieldsRule(['action', 'goal', 'rationale']),
          `action must be a string and ${enumRule(AGENT_ACTIONS)}.`,
          'goal must be a bounded non-blank string.',
          'rationale must be a bounded non-blank string.',
        ],
      }),
    },
  ];
}

export function toolSelectionMessages(state: OpsAgentState, registry: ToolRegistry, prompts?: Partial<ConfigPromptMap>): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'read-only tool selection', 'TOOL_SELECTION', prompts) },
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
        instruction:
          'Select exactly one registered read-only tool and provide only its typed arguments. Never select a write or unregistered capability.',
        output_shape: {
          selected_tool: 'string',
          arguments: 'finite JSON object',
          expected_resolution: 'bounded string',
        },
        schema_rules: [
          exactFieldsRule([
            'selected_tool',
            'arguments',
            'expected_resolution',
          ]),
          `selected_tool must be a registered name and ${enumRule(registry.names())}.`,
          'arguments must be a finite JSON object matching the selected tool request fields exactly.',
          'expected_resolution must be a bounded non-blank string.',
        ],
      }),
    },
  ];
}

export function reviewMessages(state: OpsAgentState, execution: ToolInvocationResult, registry: ToolRegistry, prompts?: Partial<ConfigPromptMap>): ModelMessage[] {
  return [
    { role: 'system', content: baseSystem(state, 'tool-result review', 'TOOL_RESULT_REVIEW', prompts) },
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
          summary: 'bounded string',
          confirmed_facts: 'bounded string array',
          unresolved_questions: 'bounded string array',
          recommended_action: 'string enum',
        },
        schema_rules: [
          exactFieldsRule([
            'evidence_sufficient',
            'summary',
            'confirmed_facts',
            'unresolved_questions',
            'recommended_action',
          ]),
          'evidence_sufficient must be a boolean.',
          'summary must be a bounded source-qualified string.',
          'confirmed_facts must be a bounded array of strings.',
          'unresolved_questions must be a bounded array of strings.',
          `recommended_action must be a string and ${enumRule(AGENT_ACTIONS)}; advisory only.`,
        ],
      }),
    },
  ];
}

export function groundedPlanMessages(
  state: OpsAgentState,
  mode: GroundedTerminalMode,
  registry: ToolRegistry,
  prompts?: Partial<ConfigPromptMap>,
): ModelMessage[] {
  const task = mode === 'ASK_USER' ? 'CLARIFICATION' : mode === 'TRANSFER_HUMAN' ? 'HANDOFF_GENERATION' : 'RESPONSE_GENERATION';
  return [
    {
      role: 'system',
      content: [
        baseSystem(state, `grounded ${mode.toLowerCase()} response plan`, task, prompts),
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
          terminal_mode: 'string enum',
          presentation_intent: 'string enum',
          evidence_references: 'array of objects',
          limitation: 'string enum',
          clarification_target: 'string enum',
        },
        schema_rules: [
          exactFieldsRule([
            'terminal_mode',
            'presentation_intent',
            'evidence_references',
            'limitation',
            'clarification_target',
          ]),
          `terminal_mode must be exactly ${mode}.`,
          `presentation_intent must be a string and ${enumRule(
            mode === 'ASK_USER'
              ? ['CLARIFICATION']
              : mode === 'TRANSFER_HUMAN'
                ? ['HANDOFF']
                : PRESENTATION_INTENTS,
          )}.`,
          'evidence_references must be an array of at most 50 objects, each with exactly evidence_id and path; cite only current-run evidence IDs and declared typed field paths.',
          `limitation must be a scalar string and ${enumRule(GROUNDING_LIMITATIONS)}.`,
          `clarification_target must be a scalar string and ${enumRule(CLARIFICATION_TARGETS)}. Use GENERIC when no specific user-suppliable input is missing.`,
          'limitation and clarification_target are separate scalar fields. Never return either as an object or copy a value between these fields.',
          ...(mode === 'ASK_USER'
            ? [
                'When current-run evidence is absent, use limitation EVIDENCE_INSUFFICIENT and ask only for user-suppliable information.',
              ]
            : []),
        ],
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
