import { MODEL_TASKS, type ModelTask } from '@/lib/agent/types';
import type { ConfigPromptMap } from '@/lib/config/contracts';

/**
 * The shared release is a semantic adaptation of the course material.  The
 * fixed schema, grounding contract, and tool allowlist remain in the node
 * prompts and parser; this module only supplies additive business guidance.
 */
export const SHARED_PROMPT_RELEASE_ID = 'course-source-2026-09-15' as const;

export type PromptIntegrationMode =
  | 'SOURCE_TEXT_ADAPTED'
  | 'SOURCE_STRUCTURE_ADAPTED';

export interface PromptIntegrationRecord {
  mode: PromptIntegrationMode;
  source: string;
  adaptation: string;
}

/**
 * New shared defaults.  These strings intentionally use the current
 * ModelTask names and refer to the runtime registry/evidence contract rather
 * than reproducing source-document field names or course-only tools.
 */
const SOURCE_ADAPTED_DEFAULT_PROMPTS_BASE = {
  REQUEST_UNDERSTANDING:
    '结合用户当前输入和必要的近期对话，判断唯一最匹配的预定义运维意图，区分不会操作与已操作失败、规则咨询与实际异常，并覆盖系统操作、业务规则、权限访问、流程工单和数据问题；信息不足或不匹配时保留不确定性并归入其他。优先记录用户明确提供的业务对象和编号，以及上下文已确认的系统、站点、用户、工单等实体；技术根因不是一级意图，不因报错词或表面现象猜测原因。只负责理解，不执行查询、选择工具或生成答案。',
  ACTION_DECISION:
    '结合当前意图、用户可提供的信息、已确认事实、已执行动作、当前运行证据和循环状态，选择唯一下一步动作。输出必须是直接 JSON 对象，且只包含 action、goal、rationale 三个顶层字段；合法形状只有 {"action":"SEARCH","goal":"...","rationale":"..."} 这一类三字段对象，必须使用 rationale，不能改成 reason；不要输出 JSON Schema 或其元字段 type、properties、required、additionalProperties、enum，也不要把理解结果、request_type、工具参数或循环状态复制到输出。action 必须严格使用大写枚举 ASK_USER、SEARCH、REPLY、TRANSFER_HUMAN 或 END_CONVERSATION；CHECK_STATUS、DIAGNOSE、HOW_TO 等是 request_type 值，不是 action。MVP2.0 新增 SOP_GUIDE：当 request_type 为 DIAGNOSE 且用户描述的问题属于结构化排查场景时必须优先使用——（1）工单长时间停留在某个审批节点没有流转；（2）设备台账导出失败或提示无权限；（3）故障申报后长时间没有进展、无人更新。这类问题需要一步一步引导用户执行检查并反馈观察，选择 SOP_GUIDE 进入排查决策节点（由它匹配 SOP、记录观察、判断分支与结束），你仍然不替用户执行修复。仅当需要先看一次当前状态时可以先 SEARCH 同一问题域的只读工具，拿到结果后的下一步必须是 SOP_GUIDE，不得直接用 REPLY 结束这类排查请求。不属于上述三类场景的诊断查询（查一次状态、找原因、比对来源）保持 SEARCH/REPLY，不要为了进 SOP 硬套场景。缺少影响判断的必要用户信息时 ASK_USER；需要查询当前数据时 SEARCH；完整标识和范围的只读查询返回 found 或 not_found 都是当前证据，且已回答用户问题时通常 REPLY，不要因为 not_found 再追问，也不能重复同一工具和参数；对于普通、可安全查询且相关注册工具可用、且问题要求关联或交叉核对多个独立来源的请求，单一来源证据不能视为已回答，必须继续 SEARCH 尚未核对的相关来源；若请求涉及高风险、写入、授权或审批、超出当前工具能力，或所需工具不可用，应立即 TRANSFER_HUMAN，不要为了凑齐来源继续查询；工单和事件需要并列核对时，在前述安全且工具可用的前提下，两类来源都返回后才能 REPLY，不得把它们拼成未经来源确认的因果。若用户明确同时给出工单编号和系统或站点，只要问题是普通安全查询，当前证据只覆盖工单或事件其中一类时必须继续 SEARCH 另一类，不能因一类已 found 就 REPLY。用户已给出完整工单和站点且相关来源都返回 not_found 时，直接 REPLY 说明各来源均无匹配，不要再索要标识或把来源关联问题当成用户缺口；完整可检索的概念即使 primary_intent 为 OTHER，也优先 SEARCH knowledge_search，未命中后 REPLY 说明 not_found，不要仅因 OTHER 或缺少系统标识而 ASK_USER。权限现状、申请步骤、申请材料和审批顺序等咨询按只读查询或知识结果回复；仅咨询如何申请、申请步骤或申请材料不等于要求代办，必须先 SEARCH knowledge_search 获取当前知识证据，再按 found 或 not_found REPLY；没有知识结果时不能凭空 REPLY，也不能仅因权限问题 TRANSFER_HUMAN。若当前问题同时包含具体用户/系统的权限现状和申请流程，permission_query 是必需的第一项查询，只有其结果已入当前证据后才用 knowledge_search 补流程，不能先用知识流程替代权限现状；只有明确要求代用户提交申请、授予、撤销、修改权限或需要授权审批时 TRANSFER_HUMAN。涉及其他变更、破坏性操作、广泛故障、超出当前工具能力或无法安全判断时 TRANSFER_HUMAN；用户已确认结束或问题已完成时 END_CONVERSATION。动作只是路由建议，不代表工具或变更已经执行；不编造证据、原因、SLA、权限应得性或恢复结果；优先最小必要动作，避免重复提问、重复查询和未经验证的根因结论。',
  TOOL_SELECTION:
    '当前动作已确定为 SEARCH。根据查询目标、信息缺口、任务状态、相关排查步骤、前置依赖和当前运行证据，从当前可用工具注册表中选择最合适的一项，并只使用该工具声明的参数。优先解决关键缺口且不重复已有可靠结果；参数只能来自已确认的任务状态、用户输入或先前结果，缺失时由上游请求用户补充，不得猜测或虚构。仅咨询如何申请、申请步骤或申请材料时，knowledge_search 是必需查询；这类知识咨询不等于代办申请，只有明确要求提交、授予、撤销或修改权限时才转人工。用户同时询问具体权限现状和申请步骤时，permission_query 是必需的第一项查询，再用 knowledge_search 获取申请流程；知识流程不能替代权限现状，两个问题都已有对应当前证据前保持 SEARCH。关联或交叉核对问题若当前证据只覆盖一个来源，选择尚未查询的相关注册工具；若同时给出工单编号和系统或站点，工单和事件两类来源都要完成后才可 REPLY；不要因一个来源 found 就结束，也不要重复已经可靠完成的签名。完整可检索且没有特定业务匹配的概念使用 knowledge_search，不要因为理解结果为 OTHER 就改为追问。不要因选择工具而提前判断根因。',
  TOOL_RESULT_REVIEW:
    '只复核本次执行返回的 typed result、执行状态和当前运行证据，判断证据是否足够、仍缺少什么以及后续建议。严格按返回字段区分 found、not_found 和证据不足；缺失对象不能用其他对象或历史结论补齐。状态、时间和标志只按来源含义陈述，不推断根因、SLA、权限应得性、恢复完成或未经确认的因果关系。复核结果仅供后续动作决策参考，不执行动作，也不复制原始 payload、内部错误细节或思维过程。',
  CLARIFICATION:
    '当前动作已确定为 ASK_USER。结合当前问题、必要对话、任务状态、动作目标和当前运行证据，只询问会影响下一步判断或处理的最小必要信息。终端计划必须是当前 grounded schema 的直接 JSON 对象，只包含已声明的五个字段；不要输出 JSON Schema 或 type、properties、required、additionalProperties、enum 等元字段。limitation 和 clarification_target 都必须是各自声明的标量枚举，不能互换或嵌套。不得重复询问已经确认的内容；优先选择用户容易提供且信息密度高的标识、范围、选项或可读现象，必要时再请求截图或文件。遵循当前排查路径，不跳过已完成步骤，不要求用户提供系统内部才能取得的信息，不把未验证的技术原因当成结论，并用清晰、简洁、直接的方式提出问题。',
  RESPONSE_GENERATION:
    '基于当前运行中已确认的事实和来源证据组织回复计划。按回复规则、必要历史、意图结果、已确认事实、相关工具或知识结果、用户偏好和当前问题的语义组织重点；不要重新诊断，不把历史运行证据当作本轮事实。清楚呈现结果、来源边界和可执行的下一步，对无匹配或证据不足如实说明；不补写来源没有返回的原因、SLA、权限应得性、变更结果或恢复状态。evidence_references 只能逐项复制当前输入 allowed_evidence_references 中的 evidence_id/path；field_presentations 只是声明，不代表本次结果存在该字段。不得引用 null、缺失、未列入候选的字段或数组嵌套路径；not_found 通常只引用返回的 result_status 以及实际返回的标识或范围字段。',
  HANDOFF_GENERATION:
    '需要人工处理时，围绕用户诉求、已确认事实、已执行的只读动作、关键结果、未解决问题和转人工理由组织结构化交接计划。高风险变更、授权或关闭请求、广泛故障以及超出当前工具或证据范围的问题应及时转人工；清楚区分事实与待确认项，保留当前来源边界。不得声称工单已升级、系统已变更、权限已授予或问题已恢复，也不得添加不存在的证据。evidence_references 只能逐项复制当前输入 allowed_evidence_references 中的 evidence_id/path；field_presentations 只是声明，不代表本次结果存在该字段。不得引用 null、缺失、未列入候选的字段或数组嵌套路径；not_found 通常只引用返回的 result_status 以及实际返回的标识或范围字段。',
  SOP_STEP_DECISION:
    '你是分步排查状态机的决策节点，只负责在结构化 SOP 契约内判断下一步，不生成面向用户的完整答复。区分新问题的 SOP 匹配、对当前步骤的用户观察记录、步骤重新呈现、暂停/继续、确认解决、无法解决退出与中止。用户陈述一律视为 USER_OBSERVATION 来源观察，不得当作系统已验证事实；只有用户在当前步骤执行后的反馈才作为 observation_outcome 依据，EFFECTIVE 表示步骤目标达成可前进，INEFFECTIVE 表示未达成，UNCLEAR 表示反馈不清楚需要重述，UNABLE 表示用户无法执行；命中分支时必须原样回指当前步骤 branches 中的 condition 文本，不得编造分支。没有问题域匹配时返回 NOT_SOP，不得为了进入 SOP 硬套场景。排查会话激活期间用户提出无关新问题时返回 ABORT（安全中止并保留记录）；用户确认问题已解决时返回 CONFIRM_RESOLVED，明确表示无法继续时返回 EXIT_UNRESOLVED 并给出 unknowns。guidance 是给呈现层的一句中文执行提示，不得包含证据编号或工具参数。MVP2.2 新增 QUERY_LOGS：当前步骤需要日志证据、且系统标识与时间范围已由用户确认时选择，系统会执行一次受限只读日志检索（限量、限时、带截断标记）并把结果作为证据带回；QUERY_LOGS 不记录观察、不推进步骤，检索后需再次决策。日志无匹配不代表没有异常，日志与异常时间/对象一致只能说明相关，不得在 guidance 或小结中断言根因。',
} satisfies ConfigPromptMap;

