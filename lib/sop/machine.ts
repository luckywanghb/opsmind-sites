import {
  SOP_OBSERVATION_SOURCE,
  type SopSessionStatus,
  type SopStepDecisionOutput,
  type SopStepOutcome,
  type TroubleshootingState,
} from '@/lib/agent/types';
import {
  activeSopDocument,
  findSopStep,
  resolveSopDocument,
} from './documents';
import type { SopDocument, SopStep } from './types';

/**
 * MVP2.0 排查会话状态机（纯函数，持久化无关）。
 *
 * 职责边界（设计约束）：模型负责理解问题、匹配 SOP、解读观察、判断
 * 下一步/分支/结束；本模块负责状态机校验、步数与单步重试上限、
 * 幂等、版本锁定。任何非法迁移都必须被拒绝并给出明确 code，而不是
 * 被静默吸收。
 */

export class SopStateError extends Error {
  readonly code:
    | 'SOP_SESSION_NOT_FOUND'
    | 'SOP_SESSION_TERMINAL'
    | 'SOP_ILLEGAL_TRANSITION'
    | 'SOP_DOCUMENT_NOT_FOUND'
    | 'SOP_STEP_NOT_FOUND'
    | 'SOP_INVALID_TARGET'
    | 'SOP_INVALID_DECISION';

  constructor(
    code:
      | 'SOP_SESSION_NOT_FOUND'
      | 'SOP_SESSION_TERMINAL'
      | 'SOP_ILLEGAL_TRANSITION'
    | 'SOP_DOCUMENT_NOT_FOUND'
    | 'SOP_STEP_NOT_FOUND'
    | 'SOP_INVALID_TARGET'
    | 'SOP_INVALID_DECISION',
    message: string,
  ) {
    super(message);
    this.name = 'SopStateError';
    this.code = code;
  }
}

export const SOP_EXIT_REASONS = {
  STEP_LIMIT: 'STEP_LIMIT',
  ATTEMPT_LIMIT: 'ATTEMPT_LIMIT',
  USER_EXIT: 'USER_EXIT',
  TOPIC_CHANGED: 'TOPIC_CHANGED',
} as const;
export type SopExitReason = (typeof SOP_EXIT_REASONS)[keyof typeof SOP_EXIT_REASONS];

const NON_TERMINAL_STATUSES: readonly SopSessionStatus[] = [
  'ACTIVE',
  'AWAITING_OBSERVATION',
  'PAUSED',
];

export function isTerminalSopStatus(status: SopSessionStatus): boolean {
  return !NON_TERMINAL_STATUSES.includes(status);
}

function touch(
  session: TroubleshootingState,
  now: string,
): TroubleshootingState {
  return { ...session, updatedAt: now };
}

function requireSession(
  session: TroubleshootingState | null,
): TroubleshootingState {
  if (!session) {
    throw new SopStateError('SOP_SESSION_NOT_FOUND', 'no troubleshooting session');
  }
  return session;
}

function requireNonTerminal(session: TroubleshootingState): void {
  if (isTerminalSopStatus(session.status)) {
    throw new SopStateError(
      'SOP_SESSION_TERMINAL',
      `session already terminal: ${session.status}`,
    );
  }
}

/** The locked SOP document of a session (exact version, never "latest"). */
export function lockedSopDocument(session: TroubleshootingState): SopDocument {
  const doc = resolveSopDocument(session.sopDocumentId, session.sopVersion);
  if (!doc) {
    throw new SopStateError(
      'SOP_DOCUMENT_NOT_FOUND',
      `locked SOP ${session.sopDocumentId}@${session.sopVersion} is missing`,
    );
  }
  return doc;
}

function stepIndex(doc: SopDocument, stepId: string | null): number {
  if (stepId === null) return -1;
  const index = doc.steps.findIndex((step) => step.stepId === stepId);
  if (index < 0) {
    throw new SopStateError('SOP_STEP_NOT_FOUND', `unknown step ${stepId}`);
  }
  return index;
}

let sessionCounter = 0;

function newSessionId(now: string): string {
  sessionCounter += 1;
  return `sop-${now.replace(/[^0-9]/g, '').slice(0, 14)}-${sessionCounter}`;
}

