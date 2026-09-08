import {
  CONFIG_ACTIONS,
  type ConfigActionRequest,
  type ConfigDraftWriteRequest,
  type ConfigPreviewRequest,
  type FeedbackCreateRequest,
  type FeedbackUpdateRequest,
  type FeedbackClassification,
} from '@/lib/config/contracts';
import { finiteObject, isFiniteJson, isRecord, boundedText } from '@/lib/agent/types';
import { ConfigValidationError } from './errors';
import { canonicalClassification, canonicalExpectedResult, canonicalNote, canonicalDraftContent } from './validation';

function bodyObject(payload: unknown): Record<string, unknown> {
  if (!isRecord(payload)) throw new ConfigValidationError('request must be a JSON object');
  return payload;
}

function exact(value: Record<string, unknown>, allowed: readonly string[]): void {
  const set = new Set(allowed);
  if (Object.keys(value).some((key) => !set.has(key))) throw new ConfigValidationError('request contains an unsupported field');
}

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    return bodyObject(await request.json());
  } catch (error) {
    if (error instanceof ConfigValidationError) throw error;
    throw new ConfigValidationError('request must be valid JSON');
  }
}

function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new ConfigValidationError('expectedRevision is invalid');
  return value;
}

function id(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) throw new ConfigValidationError(`${field} is invalid`);
  return value.trim();
}

export async function parseConfigDraftWriteRequest(request: Request): Promise<ConfigDraftWriteRequest> {
  const payload = await jsonBody(request);
  exact(payload, ['expectedRevision', 'knowledgeDocuments', 'prompts', 'routes']);
  const content = canonicalDraftContent({
    knowledgeDocuments: payload.knowledgeDocuments,
    prompts: payload.prompts,
    routes: payload.routes,
  });
  return { expectedRevision: revision(payload.expectedRevision), ...content };
}

export async function parseConfigActionRequest(request: Request): Promise<ConfigActionRequest> {
  const payload = await jsonBody(request);
  exact(payload, ['action', 'expectedRevision', 'versionId']);
  if (typeof payload.action !== 'string' || !CONFIG_ACTIONS.includes(payload.action as ConfigActionRequest['action'])) throw new ConfigValidationError('action is invalid');
  const action = payload.action as ConfigActionRequest['action'];
  const versionId = payload.versionId === undefined ? undefined : id(payload.versionId, 'versionId');
  if (action === 'restore' && !versionId) throw new ConfigValidationError('restore requires versionId');
  if (action === 'publish' && versionId !== undefined) throw new ConfigValidationError('publish does not accept versionId');
  return { action, expectedRevision: revision(payload.expectedRevision), ...(versionId ? { versionId } : {}) };
}

function sourceContext(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  try {
    const result = finiteObject(value, 'sourceContext');
    if (!isFiniteJson(result)) throw new Error('invalid source context');
    return result;
  } catch {
    throw new ConfigValidationError('sourceContext is invalid');
  }
}

export async function parseConfigPreviewRequest(request: Request): Promise<ConfigPreviewRequest> {
  const payload = await jsonBody(request);
  exact(payload, ['message', 'draftRevision', 'versionId', 'sourceContext']);
  let message: string;
  try {
    message = boundedText(payload.message, 8_000, 'message');
  } catch {
    throw new ConfigValidationError('message is invalid');
  }
  const hasDraft = payload.draftRevision !== undefined;
  const hasVersion = payload.versionId !== undefined;
  if (hasDraft && hasVersion) throw new ConfigValidationError('draftRevision and versionId are mutually exclusive');
  const draftRevision = hasDraft ? revision(payload.draftRevision) : undefined;
  const versionId = hasVersion ? id(payload.versionId, 'versionId') : undefined;
  return {
    message,
    ...(draftRevision === undefined ? {} : { draftRevision }),
    ...(versionId === undefined ? {} : { versionId }),
    sourceContext: sourceContext(payload.sourceContext),
  };
}

function feedbackClassification(value: unknown): FeedbackClassification {
  try {
    return canonicalClassification(value);
  } catch {
    throw new ConfigValidationError('classification is invalid');
  }
}

export async function parseFeedbackCreateRequest(request: Request): Promise<FeedbackCreateRequest> {
  const payload = await jsonBody(request);
  exact(payload, ['runId', 'classification', 'expectedResult', 'note']);
  return {
    runId: id(payload.runId, 'runId'),
    classification: feedbackClassification(payload.classification),
    expectedResult: canonicalExpectedResult(payload.expectedResult),
    ...(payload.note === undefined ? {} : { note: canonicalNote(payload.note) }),
  };
}

export async function parseFeedbackUpdateRequest(request: Request): Promise<FeedbackUpdateRequest> {
  const payload = await jsonBody(request);
  exact(payload, ['classification', 'expectedResult', 'note']);
  if (payload.classification === undefined && payload.expectedResult === undefined && payload.note === undefined) throw new ConfigValidationError('feedback update is empty');
  return {
    ...(payload.classification === undefined ? {} : { classification: feedbackClassification(payload.classification) }),
    ...(payload.expectedResult === undefined ? {} : { expectedResult: canonicalExpectedResult(payload.expectedResult) }),
    ...(payload.note === undefined ? {} : { note: canonicalNote(payload.note) }),
  };
}
