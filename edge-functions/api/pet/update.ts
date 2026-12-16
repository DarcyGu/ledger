import { handlePetRequest } from '../../_lib/petRequest.ts';
import type { EdgeRequestContext } from '../../_lib/upstashLedger.ts';

export function onRequestPost(context: EdgeRequestContext) {
  return handlePetRequest(context, 'update');
}
