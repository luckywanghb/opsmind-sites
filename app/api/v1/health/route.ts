import { newRequestId, successResponse } from '@/lib/server/api';
import { noStore } from '../_response';

export const runtime = 'edge';

export async function GET(): Promise<Response> {
  return noStore(
    successResponse({ status: 'ok', service: 'opsmind' }, newRequestId()),
  );
}