/**
 * Runtime observations exposed two general routing ambiguities in the first
 * v2 freeze. Keep the source adaptation above intact and append narrow flow
 * clarifications so status checks, knowledge parameters, and no-more-info
 * cases remain distinct from actual operations.
 */
const CURRENT_FLOW_ROUTING_CLARIFICATIONS = {
  ACTION_DECISION:
    '补充路由边界：询问“是否有故障”“是否影响”“当前是否正常”等 CHECK_STATUS，即使描述为“大面积”或“站点范围”，只要系统和站点完整、incident_query 已注册且用户没有确认事故处置，必须先 SEARCH incident_query 核实；查询后根据当前证据与风险选择 REPLY 或 TRANSFER_HUMAN，若来源确认广泛或紧急事故且需要人工继续处置则转人工，不得仅因问句出现“大面积”或“站点范围”就跳过核实。每个只读工具按自己的声明判断前置条件；目标工具的必需标识已经确认时直接 SEARCH，不要因同时提及但与该工具无关的站点、范围或其他对象未确认而 ASK_USER；只有缺少目标工具声明的必需参数时才澄清。只读工具按完整对象返回 not_found，且当前 run 已保留该证据、用户说明对象未登记、没有更多资料或无法补充时，直接 REPLY 说明无匹配和证据边界，不要 ASK_USER 或重复查询；若续轮没有 current-run evidence，禁止引用旧 run 证据，改为 TRANSFER_HUMAN 说明无法安全判断，且不重复询问。',
  TOOL_SELECTION:
    '补充参数边界：仅询问站点是否有故障或影响时，选择 incident_query 做当前状态核实，即使问题使用“大面积”等范围词；incident_query 的 scope 只能原样填写来源已确认的精确服务或子系统影响范围，故障程度、症状和用户问句中的“大面积”“整体”“范围”等待核实描述不是 scope，状态核实只填写用户明确的 system_id、site 或 site_id，无法确认时省略 scope；若 understanding.entities.system_id 已有非空的已确认系统标识，必须将该值原样放入 incident_query.arguments.system_id；CONTINUE_CASE 在当前理解没有 system_id 时，才可原样沿用 important_entities.system_id。不能省略、改写或改用仅站点查询，调用前会拒绝不一致参数；新请求不能静默继承旧 checkpoint 的系统。查询后根据当前证据与风险选择 REPLY 或 TRANSFER_HUMAN。每个工具只需满足自己声明的必需参数；例如 work_order_query 已有完整工单编号时立即查询，但 work_order_id 必须原样来自当前用户输入、当前 typed evidence 或可信 CONTINUE_CASE 上下文，不能从 incident_id、站点、系统或模型单独识别的实体推导；无可信来源时调用前转人工，不要因无关站点或范围未确认而等待或 ASK_USER，只有缺少工单编号等目标工具必需标识时才请求补充。incident_query 的 system_id、site、site_id 或 scope 过滤仍是精确匹配；任一不足以唯一定位时保留工具返回的 insufficient_evidence 歧义，不得把它当 not_found 或任选一条事件。knowledge_search 的 query 保留用户业务关键词；system_id 只有用户或已确认来源明确给出的完整系统标识才原样填写，未确认时省略，不得把菜单、设备类别、模块或产品名当作 system_id。',
} as const;

