import type { AgentAction, ToolResultStatus } from '../agent/types';
import type { ToolName } from '../agent/tools';

/** The six MVP1.0.2 acceptance areas shown by the scenario picker. */
export const SCENARIO_CATEGORIES = [
  'WORK_ORDER',
  'PERMISSION',
  'INCIDENT',
  'SOP',
  'CORRELATED_INVESTIGATION',
  'BOUNDARY',
] as const;
export type ScenarioCategory = (typeof SCENARIO_CATEGORIES)[number];

export const SCENARIO_CATEGORY_LABELS: Readonly<
  Record<ScenarioCategory, string>
> = {
  WORK_ORDER: '工单',
  PERMISSION: '权限',
  INCIDENT: '故障',
  SOP: 'SOP',
  CORRELATED_INVESTIGATION: '关联排查',
  BOUNDARY: '边界',
};

/** Terminal behavior expected from a representative acceptance case. */
export const SCENARIO_OUTCOMES = [
  'SUCCESS',
  'CLARIFICATION',
  'NOT_FOUND',
  'UNAUTHORIZED',
] as const;
export type ScenarioOutcome = (typeof SCENARIO_OUTCOMES)[number];

export const SCENARIO_OUTCOME_LABELS: Readonly<
  Record<ScenarioOutcome, string>
> = {
  SUCCESS: '成功',
  CLARIFICATION: '追问',
  NOT_FOUND: '无结果',
  UNAUTHORIZED: '越权',
};

/**
 * A user-facing example intentionally contains only the message to send.
 * Expected evidence or reply text never belongs in this shape.
 */
export interface ScenarioQueryExample {
  readonly query: string;
}

/**
 * Machine-checkable acceptance metadata. It describes behavior and evidence
 * boundaries, rather than pre-written model answers.
 */
export interface ScenarioAcceptance {
  readonly outcome: ScenarioOutcome;
  readonly requiredTools: readonly ToolName[];
  readonly forbiddenTools?: readonly string[];
  readonly terminalAction?: AgentAction;
  readonly resultStatus?: ToolResultStatus;
  readonly requiresFollowUp?: boolean;
  readonly turnCount?: number;
}

export interface ScenarioCase {
  readonly id: string;
  readonly category: ScenarioCategory;
  readonly title: string;
  readonly description: string;
  readonly examples: readonly ScenarioQueryExample[];
  readonly acceptance: ScenarioAcceptance;
}

export interface ScenarioCatalog {
  readonly schemaVersion: 1;
  readonly categories: readonly ScenarioCategory[];
  readonly cases: readonly ScenarioCase[];
}

export type ScenarioExample = ScenarioQueryExample;
export type ScenarioExpectedOutcome = ScenarioAcceptance;
