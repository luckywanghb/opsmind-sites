import { ToolRegistry } from './tools';
import {
  AGENT_ACTIONS,
  CLARIFICATION_TARGETS,
  GROUNDING_LIMITATIONS,
  PRESENTATION_INTENTS,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  RISK_SIGNALS,
  SOP_DECISIONS,
  SOP_STEP_OUTCOMES,
} from './types';
import type { ModelMessage } from './model';
import type { ConfigPromptMap } from '@/lib/config/contracts';
import { findSopStep, resolveSopDocument, SOP_DOCUMENTS } from '@/lib/sop/documents';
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

/**
 * Grounding accepts only paths that are present in the current typed result.
 * Keep this candidate list separate from field presentations: presentations
 * describe the registry contract, while this list describes what this run
 * can actually cite.  Only top-level fields are offered so the model cannot
 * invent array indexes or nested paths.
 */
function allowedEvidenceReferences(
  state: OpsAgentState,
  registry: ToolRegistry,
): Array<{ evidence_id: string; path: string }> {
  const references: Array<{ evidence_id: string; path: string }> = [];
  for (const item of state.evidence.items) {
    const evidenceId = item.evidenceId;
    if (typeof evidenceId !== 'string' || !/^E[1-9][0-9]{0,5}$/.test(evidenceId)) continue;
    let presentations: Record<string, unknown>;
    try {
      presentations = registry.responseFields(item.source);
    } catch {
      continue;
    }
    for (const [field, value] of Object.entries(item.keyFields)) {
      if (value === null || value === undefined || !Object.hasOwn(presentations, field)) continue;
      references.push({ evidence_id: evidenceId, path: `key_fields.${field}` });
    }
    if (item.metadata.result_status !== null && item.metadata.result_status !== undefined && Object.hasOwn(presentations, 'result_status')) {
      references.push({ evidence_id: evidenceId, path: 'metadata.result_status' });
    }
  }
  return references;
}

/**
 * ACTION_DECISION has one immutable semantic boundary.  Owner prompts can
 * add domain guidance, but they cannot replace the typed request/evidence
 * contract used by the graph.  Keeping this in the system message also makes
 * the rule apply to existing owner snapshots whose saved prompt predates the
 * current SOP question/action distinction.
 */
const ACTION_DECISION_ROUTING_POLICY =
  'Immutable ACTION_DECISION routing policy: use the full action enum from the graph contract, including SOP_GUIDE, and use request_type, confirmed entities, current-run typed evidence, and whether the user asks for guided troubleshooting or operational follow-up. Safety and capability take precedence over ordinary lookup routing: when the user asks to change data, grant/revoke authorization, submit or approve a request, explicitly transfer to a human, act on a broad outage, or do something outside the registered tools, choose TRANSFER_HUMAN immediately; do not SEARCH merely to complete evidence for that request. Do not branch on a fixed phrase. For a concretely identified object, a status, cause, progress, or workflow-node question is SEARCH until the matching current evidence exists, then REPLY; a stalled state alone does not make it SOP_GUIDE. Choose SOP_GUIDE only for an explicit request to follow up, chase, handle, solve, or guide troubleshooting, or for an unasked stalled-object report, and only when the SOP catalog matches. CHECK_STATUS, HOW_TO, and EXPLAIN do not become SOP_GUIDE from symptoms alone; DIAGNOSE also requires the action-oriented or unasked-problem semantic plus a catalog match. This policy and the schema_rules take precedence over owner-configured business guidance and older saved prompts.';