/** Start a session on the ACTIVE version of a document (version locked at start). */
export function startSopSession(input: {
  threadId: string;
  sopDocumentId: string;
  now: string;
}): { session: TroubleshootingState; doc: SopDocument } {
  const doc = activeSopDocument(input.sopDocumentId);
  if (!doc) {
    throw new SopStateError(
      'SOP_DOCUMENT_NOT_FOUND',
      `no ACTIVE SOP ${input.sopDocumentId}`,
    );
  }
  const first = doc.steps[0];
  const session: TroubleshootingState = {
    sessionId: newSessionId(input.now),
    threadId: input.threadId,
    sopDocumentId: doc.documentId,
    sopVersion: doc.version,
    currentStepId: first.stepId,
    status: 'AWAITING_OBSERVATION',
    steps: [{ stepId: first.stepId, presentedAt: input.now, observation: null, attempts: 0, resolution: null, nextStepId: null }],
    unknowns: [],
    startedAt: input.now,
    updatedAt: input.now,
    exitReason: null,
  };
  return { session, doc };
}

export type SopObservationEffect =
  | 'ADVANCED'
  | 'BRANCHED'
  | 'REPEAT_STEP'
  | 'EXITED_ATTEMPT_LIMIT'
  | 'EXITED_STEP_LIMIT'
  | 'DUPLICATE';

export interface SopObservationResult {
  session: TroubleshootingState;
  effect: SopObservationEffect;
  /** Resolved target step when the observation moved the session forward. */
  nextStepId: string | null;
  duplicate: boolean;
}

/**
 * Record a user observation against the current step.
 *
 * - 幂等：同一 requestId 已记录过 → 原样返回（DUPLICATE），不重复推进。
 * - 已推进过的步骤不会再次推进：当前步已有 resolution 时，重复反馈只
 *   触发重新呈现（REPEAT_STEP）。
 * - UNCLEAR：保留在当前步，等待更清楚的反馈（计入重试）。
 * - UNABLE：计入单步重试；超过 maxAttemptsPerStep → 未解决退出。
 * - EFFECTIVE：进入命中分支（branchCondition 必须对应当前步声明的
 *   分支）或默认下一步；步数超过 maxSteps → 未解决退出。
 * - PAUSED 会话收到观察视为隐式继续。
 */
