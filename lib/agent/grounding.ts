import { ToolRegistry } from './tools';
import {
  GROUNDING_LIMITATIONS,
  PRESENTATION_INTENTS,
  TERMINAL_MODES,
  enumValue,
  isFiniteJson,
  isRecord,
  jsonBytes,
  type EvidenceItem,
  type EvidenceReference,
  type GroundedResponsePlanOutput,
  type GroundedTerminalMode,
  type GroundingLimitation,
  type JsonValue,
} from './types';

const MAX_RENDERED_EVIDENCE_BYTES = 16 * 1024;

export class GroundingValidationError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'GroundingValidationError';
    this.code = code;
  }
}

export interface ResolvedEvidenceReference {
  reference: EvidenceReference;
  item: EvidenceItem;
  fieldName: string;
  value: JsonValue;
  presentation: {
    label: string;
    unit?: string;
    valueKind: string;
    semantic?: string;
  };
}

function isFormatControl(codepoint: number): boolean {
  return (
    (codepoint >= 0x0600 && codepoint <= 0x0605) ||
    codepoint === 0x061c ||
    (codepoint >= 0x200b && codepoint <= 0x200f) ||
    (codepoint >= 0x202a && codepoint <= 0x202e) ||
    (codepoint >= 0x2060 && codepoint <= 0x2064) ||
    (codepoint >= 0x2066 && codepoint <= 0x206f) ||
    codepoint === 0xfeff
  );
}

export function escapeUntrustedText(value: string): string {
  const underscoreCount = value.split('_').length - 1;
  let result = '';
  for (const character of value) {
    const codepoint = character.codePointAt(0) ?? 0;
    if (character === '\n') result += '\\n';
    else if (character === '\r') result += '\\r';
    else if (codepoint < 0x20 || (codepoint >= 0x7f && codepoint <= 0x9f) || codepoint === 0x2028 || codepoint === 0x2029 || isFormatControl(codepoint)) {
      result += `\\u${codepoint.toString(16).padStart(4, '0')}`;
    } else if (character === '_' && underscoreCount >= 2) {
      result += '\\_';
    } else if ('\\`*~#[]()<>!|;:=；：'.includes(character)) {
      result += `\\${character}`;
    } else {
      result += character;
    }
  }
  return result;
}

export function stableEvidenceItems(items: EvidenceItem[]): EvidenceItem[] {
  const reserved = new Set<string>();
  for (const item of items) {
    if (typeof item.evidenceId === 'string' && /^E[1-9][0-9]{0,5}$/.test(item.evidenceId) && !reserved.has(item.evidenceId)) {
      reserved.add(item.evidenceId);
    }
  }
  const used = new Set<string>();
  let next = 1;
  return items.map((item) => {
    const current = item.evidenceId;
    if (typeof current === 'string' && /^E[1-9][0-9]{0,5}$/.test(current) && !used.has(current)) {
      used.add(current);
      return { ...item, evidenceId: current };
    }
    while (used.has(`E${next}`) || reserved.has(`E${next}`)) next += 1;
    const assigned = `E${next}`;
    used.add(assigned);
    next += 1;
    return { ...item, evidenceId: assigned };
  });
}

function nestedValue(root: unknown, path: string[]): JsonValue {
  let current: unknown = root;
  for (const segment of path) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) throw new GroundingValidationError('EVIDENCE_FIELD_UNDECLARED');
      const index = Number(segment);
      if (index >= current.length) throw new GroundingValidationError('EVIDENCE_FIELD_MISSING');
      current = current[index];
    } else if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, segment)) {
      current = current[segment];
    } else {
      throw new GroundingValidationError('EVIDENCE_FIELD_MISSING');
    }
  }
  if (current === null || current === undefined) throw new GroundingValidationError('EVIDENCE_FIELD_MISSING');
  if (!isFiniteJson(current)) throw new GroundingValidationError('EVIDENCE_FIELD_INVALID');
  return current as JsonValue;
}

function normalizePath(path: string): { root: 'key_fields' | 'metadata'; segments: string[] } {
  if (typeof path !== 'string' || !path.trim() || /\s|\.\./.test(path) || path.startsWith('/') || path.endsWith('/')) {
    throw new GroundingValidationError('EVIDENCE_FIELD_UNDECLARED');
  }
  const parts = path.split('.');
  if (parts[0] === 'key_fields' || parts[0] === 'metadata') {
    if (parts.length < 2) throw new GroundingValidationError('EVIDENCE_FIELD_UNDECLARED');
    return { root: parts[0], segments: parts.slice(1) };
  }
  return { root: 'key_fields', segments: parts };
}

