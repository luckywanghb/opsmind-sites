import type {
  ConfigDraft,
  ConfigPreviewResponse,
} from '@/lib/config/contracts';

export type CompareRunStatus = 'running' | 'succeeded' | 'failed';

export interface CompareRunState {
  source: string;
  input: string;
  sourceContext?: Record<string, unknown>;
  /** The exact draft revision sent for this side of an A/B comparison. */
  draftRevision?: number;
  status: CompareRunStatus;
  result: ConfigPreviewResponse | null;
  error: string | null;
}

export function isCurrentConfigRequest(
  requestToken: number,
  currentToken: number,
): boolean {
  return requestToken === currentToken;
}

export function configRefreshBlockReason(
  dirty: boolean,
  busy: boolean,
): 'busy' | 'dirty' | null {
  if (busy) return 'busy';
  if (dirty) return 'dirty';
  return null;
}

export function shouldPreserveDraft(
  currentFingerprint: string | null,
  submittedFingerprint: string,
): boolean {
  return (
    currentFingerprint !== null && currentFingerprint !== submittedFingerprint
  );
}

/**
 * Move local content onto a server draft revision after an explicit rebase.
 * Content remains untouched; only CAS metadata comes from the latest server
 * draft so the next save is addressed to the revision the user reviewed.
 */
export function rebaseDraftOntoLatest(
  local: ConfigDraft,
  latest: ConfigDraft,
): ConfigDraft {
  return {
    ...local,
    revision: latest.revision,
    updatedAt: latest.updatedAt,
  };
}

export function isConfigRevisionConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'CONFIG_REVISION_CONFLICT'
  );
}

export function isConfigProfileEditable(profile: string): boolean {
  return profile !== 'FALLBACK';
}

export function startCompareRun(
  source: string,
  input: string,
  sourceContext?: Record<string, unknown>,
  draftRevision?: number,
): CompareRunState {
  return {
    source,
    input,
    ...(sourceContext ? { sourceContext } : {}),
    ...(draftRevision === undefined ? {} : { draftRevision }),
    status: 'running',
    result: null,
    error: null,
  };
}

export function finishCompareRun(
  state: CompareRunState,
  result: ConfigPreviewResponse,
): CompareRunState {
  return { ...state, status: 'succeeded', result, error: null };
}

export function failCompareRun(
  state: CompareRunState,
  error: string,
): CompareRunState {
  return { ...state, status: 'failed', result: null, error };
}