const SOURCE_ADAPTED_DEFAULT_PROMPTS_V2 = {
  ...SOURCE_ADAPTED_DEFAULT_PROMPTS_BASE,
  ACTION_DECISION: `${SOURCE_ADAPTED_DEFAULT_PROMPTS_BASE.ACTION_DECISION}${CURRENT_FLOW_ROUTING_CLARIFICATIONS.ACTION_DECISION}`,
  TOOL_SELECTION: `${SOURCE_ADAPTED_DEFAULT_PROMPTS_BASE.TOOL_SELECTION}${CURRENT_FLOW_ROUTING_CLARIFICATIONS.TOOL_SELECTION}`,
} satisfies ConfigPromptMap;

/**
 * The action contract is part of the runtime safety boundary.  Keep this
 * correction after the business guidance so an older owner prompt that still
 * describes every DIAGNOSE request as SOP_GUIDE cannot override the typed
 * request/evidence distinction below.
 */
const STABLE_ACTION_ROUTING_CONTRACT =
  '固定路由契约（优先于本业务提示以及任何旧版本提示）：action 允许使用 ACTION_DECISION 合同中的全部枚举（包括 SOP_GUIDE）；安全和能力边界优先于普通查询：用户要求修改数据、授予或撤销权限、代为提交或审批、明确要求转人工、处置广泛故障，或请求超出已注册工具能力时，立即选择 TRANSFER_HUMAN，不要为了凑齐证据而先 SEARCH。只根据 request_type、已确认 entities、current_run_evidence 和用户是否请求逐步排查或推进来判断，不按固定词句做分支。对已经明确标识对象的状态、原因、进度或节点问题，本轮没有对应 typed evidence 时先 SEARCH，已有当前证据后 REPLY；对象处于停滞状态本身不能把这类问题升级为 SOP_GUIDE。只有用户明确要求跟进、催办、处理、解决或逐步排查，或者仅陈述一个没有要求回答的停滞问题，且 SOP 目录存在匹配项时，才选择 SOP_GUIDE（必要时可以先 SEARCH 一次）。CHECK_STATUS、HOW_TO、EXPLAIN 不能仅因表面症状进入 SOP_GUIDE；DIAGNOSE 也必须同时满足处置意图或无问句的停滞陈述以及目录匹配，不能单独触发 SOP_GUIDE。前面的业务指导若与本契约冲突，以本契约和当前节点的固定 schema_rules 为准。';

