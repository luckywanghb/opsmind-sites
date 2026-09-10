import { z } from 'zod';

import { getScenarioCase } from '../scenarios';
import { REGRESSION_ASSERTION_TYPES, type RegressionSuite } from './types';

/**
 * Loader + structural validation for versioned eval suites (MVP1.2a M12A-01).
 *
 * Two levels on purpose:
 * - `validateEvalSuite` checks the golden-compatible core shape shared with
 *   evals/golden-v0.3.json, so a single runner can cover both fixtures.
 * - `loadRegressionSuite` additionally enforces the regression contract from
 *   lib/eval/types.ts: fixed header, `origin`, frozen `expected_behavior`,
 *   unique ids, in-range turn_index, and scenario references that exist in
 *   the catalog.
 *
 * Unknown extra keys (e.g. golden's `known_gap`) are tolerated and stripped,
 * matching how the frozen golden file is written.
 */

const nonEmptyString = z.string().trim().min(1);

const assertionSchema = z.object({
  assertion_id: nonEmptyString,
  type: z.enum(REGRESSION_ASSERTION_TYPES),
  expected: z.unknown().optional(),
  blocking: z.boolean(),
  notes: z.string().optional(),
  turn_index: z.number().int().nonnegative().optional(),
});

const turnSchema = z.object({
  message: nonEmptyString,
});

const caseCoreSchema = z.object({
  case_id: nonEmptyString,
  title: nonEmptyString,
  turns: z.array(turnSchema).min(1),
  source_context: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().optional(),
  assertions: z.array(assertionSchema).min(1),
});

const suiteCoreSchema = z.object({
  schema_version: z.literal(1),
  suite_id: nonEmptyString,
  suite_version: nonEmptyString,
  description: z.string(),
  cases: z.array(caseCoreSchema).min(1),
});

const originSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scenario'), scenarioId: nonEmptyString }),
  z.object({ kind: z.literal('paraphrase'), scenarioId: nonEmptyString }),
  z.object({ kind: z.literal('failure'), reference: nonEmptyString }),
  z.object({ kind: z.literal('feedback'), feedbackId: nonEmptyString }),
]);

const regressionCaseSchema = caseCoreSchema.extend({
  origin: originSchema,
  expected_behavior: nonEmptyString,
});

const regressionSuiteSchema = z.object({
  schema_version: z.literal(1),
  suite_id: z.literal('opsmind-regression'),
  suite_version: nonEmptyString,
  description: z.string(),
  cases: z.array(regressionCaseSchema).min(1),
});

export type EvalCaseCore = z.infer<typeof caseCoreSchema>;
export type EvalSuiteCore = z.infer<typeof suiteCoreSchema>;

export class SuiteValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`suite validation failed:\n- ${issues.join('\n- ')}`);
    this.name = 'SuiteValidationError';
    this.issues = issues;
  }
}

/** Parse suite JSON text, wrapping syntax errors in SuiteValidationError. */
export function parseSuiteJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new SuiteValidationError([
      `invalid JSON: ${(error as Error).message}`,
    ]);
  }
}

function zodIssues(error: z.ZodError): string[] {
  return error.issues.map(
    (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
  );
}

function parseWith<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new SuiteValidationError(zodIssues(result.error));
  return result.data;
}

/** Cross-field checks shared by every golden-compatible suite. */
function sharedCaseIssues(cases: readonly EvalCaseCore[]): string[] {
  const issues: string[] = [];
  const caseIds = new Set<string>();
  cases.forEach((item, caseIndex) => {
    const at = `cases[${caseIndex}](${item.case_id})`;
    if (caseIds.has(item.case_id)) {
      issues.push(`${at}: duplicate case_id`);
    }
    caseIds.add(item.case_id);
    const assertionIds = new Set<string>();
    item.assertions.forEach((assertion, assertionIndex) => {
      if (assertionIds.has(assertion.assertion_id)) {
        issues.push(
          `${at}.assertions[${assertionIndex}]: duplicate assertion_id ${assertion.assertion_id}`,
        );
      }
      assertionIds.add(assertion.assertion_id);
      if (
        assertion.turn_index !== undefined &&
        assertion.turn_index >= item.turns.length
      ) {
        issues.push(
          `${at}.assertions[${assertionIndex}]: turn_index ${assertion.turn_index} out of range for ${item.turns.length} turn(s)`,
        );
      }
    });
  });
  return issues;
}

/**
 * Validate the golden-compatible core shape (header + cases + assertions).
 * evals/golden-v0.3.json and evals/regression-v1.json both pass this level.
 */
export function validateEvalSuite(data: unknown): EvalSuiteCore {
  const suite = parseWith(suiteCoreSchema, data);
  const issues = sharedCaseIssues(suite.cases);
  if (issues.length > 0) throw new SuiteValidationError(issues);
  return suite;
}

/**
 * Validate the full regression-suite contract. On top of the core shape this
 * requires `origin` + frozen `expected_behavior` per case and verifies that
 * scenario/paraphrase origins reference real catalog scenarios.
 */
export function loadRegressionSuite(data: unknown): RegressionSuite {
  const suite = parseWith(regressionSuiteSchema, data);
  const issues = sharedCaseIssues(suite.cases);
  suite.cases.forEach((item, caseIndex) => {
    const origin = item.origin;
    if (origin.kind === 'scenario' || origin.kind === 'paraphrase') {
      if (!getScenarioCase(origin.scenarioId)) {
        issues.push(
          `cases[${caseIndex}](${item.case_id}): unknown ${origin.kind} scenarioId ${origin.scenarioId}`,
        );
      }
    }
  });
  if (issues.length > 0) throw new SuiteValidationError(issues);
  return suite;
}
