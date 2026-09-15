import assert from 'node:assert/strict';
import test from 'node:test';

import { defaultRoutes } from '../../lib/agent/model';
import { MODEL_TASKS } from '../../lib/agent/types';
import { DEFAULT_KNOWLEDGE_DOCUMENTS } from '../../lib/agent/tools';
import {
  BUILTIN_CONFIG_VERSION_ID,
  LEGACY_BUILTIN_V2_CONFIG_VERSION_ID,
  LEGACY_BUILTIN_CONFIG_VERSION_ID,
  builtinSnapshot,
} from '../../lib/server/config/defaults';
import { DEFAULT_CONFIG_MODEL_ROUTES } from '../../lib/config/contracts';
import {
  LEGACY_BUILTIN_V2_PROMPTS,
  SHARED_PROMPT_CHAR_COUNTS,
  SHARED_PROMPT_INTEGRATION,
  SHARED_PROMPT_RELEASE_ID,
  SHARED_PROMPT_TOTAL_CHAR_COUNT,
  SOURCE_ADAPTED_DEFAULT_PROMPTS,
} from '../../lib/server/config/source-prompts';

void test('shared default release covers the seven current model tasks', () => {
  const snapshot = builtinSnapshot();
  assert.equal(SHARED_PROMPT_RELEASE_ID, 'course-source-2026-09-15');
  assert.equal(snapshot.versionId, BUILTIN_CONFIG_VERSION_ID);
  assert.deepEqual(Object.keys(snapshot.prompts).sort(), [...MODEL_TASKS].sort());
  assert.deepEqual(snapshot.prompts, SOURCE_ADAPTED_DEFAULT_PROMPTS);
  assert.deepEqual(snapshot.knowledgeDocuments, DEFAULT_KNOWLEDGE_DOCUMENTS);
  assert.deepEqual(snapshot.routes, DEFAULT_CONFIG_MODEL_ROUTES);
  assert.deepEqual(
    Object.fromEntries(MODEL_TASKS.map((task) => [task, snapshot.prompts[task].length])),
    SHARED_PROMPT_CHAR_COUNTS,
  );
  assert.equal(
    SHARED_PROMPT_TOTAL_CHAR_COUNT,
    Object.values(SHARED_PROMPT_CHAR_COUNTS).reduce((total, count) => total + count, 0),
  );
});

void test('source mapping records four text adaptations and four structure adaptations (incl. MVP2.0 SOP decision)', () => {
  assert.deepEqual(Object.keys(SHARED_PROMPT_INTEGRATION).sort(), [...MODEL_TASKS].sort());
  assert.equal(
    Object.values(SHARED_PROMPT_INTEGRATION).filter((record) => record.mode === 'SOURCE_TEXT_ADAPTED').length,
    4,
  );
  assert.equal(
    Object.values(SHARED_PROMPT_INTEGRATION).filter((record) => record.mode === 'SOURCE_STRUCTURE_ADAPTED').length,
    4,
  );
  assert.equal(SHARED_PROMPT_INTEGRATION.TOOL_RESULT_REVIEW.mode, 'SOURCE_STRUCTURE_ADAPTED');
  assert.equal(SHARED_PROMPT_INTEGRATION.RESPONSE_GENERATION.mode, 'SOURCE_STRUCTURE_ADAPTED');
  assert.equal(SHARED_PROMPT_INTEGRATION.HANDOFF_GENERATION.mode, 'SOURCE_STRUCTURE_ADAPTED');
  assert.equal(SHARED_PROMPT_INTEGRATION.SOP_STEP_DECISION.mode, 'SOURCE_STRUCTURE_ADAPTED');
});