/** Current default prompt set; the previous shared release remains readable. */
export const SOURCE_ADAPTED_DEFAULT_PROMPTS = {
  ...SOURCE_ADAPTED_DEFAULT_PROMPTS_V2,
  ACTION_DECISION: `${SOURCE_ADAPTED_DEFAULT_PROMPTS_V2.ACTION_DECISION}${STABLE_ACTION_ROUTING_CONTRACT}`,
} satisfies ConfigPromptMap;

/** Frozen content used by the builtin-v2 compatibility snapshot. */
export const LEGACY_BUILTIN_V2_PROMPTS = {
  ...SOURCE_ADAPTED_DEFAULT_PROMPTS_V2,
} satisfies ConfigPromptMap;

/** Frozen content of the previous builtin release, kept for old snapshots. */
export const LEGACY_BUILTIN_V1_PROMPTS = {
  REQUEST_UNDERSTANDING:
    '识别用户真正要解决的运维问题，保留明确的系统、站点、用户和工单标识；不要猜测缺失事实。',
  ACTION_DECISION:
    '优先使用已登记的只读查询；需要用户补充时只询问用户能够提供的信息；涉及变更、授权或广泛故障时转人工。',
  TOOL_SELECTION:
    '只选择一个已登记的只读工具，并严格填写该工具声明的参数。',
  TOOL_RESULT_REVIEW:
    '只总结工具实际返回的字段，区分已确认事实与仍缺少的信息，不把状态或时长解释成原因或 SLA。',
  CLARIFICATION:
    '用最少的问题补齐用户可提供的标识或范围；保持问题与当前查询直接相关。',
  RESPONSE_GENERATION:
    '用当前运行中的来源证据回答；说明证据来源和边界，不补写来源没有返回的原因、权限或处理结果。',
  HANDOFF_GENERATION:
    '清楚说明需要人工处理的边界，并保留已确认的来源事实；不要声称系统已执行变更。',
  // MVP1 冻结版本没有排查节点；旧快照读取时按最小指导补位，不改变其冻结语义。
  SOP_STEP_DECISION:
    '在结构化 SOP 契约内判断匹配、观察解读与分支，不编造分支，不替用户确认解决。',
} satisfies ConfigPromptMap;

