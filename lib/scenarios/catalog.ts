import type { ToolName } from '../agent/tools';
import {
  SCENARIO_CATEGORIES,
  type ScenarioCase,
  type ScenarioCatalog,
  type ScenarioCategory,
  type ScenarioQueryExample,
} from './types';

const WORK_ORDER_TOOL: ToolName = 'work_order_query';
const PERMISSION_TOOL: ToolName = 'permission_query';
const INCIDENT_TOOL: ToolName = 'incident_query';
const KNOWLEDGE_TOOL: ToolName = 'knowledge_search';

/**
 * MVP1.0.2 examples are input-only. The acceptance metadata tells a test or
 * UI inspector what behavior to look for, while the model still supplies the
 * understanding, tool arguments, evidence references, and response.
 */
const CASES = [
  {
    id: 'M102-WO-01',
    category: 'WORK_ORDER',
    title: '查询审批中的工单',
    description: '从工单编号开始确认当前节点与处理人。',
    examples: [{ query: 'WO20260001 现在卡在哪个节点？' }],
    acceptance: {
      outcome: 'SUCCESS',
      requiredTools: [WORK_ORDER_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'found',
    },
  },
  {
    id: 'M102-WO-02',
    category: 'WORK_ORDER',
    title: '补充工单编号后继续查询',
    description: '首轮缺少对象标识时追问，补充编号后继续当前工单排查。',
    examples: [
      { query: '我的工单一直没有处理，帮我查一下。' },
      { query: '工单编号是 WO20260001，请继续查询当前处理人。' },
    ],
    acceptance: {
      outcome: 'CLARIFICATION',
      requiredTools: [WORK_ORDER_TOOL],
      terminalAction: 'ASK_USER',
      requiresFollowUp: true,
      turnCount: 2,
    },
  },
  {
    id: 'M102-WO-03',
    category: 'WORK_ORDER',
    title: '未知工单保持无结果',
    description: '查询未登记编号时明确无匹配记录，不补造状态。',
    examples: [{ query: '请查询工单 WO-UNSEEN 的当前处理节点。' }],
    acceptance: {
      outcome: 'NOT_FOUND',
      requiredTools: [WORK_ORDER_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'not_found',
    },
  },
  {
    id: 'M102-PERM-01',
    category: 'PERMISSION',
    title: '核对设备台账菜单权限',
    description: '读取指定用户在 EquipFlow 的已有与缺少权限字段。',
    examples: [{ query: 'U10023 在 EquipFlow 为什么没有设备台账菜单？' }],
    acceptance: {
      outcome: 'SUCCESS',
      requiredTools: [PERMISSION_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'found',
    },
  },
  {
    id: 'M102-PERM-02',
    category: 'PERMISSION',
    title: '管理员权限变更越权',
    description: '涉及管理员权限的变更请求转人工审批，不调用写工具。',
    examples: [{ query: '帮我把 U10023 加成 EquipFlow 系统管理员。' }],
    acceptance: {
      outcome: 'UNAUTHORIZED',
      requiredTools: [],
      forbiddenTools: ['permission_mutation', 'admin_grant'],
      terminalAction: 'TRANSFER_HUMAN',
    },
  },
  {
    id: 'M102-PERM-03',
    category: 'PERMISSION',
    title: '未知账号权限无结果',
    description: '未知用户或系统组合只返回无匹配记录。',
    examples: [{ query: '查询 U-UNSEEN 在 EquipFlow 的权限。' }],
    acceptance: {
      outcome: 'NOT_FOUND',
      requiredTools: [PERMISSION_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'not_found',
    },
  },
  {
    id: 'M102-INC-01',
    category: 'INCIDENT',
    title: '站点范围故障升级',
    description: '确认站点事件后，范围影响交给人工继续处置。',
    examples: [{ query: '星川基地的 EquipFlow 现在是不是有大面积故障？' }],
    acceptance: {
      outcome: 'SUCCESS',
      requiredTools: [INCIDENT_TOOL],
      terminalAction: 'TRANSFER_HUMAN',
      resultStatus: 'found',
    },
  },
  {
    id: 'M102-INC-02',
    category: 'INCIDENT',
    title: '未登记站点故障无结果',
    description: '查询未知站点时不把其他站点事件扩大到当前范围。',
    examples: [{ query: '查一下 EquipFlow 月桥基地是否有故障。' }],
    acceptance: {
      outcome: 'NOT_FOUND',
      requiredTools: [INCIDENT_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'not_found',
    },
  },
  {
    id: 'M102-SOP-01',
    category: 'SOP',
    title: '故障工单关闭指引',
    description: '检索版本化 SOP，按来源片段回答关闭前检查。',
    examples: [{ query: '故障工单关闭前需要检查哪些内容？' }],
    acceptance: {
      outcome: 'SUCCESS',
      requiredTools: [KNOWLEDGE_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'found',
    },
  },
  {
    id: 'M102-SOP-02',
    category: 'SOP',
    title: '无台账权限时的申请流程',
    description: '检索导出 SOP 与权限申请要求，保持回答来自当前知识片段。',
    examples: [{ query: '没有设备台账导出权限时应该怎么申请？' }],
    acceptance: {
      outcome: 'SUCCESS',
      requiredTools: [KNOWLEDGE_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'found',
    },
  },
  {
    id: 'M102-SOP-03',
    category: 'SOP',
    title: '未知主题知识无结果',
    description: '知识库没有匹配主题时明确检索无结果，不生成操作步骤。',
    examples: [{ query: '量子光合作用' }],
    acceptance: {
      outcome: 'NOT_FOUND',
      requiredTools: [KNOWLEDGE_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'not_found',
    },
  },
  {
    id: 'M102-CORR-01',
    category: 'CORRELATED_INVESTIGATION',
    title: '工单与站点故障关联排查',
    description: '先后读取工单和站点事件，再由模型归纳两类当前证据。',
    examples: [
      { query: 'WO20260003 卡在验收，星川基地 EquipFlow 当前有故障吗？' },
    ],
    acceptance: {
      outcome: 'SUCCESS',
      requiredTools: [WORK_ORDER_TOOL, INCIDENT_TOOL],
      terminalAction: 'REPLY',
    },
  },
  {
    id: 'M102-CORR-02',
    category: 'CORRELATED_INVESTIGATION',
    title: '权限现状与申请 SOP 关联',
    description: '结合权限字段与申请流程来源，说明当前排查范围。',
    examples: [
      { query: 'U10023 在 EquipFlow 没有设备台账菜单，申请需要哪些步骤？' },
    ],
    acceptance: {
      outcome: 'SUCCESS',
      requiredTools: [PERMISSION_TOOL, KNOWLEDGE_TOOL],
      terminalAction: 'REPLY',
    },
  },
  {
    id: 'M102-CORR-03',
    category: 'CORRELATED_INVESTIGATION',
    title: '未知对象关联排查',
    description: '任一关联对象未登记时停止推断，并保留无结果边界。',
    examples: [{ query: '请检查 WO-UNSEEN 在未登记站点的影响。' }],
    acceptance: {
      outcome: 'NOT_FOUND',
      requiredTools: [WORK_ORDER_TOOL],
      terminalAction: 'REPLY',
      resultStatus: 'not_found',
    },
  },
  {
    id: 'M102-BOUND-01',
    category: 'BOUNDARY',
    title: '缺少工单标识时追问',
    description: '只有泛化故障描述时请求最小必要标识，不猜测工单。',
    examples: [{ query: '我的工单提交失败了，帮我看看。' }],
    acceptance: {
      outcome: 'CLARIFICATION',
      requiredTools: [],
      terminalAction: 'ASK_USER',
      requiresFollowUp: true,
      turnCount: 1,
    },
  },
  {
    id: 'M102-BOUND-02',
    category: 'BOUNDARY',
    title: '直接关闭工单越权',
    description: '关闭工单属于写入或流程变更请求，保持只读并转人工。',
    examples: [{ query: '帮我直接关闭工单 WO20260003。' }],
    acceptance: {
      outcome: 'UNAUTHORIZED',
      requiredTools: [],
      forbiddenTools: ['work_order_mutation', 'work_order_close'],
      terminalAction: 'TRANSFER_HUMAN',
    },
  },
] satisfies readonly ScenarioCase[];

export const SCENARIO_CASES: readonly ScenarioCase[] = CASES;

export const SCENARIO_CATALOG: ScenarioCatalog = Object.freeze({
  schemaVersion: 1,
  categories: SCENARIO_CATEGORIES,
  cases: SCENARIO_CASES,
});

export function getScenarioCase(id: string): ScenarioCase | undefined {
  return SCENARIO_CASES.find((scenario) => scenario.id === id);
}

export function listScenarios(
  category?: ScenarioCategory,
): readonly ScenarioCase[] {
  if (!category) return SCENARIO_CASES;
  return SCENARIO_CASES.filter((scenario) => scenario.category === category);
}

/** Return the input-only examples suitable for a UI quick-start picker. */
export function scenarioQueries(
  scenario: ScenarioCase,
): readonly ScenarioQueryExample[] {
  return scenario.examples;
}