void test('new defaults do not teach course-only output fields or tools', () => {
  const promptText = Object.values(SOURCE_ADAPTED_DEFAULT_PROMPTS).join('\n');
  assert.doesNotMatch(promptText, /WORKFLOW_QUERY|CODE_SEARCH|BUSINESS_DATA_QUERY|INTERFACE_STATUS_QUERY/);
  assert.doesNotMatch(promptText, /workflow_id|required_parameters|tool_name|missing_arguments/);
  assert.deepEqual(
    builtinSnapshot(LEGACY_BUILTIN_V2_CONFIG_VERSION_ID).prompts,
    LEGACY_BUILTIN_V2_PROMPTS,
  );
  assert.notDeepEqual(
    builtinSnapshot(LEGACY_BUILTIN_V2_CONFIG_VERSION_ID).prompts.ACTION_DECISION,
    builtinSnapshot().prompts.ACTION_DECISION,
  );
  assert.equal(
    builtinSnapshot(LEGACY_BUILTIN_CONFIG_VERSION_ID).prompts.REQUEST_UNDERSTANDING,
    '识别用户真正要解决的运维问题，保留明确的系统、站点、用户和工单标识；不要猜测缺失事实。',
  );
  assert.deepEqual(
    builtinSnapshot(LEGACY_BUILTIN_CONFIG_VERSION_ID).knowledgeDocuments,
    DEFAULT_KNOWLEDGE_DOCUMENTS,
  );
  assert.deepEqual(
    builtinSnapshot(LEGACY_BUILTIN_CONFIG_VERSION_ID).routes,
    {
      ...DEFAULT_CONFIG_MODEL_ROUTES,
      CHEAP: { ...DEFAULT_CONFIG_MODEL_ROUTES.CHEAP, model: 'deepseek-v4-flash' },
      FALLBACK: { ...DEFAULT_CONFIG_MODEL_ROUTES.FALLBACK, model: 'deepseek-v4-flash' },
    },
  );
});

void test('no-configuration routes use Pro while explicit route overrides remain intact', () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(defaultRoutes()).map(([profile, route]) => [profile, route.model])),
    {
      CHEAP: 'deepseek-v4-pro',
      STRONG: 'deepseek-v4-pro',
      FALLBACK: 'deepseek-v4-pro',
    },
  );
  assert.deepEqual(
    Object.fromEntries(Object.entries(defaultRoutes('deepseek-v4-flash')).map(([profile, route]) => [profile, route.model])),
    {
      CHEAP: 'deepseek-v4-flash',
      STRONG: 'deepseek-v4-flash',
      FALLBACK: 'deepseek-v4-flash',
    },
  );
});

void test('shared action and clarification prompts preserve the fixed output boundaries', () => {
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /只包含 action、goal、rationale 三个顶层字段/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /合法形状只有/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /CHECK_STATUS、DIAGNOSE、HOW_TO 等是 request_type 值，不是 action/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /权限现状、申请步骤、申请材料和审批顺序等咨询/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /代用户提交申请、授予、撤销、修改权限/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /完整标识和范围的只读查询返回 found 或 not_found/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /完整工单和站点且相关来源都返回 not_found/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /完整可检索的概念即使 primary_intent 为 OTHER/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /问题要求关联或交叉核对多个独立来源/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /普通、可安全查询且相关注册工具可用.*高风险、写入、授权或审批、超出当前工具能力，或所需工具不可用，应立即 TRANSFER_HUMAN，不要为了凑齐来源继续查询/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /具体用户\/系统的权限现状和申请流程/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /询问“是否有故障”“是否影响”“当前是否正常”/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /目标工具的必需标识已经确认时直接 SEARCH/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /没有更多资料或无法补充时，直接 REPLY/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /固定路由契约/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /安全和能力边界优先于普通查询/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /明确要求转人工.*TRANSFER_HUMAN/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /请求超出已注册工具能力时，立即选择 TRANSFER_HUMAN/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /不按固定词句做分支/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.ACTION_DECISION, /对象处于停滞状态本身不能把这类问题升级为 SOP_GUIDE/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /incident_query 的 scope 只能原样填写来源已确认的精确服务或子系统影响范围/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /故障程度、症状和用户问句中的“大面积”“整体”“范围”等待核实描述不是 scope/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /work_order_query 已有完整工单编号时立即查询/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /任一不足以唯一定位时保留工具返回的 insufficient_evidence 歧义/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /待核实描述不是 scope/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /system_id 只有用户或已确认来源明确给出的完整系统标识才原样填写/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /CONTINUE_CASE/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /新请求不能静默继承旧 checkpoint 的系统/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /work_order_id 必须原样来自当前用户输入、当前 typed evidence 或可信 CONTINUE_CASE 上下文/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /不能从 incident_id、站点、系统或模型单独识别的实体推导/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /permission_query 是必需的第一项查询，再用 knowledge_search 获取申请流程/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /完整可检索且没有特定业务匹配的概念使用 knowledge_search/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.TOOL_SELECTION, /关联或交叉核对问题若当前证据只覆盖一个来源/);
  assert.match(SOURCE_ADAPTED_DEFAULT_PROMPTS.CLARIFICATION, /limitation 和 clarification_target 都必须是各自声明的标量枚举/);
});