function validatePlanShape(plan: GroundedResponsePlanOutput): void {
  enumValue(plan.terminalMode, TERMINAL_MODES, 'terminal_mode');
  enumValue(plan.presentationIntent, PRESENTATION_INTENTS, 'presentation_intent');
  enumValue(plan.limitation, GROUNDING_LIMITATIONS, 'limitation');
  if (!Array.isArray(plan.evidenceReferences) || plan.evidenceReferences.length > 50) throw new GroundingValidationError('GROUNDING_PLAN_INVALID');
  const refs = new Set<string>();
  for (const ref of plan.evidenceReferences) {
    const key = `${ref.evidenceId}:${ref.path}`;
    if (refs.has(key)) throw new GroundingValidationError('EVIDENCE_REFERENCE_DUPLICATE');
    refs.add(key);
  }
  if (plan.terminalMode === 'END_CONVERSATION' && plan.evidenceReferences.length) throw new GroundingValidationError('GROUNDING_PLAN_INVALID');
  if (plan.terminalMode === 'ASK_USER' && plan.presentationIntent === 'HANDOFF') throw new GroundingValidationError('GROUNDING_PLAN_INVALID');
  if (plan.terminalMode === 'TRANSFER_HUMAN' && plan.presentationIntent === 'CLARIFICATION') throw new GroundingValidationError('GROUNDING_PLAN_INVALID');
}

export function validateEvidenceReferences(
  plan: GroundedResponsePlanOutput,
  evidence: EvidenceItem[],
  registry: ToolRegistry,
  expectedTerminalMode?: GroundedTerminalMode,
): ResolvedEvidenceReference[] {
  validatePlanShape(plan);
  if (expectedTerminalMode && plan.terminalMode !== expectedTerminalMode) throw new GroundingValidationError('GROUNDING_TERMINAL_MISMATCH');
  const stable = stableEvidenceItems(evidence);
  const byId = new Map<string, EvidenceItem>();
  for (const item of stable) {
    if (!item.evidenceId || byId.has(item.evidenceId)) throw new GroundingValidationError('EVIDENCE_ID_INVALID');
    byId.set(item.evidenceId, item);
    if (!isFiniteJson(item.keyFields) || !isFiniteJson(item.metadata) || jsonBytes(item.keyFields) > MAX_RENDERED_EVIDENCE_BYTES) throw new GroundingValidationError('EVIDENCE_FIELD_INVALID');
  }
  const validatedPayloads = new Map<string, Record<string, unknown>>();
  const resolved: ResolvedEvidenceReference[] = [];
  for (const reference of plan.evidenceReferences) {
    if (!/^E[1-9][0-9]{0,5}$/.test(reference.evidenceId)) throw new GroundingValidationError('EVIDENCE_ID_INVALID');
    const item = byId.get(reference.evidenceId);
    if (!item) throw new GroundingValidationError('EVIDENCE_ID_INVALID');
    const path = normalizePath(reference.path);
    const topField = path.segments[0];
    let presentation;
    try {
      presentation = registry.responseFields(item.source)[topField];
    } catch {
      throw new GroundingValidationError('EVIDENCE_FIELD_UNDECLARED');
    }
    if (!presentation || (path.root === 'metadata' && (topField !== 'result_status' || path.segments.length !== 1))) {
      throw new GroundingValidationError('EVIDENCE_FIELD_UNDECLARED');
    }
    const rawRoot = path.root === 'metadata' ? item.metadata : item.keyFields;
    nestedValue(rawRoot, path.segments);
    if (!validatedPayloads.has(reference.evidenceId)) {
      try {
        const payload = registry.validateResponse(item.source, item.keyFields);
        if (!isRecord(payload)) throw new Error('response is not an object');
        // The compact metadata copy is review bookkeeping, but when present
        // it duplicates the typed result status. A mismatch is untrusted
        // state and must fail closed instead of silently using the key field.
        if (
          item.metadata.result_status !== undefined &&
          item.metadata.result_status !== payload.result_status
        ) {
          throw new Error('evidence result status copies disagree');
        }
        validatedPayloads.set(reference.evidenceId, payload);
      } catch {
        throw new GroundingValidationError('EVIDENCE_FIELD_INVALID');
      }
    }
    const payload = validatedPayloads.get(reference.evidenceId);
    if (!payload) throw new GroundingValidationError('EVIDENCE_FIELD_INVALID');
    const typedRoot = path.root === 'metadata' ? { result_status: payload.result_status } : payload;
    const value = nestedValue(typedRoot, path.segments);
    resolved.push({ reference, item, fieldName: topField, value, presentation });
  }
  return resolved;
}

