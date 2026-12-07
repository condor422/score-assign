/**
 * Reads an emailed link's token. Links carry it in the URL fragment, which
 * browsers never send to the server, so it stays out of request logs. The
 * query string is still read for links sent before that change.
 */
export function readLinkToken(): string | null {
  return (
    new URLSearchParams(window.location.hash.slice(1)).get('token') ??
    new URLSearchParams(window.location.search).get('token')
  );
}

/** Drops the token from the address bar and browser history once it is read. */
export function clearLinkToken(): void {
  if (readLinkToken()) window.history.replaceState(null, '', window.location.pathname);
}