export function recordSopObservation(input: {
  session: TroubleshootingState;
  doc: SopDocument;
  requestId: string;
  text: string;
  outcome: SopStepOutcome;
  branchCondition: string | null;
  now: string;
}): SopObservationResult {
  const session = requireSession(input.session);
  requireNonTerminal(session);
  if (session.currentStepId === null) {
    throw new SopStateError('SOP_STEP_NOT_FOUND', 'session has no current step');
  }
  const doc = input.doc;
  const current = findSopStep(doc, session.currentStepId);
  if (!current) {
    throw new SopStateError('SOP_STEP_NOT_FOUND', `current step ${session.currentStepId} not in locked SOP`);
  }

  // Idempotency: the same run/request must never advance the session twice
  // (double submit, retry, or replayed checkpoint turn).
  const recorded = session.steps.some(
    (step) => step.observation?.requestId === input.requestId,
  );
  if (recorded) {
    return {
      session: touch(session, input.now),
      effect: 'DUPLICATE',
      nextStepId: session.currentStepId,
      duplicate: true,
    };
  }

  const currentRecord = session.steps[session.steps.length - 1];
  if (!currentRecord || currentRecord.stepId !== current.stepId || currentRecord.resolution !== null) {
    // The current step was already confirmed; a repeated observation must not
    // advance it again. Re-present instead of progressing.
    return {
      session: touch(session, input.now),
      effect: 'REPEAT_STEP',
      nextStepId: session.currentStepId,
      duplicate: false,
    };
  }

  const observation = {
    requestId: input.requestId,
    text: input.text.slice(0, 2_000),
    outcome: input.outcome,
    source: SOP_OBSERVATION_SOURCE,
    submittedAt: input.now,
  };
  const attemptCount = currentRecord.attempts + 1;

  const finish = (
    status: SopSessionStatus,
    exitReason: string | null,
  ): TroubleshootingState => {
    const steps = [
      ...session.steps.slice(0, -1),
      { ...currentRecord, observation, attempts: attemptCount, resolution: null, nextStepId: null },
    ];
    return {
      ...touch(session, input.now),
      status,
      steps,
      currentStepId: session.currentStepId,
      exitReason,
    };
  };

  if (input.outcome === 'UNCLEAR' || input.outcome === 'UNABLE') {
    if (attemptCount >= doc.maxAttemptsPerStep) {
      return {
        session: {
          ...finish('EXITED_UNRESOLVED', SOP_EXIT_REASONS.ATTEMPT_LIMIT),
          unknowns: [
            ...session.unknowns,
            `步骤「${current.title}」多次反馈${input.outcome === 'UNABLE' ? '无法执行' : '不清楚'}，未获得有效观察`,
          ].slice(-20),
        },
        effect: 'EXITED_ATTEMPT_LIMIT',
        nextStepId: null,
        duplicate: false,
      };
    }
    const steps = [
      ...session.steps.slice(0, -1),
      { ...currentRecord, observation, attempts: attemptCount },
    ];
    return {
      session: {
        ...touch(session, input.now),
        status: 'AWAITING_OBSERVATION',
        steps,
      },
      effect: 'REPEAT_STEP',
      nextStepId: session.currentStepId,
      duplicate: false,
    };
  }

  // EFFECTIVE / INEFFECTIVE: decide the target step.
  let target: SopStep | null;
  let resolution: 'ADVANCED' | 'BRANCHED';
  if (input.branchCondition !== null) {
    const branch = current.branches.find(
      (item) => item.condition === input.branchCondition,
    );
    if (!branch) {
      throw new SopStateError(
        'SOP_INVALID_TARGET',
        `branch condition does not match any declared branch of ${current.stepId}`,
      );
    }
    target = findSopStep(doc, branch.nextStepId);
    resolution = 'BRANCHED';
  } else {
    target = findSopStep(doc, current.nextStepId);
    resolution = 'ADVANCED';
  }
  if (current.nextStepId === null && input.branchCondition === null) {
    target = null;
  }

  if (target === null && input.branchCondition === null && current.nextStepId === null) {
    // Terminal linear step completed; wait for the user to confirm the issue
    // is resolved rather than declaring it resolved ourselves.
    const steps: TroubleshootingState['steps'] = [
      ...session.steps.slice(0, -1),
      { ...currentRecord, observation, resolution: 'ADVANCED', nextStepId: null },
    ];
    return {
      session: { ...touch(session, input.now), steps },
      effect: 'ADVANCED',
      nextStepId: null,
      duplicate: false,
    };
  }

  const resolvedTarget = target;
  if (!resolvedTarget) {
    throw new SopStateError(
      'SOP_INVALID_TARGET',
      `step ${current.stepId} does not advance anywhere`,
    );
  }

  // Every advance appends a fresh presentation record, so revisiting a step
  // (a declared branch cycle) re-presents it with a clean attempt counter
  // and the total presentation count stays bounded by maxSteps.
  const totalAfterAdvance = session.steps.length + 1;
  if (totalAfterAdvance > doc.maxSteps) {
    return {
      session: {
        ...finish('EXITED_UNRESOLVED', SOP_EXIT_REASONS.STEP_LIMIT),
        unknowns: [
          ...session.unknowns,
          `达到 SOP 最大步数（${doc.maxSteps}），仍无法确认解决`,
        ].slice(-20),
      },
      effect: 'EXITED_STEP_LIMIT',
      nextStepId: null,
      duplicate: false,
    };
  }

  const steps: TroubleshootingState['steps'] = [
    ...session.steps.slice(0, -1),
    { ...currentRecord, observation, resolution, nextStepId: resolvedTarget.stepId },
  ];
  steps.push({
    stepId: resolvedTarget.stepId,
    presentedAt: input.now,
    observation: null,
    attempts: 0,
    resolution: null,
    nextStepId: null,
  });
  return {
    session: {
      ...touch(session, input.now),
      currentStepId: resolvedTarget.stepId,
      status: 'AWAITING_OBSERVATION',
      steps,
    },
    effect: resolution === 'BRANCHED' ? 'BRANCHED' : 'ADVANCED',
    nextStepId: resolvedTarget.stepId,
    duplicate: false,
  };
}

