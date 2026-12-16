import { handlePetRequest } from '../edge-functions/_lib/petRequest.ts';

export function petRequest(action: Parameters<typeof handlePetRequest>[1], data: object, uid = 'a', pid = 'b') {
  const request = new Request('https://example.invalid/api/pet/' + action, {
    method: 'POST',
    headers: {
      cookie: 'daxi_session=' + uid + '.' + 'x'.repeat(43),
      'x-requested-with': 'fetch', 'x-ledger-user': uid, 'x-pet-partner': pid,
    },
    body: JSON.stringify(data),
  });
  return handlePetRequest({
    request, env: { UPSTASH_REDIS_REST_URL: 'https://example.invalid', UPSTASH_REDIS_REST_TOKEN: 'test' },
  }, action);
}
