/**
 * API responses are private request results. Keep them out of browser and
 * intermediary caches, including normalized error responses.
 */
export function noStore(response: Response): Response {
  response.headers.set('cache-control', 'no-store');
  return response;
}