/** Re-present the current step (refresh recovery, resume, duplicate feedback). */
export function presentSopStep(
  session: TroubleshootingState,
  now: string,
): TroubleshootingState {
  const current = requireSession(session);
  requireNonTerminal(current);
  if (current.currentStepId === null) {
    throw new SopStateError('SOP_STEP_NOT_FOUND', 'session has no current step');
  }
  const last = current.steps[current.steps.length - 1];
  if (last && last.stepId === current.currentStepId && last.resolution === null) {
    return { ...touch(current, now), status: 'AWAITING_OBSERVATION' };
  }
  return {
    ...touch(current, now),
    status: 'AWAITING_OBSERVATION',
    steps: [
      ...current.steps,
      {
        stepId: current.currentStepId,
        presentedAt: now,
        observation: null,
        attempts: 0,
        resolution: null,
        nextStepId: null,
      },
    ],
  };
}

export function pauseSopSession(
  session: TroubleshootingState,
  now: string,
): TroubleshootingState {
  const current = requireSession(session);
  requireNonTerminal(current);
  if (current.status === 'PAUSED') {
    throw new SopStateError('SOP_ILLEGAL_TRANSITION', 'session is already paused');
  }
  return { ...touch(current, now), status: 'PAUSED' };
}

export function resumeSopSession(
  session: TroubleshootingState,
  now: string,
): TroubleshootingState {
  const current = requireSession(session);
  if (current.status !== 'PAUSED') {
    throw new SopStateError(
      'SOP_ILLEGAL_TRANSITION',
      `cannot resume from status ${current.status}`,
    );
  }
  return { ...touch(current, now), status: 'AWAITING_OBSERVATION' };
}

export function resolveSopSession(
  session: TroubleshootingState,
  now: string,
): TroubleshootingState {
  const current = requireSession(session);
  requireNonTerminal(current);
  return { ...touch(current, now), status: 'RESOLVED', exitReason: null };
}

export function exitSopSessionUnresolved(input: {
  session: TroubleshootingState;
  reason: SopExitReason;
  unknowns?: string[];
  now: string;
}): TroubleshootingState {
  const current = requireSession(input.session);
  requireNonTerminal(current);
  return {
    ...touch(current, input.now),
    status: 'EXITED_UNRESOLVED',
    exitReason: input.reason,
    unknowns: [...current.unknowns, ...(input.unknowns ?? [])].slice(-20),
  };
}

export function abortSopSession(
  session: TroubleshootingState,
  reason: SopExitReason,
  now: string,
): TroubleshootingState {
  const current = requireSession(session);
  if (isTerminalSopStatus(current.status)) {
    return current;
  }
  return { ...touch(current, now), status: 'ABORTED', exitReason: reason };
}

export type SopRoute =
  | 'present'
  | 'resolved'
  | 'unresolved'
  | 'fallback'
  // MVP2.2: 需要先执行一次受限日志检索再回到排查决策（不推进会话）。
  | 'tool';

export interface SopDecisionApplication {
  session: TroubleshootingState | null;
  route: SopRoute;
  warning: string | null;
  /** 同一 requestId 的观察被幂等忽略（重复提交保护）。 */
  duplicate: boolean;
}

/**
 * Apply a model SOP_STEP_DECISION to the session with full state-machine
 * validation.  Throws SopStateError on illegal transitions; the graph node
 * converts policy rejections into a safe fallback (never a fabricated step).
 */
