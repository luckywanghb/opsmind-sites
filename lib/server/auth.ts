import type { OwnerIdentity } from '@/lib/agent/types';
import { ApiError } from './api';

const USER_ID_HEADER = 'oai-authenticated-user-id';
const EMAIL_HEADER = 'oai-authenticated-user-email';
const FULL_NAME_HEADER = 'oai-authenticated-user-full-name';
const FULL_NAME_ENCODING_HEADER = 'oai-authenticated-user-full-name-encoding';

function headerText(headers: Headers, name: string, max = 512): string | null {
  const value = headers.get(name)?.trim();
  if (!value || value.length > max) return null;
  return value;
}

export function ownerFromRequest(request: Request): OwnerIdentity | null {
  const userId = headerText(request.headers, USER_ID_HEADER);
  const email = headerText(request.headers, EMAIL_HEADER);
  if (!userId || !email) return null;
  const encodedName = headerText(request.headers, FULL_NAME_HEADER, 2_000);
  const encoding = headerText(request.headers, FULL_NAME_ENCODING_HEADER, 64);
  let fullName: string | null = null;
  if (encodedName && encoding === 'percent-encoded-utf-8') {
    try {
      fullName = decodeURIComponent(encodedName);
    } catch {
      fullName = null;
    }
  }
  return { userId, email, displayName: fullName?.trim() || email };
}

export function requireOwner(request: Request): OwnerIdentity {
  const owner = ownerFromRequest(request);
  if (!owner) throw new ApiError(401, 'OWNER_AUTHENTICATION_REQUIRED', '需要 ChatGPT 身份才能访问 OpsMind。');
  return owner;
}
