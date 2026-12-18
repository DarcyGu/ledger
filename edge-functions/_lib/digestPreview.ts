// This test site and pair are deliberately narrow. Neither a URL parameter
// nor an account supplied by the browser can grant preview access.
export const testOrigin = 'https://ledger-45ghsawf.edgeone.dev';
const testHost = 'ledger-45ghsawf.edgeone.dev';
export const testPair = ['test', 'test1'] as const;

function firstHeader(value: string | null): string {
  return value?.split(',')[0]?.trim().toLowerCase() ?? '';
}

export function isPreviewSite(request: Request) {
  const url = new URL(request.url);
  if (url.origin === testOrigin) return true;
  // Cloud Functions run behind EdgeOne's reverse proxy, so request.url may use
  // http:// or an internal host while X-Forwarded-Host / Host holds the public domain.
  const host = firstHeader(request.headers.get('x-forwarded-host')) ||
    firstHeader(request.headers.get('host')) ||
    url.host.toLowerCase();
  return host === testHost;
}

export function canPreviewDaily(request: Request, username: string, partnerName: string) {
  return isPreviewSite(request) && username === testPair[0] && partnerName === testPair[1];
}