export function applySopDecision(input: {
  session: TroubleshootingState | null;
  decision: SopStepDecisionOutput;
  requestId: string;
  threadId: string;
  message: string;
  now: string;
}): SopDecisionApplication {
  const { session, decision } = input;
  const message = input.message.slice(0, 2_000);

  switch (decision.decision) {
    case 'NOT_SOP': {
      if (!session || isTerminalSopStatus(session.status)) {
        return { session, route: 'fallback', warning: null, duplicate: false };
      }
      // A new unrelated question aborts the active session safely (records
      // kept) so the new topic cannot interfere with the old one.
      return {
        session: abortSopSession(session, SOP_EXIT_REASONS.TOPIC_CHANGED, input.now),
        route: 'fallback',
        warning: null,
        duplicate: false,
      };
    }
    case 'START': {
      if (session && !isTerminalSopStatus(session.status)) {
        throw new SopStateError(
          'SOP_ILLEGAL_TRANSITION',
          'cannot START while a session is active',
        );
      }
      if (!decision.sopDocumentId) {
        throw new SopStateError('SOP_INVALID_DECISION', 'START requires sop_document_id');
      }
      const { session: started } = startSopSession({
        threadId: input.threadId,
        sopDocumentId: decision.sopDocumentId,
        now: input.now,
      });
      return { session: started, route: 'present', warning: null, duplicate: false };
    }
    case 'RECORD_OBSERVATION': {
      const current = requireSession(session);
      requireNonTerminal(current);
      if (!decision.observationOutcome) {
        throw new SopStateError(
          'SOP_INVALID_DECISION',
          'RECORD_OBSERVATION requires observation_outcome',
        );
      }
      const doc = lockedSopDocument(current);
      const result = recordSopObservation({
        session: current,
        doc,
        requestId: input.requestId,
        text: message,
        outcome: decision.observationOutcome,
        branchCondition: decision.branchCondition,
        now: input.now,
      });
      if (result.effect === 'EXITED_ATTEMPT_LIMIT' || result.effect === 'EXITED_STEP_LIMIT') {
        return { session: result.session, route: 'unresolved', warning: null, duplicate: result.duplicate };
      }
      return { session: result.session, route: 'present', warning: null, duplicate: result.duplicate };
    }
    case 'QUERY_LOGS': {
      // MVP2.2 受限日志检索：不记录观察、不推进步骤，只校验会话处于可
      // 排查状态并交由图执行一次受限 log_query；结果回到 sop_decide。
      const current = requireSession(session);
      requireNonTerminal(current);
      if (current.status === 'PAUSED') {
        throw new SopStateError(
          'SOP_ILLEGAL_TRANSITION',
          'cannot query logs while the session is paused',
        );
      }
      return {
        session: current,
        route: 'tool',
        warning: null,
        duplicate: false,
      };
    }
    case 'PRESENT_STEP': {
      const current = requireSession(session);
      const presented = presentSopStep(current, input.now);
      return { session: presented, route: 'present', warning: null, duplicate: false };
    }
    case 'CONFIRM_RESOLVED': {
      const current = requireSession(session);
      return { session: resolveSopSession(current, input.now), route: 'resolved', warning: null, duplicate: false };
    }
    case 'PAUSE': {
      const current = requireSession(session);
      return { session: pauseSopSession(current, input.now), route: 'present', warning: null, duplicate: false };
    }
    case 'RESUME': {
      const current = requireSession(session);
      const resumed =
        current.status === 'PAUSED'
          ? resumeSopSession(current, input.now)
          : presentSopStep(current, input.now);
      return { session: resumed, route: 'present', warning: null, duplicate: false };
    }
    case 'EXIT_UNRESOLVED': {
      const current = requireSession(session);
      const exited = exitSopSessionUnresolved({
        session: current,
        reason: SOP_EXIT_REASONS.USER_EXIT,
        unknowns: decision.unknowns,
        now: input.now,
      });
      return { session: exited, route: 'unresolved', warning: null, duplicate: false };
    }
    case 'ABORT': {
      const current = requireSession(session);
      return {
        session: abortSopSession(current, SOP_EXIT_REASONS.TOPIC_CHANGED, input.now),
        route: 'fallback',
        warning: null,
        duplicate: false,
      };
    }
    default: {
      const exhaustive: never = decision.decision;
      throw new SopStateError(
        'SOP_INVALID_DECISION',
        `unsupported decision ${String(exhaustive)}`,
      );
    }
  }
}

/* -------------------------------------------------- serialization (checkpoint) */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || value.length > max) return null;
  return value;
}