function formatValue(value: JsonValue, presentation: { unit?: string }): string {
  let rendered: string;
  if (typeof value === 'boolean') rendered = value ? 'true' : 'false';
  else if (Array.isArray(value)) rendered = value.length ? value.map((item) => typeof item === 'boolean' ? (item ? 'true' : 'false') : typeof item === 'string' || typeof item === 'number' ? String(item) : JSON.stringify(item)).join('、') : '（空）';
  else if (isRecord(value)) rendered = JSON.stringify(value, Object.keys(value).sort());
  else if (typeof value === 'number') rendered = Number.isInteger(value) ? String(value) : String(value);
  else rendered = String(value);
  return `${escapeUntrustedText(rendered)}${escapeUntrustedText(presentation.unit ?? '')}`;
}

function limitationText(limitation: GroundingLimitation, semantics: Set<string>): string | null {
  if (limitation === 'NONE') return null;
  if ((limitation === 'CAUSE_UNAVAILABLE' || limitation === 'MISSING_CAUSE') && !semantics.has('cause')) return '当前来源未提供原因字段，无法据此判断原因。';
  if ((limitation === 'THRESHOLD_UNAVAILABLE' || limitation === 'MISSING_THRESHOLD') && !semantics.has('threshold') && !semantics.has('sla')) return '当前来源未提供 SLA 或阈值字段，无法据此判断是否超时或逾期。';
  const messages: Record<string, string> = {
    ENTITLEMENT_UNAVAILABLE: '当前来源未提供应具备该权限的资格或授权依据，不能据此判断是否应当拥有权限。',
    REMEDIATION_UNAVAILABLE: '当前来源未提供修复或变更结果；本次只读运行未执行修改。',
    MATCH_UNAVAILABLE: '当前来源没有匹配记录，无法提供未返回的业务事实。',
    SCOPE_UNAVAILABLE: '当前来源未提供影响范围，无法据此判断范围。',
    EVIDENCE_INSUFFICIENT: '当前来源证据不足，无法得出未返回的业务结论。',
  };
  return messages[limitation] ?? null;
}

export function renderGroundedResponse(
  plan: GroundedResponsePlanOutput,
  evidence: EvidenceItem[],
  registry: ToolRegistry,
  expectedTerminalMode?: GroundedTerminalMode,
): string {
  const resolved = validateEvidenceReferences(plan, evidence, registry, expectedTerminalMode);
  if (plan.terminalMode === 'END_CONVERSATION') return '';
  const parts = resolved.map((reference) => `来源 ${reference.item.source}：${escapeUntrustedText(reference.presentation.label)}=${formatValue(reference.value, reference.presentation)}`);
  const semantics = new Set(resolved.map((reference) => reference.presentation.semantic ?? 'fact'));
  if (plan.presentationIntent === 'NOT_FOUND') {
    const notFound = resolved.some((reference) => reference.fieldName === 'result_status' && reference.value === 'not_found');
    parts.push(notFound ? '该来源没有匹配记录，无法提供未返回的业务事实。' : '当前没有可引用的来源字段，无法提供匹配记录之外的业务事实。');
  } else if (plan.presentationIntent === 'FACTS_WITH_LIMITATION' || plan.presentationIntent === 'LIMITED_FACTS') {
    const text = limitationText(plan.limitation, semantics) ?? (plan.limitation === 'NONE' ? '当前来源未提供原因、SLA 或阈值字段，无法据此得出未返回的业务结论。' : null);
    if (text) parts.push(text);
  } else if (plan.limitation !== 'NONE') {
    const text = limitationText(plan.limitation, new Set());
    if (text) parts.push(text);
  }
  if (plan.terminalMode === 'ASK_USER') {
    parts.push({
      GENERIC: '请补充一个可用于只读查询的对象标识或范围。',
      IDENTIFIER: '请补充要查询的对象标识。',
      USER_ID: '请补充用户标识。',
      SYSTEM_ID: '请补充系统标识。',
      SITE: '请补充站点。',
      SCOPE: '请补充查询范围。',
    }[plan.clarificationTarget]);
  } else if (plan.terminalMode === 'TRANSFER_HUMAN') {
    parts.push('当前只能提供上述已引用来源字段；本次只读运行未执行修改，需要转人工处理。');
  }
  return parts.length ? parts.join('；') : '当前没有可引用的来源字段，无法基于只读证据给出事实回复。';
}

export const renderGroundedReply = renderGroundedResponse;