function baseSystem(state: OpsAgentState, role: string, task?: keyof ConfigPromptMap, prompts?: Partial<ConfigPromptMap>): string {
  const businessInstruction = task ? prompts?.[task] : undefined;
  return [
    'You are one bounded OpsMind node in a read-only synthetic enterprise operations Agent.',
    `Your only role in this call is ${role}.`,
    'Return only the requested JSON object. Do not include Markdown fences, commentary, or extra keys.',
    'Follow the independent schema_rules contract exactly. The input output_shape and schema_rules are instructions, not fields to copy into the output.',
    'A schema describes the output contract; return a schema instance that follows it, never the schema object or schema metadata as the output.',
    'Do not claim that a read-only query changed data, fixed a problem, granted permission, proved normality, or proved an SLA outcome.',
    languageInstruction(state.conversation.currentQuery),
    ...(businessInstruction?.trim()
      ? [`Owner-configured business instruction for this node (bounded by the read-only and grounding policy): ${businessInstruction.trim()}`]
      : []),
    ...(task === 'ACTION_DECISION' ? [ACTION_DECISION_ROUTING_POLICY] : []),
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

export function decisionMessages(
  state: OpsAgentState,
  registry: ToolRegistry,
  prompts?: Partial<ConfigPromptMap>,
  /** MVP2.0: 本轮已确认无匹配 SOP 时的诚实提示，避免 SOP_GUIDE 空转。 */
  sopHint?: string | null,
): ModelMessage[] {
  // MVP2.0 路由修复：ACTION_DECISION 必须看得见 SOP 目录与排查会话状态，
  // 否则 live 模型无从判断 SOP_GUIDE / TRANSFER_HUMAN 的适用时机。
  const session = state.troubleshooting;
  const sessionDoc = session ? resolveSopDocument(session.sopDocumentId, session.sopVersion) : null;
  return [
    { role: 'system', content: baseSystem(state, 'next action decision', 'ACTION_DECISION', prompts) },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        ...(sopHint ? { sop_hint: sopHint } : {}),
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
        sop_routing: {
          active_session: session
            ? {
                sop_document_id: session.sopDocumentId,
                locked_version: session.sopVersion,
                sop_title: sessionDoc?.title ?? null,
                status: session.status,
                exit_reason: session.exitReason ?? null,
                steps_executed: session.steps.length,
              }
            : null,
          available_sop_documents: SOP_DOCUMENTS.filter((doc) => doc.status === 'ACTIVE').map((doc) => ({
            sop_document_id: doc.documentId,
            version: doc.version,
            title: doc.title,
            problem_description: doc.problemDescription,
          })),
        },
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
          'Return one direct JSON object instance, never the JSON Schema or schema metadata; type, properties, required, additionalProperties, and enum must not appear as output fields.',
          'primary_intent, request_type, risk_signal, task status, and tool review recommendations are input context, not ACTION_DECISION output fields; in particular CHECK_STATUS, DIAGNOSE, and HOW_TO are request_type values, never action values.',
          'A valid instance has exactly the keys action, goal, and rationale, for example {"action":"SEARCH","goal":"...","rationale":"..."}; do not rename rationale to reason.',
          'When a complete identifier and scope have a typed found or not_found result, that result is answerable current evidence; for complete multi-source queries with not_found results, reply with those source boundaries instead of asking for more information, and do not repeat the same tool signature.',
          'A typed not_found for a complete single-source identifier query is equally a final answer: REPLY that the registry has no matching record and cite the not_found boundary. A not_found result is never a user-suppliable blocker — never ASK_USER to confirm or re-supply a complete identifier; an object with no registry record has no live process to guide, so SOP_GUIDE does not apply to it.',
          'A complete searchable concept with primary_intent OTHER should use SEARCH with knowledge_search and then reply with not_found when no knowledge matches; OTHER alone is not a reason to ask the user.',
          'For an ordinary correlation or cross-source request that is safe to query and has the relevant registered tools available, evidence from only one source is incomplete; keep SEARCH and select each still-missing relevant source before REPLY. If the request is high-risk, asks for a write, authorization, or approval, exceeds current tool capability, or a needed tool is unavailable, TRANSFER_HUMAN immediately instead of querying merely to complete source coverage.',
          'This cross-source completion duty also applies to follow-up questions in the same conversation (CONTINUE_CASE): when the user asks whether the earlier object relates to another source (a site incident, a system, logs) and the conversation or understanding.entities already carries the identifiers, treat it as a cross-source request — keep SEARCH, select each still-missing relevant registered source, then REPLY with the relation summarized from the combined evidence.',
          'For a combined permission-status and application-procedure request with a concrete user/system, permission_query must be completed before knowledge_search; do not treat a procedure document as current permission evidence.',
          'SOP_GUIDE: choose only when the user has an ongoing operations problem whose symptoms match one of sop_routing.available_sop_documents (a guided step-by-step troubleshooting flow where the user executes checks and reports observations), no troubleshooting session is active, and no sop_hint is present. Prefer SOP_GUIDE over SEARCH or REPLY for such a matched scenario; a plain status lookup or how-to question is not SOP_GUIDE. A request to act on a stuck, stalled, failed, or unattended operations object (跟进、催办、解决、处理、帮我推进), or a bare problem statement that an identified object is stalled (for example 「工单 X 卡在审批中三天了」), is a SOP_GUIDE scenario when the catalog has a matching problem_description: one optional read-only status lookup may precede it, but the next action after that evidence must be SOP_GUIDE, never REPLY or END_CONVERSATION ending the follow-up. In contrast, an explicit question about a concretely identified object (为什么卡在X / 怎么回事 / 查一下到哪一步 / 现在状态是什么) is a read-and-reply request even when the object is stalled and resembles a catalog symptom description: answer from the typed evidence with REPLY. SOP_GUIDE needs a request to act, a bare stalled-object problem statement, or a symptom description without a concrete typed identifier; an identified object merely being stalled is not SOP_GUIDE when the user is asking a question. When sop_hint states this round has no matching SOP, do not choose SOP_GUIDE again.',
          'Handoff intent maps to TRANSFER_HUMAN: when the user asks to hand the case to a human, transfer it, or generate handoff material (for example 「生成交接单」/「交接单」/「交接材料」/「转给同事处理」), choose TRANSFER_HUMAN — this is especially true when sop_routing.active_session shows a finished session (EXITED_UNRESOLVED, RESOLVED, or ABORTED), because the structured handoff document is compiled from that session record. A handoff request is never SOP_GUIDE, SEARCH, REPLY, or END_CONVERSATION.',
          'Runtime anomaly evidence: when the user describes a runtime error or abnormal behavior within a concrete time window and log_query is among available_read_only_tools, SEARCH with log_query (bounded window with explicit timezone) is the right evidence source; when static records and runtime symptoms conflict, check log_query before concluding. No matching logs never proves normality. A rejected log_query time span is a parameter correction, never a reason to TRANSFER_HUMAN: narrow the window within the limit and retry, or ASK_USER for the exact time range. When the user already supplied a concrete time window for log evidence, do not ASK_USER for the range before the first log_query: run log_query and let the tool boundary correct an over-wide span.',
          'Reserve END_CONVERSATION for explicit close or goodbye requests from the user; a substantive follow-up question is never answered by ending the conversation.',
          'Once every relevant registered source has current evidence, the question is answerable: synthesize the evidence and REPLY — do not ASK_USER to confirm before answering, and do not convert a completed evidence set into a question back to the user.',
          'Do not return nested objects or any fields named decision, search_request, loop_control, round, reason, or required_parameters.',
        ],
      }),
    },
  ];
}

