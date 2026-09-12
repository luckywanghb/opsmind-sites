import {
  AGENT_ACTIONS,
  CONVERSATION_STATUSES,
  GROUNDING_LIMITATIONS,
  MODEL_PROFILES,
  MODEL_TASKS,
  PRIMARY_INTENTS,
  REQUEST_TYPES,
  RESOLUTION_STATUSES,
  RUN_LIFECYCLE_STATUSES,
  TERMINAL_MODES,
  TASK_STATUSES,
  type ActionDecisionOutput,
  type ConversationContextSnapshot,
  type ConversationRole,
  type ConversationStatus,
  type EvidenceItem,
  type GroundedTerminalMode,
  type HandoffDocument,
  type HandoffState,
  type HandoffSupplementInput,
  type RecentCheckpoint,
  type RequestUnderstandingOutput,
  type RunLifecycleStatus,
  type RunRecord,
  type RunStepRecord,
  type SafeSourceContext,
} from '@/lib/agent/types';

export {
  type ConversationContextSnapshot,
  type ConversationRole,
  type ConversationStatus,
  type EvidenceItem,
  type GroundedTerminalMode,
  type HandoffDocument,
  type HandoffState,
  type HandoffSupplementInput,
  type RecentCheckpoint,
  type RunLifecycleStatus,
  type RunRecord,
  type RunStepRecord,
  type SafeSourceContext,
};

export const MAX_CONVERSATION_CONTENT_LENGTH = 8_000;
export const MAX_CONVERSATION_ID_LENGTH = 128;
export const MAX_CONVERSATION_IDENTITY_LENGTH = 512;
export const MAX_CHECKPOINT_TEXT_LENGTH = 2_000;
export const MAX_CHECKPOINT_ITEMS = 20;
export const MAX_IMPORTANT_ENTITIES = 20;
export const MAX_RUN_ERROR_CODE_LENGTH = 128;
// Format-reliability metadata contains bounded per-attempt category/model and
// latency summaries. It remains a string map for the existing D1 contract,
// with a larger value bound than the small build identifiers above.
export const MAX_RUN_METADATA_VALUE_LENGTH = 2_000;
// Progress is a bounded JSON array rather than a normal identity/diagnostic
// value. Keep its larger budget explicit so both live updates and terminal
// writes apply the same limit.
export const RUN_PROGRESS_EVENTS_METADATA_KEY = 'progress_events';
export const MAX_RUN_PROGRESS_EVENTS_BYTES = 16 * 1024;
export const MAX_TRACE_NODE_LENGTH = 128;
export const MAX_TRACE_SUMMARY_LENGTH = 500;
export const MAX_RUNTIME_METADATA_KEYS = 20;

export interface ConversationThreadRecord {
  threadId: string;
  ownerUserId: string;
  createdAt: string;
  updatedAt: string;
  status: ConversationStatus;
  originalQuery: string;
  previousResolutionStatus: (typeof RESOLUTION_STATUSES)[number];
  latestRunId: string;
  turnCount: number;
  revision: number;
  activeRunId: string | null;
}

export interface ConversationTurnRecord {
  turnId: string;
  threadId: string;
  sequence: number;
  role: ConversationRole;
  content: string;
  requestId: string;
  runId: string;
  createdAt: string;
}

export interface ConversationThreadDetail {
  thread: ConversationThreadRecord;
  turns: ConversationTurnRecord[];
  checkpoint: RecentCheckpoint | null;
}

/** Optimistic ownership token issued after the USER turn is durable. */
export interface ConversationLease {
  threadId: string;
  ownerUserId: string;
  requestId: string;
  runId: string;
  revision: number;
  userTurnSequence: number;
  context: ConversationContextSnapshot;
}

export interface BeginRunInput {
  threadId: string;
  userId: string;
  siteId?: string | null;
  message: string;
  requestId: string;
  runId: string;
  recentTurnLimit?: number;
}

export interface CompleteRunInput {
  assistantContent: string | null;
  checkpoint: RecentCheckpoint;
  status: ConversationStatus;
  previousResolutionStatus: (typeof RESOLUTION_STATUSES)[number];
}