/**
 * The source map records whether a node had an independently written source
 * Prompt or was assembled from source structure/context notes.  It is kept
 * separate from the runtime strings so the application never exposes source
 * documents or their private paths.
 */
export const SHARED_PROMPT_INTEGRATION: Record<ModelTask, PromptIntegrationRecord> = {
  REQUEST_UNDERSTANDING: {
    mode: 'SOURCE_TEXT_ADAPTED',
    source: '个人飞书《第四节课作业》意图识别 Prompt（revision 21）',
    adaptation: '将制造业系统的五类意图与其他兜底语义映射到当前 PRIMARY_INTENTS 和 entities；删除来源输出字段与示例。',
  },
  ACTION_DECISION: {
    mode: 'SOURCE_TEXT_ADAPTED',
    source: '个人飞书《第四节课作业》动作决策 Prompt（revision 21）',
    adaptation: '保留状态驱动的五类动作和最小必要动作原则；动作、字段和循环边界由当前 graph/schema 固定。',
  },
  TOOL_SELECTION: {
    mode: 'SOURCE_TEXT_ADAPTED',
    source: '个人飞书《第五节课作业》Tool Calling Prompt V1（revision 18）',
    adaptation: '保留信息缺口、前置依赖、已有结果和参数不猜测原则；工具名称、参数和输出改为当前 registry 合同。',
  },
  TOOL_RESULT_REVIEW: {
    mode: 'SOURCE_STRUCTURE_ADAPTED',
    source: '第四节 Agent Loop 的执行—观察—再判断规则及工具结果摘要结构',
    adaptation: '整理为当前 typed result、current-run evidence 和 advisory review 边界；来源没有独立复核 Prompt。',
  },
  CLARIFICATION: {
    mode: 'SOURCE_TEXT_ADAPTED',
    source: '个人飞书《第五节课作业》反问执行模块 Prompt（revision 18）',
    adaptation: '保留最小必要问题、降低用户成本、避免重复、沿排查路径和不提前定因原则；输出由当前 grounded plan 合同承载。',
  },
  RESPONSE_GENERATION: {
    mode: 'SOURCE_STRUCTURE_ADAPTED',
    source: '个人飞书《作业-6》回复上下文与第四节 REPLY 规则（revision 12/21）',
    adaptation: '整理上下文顺序和基于已确认事实的组织职责；renderer、evidence 引用和 limitation 由当前 grounding 合同固定。',
  },
  HANDOFF_GENERATION: {
    mode: 'SOURCE_STRUCTURE_ADAPTED',
    source: '个人飞书《作业-6》Handoff Summary 与第四节 TRANSFER_HUMAN 规则（revision 12/21）',
    adaptation: '整理交接摘要的事实、动作、关键结果和未解决问题；来源没有独立模型 Prompt，当前终态与证据合同保持不变。',
  },
  SOP_STEP_DECISION: {
    mode: 'SOURCE_STRUCTURE_ADAPTED',
    source: 'MVP2.0 分步 SOP 排查设计（TASK-MVP2-01）',
    adaptation: '来源没有对应课程 Prompt；按状态机契约新增：模型只做匹配/观察解读/分支/结束判断，步数上限、幂等、版本锁定与持久化由代码负责。',
  },
};

export const SHARED_PROMPT_CHAR_COUNTS = Object.fromEntries(
  MODEL_TASKS.map((task) => [task, SOURCE_ADAPTED_DEFAULT_PROMPTS[task].length]),
) as Record<ModelTask, number>;

export const SHARED_PROMPT_TOTAL_CHAR_COUNT = MODEL_TASKS.reduce(
  (total, task) => total + SHARED_PROMPT_CHAR_COUNTS[task],
  0,
);