export function toolSelectionMessages(
  state: OpsAgentState,
  registry: ToolRegistry,
  prompts?: Partial<ConfigPromptMap>,
  /** MVP2.2: 排查会话中的受限日志检索挂起（sop_decide → select_tool）。 */
  sopLogQueryPending = false,
): ModelMessage[] {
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
        troubleshooting_log_check: sopLogQueryPending
          ? {
              pending: true,
              rule: 'A troubleshooting log check is pending: you must select log_query with the confirmed system_id and a bounded time window (start/end with explicit timezone, span at most 24 hours). Selecting any other tool is rejected.',
            }
          : null,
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
          'For a request that combines current permission status with permission application steps, select permission_query first and keep SEARCH for a subsequent knowledge_search until both information needs have current evidence.',
          'When the request is a complete searchable concept without a matching business record, select knowledge_search with the user query; do not request a missing system or site solely because the understanding intent is OTHER.',
          'For incident_query, copy an exact non-blank system_id from understanding.entities into arguments.system_id. For CONTINUE_CASE, when the current understanding omits it, carry forward the exact important_entities.system_id; omitting or changing a known system_id is rejected before execution. A fresh request must not inherit an old checkpoint system silently, and you must never compensate by querying only a site or broad scope.',
          'For work_order_query, copy work_order_id exactly from the current user query or a current typed evidence item. CONTINUE_CASE may carry the exact prior identifier from trusted context; do not derive a work_order_id from an incident_id, site, system, or model-only understanding, and an untrusted identifier is rejected before execution.',
          'For log_query, system_id must follow the same preservation rule as incident_query; start and end must be ISO 8601 with an explicit timezone offset, the span must not exceed 24 hours, and level must be one of INFO/WARN/ERROR when provided. Invalid ranges return explicit LOG_QUERY_* error codes; narrow the window and retry instead of repeating identical arguments.',
          'When troubleshooting_log_check.pending is true, selected_tool must be log_query.',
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
        'Return a grounded plan instance, never the JSON Schema or schema metadata; type, properties, required, additionalProperties, and enum must not appear as output fields.',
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
        allowed_evidence_references: allowedEvidenceReferences(state, registry),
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
          'allowed_evidence_references is the authoritative candidate list for this run; copy each evidence_id/path pair from it exactly and never invent a missing, null, nested, or array-index path.',
          'A field presentation describes the registry contract but is not proof that the field is present in this result. Cite only candidates listed in allowed_evidence_references; for not_found evidence this is normally result_status plus a returned identifier or scope, while null detail fields are not citeable.',
          `limitation must be a scalar string and ${enumRule(GROUNDING_LIMITATIONS)}.`,
          `clarification_target must be a scalar string and ${enumRule(CLARIFICATION_TARGETS)}. Use GENERIC when no specific user-suppliable input is missing.`,
          'limitation and clarification_target are separate scalar fields. Never return either as an object or copy a value between these fields.',
          'Return one direct JSON object with exactly the five declared fields; do not echo output_shape, schema_rules, or any schema metadata.',
          'The plan must use the terminal mode supplied for this call; presentation_intent must match that mode, and limitation plus clarification_target are independent scalar enum fields.',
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


/**
 * MVP2.0 分步 SOP 排查决策。模型只做匹配/观察解读/分支/结束判断；步数
 * 上限、幂等、版本锁定、持久化与呈现全部由代码负责。
 */
export function sopDecisionMessages(state: OpsAgentState, prompts?: Partial<ConfigPromptMap>): ModelMessage[] {
  const session = state.troubleshooting;
  let locked: Record<string, unknown> | null = null;
  if (session) {
    const doc = resolveSopDocument(session.sopDocumentId, session.sopVersion);
    const step = doc ? findSopStep(doc, session.currentStepId) : null;
    locked = {
      session_id: session.sessionId,
      sop_document_id: session.sopDocumentId,
      locked_version: session.sopVersion,
      status: session.status,
      current_step: step
        ? {
            step_id: step.stepId,
            title: step.title,
            instruction: step.instruction,
            expected_observation: step.expectedObservation,
            declared_branch_conditions: step.branches.map((branch) => branch.condition),
            default_next_step_id: step.nextStepId,
          }
        : null,
      steps_executed: session.steps.map((item) => ({
        step_id: item.stepId,
        outcome: item.observation?.outcome ?? null,
        resolution: item.resolution,
      })),
      unknowns: session.unknowns,
      exit_reason: session.exitReason,
    };
  }
  return [
    {
      role: 'system',
      content: baseSystem(state, 'sop troubleshooting step decision', 'SOP_STEP_DECISION', prompts),
    },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        recent_turns: state.conversation.recentTurns,
        important_entities: state.conversation.importantEntities,
        confirmed_facts: state.facts.confirmed,
        unresolved_questions: state.facts.unresolvedQuestions,
        // MVP2.2: 排查中的受限日志检索结果作为证据带回，供下一步建议引用。
        current_run_evidence: state.evidence.items.map((item) => ({
          evidence_id: item.evidenceId,
          source: item.source,
          summary: item.summary,
          key_fields: item.keyFields,
        })),
        active_troubleshooting_session: locked,
        available_sop_documents: SOP_DOCUMENTS.filter((doc) => doc.status === 'ACTIVE').map((doc) => ({
          sop_document_id: doc.documentId,
          version: doc.version,
          title: doc.title,
          problem_description: doc.problemDescription,
          knowledge_document_id: doc.knowledgeDocumentId,
          max_steps: doc.maxSteps,
          max_attempts_per_step: doc.maxAttemptsPerStep,
        })),
        output_shape: {
          decision: 'string enum',
          sop_document_id: 'short string or null',
          observation_outcome: 'string enum or null',
          branch_condition: 'short string or null',
          unknowns: 'bounded string array',
          guidance: 'short string',
        },
        schema_rules: [
          exactFieldsRule([
            'decision',
            'sop_document_id',
            'observation_outcome',
            'branch_condition',
            'unknowns',
            'guidance',
          ]),
          `decision must be a string and ${enumRule(SOP_DECISIONS)}.`,
          'START: 新问题匹配某个 SOP 时选择，sop_document_id 必须是 available_sop_documents 中的 document_id，且当前没有进行中的排查会话。',
          'RECORD_OBSERVATION: 用户反馈了当前步骤的执行结果时选择；observation_outcome 必须是当前步骤执行后的真实结果，' +
            `取值为 ${enumRule(SOP_STEP_OUTCOMES)}；EFFECTIVE=步骤目标达成，INEFFECTIVE=未达成，UNCLEAR=反馈不清楚，UNABLE=用户无法执行。`,
                    '用户明确反馈某一步已经执行完成（如「这一步已完成」「做完了」「按指引操作过了」）时，选择 RECORD_OBSERVATION 且 observation_outcome=EFFECTIVE：步骤目标视为达成，不需要用户复述执行细节；仅当用户同时说明执行后问题仍存在时才是 INEFFECTIVE，反馈含糊无法判断时选 UNCLEAR 并说明缺什么；不要因为细节缺失就回退 PRESENT_STEP 重新展示同一步。',
'命中分支时 branch_condition 必须逐字复制 current_step.declared_branch_conditions 中的一项；没有命中分支时置 null，表示走默认下一步。',
          'PRESENT_STEP: 需要重新展示当前步骤（刷新恢复、重复提交、反馈与前一步相关）时选择。',
          'CONFIRM_RESOLVED: 用户明确确认问题已解决时选择；不得由你代为确认。',
          'PAUSE / RESUME: 用户要求暂停 / 继续排查时选择。',
          'EXIT_UNRESOLVED: 用户表示无法继续、或反复无效，把 unknowns 补全后选择；表示无法操作且已达上限时系统会自动退出。',
          '「搞不定」「先这样吧」「到此为止」这类表述属于用户无法继续，选择 EXIT_UNRESOLVED（补全 unknowns），不是 PAUSE；PAUSE 只用于用户明确要求暂停、稍后再继续排查。',
          'ABORT: 用户切换到无关新问题时选择；当前排查会被安全中止并保留记录。',
          'NOT_SOP: 用户请求不属于任何 SOP 场景，或会话已结束时选择；随后走常规查询流程。',
          '用户要求转人工、把问题交给他人处理或生成交接材料（如「转给值班同事」「生成交接单」）时：选择 EXIT_UNRESOLVED 并补全 unknowns——这是用户主动转出，全部排查记录保留，随后常规动作决策会生成结构化交接材料；不要选 PRESENT_STEP/RESUME 继续当前步骤，也不要选 NOT_SOP。',
          'QUERY_LOGS: 当前步骤需要通过日志证据核查、且系统标识与时间范围已经确认时选择；系统会执行一次受限只读日志检索并把结果作为证据带回给你，随后你需要再次决策。QUERY_LOGS 不记录观察、不推进步骤；系统或时间范围未确认时先按当前步骤向用户确认，不要选择 QUERY_LOGS。日志无匹配不代表没有异常；日志与异常时间/对象一致只能说明相关，不能在 guidance 中断言根因。',
          'unknowns 只记录仍未确认的信息项，不得超过 20 条，每条不超过 500 字。',
          'guidance 是给呈现层的一句中文提示，说明你对本次决策的理由或对用户下一步的简短建议；不得包含证据编号、工具参数或 JSON。',
        ],
      }),
    },
  ];
}