export type RunRecordSummary = Pick<
  RunRecord,
  | 'runId'
  | 'requestId'
  | 'threadId'
  | 'ownerUserId'
  | 'lifecycleStatus'
  | 'agentTerminalStatus'
  | 'startedAt'
  | 'completedAt'
  | 'durationMs'
  | 'errorCode'
>;

export interface RunListInput {
  userId: string;
  limit?: number;
}

export interface ThreadListInput {
  userId: string;
  limit?: number;
}

export interface RunGetInput {
  runId: string;
  userId: string;
}

export interface ThreadGetInput {
  threadId: string;
  userId: string;
}

export interface RunRepository {
  createStarted(run: RunRecord): Promise<void>;
  updateProgress?(input: { runId: string; userId: string; eventsJson: string }): Promise<void>;
  finalizeSucceeded(input: { run: RunRecord }): Promise<void>;
  finalizeFailed(input: { run: RunRecord }): Promise<void>;
  get(input: RunGetInput): Promise<RunRecord | null>;
  list(input: RunListInput): Promise<RunRecordSummary[]>;
  getRun(input: RunGetInput): Promise<RunRecord | null>;
  listRuns(input: RunListInput): Promise<RunRecordSummary[]>;
}

export interface UpdateHandoffSupplementInput {
  threadId: string;
  userId: string;
  fields: HandoffSupplementInput;
}

export interface ConversationRepository {
  beginRun(input: BeginRunInput): Promise<ConversationLease>;
  /**
   * MVP2.1: merge user supplement fields into the persisted handoff document
   * (checkpoint_json) outside a run. Optional so lightweight in-memory test
   * repositories stay valid. Implementations must refuse while a run holds
   * the thread lease and when no handoff document exists yet.
   */
  updateHandoffSupplement?(input: UpdateHandoffSupplementInput): Promise<HandoffDocument>;
  completeRun(
    lease: ConversationLease,
    input: CompleteRunInput,
  ): Promise<ConversationThreadRecord>;
  failRun(lease: ConversationLease): Promise<ConversationThreadRecord>;
  get(input: ThreadGetInput): Promise<ConversationThreadDetail | null>;
  list(input: ThreadListInput): Promise<ConversationThreadRecord[]>;
  getThread(input: ThreadGetInput): Promise<ConversationThreadDetail | null>;
  listThreads(input: ThreadListInput): Promise<ConversationThreadRecord[]>;
}

export const PERSISTENCE_ENUMS = {
  actions: AGENT_ACTIONS,
  conversationStatuses: CONVERSATION_STATUSES,
  groundingLimitations: GROUNDING_LIMITATIONS,
  modelProfiles: MODEL_PROFILES,
  modelTasks: MODEL_TASKS,
  primaryIntents: PRIMARY_INTENTS,
  requestTypes: REQUEST_TYPES,
  resolutionStatuses: RESOLUTION_STATUSES,
  runLifecycleStatuses: RUN_LIFECYCLE_STATUSES,
  terminalModes: TERMINAL_MODES,
  taskStatuses: TASK_STATUSES,
} as const;

export type PersistenceTaskStatus = (typeof TASK_STATUSES)[number];
export type PersistenceRunLifecycleStatus =
  (typeof RUN_LIFECYCLE_STATUSES)[number];
export type PersistenceTerminalMode = GroundedTerminalMode;
export type PersistenceUnderstanding = RequestUnderstandingOutput;
export type PersistenceDecision = ActionDecisionOutput;
export type PersistenceSteps = RunStepRecord[];
export type PersistenceEvidence = EvidenceItem[];

// Re-export stable repository errors from the contract module so route/runtime
// composition can import contracts and error classes from one boundary.
export {
  ConversationConflictError,
  ConversationDataIntegrityError,
  ConversationIdentityConflictError,
  ConversationNotFoundError,
  ConversationPersistenceError,
  IncompatibleConversationSchemaError,
  IncompatibleRunSchemaError,
  PersistenceError,
  RunAlreadyExistsError,
  RunDataIntegrityError,
  RunPersistenceError,
  RunStateConflictError,
} from './errors';
