// This test site and pair are deliberately narrow. Neither a URL parameter
// nor an account supplied by the browser can grant preview access.
const testOrigin = 'https://ledger-45ghsawf.edgeone.dev';
export const testPair = ['test', 'test1'] as const;

export function isPreviewSite(request: Request) {
  return new URL(request.url).origin === testOrigin;
}

export function canPreviewDaily(request: Request, username: string, partnerName: string) {
  return isPreviewSite(request) && username === testPair[0] && partnerName === testPair[1];
}