function timestamp(value: unknown): string | null {
  const raw = boundedString(value, 64);
  if (!raw || Number.isNaN(Date.parse(raw))) return null;
  return raw;
}

/** Strict parse used when restoring a session from a stored checkpoint. */
export function parseTroubleshootingState(value: unknown): TroubleshootingState | null {
  if (!isRecord(value)) return null;
  const status = boundedString(value.status, 32);
  if (!status || !NON_TERMINAL_STATUSES.includes(status as SopSessionStatus) && !['RESOLVED', 'EXITED_UNRESOLVED', 'ABORTED'].includes(status)) return null;
  const steps: TroubleshootingState['steps'] = [];
  if (!Array.isArray(value.steps) || value.steps.length > 50) return null;
  for (const raw of value.steps) {
    if (!isRecord(raw)) return null;
    const stepId = boundedString(raw.stepId ?? raw.step_id, 64);
    const presentedAt = timestamp(raw.presentedAt ?? raw.presented_at);
    if (!stepId || !presentedAt) return null;
    let observation: TroubleshootingState['steps'][number]['observation'] = null;
    if (raw.observation !== null && raw.observation !== undefined) {
      if (!isRecord(raw.observation)) return null;
      const requestId = boundedString(raw.observation.requestId ?? raw.observation.request_id, 128);
      const text = boundedString(raw.observation.text, 2_000);
      const outcome = boundedString(raw.observation.outcome, 16);
      const submittedAt = timestamp(raw.observation.submittedAt ?? raw.observation.submitted_at);
      const source = boundedString(raw.observation.source, 32);
      if (!requestId || text === null || !outcome || !submittedAt || source !== SOP_OBSERVATION_SOURCE) return null;
      if (!['EFFECTIVE', 'INEFFECTIVE', 'UNCLEAR', 'UNABLE'].includes(outcome)) return null;
      observation = { requestId, text, outcome: outcome as SopStepOutcome, source: SOP_OBSERVATION_SOURCE, submittedAt };
    }
    const resolution = boundedString(raw.resolution, 16);
    if (resolution !== null && resolution !== 'ADVANCED' && resolution !== 'BRANCHED') return null;
    const nextStepId = boundedString(raw.nextStepId ?? raw.next_step_id, 64);
    const attemptsValue = raw.attempts ?? 0;
    if (typeof attemptsValue !== 'number' || !Number.isInteger(attemptsValue) || attemptsValue < 0 || attemptsValue > 50) return null;
    steps.push({ stepId, presentedAt, observation, attempts: attemptsValue, resolution, nextStepId });
  }
  const unknowns: string[] = [];
  if (!Array.isArray(value.unknowns)) return null;
  for (const item of value.unknowns) {
    const text = boundedString(item, 500);
    if (text === null || unknowns.length >= 20) return null;
    unknowns.push(text);
  }
  const sessionId = boundedString(value.sessionId ?? value.session_id, 128);
  const threadId = boundedString(value.threadId ?? value.thread_id, 128);
  const sopDocumentId = boundedString(value.sopDocumentId ?? value.sop_document_id, 128);
  const sopVersion = boundedString(value.sopVersion ?? value.sop_version, 32);
  const startedAt = timestamp(value.startedAt ?? value.started_at);
  const updatedAt = timestamp(value.updatedAt ?? value.updated_at);
  if (!sessionId || !sopDocumentId || !sopVersion || !startedAt || !updatedAt) return null;
  const currentStepId = boundedString(value.currentStepId ?? value.current_step_id, 64);
  const exitReason = boundedString(value.exitReason ?? value.exit_reason, 64);
  return {
    sessionId,
    threadId: threadId ?? '',
    sopDocumentId,
    sopVersion,
    currentStepId,
    status: status as SopSessionStatus,
    steps,
    unknowns,
    startedAt,
    updatedAt,
    exitReason,
  };
}

export function serializeTroubleshootingState(session: TroubleshootingState): TroubleshootingState {
  const parsed = parseTroubleshootingState(session);
  if (!parsed) {
    throw new SopStateError('SOP_INVALID_DECISION', 'session failed serialization round-trip');
  }
  return parsed;
}

export type { SopDocument, SopStep };
export { stepIndex };