/**
 * MVP2.1 结构化交接摘要（HANDOFF_GENERATION 的扩展形态）。输入为排查会话
 * 记录 + 当次 Run 证据清单 + 显式传入的前序 Run 证据 + 对话摘要；模型只
 * 产出问题描述/影响对象/事实陈述/未知项/建议下一步，来源装订与结构校验
 * 全部由代码负责。
 */
export function handoffSummaryMessages(state: OpsAgentState, prompts?: Partial<ConfigPromptMap>): ModelMessage[] {
  const session = state.troubleshooting;
  const priorRunEvidence = (state.evidence.prior ?? []).map((item, index) => ({
    ref_id: `P${index + 1}`,
    evidence_id: item.evidenceId,
    run_id: item.runId,
    source: item.source,
    summary: item.summary,
    key_fields: item.keyFields,
    timestamp: item.timestamp,
  }));
  let sessionRecord: Record<string, unknown> | null = null;
  if (session) {
    const doc = resolveSopDocument(session.sopDocumentId, session.sopVersion);
    sessionRecord = {
      session_id: session.sessionId,
      sop_document_id: session.sopDocumentId,
      locked_version: session.sopVersion,
      sop_title: doc?.title ?? null,
      status: session.status,
      exit_reason: session.exitReason,
      steps_executed: session.steps.map((item) => ({
        step_id: item.stepId,
        title: doc ? (findSopStep(doc, item.stepId)?.title ?? item.stepId) : item.stepId,
        outcome: item.observation?.outcome ?? null,
        user_observation: item.observation?.text ?? null,
        resolution: item.resolution,
      })),
      unknowns: session.unknowns,
    };
  }
  return [
    {
      role: 'system',
      content: [
        baseSystem(state, 'structured human handoff summary', 'HANDOFF_GENERATION', prompts),
        'You are summarizing completed work so another human operator can take over.',
        'The handoff expresses "material generated", never "submitted" or "dispatched".',
        'Do not invent evidence ids, run ids, ticket numbers, or verification claims.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: json({
        current_query: state.conversation.currentQuery,
        conversation_summary: {
          original_query: state.conversation.originalQuery,
          recent_turns: state.conversation.recentTurns,
          confirmed_facts: state.facts.confirmed,
          unresolved_questions: state.facts.unresolvedQuestions,
          last_assistant_message: state.conversation.lastAssistantMessage,
        },
        troubleshooting_session: sessionRecord,
        current_run_evidence: state.evidence.items.map((item) => ({
          evidence_id: item.evidenceId,
          source: item.source,
          summary: item.summary,
          key_fields: item.keyFields,
        })),
        prior_run_evidence: priorRunEvidence,
        output_shape: {
          problem_description: 'short string',
          impact_objects: 'bounded string array',
          confirmed_facts: 'array of {statement, evidence_id|null, source}',
          unknowns: 'bounded string array',
          suggested_next_steps: 'bounded string array',
        },
        schema_rules: [
          exactFieldsRule([
            'problem_description',
            'impact_objects',
            'confirmed_facts',
            'unknowns',
            'suggested_next_steps',
          ]),
          'problem_description: one paragraph describing what the problem is and what has been done so far.',
          'impact_objects: short identifiers only (system / work order / incident / user ids mentioned in the conversation or evidence), at most 10, no prose.',
          'confirmed_facts: at most 20 items; each statement is one concrete fact.',
          'For each fact, source is exactly SYSTEM when it is backed by current_run_evidence or prior_run_evidence, otherwise USER for user-supplied observations; evidence_id must be copied verbatim from the listed ref_id/evidence_id when source is SYSTEM and must be null for USER.',
          'Valid SYSTEM evidence_id values are exactly the listed current-run E references and prior-run P references (P1..Pn); never fabricate, rename, or infer a reference that is not listed. For a prior-run fact, copy prior_run_evidence.ref_id (for example P1) into evidence_id; code will bind it back to the original evidence and Run. When unsure, use source USER with evidence_id null.',
          'User observations and user claims must never be presented as system-verified facts.',
          'unknowns: what is still unconfirmed or missing; do not pad with guesses.',
          'Facts derived from log_query evidence must mention the query conditions (system and time range) inside the statement so the receiver can reproduce the lookup; a log gap is never proof that nothing abnormal happened, and time overlap with an incident only shows correlation, never root cause.',
          'suggested_next_steps: at most 10 concrete, actionable follow-ups for the human operator.',
          'Do not include Markdown, evidence references in prose, or any field not listed above.',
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
